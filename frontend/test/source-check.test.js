import test from 'node:test';import assert from 'node:assert/strict';
import {scanSource,audioSupported,serialSourceCheck,applyProbedLanguage} from '../src/source-check.js';
const signal=()=>new AbortController().signal;
const media={hash:'a'.repeat(40),fileIndex:2,fileName:'movie.mp4',streamUrl:'/stream/movie'};
const info={tracks:[{codec:'aac'}],defaultTrack:0,canFix:true,needsFix:false};
const setup=(file=media,probe=info,sample=async()=> 'played')=>{
 const calls=[];
 return {calls,api:async(path,options)=>{calls.push({path,options});return path==='/api/stream'?file:probe;},
   signal:signal(),testSample:sample,createVideo:()=>({canPlayType:()=> 'probably'})};
};
test('real sample and supported audio are required for direct result',async()=>{
 const opts=setup();const result=await scanSource({link:'source'},{type:'tv',tmdbId:42,season:2,episode:3},opts);
 assert.equal(result.state,'direct');assert.deepEqual(opts.calls[0].options.body,{link:'source',season:2,episode:3,contentKey:'tv:42:s2e3',checkOnly:true});
 const failed=setup(media,{...info,canFix:false},async()=> 'failed');
 assert.equal((await scanSource({link:'s'},{},failed)).state,'failed');
});
test('MKV uses tested repair; unknown audio is not marked verified',async()=>{
 const urls=[];const mkv=setup({...media,fileName:'movie.mkv'},info,async url=>{urls.push(url);return 'played'});
 assert.equal((await scanSource({link:'s'},{},mkv)).state,'repair');assert.match(urls[0],/audiofix\/stream/);
 const unknown=setup(media,{tracks:[],canFix:false});
 assert.equal((await scanSource({link:'s'},{},unknown)).state,'uncertain');
 assert.equal(audioSupported({tracks:[{codec:'dts'}]},{canPlayType:()=> 'probably'}),false);
});
test('timeouts are not failures, and repair is tested after direct decode failure',async()=>{
 const opts=setup(media,info,async url=>url.includes('audiofix')?'played':'failed');
 assert.equal((await scanSource({link:'s'},{},opts)).state,'repair');
 const timed=setup(media,info,async()=> 'uncertain');
 assert.equal((await scanSource({link:'s'},{},timed)).state,'uncertain');
});
test('background checks are serialized and aborted queued work is skipped',async()=>{
 const order=[];const cancelled=new AbortController();let release;
 const first=serialSourceCheck(signal(),async()=>{order.push(1);await new Promise(r=>release=r);order.push(2);});
 const second=serialSourceCheck(cancelled.signal,()=>order.push(99));
 const third=serialSourceCheck(signal(),()=>order.push(3));
 cancelled.abort();await Promise.resolve();release();await Promise.all([first,second,third]);assert.deepEqual(order,[1,2,3]);
});

test('actual German audio metadata overrides an English filename guess',async()=>{
  const opts=setup(media,{...info,tracks:[{codec:'aac',lang:'deu'}]});
  const check=await scanSource({link:'source'},{},opts);
  const next=applyProbedLanguage({lang:'EN',langMatch:'preferred',score:200},check,'en');
  assert.equal(next.lang,'DE');assert.equal(next.langMatch,'other');assert.ok(next.score<200);
});
