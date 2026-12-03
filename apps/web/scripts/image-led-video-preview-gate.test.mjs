import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';
import {imageLedRouteIntent} from '../lib/image-led-route-intent.ts';
import {deriveBinding,sha256,canonical,REVIEW_INDEX,registerPreviewReview} from './image-led-preview-gate.mjs';
import {extractClipEvidence,deriveVideoBinding,evaluateVideoGate,registerVideoReview,authorizeVideoViewerFile,VIDEO_REVIEW_INDEX} from './image-led-video-preview-gate.mjs';
const run=promisify(execFile);

export async function videoGateFixture(t) {
 const root=await mkdtemp(join(tmpdir(),'image-led-video-gate-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const png=await sharp({create:{width:32,height:32,channels:3,background:'#356740'}}).png().toBuffer();
 const pin=async(path,data,extra={})=>{await writeFile(join(root,path),data);return{path,sha256:sha256(data),bytes:data.length,...extra}};
 await writeFile(join(root,REVIEW_INDEX),'');await writeFile(join(root,VIDEO_REVIEW_INDEX),'');
 const source=await pin('source.png',png,{width:32,height:32}),references=[];
 for(let i=0;i<4;i++)references.push(await pin(`ref-${i}.png`,Buffer.concat([png,Buffer.from(String(i))]),{id:`original-${i}`,label:`Original building ${i}`,source_rectangle:{left:0,top:0,width:32,height:32}}));
 const candidates=[];for(let i=1;i<=6;i++)candidates.push(await pin(`candidate-${i}.png`,Buffer.concat([png,Buffer.from(`candidate${i}`)]),{position:i}));
 const points=[{x:.3,y:.9},{x:.4,y:.75},{x:.45,y:.6},{x:.45,y:.45},{x:.44,y:.3},{x:.43,y:.2}];
 const intent=imageLedRouteIntent({source,points,landmarks:references,checkpointIndex:5});
 const still={kind:'image-led-preview-manifest-v1',source,references,candidates,route:{registration:'estimated',points,route_intent:intent,start:{position:points[0],heading:{frame:'source-image-estimated',heading_degrees:intent.checkpoints[0].heading_degrees},seed:null},prior:null},reports:[]};
 still.binding_sha256=(await deriveBinding(still,root)).binding_sha256;
 for(const [i,scope]of ['source_identity','route_context'].entries()){
  const report={kind:'image-led-preview-judge-v1',judge_id:`still-fixture-only-${i}`,scope,binding_sha256:still.binding_sha256,positions:candidates.map(c=>({position:c.position,candidate_sha256:c.sha256,verdict:'PASS',evidence:'Fixture only; no real artwork or person approval asserted.'}))};
  still.reports.push(await pin(`still-report-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope}));
 }
 const still_manifest=await pin('still-manifest.json',Buffer.from(JSON.stringify(still))),still_review_index={path:REVIEW_INDEX,sha256:sha256(Buffer.alloc(0)),bytes:0};
 // readPin requires a positive bounded file; real journals are populated. Register the fixture foundation too.
 await registerPreviewReview(still_manifest.path,root);const indexBytes=await readFile(join(root,REVIEW_INDEX));still_review_index.bytes=indexBytes.length;still_review_index.sha256=sha256(indexBytes);
 const clips=[];
 for(const [i,[id,positions]]of [['forward-p1-p2',[1,2]],['left-p3-p4',[3,4]]].entries()) {
  const rawPath=join(root,`raw-${i}.mp4`);
  await run('ffmpeg',['-n','-v','error','-f','lavfi','-i','testsrc2=size=32x32:rate=10:duration=5','-vf',`hue=h=${i*70}`,'-c:v','libx264','-pix_fmt','yuv420p','-threads','1',rawPath]);
  const rawBytes=await readFile(rawPath),raw={path:`raw-${i}.mp4`,sha256:sha256(rawBytes),bytes:rawBytes.length};
  const start=candidates[positions[0]-1],end=candidates[positions[1]-1];
  const package_manifest=await pin(`package-${i}.json`,Buffer.from(JSON.stringify({kind:'private-reviewed-video-pilot-package-v1',pilot_id:id,positions,endpoint_start:start,endpoint_end:end})));
  const provider_receipt=await pin(`provider-${i}.json`,Buffer.from(JSON.stringify({fixture_only:true,request_id:`fixture-request-${i}`,raw_sha256:raw.sha256})));
  clips.push(await extractClipEvidence({id,positions,start,end,package_manifest,provider_receipt,model:'minimax/h3-max/image-to-video',provider_request_id:`fixture-request-${i}`,raw},root,join(root,`clip-${i}`)));
 }
 const manifest={kind:'image-led-video-preview-manifest-v1',still_manifest,still_review_index,clips,reports:[]};manifest.binding_sha256=(await deriveVideoBinding(manifest,root)).binding_sha256;
 const reports=[];
 for(const [i,scope]of ['source_identity','route_context'].entries()) {
  const report={kind:'image-led-video-preview-judge-v1',judge_id:`video-fixture-only-${i}`,scope,binding_sha256:manifest.binding_sha256,clips:clips.map(c=>({id:c.id,video_sha256:c.raw.sha256,start_sha256:c.start.sha256,end_sha256:c.end.sha256,verdict:'PASS',temporal_verdict:'PASS',evidence:'Fixture only; explicitly tests binding, not genuine visual clearance.',temporal_evidence:'Fixture only; checks complete ordered actual test video evidence.',inspection:{method:'complete-decoded-frame-sequence',frame_count:c.decoded_sequence.frames.length,adjacent_progression_checked:true,native_samples:c.samples.map(s=>({index:s.index,time_seconds:s.time_seconds,image_sha256:s.image.sha256})),contact_sheet_sha256s:c.decoded_sequence.contact_sheets.map(s=>s.image.sha256)}}))};
  reports.push(report);manifest.reports.push(await pin(`video-report-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope}));
 }
 const update=async i=>{const registered=manifest.reports[i],bytes=Buffer.from(JSON.stringify(reports[i]));await writeFile(join(root,registered.path),bytes);registered.sha256=sha256(bytes);registered.bytes=bytes.length};
 const register=async()=>{await pin('registered-current-manifest.json',Buffer.from(JSON.stringify(manifest)));return registerVideoReview('registered-current-manifest.json',root)};
 return{root,manifest,still,reports,update,pin,register};
}
const fixture=videoGateFixture;

test('actual decoded evidence plus two complete independent scopes clears only diagnostic presentation',async t=>{
 const f=await fixture(t),before=canonical(f.manifest);
 const unregistered=await evaluateVideoGate(f.manifest,f.root);assert.equal(unregistered.status,'REJECTED');assert.match(unregistered.failures.join(' '),/not canonically registered/);
 await f.register();const gate=await evaluateVideoGate(f.manifest,f.root);
 assert.equal(gate.status,'CLEARED');assert.equal(gate.grants_owner_or_temporal_acceptance,false);assert.equal(canonical(f.manifest),before);
 for(const clip of f.manifest.clips){assert.equal(clip.decoded_sequence.frames.length,50);assert.equal(clip.samples.length,9);assert.equal(clip.decoded_sequence.contact_sheets.flatMap(s=>s.frame_indices).length,50)}
});

test('unknown, failed, incomplete and reused-author footage reviews block every clip',async t=>{
 const f=await fixture(t),original=structuredClone(f.reports),registry=structuredClone(f.manifest.reports);
 for(const mode of ['missing','fail','unmeasured','temporal-fail','same-author','wrong-binding','wrong-video','not-complete','missing-sample','missing-sheet','no-adjacent-check']){
  f.reports.forEach((_,i)=>{f.reports[i]=structuredClone(original[i])});f.manifest.reports=structuredClone(registry);
  if(mode==='missing')f.manifest.reports.pop();
  if(mode==='fail')f.reports[0].clips[1].verdict='FAIL';
  if(mode==='unmeasured')f.reports[0].clips[1].verdict='UNMEASURED';
  if(mode==='temporal-fail')f.reports[1].clips[0].temporal_verdict='FAIL';
  if(mode==='same-author'){f.reports[1].judge_id=f.reports[0].judge_id;f.manifest.reports[1].judge_id=f.reports[0].judge_id}
  if(mode==='wrong-binding')f.reports[1].binding_sha256='f'.repeat(64);
  if(mode==='wrong-video')f.reports[0].clips[0].video_sha256='f'.repeat(64);
  if(mode==='not-complete')f.reports[0].clips.pop();
  if(mode==='missing-sample')f.reports[0].clips[0].inspection.native_samples.pop();
  if(mode==='missing-sheet')f.reports[0].clips[0].inspection.contact_sheet_sha256s.pop();
  if(mode==='no-adjacent-check')f.reports[0].clips[0].inspection.adjacent_progression_checked=false;
  for(let i=0;i<f.manifest.reports.length;i++)await f.update(i);
  assert.equal((await evaluateVideoGate(f.manifest,f.root)).status,'REJECTED',mode);
 }
});

test('changed raw/frame/probe/hash-receipt/report/source bytes fail even after a successful decode cache',async t=>{
 const f=await fixture(t);await f.register();assert.equal((await evaluateVideoGate(f.manifest,f.root)).status,'CLEARED');
 const pins=[f.manifest.clips[0].raw,f.manifest.clips[0].decoded_sequence.frames[0].image,f.manifest.clips[0].probe,f.manifest.clips[0].decoded_sequence.frame_md5,f.manifest.reports[0],f.still.source];
 for(const pin of pins){const path=join(f.root,pin.path),saved=await readFile(path);await writeFile(path,Buffer.concat([saved,Buffer.from('changed')]));assert.equal((await evaluateVideoGate(f.manifest,f.root)).status,'REJECTED',pin.path);await writeFile(path,saved)}
});

test('forged native frame and rebuilt contact sheets cannot substitute pixels from another video',async t=>{
 const f=await fixture(t),m=structuredClone(f.manifest),clip=m.clips[0],frame=clip.decoded_sequence.frames[20];
 const original=await readFile(join(f.root,frame.image.path)),wrong=await sharp({create:{width:32,height:32,channels:4,background:'#aa3311'}}).png().toBuffer();
 frame.image=await f.pin('forged-frame.png',wrong);const sample=clip.samples.find(s=>s.frame_index===20);if(sample)sample.image=frame.image;
 await assert.rejects(deriveVideoBinding(m,f.root),/not actual unscaled video pixels/);
 assert.notEqual(sha256(original),sha256(wrong));
});

test('timestamp, complete-sheet coverage and exact endpoint mutations cannot receive a new binding',async t=>{
 const f=await fixture(t);
 for(const mode of ['timestamp','sheet-gap','sample-gap','endpoint','single-clip','same-video']){
  const m=structuredClone(f.manifest);
  if(mode==='timestamp')m.clips[0].decoded_sequence.frames[2].time_seconds+=.01;
  if(mode==='sheet-gap')m.clips[0].decoded_sequence.contact_sheets[0].frame_indices.shift();
  if(mode==='sample-gap')m.clips[0].samples.pop();
  if(mode==='endpoint')m.clips[0].start=f.manifest.clips[1].start;
  if(mode==='single-clip')m.clips.pop();
  if(mode==='same-video')m.clips[1].raw=m.clips[0].raw;
  await assert.rejects(deriveVideoBinding(m,f.root),undefined,mode);
 }
});

test('current still contradiction and journal changes withdraw otherwise valid videos',async t=>{
 const f=await fixture(t),journalPath=join(f.root,REVIEW_INDEX),old=await readFile(journalPath);
 const bad=structuredClone(f.still),registered=bad.reports[0],report=JSON.parse(await readFile(join(f.root,registered.path),'utf8'));
 report.positions[0].verdict='FAIL';report.positions[0].evidence='Fixture later source contradiction blocks exact endpoint pixels.';
 bad.reports[0]=await f.pin('late-still-source.json',Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope:report.scope});
 await f.pin('late-still.json',Buffer.from(JSON.stringify(bad)));await registerPreviewReview('late-still.json',f.root);
 assert.equal((await evaluateVideoGate(f.manifest,f.root)).status,'REJECTED');assert.notEqual(sha256(await readFile(journalPath)),sha256(old));
});

