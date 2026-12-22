import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeWebMessage,resumeMessage,webCandidates,webUrl} from '../src/web-playback.js';
import {rankSourcesForDevice} from '../src/compat.js';
import {scanSource} from '../src/source-check.js';
const spec={type:'tv',tmdbId:42,season:1,episode:2};
const frame={};
const source={providerId:'vidrift',protocol:'vidrift',id:'web:vidrift:tv:42:s1e2',link:'web:vidrift:tv:42:s1e2',
 kind:'web',autoEligible:true,contentKey:'tv:42:s1e2',streamUrl:'https://embed.vidrift.net/embed/tv/42/1/2'};
const valid={source:frame,origin:'https://embed.vidrift.net',data:{type:'vidrift:progress',mediaType:'tv',tmdbId:42,season:1,episode:2,currentTime:15,duration:100}};
test('only exact iframe, origin and content events can report progress',()=>{
  assert.deepEqual(decodeWebMessage(valid,frame,source,spec),{event:'progress',time:15,duration:100});
  for(const message of [
    {...valid,source:{}},{...valid,origin:'https://evil.example.com'},
    {...valid,data:{...valid.data,episode:3}},
    {...valid,data:{...valid.data,tmdbId:99}},
    {...valid,data:{...valid.data,currentTime:Infinity}},
    {...valid,data:{...valid.data,currentTime:200}},
    {...valid,data:{...valid.data,type:'vidrift:episode'}}
  ])assert.equal(decodeWebMessage(message,frame,source,spec),null);
  assert.deepEqual(decodeWebMessage({...valid,data:{...valid.data,type:'vidrift:wont-play'}},frame,source,spec),{event:'error'});
});
test('Vidlove and VidSrc use their own documented protocol, with checked origin and ID',()=>{
  const vl={...source,providerId:'vidlove',protocol:'vidlove'};
  const payload={type:'PLAYER_EVENT',data:{event:'timeupdate',mediaType:'tv',tmdbId:42,season:1,episode:2,currentTime:20,duration:100}};
  assert.equal(decodeWebMessage({source:frame,origin:'https://player.vidlove.cc',data:payload},frame,vl,spec).time,20);
  assert.equal(decodeWebMessage({...valid,data:payload},frame,vl,spec),null);
  const vs={...source,providerId:'vidsrc',protocol:'vidsrc'};
  const data={type:'PLAYER_EVENT',data:{player_info:{tmdb:42,mediaType:'tv',season:1,episode:2},player_status:'playing',player_progress:25,player_duration:100}};
  assert.equal(decodeWebMessage({source:frame,origin:'https://vidsrc.sh',data},frame,vs,spec).time,25);
});
test('web candidates only use automatic adapters after native HTTP and before torrents',()=>{
  const manual={...source,link:'web:manual',autoEligible:false};
  const peer={kind:'torrent',score:100000};
  const http={kind:'http',score:-100};
  assert.deepEqual(rankSourcesForDevice([peer,source,http]).map(x=>x.kind),['http','web','torrent']);
  assert.deepEqual(webCandidates([source,manual],new Set(),rankSourcesForDevice,source.contentKey).map(x=>x.link),[source.link]);
  assert.equal(webCandidates([source],new Set([source.link,...Array.from({length:5},(_,i)=>'web:previous'+i)]),rankSourcesForDevice,source.contentKey).length,0);
});
test('external URL is origin-pinned; resume sends only documented commands',()=>{
  assert.equal(webUrl({...source,streamUrl:'https://evil.example.com/a'}),null);
  assert.equal(webUrl(source).origin,'https://embed.vidrift.net');
  assert.equal(resumeMessage(source,0),null);
  assert.deepEqual(resumeMessage(source,15),{type:'vidrift:resume',currentTime:15});
  assert.deepEqual(resumeMessage({...source,protocol:'vidlove'},15),{type:'SET_TIME',time:15});
});
test('source checker never fetches hidden external player or invokes TorrServer',async()=>{
  const result=await scanSource(source,spec,{api:()=>{throw Error('unexpected API call');},signal:new AbortController().signal,testSample:()=>{throw Error('unexpected probe');}});
  assert.equal(result.state,'uncertain');
});

test('experimental protocols distinguish title-verified and identity-free events',()=>{
  const standard={type:'PLAYER_EVENT',data:{event:'timeupdate',mediaType:'tv',tmdbId:42,season:1,episode:2,currentTime:20,duration:100}};
  const vf={...source,providerId:'vidfast',protocol:'vidfast'};
  assert.equal(decodeWebMessage({source:frame,origin:'https://player.vidfast.vc',data:standard},frame,vf,spec).time,20);
  const vn={...source,providerId:'vidnest',protocol:'vidnest'};
  const nest={type:'PLAYER_EVENT',data:{event:'timeupdate',currentTime:20,duration:100}};
  assert.deepEqual(decodeWebMessage({source:frame,origin:'https://vidnest.fun',data:nest},frame,vn,spec),{event:'progress',time:20,duration:100,unverifiedTitle:true});
  assert.equal(decodeWebMessage({source:frame,origin:'https://vidnest.fun',data:{...standard,data:{...standard.data,episode:99}}},frame,vn,spec),null);
  const de={...source,providerId:'devideosrc',protocol:'devideosrc'};
  assert.equal(decodeWebMessage({source:frame,origin:'https://devideosrc.co',data:{type:'meinecloud:timeupdate',data:{currentTime:20,duration:100}}},frame,de,spec).unverifiedTitle,true);
  assert.deepEqual(resumeMessage(de,20),{type:'meinecloud:command',command:'seek',args:[20]});
  assert.equal(decodeWebMessage({source:frame,origin:'https://devideosrc.co',data:{type:'meinecloud:timeupdate',data:{currentTime:200,duration:100}}},frame,de,spec),null);
});
