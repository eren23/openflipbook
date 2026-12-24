import { readFile, realpath, mkdir, writeFile, rename, open, unlink } from 'node:fs/promises';
import { resolve, relative, dirname, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { imageLedRouteIntent } from '../lib/image-led-route-intent.ts';

const SCOPES = ['route_context', 'source_identity'];
const JUDGE_KINDS = ['image-led-preview-judge-v1', 'image-led-preview-judge-v2'];
const VERDICTS = ['PASS', 'FAIL', 'UNMEASURED', 'UNCERTAIN'];
const HASH = /^[a-f0-9]{64}$/;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  throw new Error('Binding contains a non-JSON or non-finite value');
}
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const within = (root, path) => { const rel = relative(root, path); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep)); };
export async function secureFile(assetRoot, path) {
  assert(typeof path === 'string' && path.length > 0 && !path.includes('\0') && !path.includes('\\'), 'Invalid asset path');
  assert(!/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(path), 'Asset path must be local and relative');
  const root = await realpath(assetRoot), target = resolve(root, path);
  assert(within(root, target), 'Asset path escapes the trusted root');
  const actual = await realpath(target);
  assert(within(root, actual), 'Asset symlink escapes the trusted root');
  return actual;
}
async function readPin(assetRoot, pin) {
  assert(pin && typeof pin === 'object' && HASH.test(pin.sha256), 'Missing or invalid exact asset hash');
  const path = await secureFile(assetRoot, pin.path), bytes = await readFile(path);
  assert(sha256(bytes) === pin.sha256, `File changed: ${pin.path}`);
  if (pin.bytes !== undefined) assert(pin.bytes === bytes.length, `Byte count changed: ${pin.path}`);
  canonical(pin);
  return { ...pin, sha256: sha256(bytes), bytes: bytes.length };
}

async function contextPins(assetRoot, value) {
  if (Array.isArray(value)) return Promise.all(value.map(v=>contextPins(assetRoot,v)));
  if (value && typeof value === 'object') {
    const result=Object.create(null);for(const [key,item] of Object.entries(value)) result[key]=await contextPins(assetRoot,item);
    if(Object.hasOwn(value,'path')) return readPin(assetRoot,result);
    if(Object.hasOwn(value,'sha256')) assert(HASH.test(value.sha256),'Invalid context image hash');
    return result;
  }
  canonical(value);return value;
}

