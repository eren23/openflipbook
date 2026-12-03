import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {imageLedRouteIntent} from '../lib/image-led-route-intent.ts';
import {deriveBinding,evaluateGate,buildPreview,sha256,canonical,registerPreviewReview,REVIEW_INDEX} from './image-led-preview-gate.mjs';
import {buildComparisonSheets,extractGreyPaddedWindow,frameMeanAbsDiff,GREY,boxIoU} from './image-led-v2-sheets.mjs';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAJ0lEQVR4nO3NMQ0AAAwDoEqsfzVVsWMJGCA9FoFAIBAIBAKBQPAlGGEzwC7A4/x3AAAAAElFTkSuQmCC','base64');
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'image-led-preview-gate-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,REVIEW_INDEX),'');
 const pin=async(path,data=PNG,extra={})=>{await writeFile(join(root,path),data);return{path,sha256:sha256(data),...extra};};
 const source=await pin('source.png',PNG,{width:32,height:32});
 const ref=await pin('reference.png',Buffer.concat([PNG,Buffer.from('reference')]),{id:'original-whole-building',label:'Original building',source_rectangle:{left:0,top:0,width:32,height:32}});
 const prior=await pin('prior.png',Buffer.concat([PNG,Buffer.from('prior')]));
 const candidates=[];for(let i=1;i<=3;i++)candidates.push(await pin(`candidate-${i}.png`,Buffer.concat([PNG,Buffer.from(String(i))]),{position:i}));
 const manifest={kind:'image-led-preview-manifest-v1',source,references:[ref],route:{registration:'estimated',points:[{x:.4,y:.9},{x:.5,y:.6},{x:.55,y:.3}],route_intent:{description:'Walk up the original street, retain the well on the right and raised Inn terrace.'},start:{position:{x:.4,y:.9},heading:{frame:'source-image-estimated',heading_degrees:0},seed:prior},prior:[{position:1,image:prior}]},candidates,reports:[],owner_review:{identity:'pending',route:'pending'},spend:{reservation:0}};
 manifest.route.route_intent=imageLedRouteIntent({source,points:manifest.route.points,landmarks:manifest.references,checkpointIndex:0});manifest.route.start.heading.heading_degrees=manifest.route.route_intent.checkpoints[0].heading_degrees;
 manifest.binding_sha256=(await deriveBinding(manifest,root)).binding_sha256;
 const reportObjects=[];
 for(const [i,scope] of ['route_context','source_identity'].entries()){
  const report={kind:'image-led-preview-judge-v1',judge_id:`independent-agent-${i}`,scope,binding_sha256:manifest.binding_sha256,positions:candidates.map(c=>({position:c.position,candidate_sha256:c.sha256,verdict:'PASS',evidence:'Fixture only: explicitly checked original source detail at this position.'}))};
  reportObjects.push(report);manifest.reports.push(await pin(`judge-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope}));
 }
 const update=async(index)=>{const entry=manifest.reports[index];const bytes=Buffer.from(JSON.stringify(reportObjects[index]));await writeFile(join(root,entry.path),bytes);entry.sha256=sha256(bytes);};
 return{root,manifest,reports:reportObjects,update,pin};
}
test('only two independent complete PASS scopes expose exact allowlisted candidate assets; owner state stays pending',async t=>{
 const f=await fixture(t),before=canonical(f.manifest),out=join(f.root,'preview');const gate=await buildPreview(f.manifest,f.root,out);
 assert.equal(gate.status,'CLEARED');assert.equal(gate.grants_world_acceptance,false);assert.equal(canonical(f.manifest),before);assert.equal(f.manifest.owner_review.identity,'pending');
 const html=await readFile(join(out,'index.html'),'utf8');assert.match(html,/Reviewed street preview/);for(const c of f.manifest.candidates)assert.match(html,new RegExp(c.sha256));
});

test('later source contradiction withdraws an older passing prefix without changing its bytes or reports',async t=>{
 const f=await fixture(t),historical=structuredClone(f.manifest);
 historical.candidates=historical.candidates.slice(0,1);historical.requested_positions=[1];
 historical.binding_sha256=(await deriveBinding(historical,f.root)).binding_sha256;historical.reports=[];
 for(const [i,scope] of ['route_context','source_identity'].entries()){
  const report={...f.reports[i],binding_sha256:historical.binding_sha256,positions:[f.reports[i].positions[0]]};
  historical.reports.push(await f.pin(`early-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope}));
 }
 assert.equal((await evaluateGate(historical,f.root)).status,'CLEARED');
 f.manifest.route.route_intent=imageLedRouteIntent({source:f.manifest.source,points:f.manifest.route.points,landmarks:f.manifest.references,checkpointIndex:2});
 f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
 for(const [i,report] of f.reports.entries()){report.binding_sha256=f.manifest.binding_sha256;await f.update(i);}
 f.reports[1].positions[0].verdict='FAIL';f.reports[1].positions[0].evidence='Fresh actual inspection found invented diagonal framing in the small lantern wall belt.';await f.update(1);
 await f.pin('later-manifest.json',Buffer.from(JSON.stringify(f.manifest)));
 const before=canonical(historical),registered=await registerPreviewReview('later-manifest.json',f.root);
 assert.equal(registered.registered,true);
 assert.equal((await registerPreviewReview('later-manifest.json',f.root)).registered,false);
 const gate=await buildPreview(historical,f.root,join(f.root,'withdrawn'));
 assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/Current review index blocks source_identity FAIL at position 1/);
 assert.equal(canonical(historical),before);
 assert.doesNotMatch(await readFile(join(f.root,'withdrawn','index.html'),'utf8'),/candidate-1|position-1-/);
 // A changed candidate must earn fresh judgments but is not condemned by an old pixel hash.
 historical.candidates[0]=await f.pin('corrected.png',Buffer.concat([PNG,Buffer.from('corrected')]),{position:1});
 historical.binding_sha256=(await deriveBinding(historical,f.root)).binding_sha256;
 for(const pin of historical.reports){
  const r=JSON.parse(await readFile(join(f.root,pin.path),'utf8'));r.binding_sha256=historical.binding_sha256;r.positions[0]={...r.positions[0],candidate_sha256:historical.candidates[0].sha256};
  const b=Buffer.from(JSON.stringify(r));await writeFile(join(f.root,pin.path),b);pin.sha256=sha256(b);
 }
 assert.equal((await evaluateGate(historical,f.root)).status,'CLEARED');
});