test('append-only negative video review prevents old passing bytes from resurfacing',async t=>{
 const f=await fixture(t),early=structuredClone(f.manifest);
 await f.pin('early-video-manifest.json',Buffer.from(JSON.stringify(early)));await registerVideoReview('early-video-manifest.json',f.root);
 f.reports[0].clips[0].temporal_verdict='FAIL';f.reports[0].clips[0].temporal_evidence='Fixture fresh temporal evidence shows door/window swapping midclip.';
 f.manifest.reports[0]=await f.pin('later-video-fail.json',Buffer.from(JSON.stringify(f.reports[0])),{judge_id:f.reports[0].judge_id,scope:f.reports[0].scope});
 await f.pin('later-video-manifest.json',Buffer.from(JSON.stringify(f.manifest)));await registerVideoReview('later-video-manifest.json',f.root);
 const gate=await evaluateVideoGate(early,f.root);assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/Current video journal blocks/);
});

test('copying source/reference/video paths cannot evade a semantic same-footage rejection',async t=>{
 const f=await fixture(t),originalReports=structuredClone(f.reports);
 f.reports[0].clips[0].temporal_verdict='FAIL';f.reports[0].clips[0].temporal_evidence='Fixture negative intermediate footage cannot be approved by a copied path.';await f.update(0);
 await f.pin('rejected-semantic-video.json',Buffer.from(JSON.stringify(f.manifest)));await registerVideoReview('rejected-semantic-video.json',f.root);
 const still=structuredClone(f.still);still.source=await f.pin('copied-source.png',await readFile(join(f.root,still.source.path)),{width:32,height:32});
 for(const [i,ref] of still.references.entries())still.references[i]=await f.pin(`copied-ref-${i}.png`,await readFile(join(f.root,ref.path)),{id:ref.id,label:ref.label,source_rectangle:ref.source_rectangle});
 still.binding_sha256=(await deriveBinding(still,f.root)).binding_sha256;still.reports=[];
 for(const [i,registered]of f.still.reports.entries()){const report=JSON.parse(await readFile(join(f.root,registered.path),'utf8'));report.binding_sha256=still.binding_sha256;still.reports.push(await f.pin(`copied-still-report-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope:report.scope}))}
 const m=structuredClone(f.manifest);m.still_manifest=await f.pin('copied-still-manifest.json',Buffer.from(JSON.stringify(still)));
 m.clips[0].raw=await f.pin('copied-raw.mp4',await readFile(join(f.root,m.clips[0].raw.path)));m.reports=[];m.binding_sha256=(await deriveVideoBinding(m,f.root)).binding_sha256;
 for(const [i,report]of originalReports.entries()){report.binding_sha256=m.binding_sha256;m.reports.push(await f.pin(`copied-video-report-${i}.json`,Buffer.from(JSON.stringify(report)),{judge_id:report.judge_id,scope:report.scope}))}
 await f.pin('copied-video-manifest.json',Buffer.from(JSON.stringify(m)));await registerVideoReview('copied-video-manifest.json',f.root);
 const gate=await evaluateVideoGate(m,f.root);assert.equal(gate.status,'REJECTED');assert.match(gate.failures.join(' '),/Current video journal blocks/);
});

test('missing video journal, traversal and symlink escape fail closed',async t=>{
 const f=await fixture(t);await rm(join(f.root,VIDEO_REVIEW_INDEX));assert.equal((await evaluateVideoGate(f.manifest,f.root)).status,'REJECTED');
 for(const path of ['../escape.mp4','https://example.test/a.mp4','/tmp/elsewhere.mp4']){const m=structuredClone(f.manifest);m.clips[0].raw.path=path;await assert.rejects(deriveVideoBinding(m,f.root))}
 const outside=await mkdtemp(join(tmpdir(),'video-gate-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));await writeFile(join(outside,'raw.mp4'),'private');await symlink(join(outside,'raw.mp4'),join(f.root,'escape.mp4'));const m=structuredClone(f.manifest);m.clips[0].raw.path='escape.mp4';await assert.rejects(deriveVideoBinding(m,f.root),/symlink escapes/);
});

test('serving authorizer blocks changed copied footage, stale html and failures for GET/HEAD/range callers',async t=>{
 const f=await fixture(t);await f.register();const bytes=await readFile(join(f.root,f.manifest.clips[0].raw.path)),name='forward.mp4';
 const receipt={kind:'cleared-two-diagnostic-video-viewer-v1',binding_sha256:f.manifest.binding_sha256,files:[{name,sha256:sha256(bytes),bytes:bytes.length}]};
 for(const method of ['GET','HEAD','GET-range']){
  assert.equal((await authorizeVideoViewerFile({manifest:f.manifest,assetRoot:f.root,filename:name,bytes,viewerReceipt:receipt})).allowed,true,method);
  assert.equal((await authorizeVideoViewerFile({manifest:f.manifest,assetRoot:f.root,filename:name,bytes:Buffer.concat([bytes,Buffer.from('changed')]),viewerReceipt:receipt})).allowed,false,method);
 }
 f.reports[1].clips[1].verdict='UNMEASURED';await f.update(1);
 for(const name of ['index.html','forward.mp4','frame.png'])assert.equal((await authorizeVideoViewerFile({manifest:f.manifest,assetRoot:f.root,filename:name,bytes,viewerReceipt:receipt})).allowed,false);
});