/** Bind actual source, references, route intent, starting context and every candidate. */
export async function deriveBinding(manifest, assetRoot) {
  assert(manifest?.kind === 'image-led-preview-manifest-v1', 'Unsupported preview manifest');
  const points = manifest.route?.points;
  assert(Array.isArray(points) && points.length >= 2 && points.length <= 12, 'Route needs 2–12 source-image checkpoints');
  assert(points.every(p => p && ['x','y'].every(k => Number.isFinite(p[k]) && p[k] >= 0 && p[k] <= 1)), 'Route points must be normalized source-image positions');
  assert(['estimated','unregistered'].includes(manifest.route.registration), 'Source-image registration must remain estimated or unregistered');
  assert(manifest.route.route_intent && typeof manifest.route.route_intent === 'object' && !Array.isArray(manifest.route.route_intent), 'Explicit structured route intent is required');
  assert(manifest.route.start && typeof manifest.route.start === 'object' && !Array.isArray(manifest.route.start) && Object.keys(manifest.route.start).length, 'Explicit starting intent is required');
  assert(manifest.route.start.position && ['x','y'].every(k=>Number.isFinite(manifest.route.start.position[k])&&manifest.route.start.position[k]>=0&&manifest.route.start.position[k]<=1), 'Explicit normalized starting position is required');
  assert(manifest.route.start.heading && typeof manifest.route.start.heading==='object' && manifest.route.start.heading.frame==='source-image-estimated', 'Starting heading must be explicitly estimated in source-image coordinates');
  assert(Object.hasOwn(manifest.route.start,'seed'), 'Starting seed must be explicitly pinned or null');
  const start=manifest.route.start,intent=manifest.route.route_intent;
  assert(canonical(start.position)===canonical(points[0]),'Starting position differs from first source checkpoint');
  assert(intent.source_sha256===manifest.source?.sha256&&intent.map_dimensions?.width===manifest.source?.width&&intent.map_dimensions?.height===manifest.source?.height,'Route intent source hash/dimensions differ');
  assert(Array.isArray(intent.checkpoints)&&intent.checkpoints.length===points.length&&intent.checkpoints.every((c,i)=>c.index===i&&canonical(c.point)===canonical(points[i])),'Route intent checkpoint inventory differs');
  assert(start.heading.frame==='source-image-estimated'&&start.heading.heading_degrees===intent.checkpoints[0].heading_degrees,'Starting estimated heading differs from route intent');
  const expectedIntent=imageLedRouteIntent({source:manifest.source,points,landmarks:manifest.references,checkpointIndex:intent.checkpoint_index});
  assert(canonical(intent)===canonical(expectedIntent),'Route intent differs from authoritative source-pixel derivation');
  assert(Object.hasOwn(manifest.route, 'prior'), 'Prior image must be explicitly pinned or null');
  assert(Array.isArray(manifest.references) && manifest.references.length > 0, 'Original building references are required');
  assert(new Set(manifest.references.map(r => r.id)).size === manifest.references.length && manifest.references.every(r => typeof r.id === 'string' && r.id.trim()), 'Reference IDs must be distinct');
  const requested=Object.hasOwn(manifest,'requested_positions')?manifest.requested_positions:points.map((_,i)=>i+1);
  assert(Array.isArray(requested)&&requested.length>=1&&requested.length<=points.length&&requested.every((p,i)=>p===i+1),'Requested positions must be a nonempty contiguous prefix starting at position 1');
  assert(Array.isArray(manifest.candidates) && manifest.candidates.length === requested.length, 'Every requested route position needs an exact candidate');
  assert(manifest.candidates.every((c,i) => c.position === requested[i]), 'Candidate positions must exactly cover the ordered requested prefix');
  assert(Number.isInteger(manifest.source?.width)&&manifest.source.width>0&&Number.isInteger(manifest.source?.height)&&manifest.source.height>0,'Original source pixel dimensions are required');
  const source = await readPin(assetRoot, manifest.source);
  const dimensions=imageDimensions(await readFile(await secureFile(assetRoot,source.path)));
  assert(dimensions.width===source.width&&dimensions.height===source.height,'Declared source dimensions do not match actual image bytes');
  const references = [];
  for (const ref of manifest.references) references.push(await readPin(assetRoot, ref));
  const route = await contextPins(assetRoot,manifest.route);
  const candidates = [];
  for (const c of manifest.candidates) candidates.push(await readPin(assetRoot, c));
  if (Object.hasOwn(manifest, 'review_protocol')) assert(manifest.review_protocol === 'v2-source-first', 'Unsupported review protocol');
  const binding = { kind:'image-led-preview-binding-v1', source, references, route, candidates, ...(Object.hasOwn(manifest,'requested_positions')?{requested_positions:requested}:{}), ...(Object.hasOwn(manifest,'review_protocol')?{review_protocol:manifest.review_protocol}:{}) };
  return { binding, binding_sha256:sha256(canonical(binding)) };
}

export const REVIEW_INDEX = 'image-led-review-index.jsonl';

// A checkpoint-specific heading/prior changes as a prefix grows. Source defects
// still apply to the same pixels anywhere in that same full map route.
function reviewContext(binding) {
  return sha256(canonical({source:{sha256:binding.source.sha256,width:binding.source.width,height:binding.source.height},
    references:binding.references.map(r=>({id:r.id,sha256:r.sha256,source_rectangle:r.source_rectangle ?? null})),
    points:binding.route.points}));
}

