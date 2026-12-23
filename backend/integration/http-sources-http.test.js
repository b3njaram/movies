import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import net from 'node:net';
import http from 'node:http';
const backend=dirname(dirname(fileURLToPath(import.meta.url)));
async function port(){return new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});}
test('HTTP sources enforce authentication, profile and age limits; admin-only configuration', {timeout:45000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sh-http-api-'));
 const n=await port(),base=`http://127.0.0.1:${n}`;
 const hash='a'.repeat(40);
 const indexer=http.createServer((req,res)=>{
   res.setHeader('Content-Type','application/json');
   if(req.url.startsWith('/api/v1/indexer'))res.end(JSON.stringify([{id:1,name:'Fixture',enable:true,protocol:'torrent'}]));
   else res.end(JSON.stringify([{infoHash:hash,title:'Fixture Public Film 2024 1080p',protocol:'torrent',size:500000000,seeders:5,indexer:'Fixture',indexerId:1}]));
 });
 await new Promise(r=>indexer.listen(0,'127.0.0.1',r));
 const env={...process.env,PORT:String(n),DB_PATH:join(dir,'streamhub.db'),JWT_SECRET:'testing-http-sources-secret-1234567890',
  TMDB_API_KEY:'',STREAMHUB_AUTO_WEB:'1',PROWLARR_URL:'http://127.0.0.1:'+indexer.address().port,PROWLARR_API_KEY:'fixture',TORRSERVER_URL:'http://127.0.0.1:1'};
 let server;
 try{
  for(const user of ['owner','viewer'])execFileSync('node',['create-user.js',user,'test-password-long'],{cwd:backend,env,timeout:15000});
  execFileSync('node',['--input-type=module','-e',`import {db,getUserByUsername,createProfile} from './db.js';
   db.prepare("UPDATE users SET is_admin=1 WHERE username='owner'").run();
   createProfile(getUserByUsername('viewer').id,{name:'Child',avatar:'blue',kids:true,lang:'en',subLang:'off',uiLang:'en',maxAge:12});`],{cwd:backend,env});
  server=spawn('node',['server.js'],{cwd:backend,env,stdio:'ignore'});
  for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Backend quit');try{if((await fetch(base+'/api/auth/me')).status===401)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const capabilities=await fetch(base+'/api/desktop/capabilities');
  assert.equal(capabilities.status,200);assert.deepEqual(await capabilities.json(),{desktopApi:1,hybridDiscovery:true,release:"0.1.6"});
  const query='/api/sources/http?type=tv&tmdbId=10&season=1&episode=2';
  assert.equal((await fetch(base+query)).status,401);
  assert.equal((await fetch(base+'/api/admin/http-providers')).status,401);
  async function account(name){
   const cookies=new Map();
   const raw=async(path,method='GET',body=null,pid=null)=>{
    const headers={Cookie:[...cookies.values()].join('; ')};
    if(body!==null)headers['Content-Type']='application/json';if(pid!==null)headers['X-Profile-Id']=String(pid);
    const res=await fetch(base+path,{method,headers,body:body===null?undefined:JSON.stringify(body)});
    for(const c of res.headers.getSetCookie()){const entry=c.split(';')[0];cookies.set(entry.split('=')[0],entry);}
    return res;
   };
   assert.equal((await raw('/api/auth/login','POST',{username:name,password:'test-password-long'})).status,200);
   const profiles=(await (await raw('/api/profiles')).json()).profiles;
   const p=profiles.find(x=>!x.kids).id;
   assert.equal((await raw(`/api/profiles/${p}/activate`,'POST',{accountPassword:'test-password-long'})).status,200);
   return {raw,profiles,p};
  }
  const owner=await account('owner'),viewer=await account('viewer');
  const settingsPath='/api/admin/http-providers';
  const exclusionPath='/api/source-exclusions',scanPath='/api/sources?q=Fixture';
  assert.equal((await fetch(base+exclusionPath)).status,401);
  const original=(await (await viewer.raw(scanPath,'GET',null,viewer.p)).json()).results;
  assert.equal(original.length,1);
  assert.equal(original[0].exclusionKey,'btih:'+hash);
  const savedExclusion=await viewer.raw(exclusionPath,'POST',{link:original[0].link,title:original[0].title},viewer.p);
  assert.equal(savedExclusion.status,200,await savedExclusion.clone().text());
  assert.equal((await savedExclusion.json()).items[0].key,'btih:'+hash);
  assert.equal((await (await viewer.raw(scanPath,'GET',null,viewer.p)).json()).results.length,0);
  assert.equal((await (await owner.raw(scanPath,'GET',null,owner.p)).json()).results.length,1);
  assert.equal((await (await owner.raw(exclusionPath,'GET',null,owner.p)).json()).items.length,0);
  const blocked=await viewer.raw('/api/stream','POST',{link:original[0].link},viewer.p);
  assert.equal(blocked.status,409);
  assert.equal((await blocked.json()).code,'SOURCE_EXCLUDED');
  assert.equal((await viewer.raw(exclusionPath,'POST',{link:'https://invalid.example'},viewer.p)).status,400);
  assert.equal((await viewer.raw(exclusionPath+'/'+encodeURIComponent('btih:'+hash),'DELETE',null,viewer.p)).status,200);
  assert.equal((await (await viewer.raw(scanPath,'GET',null,viewer.p)).json()).results.length,1);
  const first=(await (await viewer.raw(query,'GET',null,viewer.p)).json());
  assert.equal(first.configuration,'configured');
  assert.equal(first.results.length,5);
  assert.ok(first.results.every(r=>r.kind==='web'&&r.contentKey==='tv:10:s1e2'));
  assert.equal(first.results.some(r=>r.providerId==='hianime'),false);
  const firstDesktop=(await (await viewer.raw(query+'&desktop=1','GET',null,viewer.p)).json());
  assert.equal(firstDesktop.results.length,7);
  assert.equal(firstDesktop.results.filter(r=>r.autoEligible).length,5);
  const getSettings=await owner.raw(settingsPath);assert.equal(getSettings.status,200);
  const initial=await getSettings.json();
  assert.equal(initial.presets.length,10);
  assert.equal(initial.presets.filter(p=>p.mode==='automatic').length,6);
  assert.ok(initial.presets.every(p=>p.directAdapter));
  assert.equal((await viewer.raw(settingsPath)).status,403);
  assert.equal((await viewer.raw(settingsPath,'PUT',{config:{providers:[]},version:initial.version})).status,403);
  const config={providers:[{id:'test',mediaHosts:['media.example.com'],catalog:{'tv:10:s1e2':[{id:'a',format:'mp4',url:'https://media.example.com/episode.mp4'}]}}],webProviders:[{id:'vidrift',authorized:true,titles:['tv:10:s1e2']}]};
  for(const preset of initial.presets){
    config.providers.push({id:'preset-'+preset.id,presetId:preset.id,authorized:true,mediaHosts:['media.example.com'],
      catalog:{'tv:10:s1e2':[{id:'a',format:'mp4',url:'https://media.example.com/'+preset.id+'.mp4'}]}});
    if(preset.mode==='automatic'&&preset.id!=='vidrift')config.webProviders.push({id:preset.id,authorized:true,titles:['tv:10:s1e2'],...(preset.requiresImdb?{imdb:{'tv:10:s1e2':'tt1234567'}}:{})});
  }
  const save=await owner.raw(settingsPath,'PUT',{config,version:initial.version});
  assert.equal(save.status,200,await save.clone().text());
  assert.equal((await owner.raw(settingsPath,'PUT',{config,version:initial.version})).status,409);
  assert.equal((await viewer.raw(query)).status,400);
  const answer=await viewer.raw(query,'GET',null,viewer.p);
  assert.equal(answer.status,200);
  assert.equal(answer.headers.get('cache-control'),'no-store');
  const discovered=await answer.json();assert.equal(discovered.desktopApi,1);assert.equal(discovered.configuration,'configured');
  const results=discovered.results;
  assert.equal(results[0].streamUrl,'https://media.example.com/episode.mp4');
  assert.equal(results.length,17);
  assert.equal(results.filter(r=>r.kind==='web'&&r.autoEligible).length,6);
  assert.equal(results.filter(r=>r.kind==='http'&&r.presetId).length,10);
  assert.ok(results.every(r=>r.contentKey==='tv:10:s1e2'));
  const wrong=await viewer.raw(query.replace('episode=2','episode=3'),'GET',null,viewer.p);
  const wrongRows=(await wrong.json()).results;
  assert.equal(wrongRows.length,5);
  assert.ok(wrongRows.every(r=>r.kind==='web'&&r.contentKey==='tv:10:s1e3'));
  const updated=await owner.raw(settingsPath,'PUT',{config:{...config,webProviders:[{id:'vidrift',authorized:true,catalogAuthorized:true,titles:[]}]},version:(await save.json()).version});
  assert.equal(updated.status,200,await updated.clone().text());
  const newEpisode=await viewer.raw(query.replace('episode=2','episode=3'),'GET',null,viewer.p);
  const newRows=(await newEpisode.json()).results;
  assert.equal(newRows.length,5);
  assert.equal(newRows[0].contentKey,'tv:10:s1e3');
  assert.ok(newRows.some(r=>r.providerId==='vidrift'));
  assert.ok(newRows.every(r=>r.kind==='web'&&r.contentKey==='tv:10:s1e3'));
  const anotherShow=await viewer.raw(query.replace('tmdbId=10','tmdbId=44'),'GET',null,viewer.p);
  assert.equal((await anotherShow.json()).results[0].contentKey,'tv:44:s1e2');
  const bad=await viewer.raw('/api/sources/http?type=tv&tmdbId=10&season=1' ,'GET',null,viewer.p);
  assert.equal(bad.status,400);
  const child=viewer.profiles.find(p=>p.kids);
  assert.ok(child);
  assert.equal((await viewer.raw(`/api/profiles/${child.id}/activate`,'POST',{accountPassword:'test-password-long'})).status,200);
  assert.equal((await viewer.raw(query,'GET',null,viewer.p)).status,403);
  assert.equal((await viewer.raw(query,'GET',null,child.id)).status,403);
 }finally{indexer.close();server?.kill('SIGTERM');rmSync(dir,{recursive:true,force:true});}
});
