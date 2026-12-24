import { readFile, realpath, mkdir, writeFile, open, unlink, readdir, chmod } from 'node:fs/promises';
import { resolve, relative, dirname, sep, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { evaluateGate as evaluateStillGate, secureFile, sha256, canonical, REVIEW_INDEX } from './image-led-preview-gate.mjs';

const run = promisify(execFile), HASH = /^[a-f0-9]{64}$/;
const SCOPES = ['source_identity', 'route_context'];
const FILM = 'atlas-phone-walk-manifest-v1';
const PILOTS = [{id:'forward-p1-p2',positions:[1,2]}, {id:'left-p3-p4',positions:[3,4]}];
export const VIDEO_REVIEW_INDEX = 'image-led-video-review-index.jsonl';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const decodedCache = new Map();
const within = (root,path) => { const part=relative(root,path);return part===''||(!part.startsWith(`..${sep}`)&&part!=='..'&&!part.startsWith(sep)); };
const reviewContext=binding=>sha256(canonical({source:{sha256:binding.source.sha256,width:binding.source.width,height:binding.source.height},
  references:binding.references.map(r=>({id:r.id,label:r.label,sha256:r.sha256,source_rectangle:r.source_rectangle})),points:binding.route.points}));

async function readPin(root,pin,{maxBytes=64*1024*1024}={}) {
  assert(pin&&HASH.test(pin.sha256)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&pin.bytes<=maxBytes,'Invalid bounded exact file pin');
  const path=await secureFile(root,pin.path),bytes=await readFile(path);
  assert(bytes.length===pin.bytes&&sha256(bytes)===pin.sha256,`Pinned bytes changed: ${pin.path}`);
  return {path,bytes};
}
const numeric = (value,name) => { const n=Number(value);assert(Number.isFinite(n),`Invalid ${name}`);return n; };
export function videoProbeSummary(probe,seconds=5) {
  assert(probe&&Array.isArray(probe.streams),'Missing ffprobe streams');
  const videos=probe.streams.filter(s=>s.codec_type==='video'),audio=probe.streams.filter(s=>s.codec_type==='audio');
  assert(videos.length===1,'Expected one actual video stream');
  const video=videos[0],duration=numeric(video.duration??probe.format?.duration,'video duration');
  // The model returns a film in blocks of 17 frames. It can be up to one block longer than the request.
  if(seconds!==5)assert(duration>=seconds-.05&&duration<=seconds+.71,'Check the length of the film.');
  else assert(duration>=4&&duration<=6,'Five-second diagnostic output duration is outside 4–6 seconds');
  assert(Number.isInteger(video.width)&&Number.isInteger(video.height)&&video.width>=32&&video.height>=32&&video.width<=4096&&video.height<=4096,'Invalid actual video dimensions');
  assert(video.width*video.height<=16_777_216,'Video exceeds bounded pixel count');
  const rotation=video.tags?.rotate??video.side_data_list?.find(s=>s.rotation!==undefined)?.rotation??0;
  assert(Number(rotation)===0,'Rotated footage is not supported');
  assert(String(probe.format?.format_name??'').split(',').some(f=>['mov','mp4'].includes(f)),'Expected genuine MP4 footage');
  return {duration_seconds:duration,width:video.width,height:video.height,video_codec:video.codec_name,
    avg_frame_rate:video.avg_frame_rate,time_base:video.time_base,start_time:numeric(video.start_time??0,'video start time'),
    audio_streams:audio.map(s=>({codec_name:s.codec_name,sample_rate:s.sample_rate,channels:s.channels})),
    format_duration_seconds:numeric(probe.format?.duration,'format duration'),format_size:numeric(probe.format?.size,'format size')};
}
async function actualProbe(path) {
  const {stdout}=await run('ffprobe',['-v','error','-show_format','-show_streams','-of','json',path],{maxBuffer:2*1024*1024,timeout:30000});
  return JSON.parse(stdout);
}
async function actualTimeline(path) {
  const {stdout}=await run('ffprobe',['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time','-of','json',path],{maxBuffer:4*1024*1024,timeout:30000});
  const rows=JSON.parse(stdout).frames;
  assert(Array.isArray(rows)&&rows.length>=9&&rows.length<=900,'Expected 9–900 complete decoded frames');
  return rows.map((frame,index)=>({index,time_seconds:numeric(frame.best_effort_timestamp_time,'decoded frame timestamp')}));
}
async function rgbaPixels(bytes,width,height) {
  const meta=await sharp(bytes,{limitInputPixels:16_777_216}).metadata();
  assert(meta.format==='png'&&meta.width===width&&meta.height===height&&(!meta.pages||meta.pages===1)&&(!meta.orientation||meta.orientation===1),'Decoded frame must be an upright native-size PNG');
  const pixels=await sharp(bytes).ensureAlpha().raw().toBuffer();
  for(let i=3;i<pixels.length;i+=4)assert(pixels[i]===255,'Decoded video frame is not opaque');
  return pixels;
}
export async function createContactSheet(frameBytes,{tile_width,tile_height,columns,width,height}) {
  assert(Number.isInteger(columns)&&columns>=1&&columns<=6&&Number.isInteger(tile_width)&&tile_width>=32&&tile_width<=512,'Invalid contact-sheet layout');
  assert(tile_height===Math.round(height*tile_width/width)&&tile_width<=width,'Contact tiles must uniformly scale the full original frame');
  const rows=Math.ceil(frameBytes.length/columns);
  assert(frameBytes.length>0&&frameBytes.length<=30,'Contact sheet needs 1–30 chronological frames');
  const tiles=await Promise.all(frameBytes.map(async(bytes,i)=>({input:await sharp(bytes).resize({width:tile_width,height:tile_height,fit:'fill',kernel:'lanczos3'}).png().toBuffer(),left:(i%columns)*tile_width,top:Math.floor(i/columns)*tile_height})));
  return sharp({create:{width:columns*tile_width,height:rows*tile_height,channels:4,background:{r:24,g:27,b:22,alpha:1}}}).composite(tiles).png().toBuffer();
}

async function verifyDecodedEvidence(clip,root,raw,savedProbe,decodedProof,seconds=5) {
  const sequence=clip.decoded_sequence;
  assert(sequence&&Array.isArray(sequence.frames)&&sequence.frames.length>=9&&sequence.frames.length<=900,'A complete decoded frame sequence is required');
  const probe=videoProbeSummary(savedProbe,seconds);
  assert(probe.duration_seconds===clip.duration_seconds&&probe.width===clip.width&&probe.height===clip.height,'Declared actual video metadata differs from ffprobe');
  assert(probe.format_size===raw.bytes.length,'ffprobe video size differs from exact raw MP4');
  const frames=[];let totalFrameBytes=0;
  for(const [i,frame] of sequence.frames.entries()) {
    assert(frame.index===i&&Number.isFinite(frame.time_seconds)&&frame.time_seconds>=0,'Decoded frames must be complete and chronological');
    if(i)assert(frame.time_seconds>sequence.frames[i-1].time_seconds,'Decoded timestamps must increase');
    const image=await readPin(root,frame.image,{maxBytes:16*1024*1024});
    totalFrameBytes+=image.bytes.length;assert(totalFrameBytes<=512*1024*1024,'Decoded frame evidence exceeds 512 MiB per clip');
    frames.push({frame,path:image.path});
  }
  assert(Array.isArray(clip.samples)&&clip.samples.length>=9&&clip.samples.length<=33,'At least nine native temporal samples are required');
  for(const [i,sample] of clip.samples.entries()) {
    assert(sample.index===i&&Number.isInteger(sample.frame_index)&&sample.frame_index>=0&&sample.frame_index<frames.length,'Invalid native sample index');
    const frame=frames[sample.frame_index].frame;
    assert(sample.time_seconds===frame.time_seconds&&canonical(sample.image)===canonical(frame.image),'Native sample is not the exact decoded frame at its timestamp');
    if(i)assert(sample.frame_index>clip.samples[i-1].frame_index,'Native samples must progress through footage');
  }
  assert(clip.samples[0].time_seconds<=.1&&clip.duration_seconds-clip.samples.at(-1).time_seconds<=.15,'Native samples must include the beginning and last decoded footage');
  assert(clip.samples.every((s,i)=>!i||s.time_seconds-clip.samples[i-1].time_seconds<=clip.duration_seconds/8+.12),'Native samples leave a temporal gap');
  const sheets=sequence.contact_sheets;
  assert(Array.isArray(sheets)&&sheets.length>0&&sheets.length<=900,'Complete chronological contact sheets are required');
  const covered=[];
  for(const [i,sheet] of sheets.entries()) {
    assert(sheet.index===i&&Array.isArray(sheet.frame_indices)&&sheet.frame_indices.length>0,'Invalid contact sheet inventory');
    for(const index of sheet.frame_indices){assert(index===covered.length,'Contact sheets must cover every frame once in chronological order');covered.push(index);}
    await readPin(root,sheet.image,{maxBytes:16*1024*1024});
  }
  assert(covered.length===frames.length,'Contact sheets omit decoded video frames');
  const savedHashes=(await readPin(root,sequence.frame_md5,{maxBytes:4*1024*1024})).bytes;
  // Every call above reopens and hashes the complete exact evidence. Only an
  // expensive decode of bytes already verified in this process may be cached.
  const cacheKey=sha256(canonical({raw:clip.raw,probe:clip.probe,sequence,samples:clip.samples,width:clip.width,height:clip.height,duration:clip.duration_seconds}));
  if(decodedCache.has(cacheKey))return;
  const actual=decodedProof?.probe??await actualProbe(raw.path);
  assert(canonical(videoProbeSummary(actual,seconds))===canonical(probe),'Saved ffprobe metadata does not describe the actual MP4');
  const timeline=decodedProof?.timeline??await actualTimeline(raw.path);
  assert(timeline.length===frames.length,'Declared complete sequence frame count differs from actual MP4');
  const {stdout}=decodedProof??await run('ffmpeg',['-v','error','-i',raw.path,'-map','0:v:0','-pix_fmt','rgba','-fps_mode','passthrough','-f','framemd5','-'],{maxBuffer:4*1024*1024,timeout:60000});
  assert(savedHashes.toString()===stdout,'Frame hash receipt differs from actual decoded footage');
  const hashes=stdout.split('\n').filter(line=>line.trim()&&!line.startsWith('#')).map(line=>line.split(',').at(-1).trim());
  assert(hashes.length===frames.length,'Decoded pixel inventory differs from actual footage');
  for(const [i,item] of frames.entries()) {
    assert(Math.abs(timeline[i].time_seconds-item.frame.time_seconds)<.00001,'Decoded sample timestamp differs from actual footage');
    const pixels=await rgbaPixels(await readFile(item.path),clip.width,clip.height);
    assert(createHash('md5').update(pixels).digest('hex')===hashes[i],`Temporal frame ${i} is not actual unscaled video pixels`);
  }
  for(const sheet of sheets) {
    const expected=await createContactSheet(await Promise.all(sheet.frame_indices.map(i=>readFile(frames[i].path))),{...sheet,width:clip.width,height:clip.height});
    const actualSheet=(await readPin(root,sheet.image)).bytes;
    assert(sha256(await sharp(actualSheet).ensureAlpha().raw().toBuffer())===sha256(await sharp(expected).ensureAlpha().raw().toBuffer()),'Contact sheet pixels are not the complete decoded sequence');
    const expectedMeta=await sharp(expected).metadata(),actualMeta=await sharp(actualSheet).metadata();
    assert(actualMeta.format==='png'&&actualMeta.width===expectedMeta.width&&actualMeta.height===expectedMeta.height,'Contact sheet canvas changed');
  }
  decodedCache.set(cacheKey,true);if(decodedCache.size>16)decodedCache.delete(decodedCache.keys().next().value);
}

/** One owned ffmpeg decode emits native PNGs and real pixel hashes together. */
export async function extractClipEvidence(input,assetRoot,outputDirectory) {
  const lexicalRoot=resolve(assetRoot),lexicalOut=resolve(outputDirectory);
  assert(within(lexicalRoot,lexicalOut),'Extraction output escapes asset root');
  const root=await realpath(assetRoot),out=resolve(root,relative(lexicalRoot,lexicalOut));
  assert(within(root,out)&&within(root,await realpath(dirname(out))),'Extraction output escapes asset root');
  await mkdir(out,{mode:0o700});const frameDirectory=resolve(out,'frames');await mkdir(frameDirectory,{mode:0o700});
  const seconds=input.seconds??5,raw=await readPin(root,input.raw),probe=await actualProbe(raw.path),summary=videoProbeSummary(probe,seconds),timeline=await actualTimeline(raw.path);
  const output=await run('ffmpeg',['-n','-v','error','-i',raw.path,
    '-map','0:v:0','-pix_fmt','rgba','-fps_mode','passthrough','-c:v','png','-threads','1',resolve(frameDirectory,'frame-%05d.png'),
    '-map','0:v:0','-pix_fmt','rgba','-fps_mode','passthrough','-f','framemd5','pipe:1'],{maxBuffer:4*1024*1024,timeout:120000});
  const persist=async(name,data)=>{const path=resolve(out,name);await writeFile(path,data,{flag:'wx',mode:0o600});const bytes=await readFile(path);return{path:relative(root,path).split(sep).join('/'),sha256:sha256(bytes),bytes:bytes.length}};
  const probePin=await persist('ffprobe.json',JSON.stringify(probe,null,2)+'\n'),frame_md5=await persist('decoded-frame-md5.txt',output.stdout);
  const names=(await readdir(frameDirectory)).sort();assert(names.length===timeline.length,'Native PNG extraction omitted frames');const frames=[];
  for(const [i,name] of names.entries()) {
    assert(name===`frame-${String(i+1).padStart(5,'0')}.png`,'Unexpected decoded frame inventory');
    const path=resolve(frameDirectory,name);await chmod(path,0o600);const bytes=await readFile(path);
    frames.push({...timeline[i],image:{path:relative(root,path).split(sep).join('/'),sha256:sha256(bytes),bytes:bytes.length}});
  }
  const contact_sheets=[],tile_width=Math.min(320,summary.width),tile_height=Math.round(summary.height*tile_width/summary.width),columns=4;
  for(let offset=0;offset<frames.length;offset+=20) {
    const selected=frames.slice(offset,offset+20),bytes=await createContactSheet(await Promise.all(selected.map(f=>readFile(resolve(root,f.image.path)))),{...summary,width:summary.width,height:summary.height,tile_width,tile_height,columns});
    const index=contact_sheets.length,image=await persist(`contact-sheet-${String(index+1).padStart(3,'0')}.png`,bytes);
    contact_sheets.push({index,image,frame_indices:selected.map(f=>f.index),tile_width,tile_height,columns});
  }
  const selected=[...new Set(Array.from({length:9},(_,i)=>Math.round(i*(frames.length-1)/8)))];assert(selected.length===9,'Need nine distinct native temporal samples');
  // A film also needs one sample for each stop. Its stops are 3 seconds apart.
  const legs=input.seconds?seconds/3:1;
  for(let i=1;i<legs;i++) {
    const index=Math.round(i*(frames.length-1)/legs);
    if(!selected.includes(index))selected.push(index);
  }
  selected.sort((a,b)=>a-b);
  const samples=selected.map((frame_index,index)=>({index,frame_index,time_seconds:frames[frame_index].time_seconds,image:frames[frame_index].image}));
  const clip={...input,probe:probePin,duration_seconds:summary.duration_seconds,width:summary.width,height:summary.height,decoded_sequence:{frame_md5,frames,contact_sheets},samples};
  await verifyDecodedEvidence(clip,root,raw,probe,{...output,probe,timeline},seconds);return clip;
}

/** Actual immutable still, source, route, endpoint and complete footage binding. */
export async function deriveVideoBinding(manifest,assetRoot) {
  if(manifest?.kind===FILM) {
    const {filmBinding}=await import('./film/folder.mjs');
    return filmBinding(manifest,assetRoot,{readPin,verifyDecodedEvidence});
  }
  assert(manifest?.kind==='image-led-video-preview-manifest-v1','Unsupported video preview manifest');
  const stillBytes=(await readPin(assetRoot,manifest.still_manifest)).bytes,still=JSON.parse(stillBytes);
  const stillGate=await evaluateStillGate(still,assetRoot);
  assert(stillGate.status==='CLEARED','Current six-image source/route gate is not CLEARED');
  assert(still.candidates.length===6&&still.route.points.length===6&&still.references.length===4,'This diagnostic requires the complete six-position/four-reference still foundation');
  assert(manifest.still_review_index.path===REVIEW_INDEX,'Canonical current still review journal is required');
  const journal=await readPin(assetRoot,manifest.still_review_index,{maxBytes:16*1024*1024});
  assert(sha256(journal.bytes)===stillGate.review_index_sha256,'Pinned still journal differs from current gate');
  assert(Array.isArray(manifest.clips)&&manifest.clips.length===2,'Exactly two separate diagnostic clips are required');
  const clips=[];
  for(const [i,clip] of manifest.clips.entries()) {
    assert(clip.id===PILOTS[i].id&&canonical(clip.positions)===canonical(PILOTS[i].positions),'Diagnostic clip order or endpoints differ');
    assert(clip.model==='minimax/h3-max/image-to-video'&&typeof clip.provider_request_id==='string'&&/^[A-Za-z0-9_-]{8,160}$/.test(clip.provider_request_id),'Exact H3 model and acknowledged provider request are required');
    const packageBytes=(await readPin(assetRoot,clip.package_manifest)).bytes,pack=JSON.parse(packageBytes);
    assert(pack.kind==='private-reviewed-video-pilot-package-v1'&&pack.pilot_id===clip.id&&canonical(pack.positions)===canonical(clip.positions),'Wrong reviewed input package');
    const outputReceipt=JSON.parse((await readPin(assetRoot,clip.provider_receipt,{maxBytes:2*1024*1024})).bytes);
    assert(outputReceipt.request_id===clip.provider_request_id&&(outputReceipt.sha256??outputReceipt.raw_sha256)===clip.raw.sha256,'Provider output receipt differs from acknowledged raw video');
    if(outputReceipt.source_sha256!==undefined)assert(outputReceipt.source_sha256===still.source.sha256,'Provider receipt belongs to another original source');
    if(outputReceipt.positions!==undefined)assert(canonical(outputReceipt.positions)===canonical(clip.positions),'Provider output receipt uses different endpoints');
    if(clip.provider_acknowledgment) {
      const ack=JSON.parse((await readPin(assetRoot,clip.provider_acknowledgment,{maxBytes:2*1024*1024})).bytes);
      assert(ack.request_id===clip.provider_request_id&&ack.model===clip.model&&ack.profile==='image-led-v1','Provider acknowledgment model/request differs');
    }
    if(clip.submitted_request) {
      const submitted=(await readPin(assetRoot,clip.submitted_request,{maxBytes:32*1024*1024})).bytes,body=JSON.parse(submitted);
      assert(body.model===clip.model&&body.profile==='image-led-v1'&&body.source_sha256===still.source.sha256,'Submitted video source/profile differs');
      assert(body.parameters?.duration===5&&body.parameters?.resolution==='768P'&&body.parameters?.prompt_version==='image-led-walk-video-v2','Submitted fixed video parameters differ');
      assert(canonical(body.route?.points)===canonical(still.route.points)&&body.route?.checkpoint_index===clip.positions[0]-1&&body.route?.map_sha256===still.source.sha256,'Submitted route or segment differs');
      for(const key of ['start','end']) {
        const input=body[key];assert(input?.sha256===clip[key].sha256&&input.bytes===clip[key].bytes,'Submitted endpoint receipt differs');
        assert(/^data:image\/(png|jpeg);base64,/.test(input.url),'Submitted endpoints must retain exact private image bytes');
        const pixels=Buffer.from(input.url.slice(input.url.indexOf(',')+1),'base64');assert(sha256(pixels)===clip[key].sha256&&pixels.length===clip[key].bytes,'Submitted endpoint bytes differ');
      }
      if(outputReceipt.body_sha256!==undefined)assert(outputReceipt.body_sha256===sha256(submitted),'Output receipt refers to another submission body');
    }
    if(clip.quote) {
      const quoteBytes=(await readPin(assetRoot,clip.quote,{maxBytes:2*1024*1024})).bytes,quote=JSON.parse(quoteBytes);
      assert(quote.pilot_id===clip.id&&quote.package_sha256===clip.package_manifest.sha256,'Actual diagnostic quote refers to another input package');
      if(clip.submitted_request)assert(quote.body_sha256===clip.submitted_request.sha256,'Diagnostic quote input hash differs');
      if(outputReceipt.quote_sha256!==undefined)assert(outputReceipt.quote_sha256===sha256(quoteBytes),'Output quote receipt differs');
    }
    if(clip.adoption_receipt)await readPin(assetRoot,clip.adoption_receipt,{maxBytes:2*1024*1024});
    for(const [key,position] of [['start',clip.positions[0]],['end',clip.positions[1]]]) {
      const candidate=still.candidates[position-1];
      assert(clip[key].sha256===candidate.sha256&&clip[key].bytes===candidate.bytes,'Video endpoints differ from the exact reviewed six images');
      assert(pack[`endpoint_${key}`].sha256===candidate.sha256&&pack[`endpoint_${key}`].bytes===candidate.bytes,'Input package endpoint differs from reviewed image');
      await readPin(assetRoot,clip[key],{maxBytes:4*1024*1024});
    }
    const raw=await readPin(assetRoot,clip.raw,{maxBytes:64*1024*1024});
    assert(basename(clip.raw.path).endsWith('.mp4'),'Raw footage must retain its original MP4 bytes');
    const probe=JSON.parse((await readPin(assetRoot,clip.probe,{maxBytes:2*1024*1024})).bytes);
    await verifyDecodedEvidence(clip,assetRoot,raw,probe);
    clips.push(clip);
  }
  assert(clips[0].raw.sha256!==clips[1].raw.sha256,'Two separate diagnostics cannot reuse one video');
  const binding={kind:'image-led-video-preview-binding-v1',still_manifest:manifest.still_manifest,still_review_index:manifest.still_review_index,
    still_binding_sha256:stillGate.binding_sha256,source:still.source,references:still.references,route:still.route,candidates:still.candidates,clips};
  return {binding,binding_sha256:sha256(canonical(binding)),stillGate};
}

async function inspectReport(root,registered,derived) {
  assert(registered&&typeof registered.judge_id==='string'&&registered.judge_id.trim()&&SCOPES.includes(registered.scope),'Judge registry author/scope is invalid');
  const report=JSON.parse((await readPin(root,registered,{maxBytes:1024*1024})).bytes),film=derived.binding.kind==='atlas-phone-walk-binding-v1';
  assert(report.kind==='image-led-video-preview-judge-v1'&&report.judge_id===registered.judge_id&&report.scope===registered.scope,'Video judge author/scope differs from exact registry');
  assert(report.binding_sha256===derived.binding_sha256,'Judge inspected another source, route, endpoints, video or sample set');
  assert(Array.isArray(report.clips)&&report.clips.length===derived.binding.clips.length,'Video judge must review every complete clip');
  for(const [i,clip] of derived.binding.clips.entries()) {
    const entry=report.clips[i];
    assert(entry?.id===clip.id&&entry.video_sha256===clip.raw.sha256&&entry.start_sha256===clip.start.sha256&&entry.end_sha256===clip.end.sha256,'Video judge endpoint or footage hash differs');
    assert(['PASS','FAIL','UNMEASURED'].includes(entry.verdict)&&['PASS','FAIL','UNMEASURED'].includes(entry.temporal_verdict),'Unknown video or temporal verdict');
    assert(typeof entry.evidence==='string'&&entry.evidence.trim().length>=24&&typeof entry.temporal_evidence==='string'&&entry.temporal_evidence.trim().length>=24,'Concrete intermediate identity/route and motion evidence is required');
    const inspection=entry.inspection;
    assert(inspection&&['native-playback','complete-decoded-frame-sequence'].includes(inspection.method),'Actual full-footage inspection method must be stated truthfully');
    assert(inspection.frame_count===clip.decoded_sequence.frames.length&&inspection.adjacent_progression_checked===true,'Full chronological footage and adjacent progression must be inspected');
    assert(canonical(inspection.native_samples)===canonical(clip.samples.map(s=>({index:s.index,time_seconds:s.time_seconds,image_sha256:s.image.sha256}))),'Judge did not inspect the exact native temporal sample set');
    assert(canonical(inspection.contact_sheet_sha256s)===canonical(clip.decoded_sequence.contact_sheets.map(s=>s.image.sha256)),'Judge complete sequence evidence differs');
    if(film) {
      assert(inspection.joins_checked===true&&entry.playback_sha256===clip.playback.sha256,'Check the exact playback and the first frame.');
      assert(canonical(entry.checkpoint_sha256s)===canonical(clip.checkpoints.map(c=>c.sha256)),'Check all stops of the film.');
    }
  }
  return report;
}
async function readVideoIndex(root) {
  const file=resolve(await realpath(root),VIDEO_REVIEW_INDEX),bytes=await readFile(file);
  assert(bytes.length<=16*1024*1024&&(!bytes.length||bytes.at(-1)===10),'Video review journal is truncated or too large');
  const entries=bytes.toString().split('\n').filter(Boolean).map(line=>JSON.parse(line));let head=null;
  for(const [i,entry] of entries.entries()) {
    const {entry_sha256,...data}=entry;
    assert(entry.kind==='image-led-video-review-index-entry-v1'&&entry.sequence===i+1&&entry.previous_sha256===head&&sha256(canonical(data))===entry_sha256,'Video review journal chain changed');
    const manifest=JSON.parse((await readPin(root,entry.manifest,{maxBytes:4*1024*1024})).bytes);
    assert(canonical(manifest.reports)===canonical(entry.reports),'Frozen indexed video reports changed');
    assert(entry.binding_sha256===manifest.binding_sha256&&entry.manifest_canonical_sha256===sha256(canonical(manifest)),'Frozen indexed video manifest differs from exact registration');
    for(const report of entry.reports)await readPin(root,report,{maxBytes:1024*1024});
    head=entry_sha256;
  }
  return {file,entries,sha256:sha256(bytes),head};
}
/** Check the form and the hashes of both reports. This does not change the journal. */
export async function inspectVideoReports(manifest,root) {
  const derived=await deriveVideoBinding(manifest,root);
  assert(derived.binding_sha256===manifest.binding_sha256,'Video manifest binding is stale');
  assert(Array.isArray(manifest.reports)&&manifest.reports.length===2,'Register exactly two real video reports');
  const authors=new Set(),reports=[];
  for(const registered of manifest.reports){
    assert(!authors.has(registered.judge_id),'Independent video judges require distinct authors');authors.add(registered.judge_id);
    reports.push(await inspectReport(root,registered,derived).catch(error=>{throw new Error(`${registered.path}: ${error.message}`);}));
  }
  assert(SCOPES.every(scope=>reports.some(r=>r.scope===scope)),'Both independent video scopes are required');
  return derived;
}

export async function registerVideoReview(manifestPath,assetRoot) {
  const root=await realpath(assetRoot),path=await secureFile(root,manifestPath),bytes=await readFile(path),manifest=JSON.parse(bytes);
  const derived=await inspectVideoReports(manifest,root);
  const lockPath=resolve(root,`${VIDEO_REVIEW_INDEX}.lock`),lock=await open(lockPath,'wx',0o600);
  try {
    try{await writeFile(resolve(root,VIDEO_REVIEW_INDEX),'',{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
    const index=await readVideoIndex(root),manifestPin={path:manifestPath,sha256:sha256(bytes),bytes:bytes.length};
    if(index.entries.some(e=>canonical(e.manifest)===canonical(manifestPin)))return {registered:false,review_index_sha256:index.sha256};
    const data={kind:'image-led-video-review-index-entry-v1',sequence:index.entries.length+1,previous_sha256:index.head,
      binding_sha256:derived.binding_sha256,manifest_canonical_sha256:sha256(canonical(manifest)),context_sha256:reviewContext(derived.binding),manifest:manifestPin,reports:manifest.reports};
    const entry={...data,entry_sha256:sha256(canonical(data))},stream=await open(index.file,'a');
    try{await stream.writeFile(JSON.stringify(entry)+'\n');await stream.sync();}finally{await stream.close();}
    return {registered:true,review_index_sha256:(await readVideoIndex(root)).sha256};
  } finally {await lock.close();await unlink(lockPath);}
}

export async function evaluateVideoGate(manifest,assetRoot) {
  const failures=[],reports=[];let derived,index;
  try {derived=await deriveVideoBinding(manifest,assetRoot);assert(manifest.binding_sha256===derived.binding_sha256,'Video binding is missing or stale');}catch(error){failures.push(error.message);}
  try {
    index=await readVideoIndex(assetRoot);
    assert(derived,'Current video binding unavailable');
    const context=reviewContext(derived.binding);
    assert(index.entries.some(entry=>entry.binding_sha256===derived.binding_sha256&&entry.manifest_canonical_sha256===sha256(canonical(manifest))&&canonical(entry.reports)===canonical(manifest.reports)),'Current exact video manifest, authors and report bytes are not canonically registered');
    for(const event of index.entries.filter(e=>e.context_sha256===context)) {
      for(const registered of event.reports) {
        const report=JSON.parse((await readPin(assetRoot,registered)).bytes);
        for(const previous of report.clips??[])if(derived.binding.clips.some(c=>c.raw.sha256===previous.video_sha256)&&(previous.verdict!=='PASS'||previous.temporal_verdict!=='PASS'))failures.push(`Current video journal blocks ${registered.scope} ${previous.verdict}/${previous.temporal_verdict}: ${previous.id}`);
      }
    }
  }catch(error){failures.push(`Current video review index unavailable or invalid: ${error.message}`);}
  const authors=new Set();
  if(!Array.isArray(manifest?.reports)||manifest.reports.length!==2)failures.push('Exactly two independent full-footage judge reports are required');
  for(const registered of Array.isArray(manifest?.reports)?manifest.reports:[])try {
    assert(!authors.has(registered.judge_id),'Video judges must have distinct real author IDs');authors.add(registered.judge_id);
    assert(derived,'Footage binding unavailable');const report=await inspectReport(assetRoot,registered,derived);
    for(const clip of report.clips)assert(clip.verdict==='PASS'&&clip.temporal_verdict==='PASS',`${report.scope} ${clip.verdict}/${clip.temporal_verdict} at ${clip.id}: ${clip.evidence} ${clip.temporal_evidence}`);
    reports.push(registered);
  }catch(error){failures.push(error.message);}
  if(manifest?.kind===FILM)try{const {checkStops}=await import('./film/folder.mjs');await checkStops(assetRoot);}catch(error){failures.push(error.message);}
  for(const scope of SCOPES)if(!reports.some(r=>r.scope===scope))failures.push(`No complete passing ${scope} video report`);
  return {kind:'image-led-video-preview-gate-v1',status:failures.length?'REJECTED':'CLEARED',binding_sha256:derived?.binding_sha256??null,video_review_index_sha256:index?.sha256??null,
    still_review_index_sha256:derived?.stillGate.review_index_sha256??null,reports,failures,owner_review_changed:false,spend_changed:false,grants_owner_or_temporal_acceptance:false};
}

/** Serving must call this before GET/HEAD/range reads, including diagnostic URLs. */
export async function authorizeVideoViewerFile({manifest,assetRoot,filename,bytes,viewerReceipt}) {
  const gate=await evaluateVideoGate(manifest,assetRoot);
  if(gate.status!=='CLEARED')return {allowed:false,gate};
  if(manifest.kind===FILM) {
    const [{playback}]=manifest.clips;
    const allowed=viewerReceipt?.kind==='cleared-phone-route-v1'&&viewerReceipt.binding_sha256===gate.binding_sha256&&
      filename==='crossing.mp4'&&bytes.length===playback.bytes&&sha256(bytes)===playback.sha256;
    return {allowed,gate};
  }
  assert(viewerReceipt?.kind==='cleared-two-diagnostic-video-viewer-v1'&&viewerReceipt.binding_sha256===gate.binding_sha256,'Viewer receipt differs from current exact video gate');
  const expected=viewerReceipt.files?.find(file=>file.name===filename);
  return {allowed:!!expected&&HASH.test(expected.sha256)&&expected.bytes===bytes.length&&sha256(bytes)===expected.sha256,gate};
}

async function main() {
  const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  assert(arg('--manifest')&&arg('--asset-root'),'Usage: --manifest FILE --asset-root DIR [--register-review]');
  const root=resolve(arg('--asset-root')),path=resolve(arg('--manifest')),manifest=JSON.parse(await readFile(path,'utf8'));
  const result=args.includes('--register-review')?await registerVideoReview(relative(root,path),root):await evaluateVideoGate(manifest,root);
  process.stdout.write(JSON.stringify(result)+'\n');if(result.status==='REJECTED')process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=2;});
