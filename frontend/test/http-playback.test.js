import test from 'node:test';
import assert from 'node:assert/strict';
import {attachHls,discoverHttp,httpCandidates} from '../src/http-playback.js';
import {rankSourcesForDevice,torrentCandidates} from '../src/compat.js';
import {decideStall} from '../src/stall-recovery.js';
import {scanSource} from '../src/source-check.js';
const key='movie:12';
const direct=(n,score=n)=>({id:'http:'+n,link:'http:'+n,kind:'http',format:'hls',contentKey:key,score,streamUrl:'https://example.com/test.m3u8'});
test('HTTP sources are ranked before torrents and excluded after a bounded number of failures',()=>{
  const sources=[{link:'torrent',score:999999},direct(1),direct(2),direct(3),direct(4),{...direct(9),contentKey:'movie:99'}];
  assert.equal(rankSourcesForDevice(sources).at(-1).link,'torrent');
  const failed=new Set(['http:4']);
  assert.deepEqual(httpCandidates(sources,failed,rankSourcesForDevice,key).map(s=>s.link),['http:3','http:2','http:1']);
  assert.deepEqual(httpCandidates(sources,new Set(Array.from({length:10},(_,i)=>'http:'+i)),rankSourcesForDevice,key),[]);
});
test('HTTP discovery only for complete catalog coordinates',async()=>{
  let calls=0;
  const api=async url=>{calls++;assert.match(url,/type=tv/);assert.match(url,/episode=4/);return {results:[]};};
  await discoverHttp(api,{type:'raw'});
  await discoverHttp(api,{type:'tv',tmdbId:1,season:2});
  assert.equal(calls,0);
  await discoverHttp(api,{type:'tv',tmdbId:1,season:2,episode:4});
  assert.equal(calls,1);
});
test('direct browser check never registers a torrent or calls FFmpeg',async()=>{
  let tested;
  const r=await scanSource(direct(1),{},{
    api:()=>{throw Error('Unexpected torrent request');},signal:new AbortController().signal,
    testSample:async(url,signal,options)=>{tested={url,options};return 'played';}
  });
  assert.equal(tested.options.format,'hls');assert.equal(r.state,'direct');
});
test('native HLS does not load hls.js',()=>{
  const video={canPlayType:()=> 'probably'};
  const clean=attachHls(video,'https://example.com/a.m3u8',{load:()=>{throw Error('unexpected');}});
  assert.equal(video.src,'https://example.com/a.m3u8');clean();
});
test('MSE HLS attaches, applies cap and language, reports fatal once, and cleans up',async()=>{
  const events={ERROR:'error',MEDIA_ATTACHED:'attached',MANIFEST_PARSED:'manifest',AUDIO_TRACKS_UPDATED:'audio'};
  let inst;
  class FakeHls {
    static Events=events;
    static isSupported(){return true;}
    constructor(){inst=this;this.handlers={};this.levels=[{height:480},{height:720},{height:1080}];this.audioTracks=[{lang:'en'},{lang:'es-MX'}];}
    on(ev,fn){this.handlers[ev]=fn;}
    attachMedia(){this.handlers.attached();}
    loadSource(url){this.url=url;}
    destroy(){this.destroyed=true;}
  }
  let errors=0;
  const clean=attachHls({canPlayType:()=>''},'https://example.com/a.m3u8',{quality:'720p',language:'es',load:async()=>({default:FakeHls}),onFatal:()=>errors++});
  await new Promise(r=>setImmediate(r));
  assert.equal(inst.url,'https://example.com/a.m3u8');inst.handlers.manifest();inst.handlers.audio();
  assert.equal(inst.autoLevelCapping,1);assert.equal(inst.audioTrack,1);
  inst.handlers.error(null,{fatal:false});inst.handlers.error(null,{fatal:true});inst.handlers.error(null,{fatal:true});
  assert.equal(errors,1);clean();assert.equal(inst.destroyed,true);
});
test('HTTP startup failures skip reconnect; mid-stream freezes retry once, and pause is respected',()=>{
  const base={now:10000,lastProgress:0,paused:false,started:false,direct:true,forced:false,local:false};
  assert.equal(decideStall({...base,now:9999}),'none');
  assert.equal(decideStall(base),'switch');
  assert.equal(decideStall({...base,paused:true}),'none');
  assert.equal(decideStall({...base,started:true,now:16000}),'retry');
  assert.equal(decideStall({...base,started:true,now:26000,softAt:16000}),'switch');
});

test('HTTP candidate order explores different providers before their extra variants',()=>{
  const rows=[{...direct(4),providerId:'a'},{...direct(3),providerId:'a'},{...direct(2),providerId:'b'}];
  assert.deepEqual(httpCandidates(rows,new Set(),rankSourcesForDevice,key).map(x=>x.link),['http:4','http:2','http:3']);
  assert.equal(httpCandidates(rows,new Set(['http:4']),rankSourcesForDevice,key)[0].link,'http:2');
});

test('HTTP diagnostics distinguish absent configuration, missing matches, timeout and legacy mode',async()=>{
  const {httpDiscoveryStatus,httpStatusMessage}=await import('../src/http-playback.js');
  assert.equal(httpDiscoveryStatus({configured:0,results:[]}).code,'unconfigured');
  assert.equal(httpDiscoveryStatus({configured:2,results:[]}).code,'no-match');
  assert.equal(httpDiscoveryStatus({configuration:'invalid',results:[]}).code,'invalid');
  assert.equal(httpDiscoveryStatus({configuration:'busy',results:[]}).code,'busy');
  assert.equal(httpDiscoveryStatus({configuration:'restricted',results:[]}).code,'restricted');
  assert.equal(httpDiscoveryStatus(null,{status:404}).code,'unsupported');
  assert.equal(httpDiscoveryStatus(null,{status:504}).code,'failed');
  assert.equal(httpDiscoveryStatus({configured:2,results:[direct(1)]}).count,1);
  assert.match(httpStatusMessage({code:'unconfigured'}),/No enabled HTTP or web sources/);
});

test('verified exact episode takes priority over a larger collection independent of seed count',()=>{
 const rows=[{link:'collection',score:100000,seeders:1000,episodeMatchRank:1},{link:'season',score:900,episodeMatchRank:2},{link:'episode',score:1,episodeMatchRank:3}];
 assert.deepEqual(rankSourcesForDevice(rows).map(s=>s.link),['episode','season','collection']);
 assert.equal(rankSourcesForDevice([...rows,direct(1)]).at(0).kind,'http');
});

test('TV resume searches first and never bypasses episode rank with an old collection',()=>{
  const pack={link:'old-pack',seeders:900,score:9000,episodeMatchRank:1};
  const episode={link:'single',seeders:2,score:1,episodeMatchRank:3};
  const ranked=rankSourcesForDevice([pack,episode]);
  assert.deepEqual(torrentCandidates(ranked,{previous:pack.link}).map(x=>x.link),['single','old-pack']);
  assert.deepEqual(torrentCandidates([episode],{previous:pack.link}).map(x=>x.link),['single','old-pack']);
  assert.deepEqual(torrentCandidates([episode],{previous:pack.link,failed:new Set([pack.link])}).map(x=>x.link),['single']);
  assert.deepEqual(torrentCandidates([episode],{previous:pack.link,limit:1}).map(x=>x.link),['single']);
  assert.deepEqual(torrentCandidates([],{previous:pack.link}).map(x=>x.link),['old-pack']);
  assert.deepEqual(torrentCandidates([episode,episode,direct(1),{link:'dead',seeders:0}],{}).map(x=>x.link),['single']);
});
