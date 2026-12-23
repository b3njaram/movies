import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseLink,validMagnet,trustedDownload,torrentHashKey} from '../source-link.js';
const base='http://prowlarr:9696';
const hash='0123456789abcdef0123456789abcdef01234567';
const magnet='magnet:?xt=urn:btih:'+hash;
const ref=value=>'ref:'+new URL(value).pathname;
test('malformed or misplaced source field never escapes to playback; accepted links become magnets or opaque references',()=>{
  assert.equal(releaseLink({magnetUrl:'unsupported',infoHash:hash,title:'Open film'},base,ref).startsWith(magnet),true);
  assert.equal(releaseLink({magnetUrl:base+'/1/download?apikey=secret'},base,ref),'ref:/1/download');
  assert.equal(releaseLink({downloadUrl:magnet},base,ref),magnet);
  assert.equal(releaseLink({magnetUrl:'invalid',downloadUrl:'https://outside.example/file',infoHash:'wrong'},base,ref),null);
  assert.equal(validMagnet('magnet:?xt=urn:btih:wrong'),false);
});
test('download endpoints are scoped to Prowlarr and API key never goes to arbitrary URLs',()=>{
  assert.equal(trustedDownload('http://localhost:9696/1/download?apikey=x',base),base+'/1/download?apikey=x');
  for(const url of ['http://localhost:1234/1/download','http://evil.example/1/download','http://prowlarr:9696/api/v1/config','http://evil@prowlarr:9696/1/download','file:///etc/passwd']) assert.equal(trustedDownload(url,base),null);
});

test('source keys stay stable across magnet tracker changes, encodings and opaque ref regeneration',async()=>{
  const {torrentSourceKey,makeRef,sourceKeyForLink}=await import('../sources.js');
  const zeros='0'.repeat(40);
  assert.equal(torrentHashKey('magnet:?xt=urn:btih:'+'A'.repeat(32)+'&tr=https%3A%2F%2Ftracker.example'),'btih:'+zeros);
  assert.equal(torrentHashKey(hash.toUpperCase()),'btih:'+hash);
  assert.equal(torrentHashKey(magnet+'&dn=renamed'),'btih:'+hash);
  assert.equal(torrentSourceKey({infoHash:hash}),torrentSourceKey({magnetUrl:magnet}));
  const row={indexerId:1,guid:'fixture-1',title:'Fixture'};
  const key=torrentSourceKey(row),r1=makeRef(base+'/1/download?apikey=x',key),r2=makeRef(base+'/1/download?apikey=y',key);
  assert.notEqual(r1,r2);assert.equal(sourceKeyForLink(r1),key);assert.equal(sourceKeyForLink(r2),key);
  assert.equal(torrentSourceKey({...row,title:'Updated title'}),key);
  assert.notEqual(torrentSourceKey({...row,guid:'fixture-2'}),key);
});