async function inspectPositionV2(item, scope, root, requireSheets) {
  if (scope !== 'source_identity') return;
  assert(item.buildings && typeof item.buildings === 'object' && !Array.isArray(item.buildings), `v2 source_identity report requires per-building verdicts at position ${item.position}`);
  const entries = Object.entries(item.buildings);
  assert(entries.length > 0, `v2 source_identity report has empty buildings map at position ${item.position}`);
  let worst = 'PASS';
  for (const [name, b] of entries) {
    assert(b && typeof b === 'object' && !Array.isArray(b), `Invalid building verdict for ${name} at position ${item.position}`);
    assert(typeof b.seen_as === 'string' && b.seen_as.trim().length > 0, `Missing seen_as identification for ${name} at position ${item.position}`);
    assert(Array.isArray(b.source_diffs) && b.source_diffs.every(d => typeof d === 'string'), `Missing source_diffs list for ${name} at position ${item.position}`);
    assert(Array.isArray(b.predecessor_diffs) && b.predecessor_diffs.every(d => typeof d === 'string'), `Missing predecessor_diffs list for ${name} at position ${item.position}`);
    assert(VERDICTS.includes(b.verdict), `Invalid building verdict for ${name} at position ${item.position}`);
    if (b.verdict !== 'PASS') worst = b.verdict;
  }
  if (worst !== 'PASS' && item.verdict === 'PASS') {
    throw new Error(`source_identity overall PASS contradicts building verdict ${worst} at position ${item.position}`);
  }
  if (requireSheets || item.comparison_sheets !== undefined) {
    assert(Array.isArray(item.comparison_sheets) && item.comparison_sheets.length > 0, `v2 source_identity requires pinned comparison_sheets at position ${item.position}`);
    for (const sheet of item.comparison_sheets) {
      assert(typeof sheet?.landmark === 'string' && sheet.landmark.trim().length > 0, `Comparison sheet missing landmark name at position ${item.position}`);
      await readPin(root, sheet);
    }
  }
}

async function inspectReview(registered, manifest, derived, root) {
  assert(typeof registered.judge_id==='string'&&registered.judge_id.trim(),'Judge identity is required');
  assert(SCOPES.includes(registered.scope),'Unknown judge scope');
  const pin=await readPin(root,registered),report=JSON.parse(await readFile(await secureFile(root,registered.path),'utf8'));
  assert(JUDGE_KINDS.includes(report.kind),'Unsupported judge report');
  assert(report.judge_id===registered.judge_id&&report.scope===registered.scope,'Report author/scope differs from trusted registry');
  assert(report.binding_sha256===derived.binding_sha256,'Judge reviewed another source, route, prior or candidate set');
  assert(Array.isArray(report.positions)&&report.positions.length===derived.binding.candidates.length,'Judge report is missing positions');
  const strictV2 = manifest?.review_protocol === 'v2-source-first';
  if (strictV2 && report.scope === 'source_identity') {
    assert(report.kind === 'image-led-preview-judge-v2', 'v2-source-first protocol requires image-led-preview-judge-v2 for source_identity');
  }
  for(const [i,candidate] of derived.binding.candidates.entries()) {
    const item=report.positions[i];
    assert(item.position===candidate.position&&item.candidate_sha256===candidate.sha256,'Indexed judge candidate differs');
    assert(VERDICTS.includes(item.verdict),'Unknown or uncertain verdict');
    assert(typeof item.evidence==='string'&&item.evidence.trim().length>=12,'Missing concrete evidence');
    if (report.kind === 'image-led-preview-judge-v2') await inspectPositionV2(item, report.scope, root, strictV2);
  }
  assert(manifest.reports.some(r=>canonical(r)===canonical(registered)),'Indexed report is absent from its original trusted registry');
  return {pin,report};
}

