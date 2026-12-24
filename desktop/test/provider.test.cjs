const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {playerUrl,navigationAllowed,validBounds,targetFrom}=require('../provider-policy.cjs');
const {createProviderController}=require('../provider-session.cjs');
const spec={type:'movie',tmdbId:42},target=targetFrom(spec);
const urls={vidrift:'https://embed.vidrift.net/embed/movie/42',vidlove:'https://player.vidlove.cc/embed/movie/42',vidsrc:'https://vidsrc.sh/embed/movie/42',vidfast:'https://player.vidfast.vc/movie/42',vidnest:'https://vidnest.fun/movie/42',devideosrc:'https://devideosrc.co/custom/movie/tt1234567',aether:'https://aether.ist/media/tmdb-movie-42',frembed:'https://frembed.cv/embed/movie/42',kinohub:'https://on.kinohub.vip/movie/123',hianime:'https://hianime.at/watch/example-42'};
const candidate=id=>({kind:'web',providerId:id,protocol:id,link:'web:'+id+':movie:42',contentKey:'movie:42',streamUrl:urls[id]});
test('all ten exact authorized routes are accepted; other origins and titles rejected',()=>{
  for(const id of Object.keys(urls))assert.equal(playerUrl(candidate(id),spec).href,urls[id]);
  assert.throws(()=>playerUrl({...candidate('vidrift'),streamUrl:'https://embed.vidrift.net/embed/movie/43'},spec));
  assert.throws(()=>playerUrl({...candidate('aether'),streamUrl:'https://evil.example.com/media/tmdb-movie-42'},spec));
  const tv={type:'tv',tmdbId:42,season:1,episode:2},key=targetFrom(tv).contentKey;
  const source={...candidate('frembed'),contentKey:key,link:'web:frembed:'+key,streamUrl:'https://frembed.cv/embed/serie/42?sa=1&epi=2'};
  const u=playerUrl(source,tv);assert.equal(navigationAllowed(u,u.href),true);assert.equal(navigationAllowed(u,u.href.replace('epi=2','epi=3')),false);
  assert.deepEqual(validBounds({x:10,y:20,width:1000,height:1000},{width:500,height:300}),{x:10,y:20,width:490,height:280});
});
test('native view is isolated, cancelable, and emits only identity-checked progress as verified',async()=>{
  let view,resolveAuth,delay=false;
  class View{constructor(opts){view=this;this.opts=opts;this.webContents=new EventEmitter();const w=this.webContents;
    w.setWindowOpenHandler=fn=>w.popup=fn;w.loadURL=async url=>{w.url=url;w.mainFrame={url};};w.getURL=()=>w.url;w.close=()=>{w.closed=true;};w.send=()=>{};}
    setVisible(v){this.visible=v;}setBounds(b){this.bounds=b;}}
  const partition=new EventEmitter();partition.setPermissionRequestHandler=fn=>partition.permission=fn;partition.setPermissionCheckHandler=fn=>partition.check=fn;partition.clearStorageData=async()=>{};
  const events=[],controller=createProviderController({WebContentsView:View,session:{fromPartition:()=>partition},
    window:{contentView:{addChildView(){},removeChildView(){}},getContentBounds:()=>({width:800,height:600})},
    send:e=>events.push(e),authorize:()=>delay?new Promise(r=>resolveAuth=r):Promise.resolve(candidate('vidrift')),
    decode:(_event,_frame,_source,_target)=>JSON.parse(_event.data)});
  const args={requestId:'request-one',spec,link:candidate('vidrift').link,profileId:'1',resume:40};
  try{
    delay=true;const pending=controller.open(args);controller.close(args.requestId);resolveAuth(candidate('vidrift'));await pending;assert.equal(view,undefined);
    delay=false;await controller.open(args);
    assert.equal(view.opts.webPreferences.nodeIntegration,false);assert.equal(view.opts.webPreferences.sandbox,true);assert.equal(view.opts.webPreferences.webSecurity,true);
    assert.deepEqual(view.webContents.popup(),{action:'deny'});assert.equal(partition.check(),false);
    controller.bounds({...args,bounds:{x:1,y:2,width:700,height:500},visible:true});assert.equal(view.visible,true);
    const w=view.webContents,event={sender:w,senderFrame:w.mainFrame},emit=(time)=>controller.message(event,JSON.stringify({event:'progress',time,duration:100}));
    controller.message({sender:{},senderFrame:w.mainFrame},JSON.stringify({event:'progress',time:3,duration:100}));
    emit(4);emit(5);assert.ok(!events.some(e=>e.type==='progress'));
    emit(40);emit(41);assert.ok(events.some(e=>e.type==='playing'));assert.ok(events.some(e=>e.type==='progress'&&e.verified&&e.position===41));
    controller.message(event,JSON.stringify({event:'pause',time:41,duration:100}));
    controller.message(event,JSON.stringify({event:'seeked',time:0,duration:100}));
    assert.ok(events.some(e=>e.type==='progress'&&e.verified&&e.seeked&&e.paused&&e.position===0));
    emit(1);assert.ok(events.some(e=>e.type==='progress'&&e.verified&&e.position===1));
    controller.message(event,JSON.stringify({event:'error'}));assert.ok(events.some(e=>e.type==='failure'));assert.equal(w.closed,true);
  }finally{controller.dispose();}
});

test('automatic TV playback requires episode identity, not just advancing video',async()=>{
  const tv={type:'tv',tmdbId:42,season:1,episode:1},key=targetFrom(tv).contentKey;
  const source={...candidate('vidrift'),link:'web:vidrift:'+key,contentKey:key,streamUrl:'https://embed.vidrift.net/embed/tv/42/1/1'};
  let view;
  class View{constructor(){view=this;const w=this.webContents=new EventEmitter();
    w.setWindowOpenHandler=()=>{};w.loadURL=async url=>{w.url=url;w.mainFrame={url};};w.getURL=()=>w.url;w.close=()=>{};w.send=()=>{};}
    setVisible(){}setBounds(){}}
  const partition=new EventEmitter();partition.setPermissionRequestHandler=()=>{};partition.setPermissionCheckHandler=()=>{};partition.clearStorageData=async()=>{};
  const events=[],controller=createProviderController({WebContentsView:View,session:{fromPartition:()=>partition},
    window:{contentView:{addChildView(){},removeChildView(){}},getContentBounds:()=>({width:800,height:600})},
    send:e=>events.push(e),authorize:async()=>source,decode:e=>JSON.parse(e.data)});
  try{
    await controller.open({requestId:'tv-request',spec:tv,link:source.link,profileId:'1'});
    const w=view.webContents,event={sender:w,senderFrame:w.mainFrame};
    const emit=(time,unverifiedTitle)=>controller.message(event,JSON.stringify({event:'progress',time,duration:100,unverifiedTitle}));
    emit(1,true);emit(2,true);assert.ok(!events.some(e=>e.type==='playing'||e.type==='progress'));
    emit(3,false);emit(4,false);assert.ok(events.some(e=>e.type==='playing'));
    assert.ok(events.some(e=>e.type==='progress'&&e.verified&&e.position===4));
  }finally{controller.dispose();}
});