test('missing, truncated or modified current review index fails closed even with two passing scopes',async t=>{
 for(const mode of ['missing','truncated','modified','evidence-changed']){
  const f=await fixture(t);await f.pin('manifest.json',Buffer.from(JSON.stringify(f.manifest)));
  await registerPreviewReview('manifest.json',f.root);
  const path=join(f.root,REVIEW_INDEX);
  if(mode==='missing')await rm(path);
  if(mode==='truncated')await writeFile(path,(await readFile(path)).subarray(0,-1));
  if(mode==='modified'){const entry=JSON.parse(await readFile(path,'utf8'));entry.sequence=99;await writeFile(path,JSON.stringify(entry)+'\n');}
  if(mode==='evidence-changed')await writeFile(join(f.root,f.manifest.reports[0].path),'{}');
  const gate=await evaluateGate(f.manifest,f.root);assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/Current review index unavailable or invalid/);
 }
});

test('a report for different source-route context or different bytes cannot withdraw unrelated clearance',async t=>{
 const f=await fixture(t),different=structuredClone(f.manifest);different.route.points[1].x+=.01;
 different.route.route_intent=imageLedRouteIntent({source:different.source,points:different.route.points,landmarks:different.references,checkpointIndex:0});different.route.start.heading.heading_degrees=different.route.route_intent.checkpoints[0].heading_degrees;
 different.binding_sha256=(await deriveBinding(different,f.root)).binding_sha256;different.reports=[];
 for(const [i,r] of f.reports.entries()){
  const report={...r,binding_sha256:different.binding_sha256,positions:r.positions.map(p=>({...p,verdict:'FAIL'}))};
  different.reports.push(await f.pin(`other-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:r.judge_id,scope:r.scope}));
 }
 await f.pin('other-manifest.json',Buffer.from(JSON.stringify(different)));await registerPreviewReview('other-manifest.json',f.root);
 assert.equal((await evaluateGate(f.manifest,f.root)).status,'CLEARED');
});
test('complete reviewed galleries connect every photo to its original source pixel marker',async t=>{
 const f=await fixture(t),out=join(f.root,'linked-preview');await buildPreview(f.manifest,f.root,out);
 const html=await readFile(join(out,'index.html'),'utf8');
 assert.match(html,/Original painted map with full route; 3 of 3 positions reviewed/);
 assert.doesNotMatch(html,/Subdued markers|not reviewed/);
 for(const c of f.manifest.candidates){
  assert.ok(html.includes(`href="#position-${c.position}"`));
  assert.ok(html.includes(`id="position-${c.position}"`));
  assert.ok(html.includes(`href="#map-position-${c.position}"`));
  assert.ok(html.includes(`id="map-position-${c.position}"`));
 }
 assert.match(html,/drawn map point \(13, 29\)/);
 assert.match(html,/not a calibrated ground-camera angle/);
});
test('starting-position failure blocks all images even when every later position passes, with explicit inert diagnostic opt-in',async t=>{
 const f=await fixture(t);f.reports[0].positions[0].verdict='FAIL';f.reports[0].positions[0].evidence='Roofed well missing and original harbor-edge starting context replaced.';await f.update(0);
 const out=join(f.root,'preview'),gate=await buildPreview(f.manifest,f.root,out,{diagnostic:true});assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/position 1/);
 const html=await readFile(join(out,'index.html'),'utf8');assert.match(html,/REJECTED/);assert.match(html,/Original source map/);for(const c of f.manifest.candidates)assert.ok(!html.includes(c.sha256)&&!html.includes(c.path));
 const diagnostic=await readFile(join(out,'diagnostic.html'),'utf8');assert.match(diagnostic,/Show rejected images for diagnosis/);assert.doesNotMatch(diagnostic,/<img[^>]*src=/);assert.match(diagnostic,/addEventListener\('click'/);
});
test('tiny normalized route edits, start heading edits and intent changes invalidate old reports',async t=>{
 for(const mutate of [m=>{m.route.points[1].x+=1e-12;},m=>{m.route.start.heading.note='Updated explicit source-image facing note';},m=>{m.references[0].label='Changed original building name';},m=>{m.route.extra=JSON.parse('{"__proto__":{"note":"New context must remain bound"}}');}]){
  const f=await fixture(t);mutate(f.manifest);f.manifest.route.route_intent=imageLedRouteIntent({source:f.manifest.source,points:f.manifest.route.points,landmarks:f.manifest.references,checkpointIndex:0});f.manifest.route.start.heading.heading_degrees=f.manifest.route.route_intent.checkpoints[0].heading_degrees;f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
  const gate=await evaluateGate(f.manifest,f.root);assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/another source, route, prior or candidate/);
 }
});
test('same author, registry impersonation and forged candidate hashes cannot satisfy independent review',async t=>{
 for(const mode of ['same-author','impersonation','candidate-hash']){
  const f=await fixture(t);
  if(mode==='same-author'){f.reports[1].judge_id=f.reports[0].judge_id;f.manifest.reports[1].judge_id=f.reports[0].judge_id;}
  if(mode==='impersonation')f.reports[1].judge_id='unregistered-agent';
  if(mode==='candidate-hash')f.reports[1].positions[1].candidate_sha256='f'.repeat(64);
  await f.update(1);assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
 }
});
test('unmeasured, uncertain, missing-position, missing-scope and absent evidence all withhold showcase',async t=>{
 for(const mode of ['unmeasured','uncertain','missing-position','missing-scope','no-evidence']){
  const f=await fixture(t);
  if(mode==='unmeasured')f.reports[1].positions[1].verdict='UNMEASURED';
  if(mode==='uncertain')f.reports[1].positions[1].verdict='MAYBE';
  if(mode==='missing-position')f.reports[1].positions.pop();
  if(mode==='missing-scope'){f.reports[1].scope='route_context';f.manifest.reports[1].scope='route_context';}
  if(mode==='no-evidence')f.reports[1].positions[1].evidence='';
  await f.update(1);assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
 }
});
test('modified candidate, reference, report or recursive prior bytes block stale evidence',async t=>{
 for(const choose of [f=>f.manifest.candidates[0],f=>f.manifest.references[0],f=>f.manifest.reports[0],f=>f.manifest.route.prior[0].image]){
  const f=await fixture(t),pin=choose(f);await writeFile(join(f.root,pin.path),Buffer.concat([PNG,Buffer.from('changed')]));assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
 }
});
test('new correctly pinned prior still invalidates independently reviewed binding',async t=>{
 const f=await fixture(t);f.manifest.route.prior[0].image=await f.pin('different-prior.png',Buffer.concat([PNG,Buffer.from('different-prior')]));f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
 assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
});
test('traversal, remote assets and symlink escape are rejected before reading untrusted files',async t=>{
 for(const path of ['../outside.png','https://example.test/image.png','/tmp/image.png']){const f=await fixture(t);f.manifest.source.path=path;assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');}
 const f=await fixture(t),outside=await mkdtemp(join(tmpdir(),'preview-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));await writeFile(join(outside,'secret.png'),PNG);await symlink(join(outside,'secret.png'),join(f.root,'escape.png'));f.manifest.source.path='escape.png';assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
});
test('failed rebuild removes a previous showcase before stale original source can throw; output symlinks cannot write elsewhere',async t=>{
 const f=await fixture(t),out=join(f.root,'preview');await buildPreview(f.manifest,f.root,out);await writeFile(join(f.root,f.manifest.source.path),Buffer.from('changed-source'));
 await assert.rejects(buildPreview(f.manifest,f.root,out),/Original source changed/);const html=await readFile(join(out,'index.html'),'utf8');assert.match(html,/REJECTED/);assert.doesNotMatch(html,/<img/);
 const outside=await mkdtemp(join(tmpdir(),'preview-write-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));await symlink(outside,join(f.root,'escaped-output'));await assert.rejects(buildPreview(f.manifest,f.root,join(f.root,'escaped-output','new')),/symlink escapes/);
});
test('out-of-bounds routes, undeclared prior, duplicate references and reordered candidates cannot be signed',async t=>{
 for(const mutate of [m=>m.route.points[0].x=1.01,m=>m.source.width=2,m=>m.route.registration='calibrated',m=>m.route.start.position={x:.3,y:.9},m=>m.route.route_intent.source_sha256='a'.repeat(64),m=>m.route.route_intent.checkpoints.pop(),m=>m.route.route_intent='arbitrary string',m=>delete m.route.prior,m=>m.references.push({...m.references[0]}),m=>m.candidates.reverse()]){const f=await fixture(t);mutate(f.manifest);await assert.rejects(deriveBinding(f.manifest,f.root));}
});

test('two independent start-only passes can show exactly position1 while retaining full route and explicit incomplete label',async t=>{
 const f=await fixture(t),fullIntent=canonical(f.manifest.route.route_intent);
 f.manifest.requested_positions=[1];f.manifest.candidates=f.manifest.candidates.slice(0,1);
 f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
 for(let i=0;i<2;i++){f.reports[i].binding_sha256=f.manifest.binding_sha256;f.reports[i].positions=f.reports[i].positions.slice(0,1);await f.update(i);}
 const out=join(f.root,'start-preview'),gate=await buildPreview(f.manifest,f.root,out);assert.equal(gate.status,'CLEARED');assert.equal(canonical(f.manifest.route.route_intent),fullIntent);assert.equal(f.manifest.route.points.length,3);
 const html=await readFile(join(out,'index.html'),'utf8');assert.match(html,/1 of 3 route positions reviewed — incomplete walk/);assert.match(html,/Later positions are not cleared or shown/);assert.match(html,/Reviewed start of route/);assert.equal((html.match(/<img /g)||[]).length,1);assert.match(html,/Original painted map with full route; 1 of 3 positions reviewed/);assert.match(html,/Position 2: not reviewed/);assert.match(html,/Estimated source-image placement/);assert.match(html,/Subdued markers have not been reviewed/);assert.ok(!html.includes('candidate-2'));
});
test('a start-only scope cannot omit first position, skip positions, duplicate positions or silently reuse full-route reports',async t=>{
 for(const requested of [[],[2],[1,3],[1,1],[1,2,3,4]]){
  const f=await fixture(t);f.manifest.requested_positions=requested;assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');await assert.rejects(deriveBinding(f.manifest,f.root),/contiguous prefix/);
 }
 const f=await fixture(t);f.manifest.requested_positions=[1];f.manifest.candidates=f.manifest.candidates.slice(0,1);f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
});
test('expanding a reviewed prefix binds a new scope and cannot reuse start-only judge evidence',async t=>{
 const f=await fixture(t),all=f.manifest.candidates;f.manifest.requested_positions=[1];f.manifest.candidates=all.slice(0,1);f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
 for(let i=0;i<2;i++){f.reports[i].binding_sha256=f.manifest.binding_sha256;f.reports[i].positions=f.reports[i].positions.slice(0,1);await f.update(i);}
 assert.equal((await evaluateGate(f.manifest,f.root)).status,'CLEARED');f.manifest.requested_positions=[1,2];f.manifest.candidates=all.slice(0,2);f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;assert.equal((await evaluateGate(f.manifest,f.root)).status,'REJECTED');
});

test('v2-source-first protocol requires per-building verdicts, comparison sheets, and worst-building-wins enforcement',async t=>{
 const f=await fixture(t);
 f.manifest.review_protocol='v2-source-first';
 f.manifest.binding_sha256=(await deriveBinding(f.manifest,f.root)).binding_sha256;
 for(let i=0;i<2;i++){f.reports[i].binding_sha256=f.manifest.binding_sha256;await f.update(i);}
 // Legacy v1 source_identity report must be rejected under v2-source-first.
 const v1Gate=await evaluateGate(f.manifest,f.root);
 assert.equal(v1Gate.status,'REJECTED');
 assert.match(v1Gate.failures.join(' '),/image-led-preview-judge-v2/);

 // Generate real grey-padded v2 comparison sheets.
 const labels={
  'position-1':{'original-whole-building':{visible:true,box:[2,2,28,28],matches_crop:'original-whole-building'}},
  'position-2':{'original-whole-building':{visible:true,box:[4,4,30,30],matches_crop:'original-whole-building'}},
  'position-3':{'original-whole-building':{visible:true,box:[6,6,32,32],matches_crop:'original-whole-building'}},
 };
 const {report:sheets}=await buildComparisonSheets({manifest:f.manifest,assetRoot:f.root,labels,outputDir:join(f.root,'sheets')});
 f.reports[1].kind='image-led-preview-judge-v2';
 f.reports[1].positions=f.reports[1].positions.map(p=>{
  const s=sheets[`position-${p.position}`]['original-whole-building'];
  return {...p,comparison_sheets:[{landmark:s.landmark,path:s.path,sha256:s.sha256,bytes:s.bytes}],buildings:{'original-whole-building':{seen_as:'Original building',source_diffs:[],predecessor_diffs:[],verdict:'PASS'}}};
 });
 await f.update(1);
 assert.equal((await evaluateGate(f.manifest,f.root)).status,'CLEARED');

 // Worst-building-wins: overall PASS contradicts a building FAIL or UNCERTAIN.
 f.reports[1].positions[0].buildings['original-whole-building'].verdict='UNCERTAIN';
 await f.update(1);
 const badOverall=await evaluateGate(f.manifest,f.root);
 assert.equal(badOverall.status,'REJECTED');
 assert.match(badOverall.failures.join(' '),/contradicts building verdict UNCERTAIN/);

 // Tampered sheet bytes block presentation.
 f.reports[1].positions[0].buildings['original-whole-building'].verdict='PASS';
 await f.update(1);
 const sheetPath=join(f.root,sheets['position-1']['original-whole-building'].path);
 await writeFile(sheetPath,Buffer.from('tampered'));
 const tampered=await evaluateGate(f.manifest,f.root);
 assert.equal(tampered.status,'REJECTED');
 assert.match(tampered.failures.join(' '),/File changed/);
});

test('grey-padded edge window keeps outside-frame pixels neutral grey and frameMeanAbsDiff separates identical vs shifted frames',async()=>{
 const white=await sharp({create:{width:60,height:40,channels:3,background:{r:200,g:200,b:200}}}).png().toBuffer();
 const win=await extractGreyPaddedWindow(white,[40,10,70,30],{pad:0});
 const raw=await sharp(win).raw().toBuffer({resolveWithObject:true});
 assert.equal(raw.info.width,30);assert.equal(raw.info.height,20);
 // Left 20 cols are inside the 60px source (value 200); right 10 cols are outside (GREY=128).
 assert.equal(raw.data[0],200);
 assert.equal(raw.data[25*3],GREY);
 assert.ok(Math.abs(boxIoU([0,0,10,10],[5,0,15,10])-1/3)<1e-9);
 const dark=await sharp({create:{width:60,height:40,channels:3,background:{r:100,g:100,b:100}}}).png().toBuffer();
 assert.equal(await frameMeanAbsDiff(white,white),0);
 assert.ok(await frameMeanAbsDiff(white,dark)>90);
});