/** Required current journal; no caller can silently omit a contradictory audit. */
async function readReviewIndex(root) {
  const path=await secureFile(root,REVIEW_INDEX),bytes=await readFile(path),raw=bytes.toString('utf8');
  assert(!raw||raw.endsWith('\n'),'Review index is truncated');
  const entries=raw?raw.slice(0,-1).split('\n').map(line=>JSON.parse(line)):[];
  let previous='0'.repeat(64);
  for(const [i,entry] of entries.entries()) {
    const {entry_sha256,...data}=entry;
    assert(data.kind==='image-led-preview-review-index-entry-v1'&&data.sequence===i+1&&data.previous_sha256===previous,'Review index chain changed');
    assert(entry_sha256===sha256(canonical(data)),'Review index entry changed');
    previous=entry_sha256;
  }
  return {path,entries,sha256:sha256(bytes),head_sha256:previous};
}

async function checkReviewIndex(derived,root) {
  const index=await readReviewIndex(root),failures=[];
  for(const event of index.entries) {
    const manifestPin=await readPin(root,event.manifest),historical=JSON.parse(await readFile(await secureFile(root,manifestPin.path),'utf8'));
    const original=await deriveBinding(historical,root);
    assert(historical.binding_sha256===original.binding_sha256,'Indexed manifest binding changed');
    assert(event.context_sha256===reviewContext(original.binding),'Indexed source/route context changed');
    assert(Array.isArray(event.reports)&&event.reports.length>0,'Indexed review reports missing');
    const authors=new Set();
    for(const registered of event.reports) {
      assert(!authors.has(registered.judge_id),'Indexed report authors must be distinct');authors.add(registered.judge_id);
      const {report}=await inspectReview(registered,historical,original,root);
      if(event.context_sha256!==reviewContext(derived.binding))continue;
      for(const finding of report.positions) {
        if(finding.verdict==='PASS')continue;
        if(derived.binding.candidates.some(c=>c.position===finding.position&&c.sha256===finding.candidate_sha256))
          failures.push(`Current review index blocks ${report.scope} ${finding.verdict} at position ${finding.position}: ${finding.evidence}`);
      }
    }
  }
  return {index,failures};
}

/** Check the form and the hashes of all reports. This does not change the journal. */
export async function inspectReviews(manifest,root) {
  const derived=await deriveBinding(manifest,root);
  assert(manifest.binding_sha256===derived.binding_sha256,'Manifest binding changed');
  assert(Array.isArray(manifest.reports)&&manifest.reports.length>0,'No independent reports to register');
  const authors=new Set();
  for(const registered of manifest.reports) {
    assert(!authors.has(registered.judge_id),'Report authors must be distinct');authors.add(registered.judge_id);
    await inspectReview(registered,manifest,derived,root).catch(error=>{throw new Error(`${registered.path}: ${error.message}`);});
  }
  return derived;
}

/** Appends an immutable exact-byte audit, including rejected/uncertain findings.
 * No deletion, replacement, owner review or provider submission is performed. */
export async function registerPreviewReview(manifestPath,assetRoot) {
  const root=await realpath(assetRoot),actual=await secureFile(root,manifestPath),bytes=await readFile(actual);
  const manifest=JSON.parse(bytes),derived=await inspectReviews(manifest,root);
  const lockPath=resolve(root,`${REVIEW_INDEX}.lock`),lock=await open(lockPath,'wx',0o600);
  try {
    const index=await readReviewIndex(root),manifestPin={path:manifestPath,sha256:sha256(bytes),bytes:bytes.length};
    if(index.entries.some(e=>e.manifest.path===manifestPath&&e.manifest.sha256===manifestPin.sha256))return {registered:false,review_index_sha256:index.sha256};
    const data={kind:'image-led-preview-review-index-entry-v1',sequence:index.entries.length+1,previous_sha256:index.head_sha256,
      context_sha256:reviewContext(derived.binding),manifest:manifestPin,reports:manifest.reports};
    const event={...data,entry_sha256:sha256(canonical(data))};
    const handle=await open(index.path,'a');
    try {await handle.writeFile(JSON.stringify(event)+'\n');await handle.sync();}finally{await handle.close();}
    return {registered:true,entry_sha256:event.entry_sha256,review_index_sha256:(await readReviewIndex(root)).sha256};
  } finally {await lock.close();await unlink(lockPath);}
}

