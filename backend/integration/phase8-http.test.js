import test from 'node:test';import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';import net from 'node:net';
const backend=dirname(dirname(fileURLToPath(import.meta.url)));
async function port(){return new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});}
test('signed casting Range, push ownership, and auth guard', {timeout:45000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sh-phase8-'));const dbPath=join(dir,'app','streamhub.db');mkdirSync(dirname(dbPath),{recursive:true});
 const n=await port(),base=`http://127.0.0.1:${n}`;
 const env={...process.env,PORT:String(n),DB_PATH:dbPath,JWT_SECRET:'testing-phase8-static-long-secret-123456',TMDB_API_KEY:'',PROWLARR_URL:'http://127.0.0.1:1',TORRSERVER_URL:'http://127.0.0.1:1'};
 let server;
 try {
  for(const name of ['alice','bob'])execFileSync('node',['create-user.js',name,'password-long-enough'],{cwd:backend,env,timeout:15000});
  const media=join(dir,'app','media');mkdirSync(media);writeFileSync(join(media,'Movie.2024.mp4'),Buffer.alloc(4096,42));
  const library=join(dir,'app','library');mkdirSync(library);
  const jobId=Number(execFileSync('node',['--input-type=module','-e',`
    import {db,ensureDefaultProfile,getUserByUsername} from './db.js';
    import {insertDownload,updateDownload} from './advanced-db.js';
    const u=getUserByUsername('alice');ensureDefaultProfile(u);
    const p=db.prepare('SELECT id FROM profiles WHERE user_id=? LIMIT 1').get(u.id);
    const input={userId:u.id,profileId:p.id,hash:'a'.repeat(40),index:1,fileName:'movie.mp4',title:'Shared movie',contentKey:'movie:123',mediaType:'movie',tmdbId:123,season:null,episode:null,totalBytes:4096};
    const first=insertDownload(input),second=insertDownload({...input,hash:'b'.repeat(40)});
    if(!second.duplicate||first.job.id!==second.job.id)throw Error('Duplicate download created');
    updateDownload(first.job.id,{status:'ready',downloaded_bytes:4096});
    console.log(first.job.id);
  `],{cwd:backend,env,encoding:'utf8'}).trim().split('\n').at(-1));
  writeFileSync(join(library,`${jobId}.mp4`),Buffer.alloc(4096,42));
  server=spawn('node',['server.js'],{cwd:backend,env,stdio:'ignore'});
  for(let i=0;i<90;i++){if(server.exitCode!==null)throw new Error('Backend quit');try{if((await fetch(base+'/api/auth/me')).status===401)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  async function account(name){
   let cookie=[];
   async function raw(path,method='GET',body=null,pid=null,extra={}){
    const headers={...extra};if(body!==null)headers['Content-Type']='application/json';if(pid!==null)headers['X-Profile-Id']=String(pid);
    if(cookie.length)headers.Cookie=cookie.join('; ');
    const res=await fetch(base+path,{method,headers,body:body===null?undefined:JSON.stringify(body)});
    for(const value of res.headers.getSetCookie?.()||[]){const entry=value.split(';')[0],key=entry.split('=')[0];cookie=cookie.filter(x=>!x.startsWith(key+'='));cookie.push(entry);}
    return res;
   }
   async function json(path,method='GET',body=null,pid=null){const r=await raw(path,method,body,pid);return {status:r.status,data:await r.json()};}
   assert.equal((await json('/api/auth/login','POST',{username:name,password:'password-long-enough'})).status,200);
   const p=(await json('/api/profiles')).data.profiles[0].id;
   assert.equal((await json(`/api/profiles/${p}/activate`,'POST',{})).status,200);
   return {raw,json,p};
  }
  assert.equal((await fetch(base+'/api/push/public-key')).status,401);
  assert.equal((await fetch(base+'/api/cast/media/media/1?token=bogus')).status,403);
  const alice=await account('alice'),bob=await account('bob');
  // The later rewind wins, even if an earlier playback POST arrives last.
  const progress={contentKey:'movie:987',mediaType:'movie',tmdbId:987,title:'Progress fixture',durationSeconds:7200,progressClient:'fixture-session-123'};
  const write=async(positionSeconds,progressSequence)=>alice.json('/api/progress','POST',{...progress,positionSeconds,progressSequence},alice.p);
  assert.equal((await write(1800,1)).data.saved,true);
  assert.equal((await write(0,2)).data.saved,true);
  assert.equal((await write(1800,1)).data.saved,false);
  const progressPath='/api/progress/get?contentKey=movie%3A987';
  const rewind=await alice.raw(progressPath,'GET',null,alice.p);
  assert.equal(rewind.headers.get('cache-control'),'no-store');
  assert.equal((await rewind.json()).positionSeconds,0);
  assert.equal((await bob.json(progressPath,'GET',null,bob.p)).data.durationSeconds,0);
  assert.equal((await alice.json('/api/progress','POST',{...progress,progressClient:null,positionSeconds:12},alice.p)).data.saved,true);
  assert.equal((await alice.json(progressPath,'GET',null,alice.p)).data.positionSeconds,12);

   const shared=await bob.json('/api/library?contentKey=movie:123','GET',null,bob.p);
   assert.equal(shared.status,200);
   assert.equal(shared.data.items[0].id,jobId);
   assert.equal(shared.data.items[0].downloader_username,'alice');
   assert.equal(shared.data.items[0].canManage,false);
   assert.equal((await alice.json('/api/downloads/queue','GET',null,alice.p)).data.jobs[0].canManage,true);
   const match='/api/library/match?contentKey=';
   assert.equal((await fetch(base+match+'movie%3A123')).status,401);
   const find=async(user,key)=>(await user.json(match+encodeURIComponent(key),'GET',null,user.p)).data.item;
   assert.equal((await find(alice,'movie:123')).id,jobId);
   assert.equal((await find(bob,'movie:123')).id,jobId);
   assert.equal(await find(bob,'tv:123:s1e1'),null);
   const sharedRange=await bob.raw(`/api/library/stream/${jobId}`,'GET',null,null,{Range:'bytes=0-15'});
   assert.equal(sharedRange.status,206);
   assert.equal((await sharedRange.arrayBuffer()).byteLength,16);
   assert.equal((await bob.json(`/api/downloads/queue/${jobId}`,'POST',{action:'delete'},bob.p)).status,404);
   const sharedCast=await bob.json('/api/cast/session','POST',{kind:'library',id:jobId},bob.p);
   assert.equal(sharedCast.status,200);
   assert.equal((await fetch(base+sharedCast.data.path,{headers:{Range:'bytes=0-15'}})).status,206);
   assert.equal((await alice.json(`/api/downloads/queue/${jobId}`,'POST',{action:'delete'},alice.p)).status,200);
   assert.equal((await bob.raw(`/api/library/stream/${jobId}`)).status,404);
   assert.equal(await find(bob,'movie:123'),null);
   const fixture=`import {db} from './db.js';import {insertDownload,updateDownload} from './advanced-db.js';import {readyPath,LIBRARY_ROOT} from './advanced-worker.js';import fs from 'node:fs';
     fs.mkdirSync(LIBRARY_ROOT,{recursive:true});
     const owner=db.prepare('SELECT id FROM users WHERE username=?').get('alice').id;
     const other=db.prepare('SELECT id FROM users WHERE username=?').get('bob').id;
     function add(userId,profileId,contentKey,status,exists){
       const tv=contentKey.startsWith('tv:');const tmdbId=Number(contentKey.split(':')[1]);
       const {job}=insertDownload({userId,profileId,hash:'a'.repeat(40),index:1,fileName:'movie.mp4',title:'Fixture',contentKey,mediaType:tv?'tv':'movie',tmdbId,season:tv?1:null,episode:tv?2:null,totalBytes:32});
       updateDownload(job.id,{status});
       if(exists)fs.writeFileSync(readyPath(job),Buffer.alloc(32));
       return job.id;
     }
     const valid=add(owner,${alice.p},'movie:10','ready',true);
     add(owner,${alice.p},'movie:13','ready',false);
     add(owner,${alice.p},'movie:11','paused',true);
     const otherMovie=add(other,${bob.p},'movie:12','ready',true);
     const ep=add(owner,${alice.p},'tv:10:s1e2','ready',true);
     console.log(JSON.stringify({valid,otherMovie,ep}));`;
   const ids=JSON.parse(execFileSync('node',['--input-type=module','-e',fixture],{cwd:backend,env,encoding:'utf8'}).trim().split('\n').at(-1));
   assert.equal((await find(alice,'movie:10')).id,ids.valid);
   assert.equal((await find(bob,'tv:10:s1e2')).id,ids.ep);
   assert.equal(await find(alice,'tv:10:s1e3'),null);
   assert.equal(await find(alice,'movie:11'),null);
   assert.equal(await find(alice,'movie:13'),null);
   assert.equal((await find(alice,'movie:12')).id,ids.otherMovie);
   assert.equal((await find(bob,'movie:10')).id,ids.valid);
  assert.equal((await fetch(base+'/api/audiofix/probe?libraryId=1')).status,401);
  assert.equal((await alice.raw('/api/audiofix/probe?libraryId=999')).status,404);
  assert.equal((await bob.raw('/api/audiofix/stream?libraryId=999')).status,404);
  assert.equal((await fetch(base+'/api/library/compatible/1')).status,401);
  assert.equal((await alice.raw('/api/library/compatible/999','POST',{},alice.p)).status,404);
  assert.equal((await bob.raw('/api/library/compatible/999')).status,404);
  assert.equal((await alice.json('/api/admin/local-media/scan','POST',{},alice.p)).status,200);
  const mediaId=(await alice.json('/api/local-media','GET',null,alice.p)).data.items[0].id;
  const token=await alice.json('/api/cast/session','POST',{kind:'media',id:mediaId},alice.p);
  assert.equal(token.status,200);
  assert.ok(token.data.path.startsWith('/api/cast/media/media/'));
  const cast=await fetch(base+token.data.path,{headers:{Range:'bytes=0-99'}});
  assert.equal(cast.status,206);assert.equal((await cast.arrayBuffer()).byteLength,100);
  const tampered=token.data.path.replace(/token=./,'token=x');
  assert.equal((await fetch(base+tampered)).status,403);
  assert.equal((await bob.json('/api/cast/session','POST',{kind:'library',id:999},bob.p)).status,404);
  const bad=await alice.json('/api/push/subscription','POST',{endpoint:'https://127.0.0.1/private',keys:{}},alice.p);
  assert.equal(bad.status,400);
  const endpoint='https://fcm.googleapis.com/fcm/send/dummy-phase8-test';
  const good=await alice.json('/api/push/subscription','POST',{endpoint,keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}},alice.p);
  assert.equal(good.status,201);
  assert.equal((await bob.json('/api/push/subscription','DELETE',{endpoint},bob.p)).status,200);
  assert.equal((await alice.json('/api/push/subscription','DELETE',{endpoint},alice.p)).status,200);
  const keys=await alice.json('/api/push/public-key','GET',null,alice.p);
  assert.equal(keys.status,200);assert.ok(keys.data.publicKey.length>40);
 }finally{server?.kill('SIGTERM');rmSync(dir,{recursive:true,force:true});}
});
