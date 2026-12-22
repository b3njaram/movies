import test from 'node:test';
import assert from 'node:assert/strict';
import {playerPresets,resolveWebProviders,validateWebProviders,needsImdb} from '../web-providers.js';
import {parseHttpTarget} from '../http-sources.js';
const target=parseHttpTarget({type:'tv',tmdbId:42,season:1,episode:2});
const entry=id=>({id,authorized:true,titles:[target.contentKey]});
test('registered browser players are opt-in, exact-title only, adult-only',()=>{
  assert.equal(playerPresets().length,10);
  assert.equal(playerPresets().filter(p=>p.mode==='automatic').length,6);
  assert.deepEqual(resolveWebProviders({},target,'en',true),[]);
  const config={webProviders:[entry('vidrift'),entry('vidlove'),entry('vidsrc'),entry('vidfast'),entry('vidnest')]};
  const results=resolveWebProviders(config,target,'en',true);
  assert.equal(results.length,5);
  assert.equal(results.filter(x=>x.autoEligible).length,5);
  assert.ok(results.every(x=>x.kind==='web'&&x.contentKey===target.contentKey));
  assert.equal(resolveWebProviders(config,target,'en',false).length,0);
  assert.equal(resolveWebProviders(config,{...target,contentKey:'tv:42:s1e3',episode:3},'en',true).length,0);
});
test('invalid scope, unsupported identifiers and arbitrary URLs cannot create providers',()=>{
  for(const invalid of [
    [{id:'vidlove',authorized:false,titles:[target.contentKey]}],
    [{id:'vidlove',authorized:true,titles:['*']}],
    [entry('hianime')],[entry('https://evil.example.com')],[entry('vidlove'),entry('vidlove')],
    [{...entry('devideosrc'),imdb:{[target.contentKey]:'bad'}}]
  ])assert.throws(()=>validateWebProviders(invalid));
  assert.equal(resolveWebProviders({webProviders:[entry('hianime')]},target,'es',true).length,0);
});
test('DeVideoSrc accepts an explicit IMDb match or the resolved show-level ID',()=>{
  const config={webProviders:[{...entry('devideosrc'),imdb:{[target.contentKey]:'tt1234567'}}]};
  const [r]=resolveWebProviders(config,target,'en',true);
  assert.equal(r.autoEligible,true);
  assert.equal(new URL(r.streamUrl).pathname,'/custom/serial/tt1234567/1/2');
  const noImdb={webProviders:[entry('devideosrc')]};
  assert.equal(needsImdb(noImdb,target,true),true);
  assert.equal(needsImdb(noImdb,target,false),false);
  assert.deepEqual(resolveWebProviders(noImdb,target,'en',true),[]);
  assert.equal(resolveWebProviders(noImdb,target,'en',true,'tt1234567').length,1);
});

test('every registered preset is available as a named automatic direct-media adapter',async()=>{
  const {resolveHttpSources,validateProviderConfig}=await import('../http-sources.js');
  const providers=playerPresets().map(p=>({id:'preset-'+p.id,presetId:p.id,name:p.name,authorized:true,
    endpoint:'https://catalog.example.com/'+p.id,mediaHosts:['cdn.example.com']}));
  const config={providers};
  validateProviderConfig(config);
  const got=await resolveHttpSources(config,target,'en',{request:async url=>{
    assert.equal(url.searchParams.get('episode'),'2');
    return {contentKey:target.contentKey,sources:[{id:'a',format:'hls',url:'https://cdn.example.com/video.m3u8'}]};
  }});
  assert.equal(got.results.length,10);
  assert.deepEqual(new Set(got.results.map(x=>x.presetId)),new Set(playerPresets().map(p=>p.id)));
  assert.ok(got.results.every(x=>x.kind==='http'));
  assert.equal((await resolveHttpSources(config,target,'en',{adult:false,request:()=>{throw Error('unexpected');}})).results.length,0);
  assert.throws(()=>validateProviderConfig({providers:[{...providers[0],authorized:false}]}));
  assert.throws(()=>validateProviderConfig({providers:[{...providers[0],presetId:'unknown'}]}));
});
test('discovery resolves IMDb automatically, coalesces requests, and skips children or unmatched titles',async()=>{
  const {createHttpDiscovery}=await import('../http-sources.js');
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const dir=await mkdtemp(join(tmpdir(),'sh-imdb-'));
  try{
    const file=join(dir,'http-providers.json');
    await writeFile(file,JSON.stringify({providers:[],webProviders:[entry('devideosrc')]}));
    let calls=0;
    const resolve=createHttpDiscovery({configPath:file,lookupImdb:async t=>{
      calls++;assert.equal(t.contentKey,target.contentKey);return 'tt1234567';
    }});
    const [a,b,c]=await Promise.all([resolve(target,'en',{adult:true}),resolve(target,'en',{adult:true}),resolve(target,'en',{adult:false})]);
    assert.equal(calls,1);assert.equal(a.results.length,1);assert.deepEqual(a,b);assert.deepEqual(c.results,[]);
    const miss=await resolve({...target,episode:3,contentKey:'tv:42:s1e3'},'en',{adult:true});
    assert.equal(calls,1);assert.deepEqual(miss.results,[]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