/** Human/agent identity is trusted only through the caller's pinned report registry. */
export async function evaluateGate(manifest, assetRoot) {
  const failures = [], reports = [];
  let reviewIndex;
  let derived;
  try {
    derived = await deriveBinding(manifest, assetRoot);
    assert(HASH.test(manifest.binding_sha256) && manifest.binding_sha256 === derived.binding_sha256, 'Manifest binding is missing or stale');
  } catch (error) { failures.push(error.message); }
  try {
    assert(derived,'Source binding is unavailable for current review index');
    const checked=await checkReviewIndex(derived,assetRoot);reviewIndex=checked.index;
    failures.push(...checked.failures);
  } catch(error) {failures.push(`Current review index unavailable or invalid: ${error.message}`);}
  const registry = manifest?.reports;
  if (!Array.isArray(registry) || registry.length < 2) failures.push('At least two independently pinned judge reports are required');
  const authors = new Set();
  for (const registered of Array.isArray(registry) ? registry : []) {
    try {
      assert(typeof registered.judge_id === 'string' && registered.judge_id.trim(), 'Judge identity is required');
      assert(!authors.has(registered.judge_id), 'Judge reports must have distinct authors');
      authors.add(registered.judge_id);
      assert(SCOPES.includes(registered.scope), 'Unknown judge scope');
      const pinned = await readPin(assetRoot, registered);
      const report = JSON.parse(await readFile(await secureFile(assetRoot, registered.path), 'utf8'));
      assert(JUDGE_KINDS.includes(report.kind), 'Unsupported judge report');
      const strictV2 = manifest?.review_protocol === 'v2-source-first';
      if (strictV2 && registered.scope === 'source_identity') {
        assert(report.kind === 'image-led-preview-judge-v2', 'v2-source-first protocol requires image-led-preview-judge-v2 for source_identity');
      }
      assert(report.judge_id === registered.judge_id && report.scope === registered.scope, 'Report author/scope differs from trusted registry');
      assert(derived && report.binding_sha256 === derived.binding_sha256, 'Judge reviewed another source, route, prior or candidate set');
      assert(Array.isArray(report.positions) && report.positions.length === derived.binding.candidates.length, 'Judge report is missing positions');
      for (const [i, candidate] of derived.binding.candidates.entries()) {
        const entry = report.positions[i];
        assert(entry?.position === candidate.position, 'Judge positions must be ordered and complete');
        assert(entry.candidate_sha256 === candidate.sha256, `Judge candidate hash differs at position ${candidate.position}`);
        assert(VERDICTS.includes(entry.verdict), 'Unknown or uncertain verdict');
        assert(typeof entry.evidence === 'string' && entry.evidence.trim().length >= 12, `Missing concrete evidence at position ${candidate.position}`);
        if (report.kind === 'image-led-preview-judge-v2') await inspectPositionV2(entry, registered.scope, assetRoot, strictV2);
        assert(entry.verdict === 'PASS', `${registered.scope} ${entry.verdict} at position ${candidate.position}: ${entry.evidence}`);
      }
      reports.push({judge_id:report.judge_id,scope:report.scope,path:pinned.path,sha256:pinned.sha256});
    } catch (error) { failures.push(error.message); }
  }
  for (const scope of SCOPES) if (!reports.some(r => r.scope === scope)) failures.push(`No complete passing ${scope} report`);
  return {kind:'image-led-preview-gate-v1',status:failures.length?'REJECTED':'CLEARED',binding_sha256:derived?.binding_sha256 ?? null,manifest_sha256:sha256(canonical(manifest)),review_index_sha256:reviewIndex?.sha256 ?? null,reports,failures,owner_review_changed:false,spend_changed:false,grants_world_acceptance:false};
}

