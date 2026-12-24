'use strict';
// No network interception, header removal, media URL harvesting, or remote
// Node APIs. Observe a visible, same-origin HTML video or an identity-checked
// documented player message from the authorized page.
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {playerUrl,targetFrom,navigationAllowed,validBounds,validSample}=require('./provider-policy.cjs');
const SAMPLE_JS=`(() => {
  let best=null;
  for(const v of document.querySelectorAll('video')){
    const r=v.getBoundingClientRect(),style=getComputedStyle(v);
    if(!v.videoWidth||!v.videoHeight||v.readyState<2||!Number.isFinite(v.duration)||v.duration<=0||
       style.display==='none'||style.visibility==='hidden'||r.width<32||r.height<32)continue;
    const area=r.width*r.height;
    if(!best||area>best.area)best={area,time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended};
  }
  return best;
})()`;
function createProviderController({WebContentsView,session,window,send,authorize,decode,resumeMessage=()=>null,now=Date.now}){
  let current=null,generation=0,pending=null;
  const dispose=()=>{
    generation++;pending=null;
    const value=current;current=null;if(!value)return;
    clearInterval(value.timer);
    try{window.contentView.removeChildView(value.view);}catch{}
    try{value.view.webContents.close({waitForBeforeUnload:false});}catch{}
    // The provider partition is non-persistent and independent of UI cookies.
    Promise.resolve(value.partition.clearStorageData()).catch(()=>{});
  };
  const publish=(state,event)=>{if(current===state)send({requestId:state.requestId,...event});};
  const fail=(state,reason)=>{if(current!==state)return;publish(state,{type:'failure',reason});dispose();};
  function advance(state,sample,verified){
    if(current!==state||!validSample(sample)||state.automatic&&state.target.type==='tv'&&!verified)return;
    const t=now();
    // Only protect the *initial* resume. Once confirmed, the viewer can
    // rewind anywhere, including zero, without losing verified progress.
    if(state.resuming&&verified){
      if(sample.time<state.resume-3)return;
      state.resuming=false;
    }
    const seeked=sample.seeked===true||(verified&&state.verifiedPosition!==null&&sample.time<state.verifiedPosition-.5);
    if(verified)state.verifiedPosition=sample.time;
    if(seeked)state.lastAdvance=t;
    if(!seeked&&state.position!==null&&!sample.paused&&sample.time>state.position+.15){
      state.lastAdvance=t;
      if(!state.started){state.started=true;publish(state,{type:'playing'});}
    }
    state.position=sample.time;state.paused=sample.paused;
    if(state.started)publish(state,{type:'progress',position:sample.time,duration:sample.duration,paused:sample.paused,verified,seeked});
    if(sample.ended&&verified&&state.started){publish(state,{type:'ended',duration:sample.duration});dispose();}
  }
  async function open(args){
    dispose();const id=generation;
    if(!args||typeof args.requestId!=='string'||!/^[a-z0-9-]{8,80}$/i.test(args.requestId))throw Error('Invalid player request.');
    pending=args.requestId;
    const target=targetFrom(args.spec),resume=Math.min(86400,Math.max(0,Number(args.resume)||0));
    // Main process independently asks the configured StreamHub server for the
    // authenticated profile's authorized candidate. Arbitrary renderer URLs
    // never reach WebContentsView.
    const source=await authorize(target,args.link,args.profileId);
    if(generation!==id)return;
    pending=null;
    if(!source)throw Error('Provider is no longer available for this profile.');
    const url=playerUrl(source,target,resume),partition=session.fromPartition('sh-provider-'+randomUUID(),{cache:false});
    partition.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    partition.setPermissionCheckHandler(()=>false);
    partition.on('will-download',e=>e.preventDefault());
    const view=new WebContentsView({webPreferences:{session:partition,nodeIntegration:false,contextIsolation:true,sandbox:true,
      webSecurity:true,webviewTag:false,preload:path.join(__dirname,'guest-preload.cjs'),backgroundThrottling:false}});
    const state={requestId:args.requestId,source,target,url,resume,resuming:resume>0,verifiedPosition:null,view,partition,position:null,lastAdvance:now(),started:false,paused:false,
      visible:false,reading:false,automatic:args.automatic!==false,lastVerified:0,verifiedDuration:0};
    current=state;window.contentView.addChildView(view);view.setVisible(false);
    const wc=view.webContents;
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',(e,to)=>{if(!navigationAllowed(url,typeof to==='string'?to:e.url)){e.preventDefault();fail(state,'Provider attempted to open a different page.');}});
    wc.on('will-redirect',(e,to,_inPlace,isMainFrame)=>{if((isMainFrame??e.isMainFrame??true)&&!navigationAllowed(url,typeof to==='string'?to:e.url)){e.preventDefault();fail(state,'Provider redirected outside the authorized title.');}});
    wc.on('did-finish-load',()=>{
      const msg=resumeMessage(source,resume);
      if(msg&&current===state)wc.send('sh:provider-command',msg);
    });
    wc.on('did-fail-load',(_e,code,_description,_url,isMainFrame)=>{if(isMainFrame&&code!==-3)fail(state,'External player could not load.');});
    wc.on('render-process-gone',()=>fail(state,'External player stopped unexpectedly.'));
    wc.on('unresponsive',()=>fail(state,'External player stopped responding.'));
    state.timer=setInterval(async()=>{
      if(current!==state||state.reading)return;
      if(!state.visible){state.lastAdvance=now();return;}
      const elapsed=now()-state.lastAdvance;
      if(state.automatic&&!(state.started&&state.paused)&&elapsed>(state.started?22000:state.source.requiresGesture?15000:state.source.experimental?14000:18000)){
        fail(state,'External player did not advance. Trying another source.');return;
      }
      if(!navigationAllowed(url,wc.getURL()))return;
      state.reading=true;
      try{
        // A recent identity-bearing provider event is preferred. DOM samples
        // prove liveness only, not the identity of a movie versus an ad.
        const sample=await wc.executeJavaScriptInIsolatedWorld(1001,[{code:SAMPLE_JS}]);
        if(now()-state.lastVerified>6000)advance(state,sample,false);
      }catch{/* not ready or media nested in a different origin */}
      finally{state.reading=false;}
    },1000);
    wc.loadURL(url.href).catch(()=>fail(state,'External player could not load.'));
    publish(state,{type:'loading',provider:source.providerId});
  }
  function bounds(args){
    if(!current||args?.requestId!==current.requestId)return;
    const zoom=window.webContents?.getZoomFactor?.()||1;
    const b=validBounds(Object.fromEntries(Object.entries(args.bounds||{}).map(([k,v])=>[k,v*zoom])),window.getContentBounds());
    const wasVisible=current.visible;current.visible=Boolean(b&&args.visible!==false);
    if(b)current.view.setBounds(b);
    current.view.setVisible(current.visible);if(current.visible&&!wasVisible)current.lastAdvance=now();
  }
  function message(event,raw){
    const state=current;
    if(!state||event.sender!==state.view.webContents||event.senderFrame!==state.view.webContents.mainFrame||!navigationAllowed(state.url,event.senderFrame.url))return;
    if(typeof raw!=='string'||raw.length>12000)return;
    const sentinel={};
    let decoded;
    try{decoded=decode({origin:state.url.origin,source:sentinel,data:raw},sentinel,state.source,state.target);}catch{return;}
    if(!decoded)return;
    if(decoded.event==='error'){fail(state,'External player reported a playback failure.');return;}
    if(decoded.event==='ready'){const msg=state.started?null:resumeMessage(state.source,state.resume);if(msg)state.view.webContents.send('sh:provider-command',msg);return;}
    const verified=!decoded.unverifiedTitle;
    if(state.automatic&&state.target.type==='tv'&&!verified)return;
    if(decoded.event==='ended'){if(verified&&state.started&&state.verifiedDuration>0){publish(state,{type:'ended',duration:state.verifiedDuration});dispose();}return;}
    if(!validSample({time:decoded.time,duration:decoded.duration,paused:decoded.event==='pause'}))return;
    if(verified){state.lastVerified=now();state.verifiedDuration=decoded.duration;}
    advance(state,{time:decoded.time,duration:decoded.duration,paused:decoded.event==='seeked'?state.paused:decoded.event==='pause',seeked:decoded.event==='seeked',ended:false},verified);
  }
  return {open,bounds,message,close:requestId=>{if(!requestId||(current?.requestId===requestId||pending===requestId))dispose();},dispose};
}
module.exports={createProviderController,SAMPLE_JS};
