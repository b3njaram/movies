import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('real MKV becomes seekable fast-start H264 AAC MP4 without modifying source', {timeout:30000},async()=>{
 try{execFileSync('ffmpeg',['-version'],{stdio:'ignore'});}catch{return;}
 const dir=mkdtempSync(join(tmpdir(),'streamhub-mp4-'));
 const old=process.env.DB_PATH;process.env.DB_PATH=join(dir,'db.sqlite');
 try{
  const {prepareCompatible,compatibleFile,removeCompatible}=await import('../saved-mp4.js');
  const source=join(dir,'source.mkv');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=size=160x120:rate=24','-f','lavfi','-i','sine=frequency=440','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','ac3',source],{stdio:'pipe'});
  const original=readFileSync(source);
  let state=prepareCompatible(1,source);
  for(let i=0;i<100&&state.status==='preparing';i++){await new Promise(r=>setTimeout(r,100));state=prepareCompatible(1,source);}
  assert.equal(state.status,'ready',state.error);
  const file=compatibleFile(1,source),bytes=readFileSync(file);
  assert.ok(bytes.indexOf(Buffer.from('moov'))<bytes.indexOf(Buffer.from('mdat')));
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file]));
  assert.equal(probe.streams[0].codec_name,'h264');assert.equal(probe.streams[1].codec_name,'aac');
  assert.deepEqual(readFileSync(source),original);
  removeCompatible(1);assert.equal(compatibleFile(1,source),null);
 }finally{if(old===undefined)delete process.env.DB_PATH;else process.env.DB_PATH=old;rmSync(dir,{recursive:true,force:true});}
});