const escape = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shell = (title,body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>*{box-sizing:border-box}body{margin:0;background:#20231e;color:#f8eedb;font:16px/1.5 system-ui}main{max-width:1100px;padding:24px;margin:auto}h1{line-height:1.15}img{display:block;width:100%;height:auto;margin:14px 0;border-radius:8px}a{color:#f8d474}article:target{outline:2px solid #f8d474;outline-offset:8px}g:target circle{fill:#ff9e47;stroke:#fff;stroke-width:9}button{padding:12px;font:inherit;cursor:pointer}.notice{padding:16px;border:1px solid #bc804d;background:#382a23}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.grid.single{grid-template-columns:1fr}@media(max-width:650px){.grid{grid-template-columns:1fr}main{padding:16px}}</style></head><body><main>${body}</main></body></html>`;
function sourceRouteOverlay(manifest, sourceName) {
  const {width,height}=manifest.source,points=manifest.route.points,reviewed=manifest.candidates.length;
  const pixels=points.map(p=>({x:p.x*width,y:p.y*height})),start=pixels[0],next=pixels[1],length=Math.hypot(next.x-start.x,next.y-start.y);
  const arrow={x:start.x+(next.x-start.x)/length*80,y:start.y+(next.y-start.y)/length*80};
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Original painted map with full route; ${reviewed} of ${points.length} positions reviewed; estimated source-image placement" style="display:block;width:100%;height:auto;margin:14px 0;border-radius:8px"><image href="${sourceName}" width="${width}" height="${height}"/><defs><marker id="start-source-heading" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="24" markerHeight="24" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#fff3b6"/></marker></defs><polyline points="${pixels.map(p=>`${p.x},${p.y}`).join(' ')}" fill="none" stroke="#f8d474" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><line x1="${start.x}" y1="${start.y}" x2="${arrow.x}" y2="${arrow.y}" stroke="#fff3b6" stroke-width="7" marker-end="url(#start-source-heading)"/>${pixels.map((p,i)=>`${i<reviewed?`<a href="#position-${i+1}" aria-label="Open photo at position ${i+1}">`:""}<g id="map-position-${i+1}" aria-label="Position ${i+1}: ${i<reviewed?'reviewed':'not reviewed'}"><circle cx="${p.x}" cy="${p.y}" r="${i===0?30:21}" fill="${i<reviewed?'#fff3b6':'#777b72'}" stroke="${i===0?'#fff3b6':'#221e17'}" stroke-width="${i===0?6:3}"/><text x="${p.x}" y="${p.y+8}" text-anchor="middle" fill="${i<reviewed?'#221e17':'#e9e4d6'}" font-size="24" font-weight="700">${i+1}</text></g>${i<reviewed?"</a>":""}` ).join('')}</svg><p>Estimated source-image placement. The arrow follows the first drawn map segment; it is not a calibrated ground-camera angle. ${reviewed<points.length?"Subdued markers have not been reviewed. ":""}Select a reviewed marker to open its photo.</p>`;
}
function imageDimensions(bytes) {
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.length>=24)return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  if(bytes[0]===255&&bytes[1]===216){
    let offset=2;
    while(offset+4<=bytes.length){
      if(bytes[offset++]!==255)continue;
      while(bytes[offset]===255)offset++;
      const marker=bytes[offset++];if(marker===0xd9||marker===0xda)break;if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      const length=bytes.readUInt16BE(offset);if(length<2||offset+length>bytes.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&length>=7)return {width:bytes.readUInt16BE(offset+5),height:bytes.readUInt16BE(offset+3)};
      offset+=length;
    }
  }
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP'){
    const type=bytes.subarray(12,16).toString();
    if(type==='VP8X'&&bytes.length>=30)return {width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
    if(type==='VP8L'&&bytes.length>=25&&bytes[20]===0x2f){const bits=bytes.readUInt32LE(21);return{width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};}
    if(type==='VP8 '&&bytes.length>=30&&bytes.subarray(23,26).equals(Buffer.from([0x9d,0x01,0x2a])))return{width:bytes.readUInt16LE(26)&0x3fff,height:bytes.readUInt16LE(28)&0x3fff};
  }
  throw new Error('Cannot verify original image pixel dimensions');
}
function imageSuffix(bytes) {
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return '.png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return '.jpg';
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return '.webp';
  throw new Error('Showcase assets must be actual PNG, JPEG or WebP images');
}
async function atomicWrite(out,name,bytes) {
  assert(/^[a-z0-9.-]+$/.test(name),'Output filename is not allowlisted');
  const temporary=resolve(out,`.preview-${randomUUID()}.tmp`);
  await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,resolve(out,name));
}

/** Only fixed files and hashed image names are emitted. No manifest HTML/JS is trusted. */
export async function buildPreview(manifest, assetRoot, outputDirectory, {diagnostic=false}={}) {
  const lexicalRoot=resolve(assetRoot), lexicalOutput=resolve(outputDirectory);
  assert(within(lexicalRoot,lexicalOutput),'Preview output must remain inside trusted asset root');
  const root = await realpath(assetRoot), requested=resolve(root,relative(lexicalRoot,lexicalOutput));
  assert(within(root,requested),'Preview output must remain inside trusted asset root');
  let ancestor=requested;
  while(true){try{assert(within(root,await realpath(ancestor)),'Output ancestor symlink escapes trusted root');break;}catch(error){if(error.code!=='ENOENT')throw error;ancestor=dirname(ancestor);}}
  await mkdir(requested,{recursive:true});
  const out=await realpath(requested);assert(within(root,out),'Preview output must remain inside trusted asset root');
  // Fail closed before inspecting inputs, including on a previously cleared folder.
  await atomicWrite(out,'index.html',shell('Street preview withheld','<h1>REJECTED · street preview withheld</h1><p>Exact visual evidence is not yet cleared. No candidate media is loaded.</p>'));
  // A serving layer can re-evaluate this immutable evidence against the current
  // append-only audit journal instead of trusting a stale static PASS receipt.
  await atomicWrite(out,'preview-manifest.json',JSON.stringify(manifest,null,2)+'\n');
  let gate = await evaluateGate(manifest, assetRoot);
  // Source can remain visible even when candidate/review evidence is stale.
  const sourcePath = await secureFile(root,manifest.source.path), sourceBytes=await readFile(sourcePath);
  assert(sha256(sourceBytes)===manifest.source.sha256,'Original source changed; no preview can be built');
  const sourceName=`source-${sha256(sourceBytes)}${imageSuffix(sourceBytes)}`;
  await atomicWrite(out,sourceName,sourceBytes);
  let gallery='';
  if(gate.status==='CLEARED') {
    for(const candidate of manifest.candidates) {
      const file=await secureFile(root,candidate.path), bytes=await readFile(file);
      assert(sha256(bytes)===candidate.sha256,'Candidate changed after clearance');
      const name=`position-${candidate.position}-${candidate.sha256}${imageSuffix(bytes)}`;
      await atomicWrite(out,name,bytes);
      const point=manifest.route.points[candidate.position-1];
      const mapPoint={x:Math.round(point.x*manifest.source.width),y:Math.round(point.y*manifest.source.height)};
      gallery+=`<article id="position-${candidate.position}"><h2>Position ${candidate.position}</h2><p><a href="#map-position-${candidate.position}">Show this photo’s drawn map point (${mapPoint.x}, ${mapPoint.y})</a></p><img src="${name}" alt="Independently reviewed source-image route position ${candidate.position}"></article>`;
    }
  }
  gate=await evaluateGate(manifest,assetRoot);
  const blocked=gate.status!=='CLEARED';
  const reviewedCount=manifest.candidates.length,fullCount=manifest.route.points.length,incomplete=reviewedCount<fullCount;
  const scopeNotice=`${reviewedCount} of ${fullCount} route positions ${blocked?'requested for review':'reviewed'}${incomplete?' — incomplete walk. Later positions are not cleared or shown.':'. No video or world acceptance is granted.'}`;
  const sourceView=!blocked?sourceRouteOverlay(manifest,sourceName):`<img src="${sourceName}" alt="Original painted map">`;
  let body=`<h1>${blocked?'REJECTED · street preview withheld':(incomplete?'Reviewed start of route':'Reviewed street preview')}</h1><p class="notice">${blocked?'Independent visual review has not cleared every position. Candidate images are withheld from this showcase.':'Two independent visual review scopes cleared these exact source, route and image bytes. This does not accept artwork into the world or approve a video.'}</p><p class="notice">${scopeNotice}</p><h2>Original source map</h2>${sourceView}<p>Route positions are estimated on the painting, not calibrated ground coordinates.</p>`;
  if(!blocked)body+=`<section class="grid${reviewedCount===1?' single':''}">${gallery}</section>`;
  else body+=`<h2>Visual review findings</h2><ul>${gate.failures.map(reason=>`<li>${escape(reason)}</li>`).join('')}</ul>`;
  if(blocked&&diagnostic)body+='<p><a href="diagnostic.html">Explicitly review rejected images for diagnosis</a></p>';
  await atomicWrite(out,'index.html',shell('Street preview visual review',body));
  if(blocked&&diagnostic) {
    const urls=[];
    for(const candidate of manifest.candidates) {
      const file=await secureFile(root,candidate.path),bytes=await readFile(file);
      assert(sha256(bytes)===candidate.sha256,'Rejected diagnostic candidate changed');
      imageSuffix(bytes);
      urls.push({position:candidate.position,url:relative(out,file).split(sep).map(encodeURIComponent).join('/')});
    }
    const script=`<script>const candidates=${JSON.stringify(urls).replace(/</g,'\\u003c')};document.getElementById('reveal').addEventListener('click',function(){const target=document.getElementById('candidates');for(const c of candidates){const article=document.createElement('article'),title=document.createElement('h2'),img=document.createElement('img');title.textContent='REJECTED · Position '+c.position;img.alt='Rejected diagnostic candidate at position '+c.position;img.src=c.url;article.append(title,img);target.append(article)}this.remove()},{once:true});</script>`;
    await atomicWrite(out,'diagnostic.html',shell('Rejected images · diagnostic review',`<h1>REJECTED · diagnostic review only</h1><p>These images failed independent visual review. They are not a new showcase, accepted artwork or an approved walk.</p><p><a href="index.html">Return to original map</a></p><button id="reveal" type="button">Show rejected images for diagnosis</button><section id="candidates" class="grid"></section>${script}`));
  } else {
    // Overwrite any older diagnostic page so a subsequent block never reuses a stale gallery.
    await atomicWrite(out,'diagnostic.html',shell('Diagnostic review unavailable','<h1>Diagnostic review unavailable</h1><a href="index.html">Return to map</a>'));
  }
  await atomicWrite(out,'preview-gate.json',JSON.stringify(gate,null,2)+'\n');
  return gate;
}

async function main() {
  const args=process.argv.slice(2), arg=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const manifestPath=arg('--manifest');
  assert(manifestPath,'Usage: --manifest FILE [--asset-root DIR] [--output DIR] [--diagnostic]');
  const manifest=JSON.parse(await readFile(resolve(manifestPath),'utf8'));
  const assetRoot=resolve(arg('--asset-root') ?? dirname(resolve(manifestPath)));
  if(args.includes('--register-review')) {
    process.stdout.write(JSON.stringify(await registerPreviewReview(relative(assetRoot,resolve(manifestPath)),assetRoot))+'\n');return;
  }
  const output=arg('--output');
  const gate=output?await buildPreview(manifest,assetRoot,resolve(output),{diagnostic:args.includes('--diagnostic')}):await evaluateGate(manifest,assetRoot);
  process.stdout.write(JSON.stringify({status:gate.status,binding_sha256:gate.binding_sha256,failures:gate.failures})+'\n');
  if(gate.status!=='CLEARED')process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=2;});
