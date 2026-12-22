import test from 'node:test';
import assert from 'node:assert/strict';
import {playerPresets,resolveWebProviders,validateWebProviders} from '../web-providers.js';
import {parseHttpTarget} from '../http-sources.js';
const target=parseHttpTarget({type:'tv',tmdbId:42,season:1,episode:2});
const entry=id=>({id,authorized:true,titles:[target.contentKey]});
test('registered browser players are opt-in, exact-title only, adult-only',()=>{
  assert.equal(playerPresets().length,10);
  assert.equal(playerPresets().filter(p=>p.mode!=='unsupported').length,6);
  assert.deepEqual(resolveWebProviders({},target,'en',true),[]);
  const config={webProviders:[entry('vidrift'),entry('vidlove'),entry('vidsrc'),entry('vidfast'),entry('vidnest')]};
  const results=resolveWebProviders(config,target,'en',true);
  assert.equal(results.length,5);
  assert.equal(results.filter(x=>x.autoEligible).length,2);
  assert.ok(results.every(x=>x.kind==='web'&&x.contentKey===target.contentKey));
  assert.equal(resolveWebProviders(config,target,'en',false).length,0);
  assert.equal(resolveWebProviders(config,{...target,contentKey:'tv:42:s1e3',episode:3},'en',true).length,0);
});
test('invalid scope, unsupported identifiers and arbitrary URLs cannot create providers',()=>{
  for(const invalid of [
    [{id:'vidlove',authorized:false,titles:[target.contentKey]}],
    [{id:'vidlove',authorized:true,titles:['*']}],
    [entry('hianime')],[entry('https://evil.example.com')],[entry('vidlove'),entry('vidlove')],
    [entry('devideosrc')]
  ])assert.throws(()=>validateWebProviders(invalid));
  assert.equal(resolveWebProviders({webProviders:[entry('hianime')]},target,'es',true).length,0);
});
test('DeVideoSrc requires an explicit IMDb match for the episode',()=>{
  const config={webProviders:[{...entry('devideosrc'),imdb:{[target.contentKey]:'tt1234567'}}]};
  const [r]=resolveWebProviders(config,target,'en',true);
  assert.equal(r.autoEligible,false);
  assert.match(r.streamUrl,/\/custom\/serial\/tt1234567\/1\/2$/);
});
