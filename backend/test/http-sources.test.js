import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHttpDiscovery,createProviderSettings,parseHttpTarget,publicIpv4,resolveHttpSources,safeHttpsUrl,validateProviderConfig} from '../http-sources.js';
const target=parseHttpTarget({type:'tv',tmdbId:12,season:2,episode:3});
const media=(id='good',format='hls',url='https://media.example.com/movie.m3u8')=>({id,format,url,languages:['es-mx'],quality:'720p'});
const provider=(extras={})=>({id:'first',name:'Provider A',mediaHosts:['media.example.com'],...extras});
const config=(...providers)=>({providers});
test('strict movie and episode coordinates; invalid and mismatched episodes cannot resolve',()=>{
  assert.deepEqual(target,{type:'tv',tmdbId:12,season:2,episode:3,contentKey:'tv:12:s2e3'});
  assert.equal(parseHttpTarget({type:'tv',tmdbId:'12',season:'0',episode:'1'}).contentKey,'tv:12:s0e1');
  for(const invalid of [{type:'raw',tmdbId:12},{type:'movie',tmdbId:'12x'},{type:'tv',tmdbId:12,season:2,episode:0},{type:'tv',tmdbId:12,season:2}]){
    assert.throws(()=>parseHttpTarget(invalid));
  }
});
test('reject arbitrary URLs, credentials, private destinations and hostname tricks',()=>{
  for(const invalid of ['http://media.example.com/a','https://media.example.com.evil.net/a','https://user@media.example.com/a','https://media.example.com:8443/a','https://127.0.0.1/a','https://[::1]/a','https://media.example.com/a#x','https://media.example.com/a\nx']){
    assert.equal(safeHttpsUrl(invalid,['media.example.com']),null,invalid);
  }
  for(const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','172.16.0.1','100.64.0.1','198.18.1.1','::1','0.0.0.0','224.0.0.1'])assert.equal(publicIpv4(ip),false,ip);
  assert.equal(publicIpv4('8.8.8.8'),true);
});
test('exact catalog match, invalid entries are excluded and source IDs are stable',async()=>{
  const p=provider({catalog:{[target.contentKey]:[media(),media('bad','hls','https://evil.example.net/a'),media('bad2','html'),media()],'tv:12:s2e4':[media('other')]}});
  const result=await resolveHttpSources(config(p),target,'es');
  assert.equal(result.results.length,1);
  const [good]=result.results;
  assert.equal(good.langMatch,'preferred');assert.equal(good.kind,'http');assert.equal(good.contentKey,target.contentKey);
  const refresh=provider({catalog:{[target.contentKey]:[media('good','hls','https://media.example.com/movie.m3u8?updated=1')]}});
  assert.equal((await resolveHttpSources(config(refresh),target)).results[0].id,good.id);
  assert.equal((await resolveHttpSources(config(p),parseHttpTarget({type:'tv',tmdbId:12,season:2,episode:5}))).results.length,0);
});
test('provider APIs run concurrently with correct coordinates and isolated failures',async()=>{
  const calls=[];let unblock;
  const waiting=new Promise(r=>unblock=r);
  const p=provider({endpoint:'https://catalog.example.com/streams'});
  const q={...p,id:'second',name:'Provider B',endpoint:'https://other.example.com/streams'};
  const r={...p,id:'third',name:'Provider C',endpoint:'https://third.example.com/streams'};
  const result=resolveHttpSources(config(p,q,r),target,'es',{request:async url=>{
    calls.push(url);await waiting;
    if(url.hostname==='other.example.com')throw Error('timeout');
    if(url.hostname==='third.example.com')return {contentKey:'tv:12:s2e4',sources:[media()]};
    return {contentKey:target.contentKey,sources:[media()]};
  }});
  assert.equal(calls.length,3);
  assert.equal(calls[0].searchParams.get('episode'),'3');
  assert.equal(calls[0].searchParams.get('language'),'es');
  unblock();
  const d=await result;assert.equal(d.results.length,1);assert.deepEqual(d.skipped,['Provider B','Provider C']);
});
test('no configured providers is an empty success; configuration save is validated and conflict safe',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'sh-http-'));
  try{
    const file=path.join(dir,'http-providers.json');
    const lookup=createHttpDiscovery({configPath:file,automaticWeb:false});
    assert.deepEqual(await lookup(target,'en'),{results:[],skipped:[],configured:0,lang:'en',configuration:'unconfigured'});
    const settings=createProviderSettings(file);const current=await settings.read();
    const c=config(provider({catalog:{[target.contentKey]:[media()]}}));
    assert.deepEqual(validateProviderConfig(c),c);
    await assert.rejects(settings.save(config(provider({endpoint:'http://bad.example.com'})),current.version),/Invalid/);
    const saved=await settings.save(c,current.version);
    assert.equal((await lookup(target,'en')).results.length,1);
    await assert.rejects(settings.save(config(),current.version),/changed/);
    await settings.save(config(),saved.version);
    assert.equal((await lookup(target,'en')).results.length,0);
    await writeFile(file,'oops');
    await assert.rejects(settings.read(),/invalid JSON/);
    assert.equal((await lookup(target,'en')).configuration,'invalid');
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('direct URL templates require exact episode mapping and allowlisted HTTPS hosts',async()=>{
  const p=provider({templates:[{id:'movie',type:'movie',format:'mp4',url:'https://media.example.com/movies/{tmdbId}.mp4'},
    {id:'tv',type:'tv',format:'hls',url:'https://media.example.com/tv/{tmdbId}/{season}/{episode}/{language}.m3u8'}]});
  validateProviderConfig(config(p));
  assert.equal((await resolveHttpSources(config(p),target,'es')).results[0].streamUrl,'https://media.example.com/tv/12/2/3/es.m3u8');
  assert.throws(()=>validateProviderConfig(config(provider({templates:[{id:'x',type:'tv',format:'hls',url:'https://media.example.com/tv/{tmdbId}.m3u8'}]}))));
});
test('failed provider metadata lookup has a short per-endpoint cooldown without blocking other providers',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'sh-http-health-'));
  try{
    const file=path.join(dir,'http-providers.json');
    await writeFile(file,JSON.stringify(config(provider({endpoint:'https://catalog.example.com/streams'}),
      {...provider({endpoint:'https://good.example.com/streams'}),id:'good'})));
    let bad=0,good=0;
    const resolve=createHttpDiscovery({configPath:file,request:async url=>{
      if(url.hostname==='catalog.example.com'){bad++;throw new Error('timeout');}
      good++;return {contentKey:target.contentKey,sources:[media()]};
    }});
    assert.equal((await resolve(target,'es')).results.length,1);
    assert.equal((await resolve(target,'es')).results.length,1);
    assert.deepEqual([bad,good],[1,2]);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('fresh server discovers built-in web routes without a configuration file or consent record',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'sh-default-web-'));
  try{
    const file=path.join(dir,'http-providers.json');
    const lookup=createHttpDiscovery({configPath:file,lookupImdb:async()=> 'tt1234567'});
    const result=await lookup(target,'en',{adult:true,desktop:true});
    assert.equal(result.configuration,'configured');
    assert.equal(result.configured,9);
    assert.equal(result.results.length,8); // movie-only KinoHub is not a TV route
    assert.equal(result.results.filter(x=>x.autoEligible).length,6);
    assert.ok(result.results.every(x=>x.contentKey===target.contentKey&&x.providerId!=='hianime'));
    assert.equal((await lookup(target,'en',{adult:false,desktop:true})).results.length,0);
    assert.equal((await lookup(target,'en',{adult:false,desktop:true})).configuration,'restricted');
    const next=parseHttpTarget({type:'tv',tmdbId:78,season:7,episode:1});
    assert.ok((await lookup(next,'en',{adult:true,desktop:true})).results.every(x=>x.contentKey===next.contentKey));
    await writeFile(file,'invalid');
    const fallback=await lookup(target,'en',{adult:true,desktop:true});
    assert.equal(fallback.results.length,8);assert.ok(fallback.skipped.includes('Invalid optional provider configuration'));
    await writeFile(file,JSON.stringify({providers:[provider({catalog:{[target.contentKey]:[media()]}})],webProviders:[]}));
    const hybrid=await lookup(target,'en',{adult:true,desktop:true});
    assert.equal(hybrid.results[0].kind,'http');
    assert.equal(hybrid.results.length,9);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('search catalog accepts only a unique exact canonical series and episode, and validates URL hosts',async()=>{
  const p=provider({endpoint:'https://catalog.example.com/search'});
  const wrong={season:1,episode:3,sources:[media('wrong')]};
  const exact={season:2,episode:3,sources:[media('correct'),media('bad','hls','https://other.example.com/foreign')]};
  const row={type:'tv',tmdbId:12,episodes:[wrong,exact]};
  const invoke=matches=>resolveHttpSources(config(p),target,'en',{request:async url=>{
    assert.equal(url.searchParams.get('tmdbId'),'12');
    assert.equal(url.searchParams.get('season'),'2');
    assert.equal(url.searchParams.get('episode'),'3');
    return {matches};
  }});
  const valid=await invoke([{...row,tmdbId:13},row]);
  assert.equal(valid.results.length,1);assert.match(valid.results[0].title,/correct/);
  for(const matches of [[row,row],[{...row,episodes:[wrong]}],[{...row,episodes:[exact,exact]}],[{...row,episodes:[{episode:3,sources:[media()]}]}],[{...row,tmdbId:13}]])
    assert.equal((await invoke(matches)).results.length,0);
});
