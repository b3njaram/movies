import React,{useEffect,useMemo,useRef,useState} from 'react';
import {useLocale} from './locale';
import {decodeWebMessage,resumeMessage,webUrl,externalStartupMs} from './web-playback';

// The embedded provider retains its own UI and media stack. StreamHub
// observes only its documented, source-validated postMessage events.
export default function EmbeddedWebPlayer({source,spec,resumeAt,onProgress,onFail,onFinished,onBack,onSources,onTorrent,onSave,onRestart,automatic}){
  const {t}=useLocale();
  const frame=useRef(null);
  const callbacks=useRef(null);
  callbacks.current={onProgress,onFail,onFinished};
  const [started,setStarted]=useState(false);
  const [message,setMessage]=useState('');
  const origin=useMemo(()=>webUrl(source,resumeAt),[source.link,resumeAt]);
  const tracker=useRef(null);
  useEffect(()=>{
    setStarted(false);setMessage('');
    if(!origin){callbacks.current.onFail('Invalid web player.');return;}
    const state={lastAdvance:Date.now(),navigationAt:0,loads:0,lastPosition:null,duration:0,started:false,paused:false,closed:false,resumeSent:false,resuming:resumeAt>0&&source.protocol!=='none',verifiedResume:resumeAt<=0||source.protocol==='none',verifiedPosition:null};
    tracker.current=state;
    const stop=reason=>{
      if(state.closed)return;
      state.closed=true;
      callbacks.current.onFail(reason);
    };
    const postResume=()=>{
      const msg=resumeMessage(source,resumeAt);
      if(msg&&frame.current?.contentWindow&&!state.resumeSent){
        frame.current.contentWindow.postMessage(msg,origin.origin);
        state.resumeSent=true;
      }
    };
    // VidRift accepts a queued seek at frame load; Vidlove needs its first
    // playback event. VidSrc and VidNest accept their documented URL offset.
    state.onLoad=()=>{
      state.loads++;
      // Cross-origin iframe load also fires for browser-generated DNS and
      // network error pages. Never treat load as confirmation of playback.
      if(state.loads>1&&state.started){
        state.navigationAt=Date.now();
        state.paused=false;
      }
      if(source.protocol==='vidrift')postResume();
    };
    const receive=e=>{
      if(state.closed)return;
      const decoded=decodeWebMessage(e,frame.current?.contentWindow,source,spec);
      if(!decoded)return;
      const {event,time,duration,unverifiedTitle=false}=decoded;
      if(event==='ready'){if(source.protocol==='devideosrc')postResume();return;}
      if(event==='error'){stop('External player reported a playback failure.');return;}
      if(automatic&&spec.type==='tv'&&unverifiedTitle)return;
      if(event==='ended'){
        if(state.started&&state.duration>0&&!unverifiedTitle){state.closed=true;callbacks.current.onFinished(state.duration);}
        else if(state.started&&unverifiedTitle){state.closed=true;setMessage('Playback ended in the external player.');}
        return;
      }
      if(duration)state.duration=duration;
      if(state.resuming){
        if(['vidlove','vidfast','devideosrc'].includes(source.protocol)&&!state.resumeSent){postResume();return;}
        if(time<resumeAt-3)return; // do not overwrite saved progress before the provider seeks
        state.resuming=false;
        state.lastPosition=time;
      }
      if(!unverifiedTitle&&!state.verifiedResume){
        if(time<resumeAt-3)return;
        state.verifiedResume=true;
      }
      const seeked=event==='seeked'||(!unverifiedTitle&&state.verifiedPosition!==null&&time<state.verifiedPosition-.5);
      if(!unverifiedTitle)state.verifiedPosition=time;
      if(event==='pause'){state.paused=true;}
      if(event==='play'||event==='progress'){state.paused=false;}
      if(event==='seeked'){
        state.lastPosition=time;state.lastAdvance=Date.now();
      }
      if(event==='progress'){
        if(state.lastPosition!==null&&time>state.lastPosition+.15){
          state.lastAdvance=Date.now();state.navigationAt=0;
          if(!state.started){state.started=true;setStarted(true);}
        }
        state.lastPosition=time;
      }
      if(state.started&&state.duration>0&&Number.isFinite(time)){
        callbacks.current.onProgress(time,state.duration,state.paused,!unverifiedTitle,seeked);
      }
    };
    const timer=setInterval(()=>{
      if(state.closed)return;
      if(document.hidden){state.lastAdvance=Date.now();if(state.navigationAt)state.navigationAt=Date.now();return;}
      if(state.navigationAt&&Date.now()-state.navigationAt>8000){stop('External player reloaded without playback. Trying another source.');return;}
      if(state.started&&state.paused)return;
      const elapsed=Date.now()-state.lastAdvance;
      if((automatic||source.autoEligible)&&elapsed>(state.started?15000:externalStartupMs(source)))stop('External player did not advance. Trying another source.');
      else if(!automatic&&!state.started&&elapsed>24000)setMessage('Playback has not been verified. Use the player controls or switch sources.');
    },1000);
    window.addEventListener('message',receive);
    return()=>{state.closed=true;clearInterval(timer);window.removeEventListener('message',receive);tracker.current=null;};
  },[origin,source.link,source.protocol,spec.type,spec.tmdbId,spec.season,spec.episode,resumeAt,automatic]);
  return <div className="flex h-full flex-col bg-black text-white">
    <header className="flex flex-wrap items-center gap-3 border-b border-white/15 px-3 py-2 sm:px-5">
      <button className="rounded border border-white/30 px-3 py-2" onClick={onBack}>{t('Go back')}</button>
      <div className="min-w-0 flex-1"><p className="truncate font-semibold">{spec.title}</p><p className="text-xs text-white/60">{source.title} · {t('External web player')}</p></div>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onSources}>{t('Sources')}</button>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onRestart}>{t('Start over')}</button>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onSave}>{t('Save to server')}</button>
      <button className="rounded bg-white px-3 py-2 font-semibold text-black" onClick={onTorrent}>{t('Use torrent instead')}</button>
    </header>
    <div className="relative min-h-0 flex-1">
      {origin&&<iframe ref={frame} src={origin.href} title={source.title+' video player'}
        className="absolute inset-0 h-full w-full border-0"
        sandbox="allow-scripts allow-same-origin"
        allow="autoplay; fullscreen; picture-in-picture" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={()=>tracker.current?.onLoad?.()} onError={()=>callbacks.current.onFail('External player could not load. Trying another source.')}/>}
    </div>
    <p className="px-3 py-1 text-center text-xs text-white/60" role="status">
      {t(message||(!started?(automatic?(source.requiresGesture?'Press play if the provider requires it. StreamHub will switch if playback does not start.':'Waiting for confirmed playback…'):'Use the provider’s own controls; playback and resume may not be verified.'):'External playback is controlled by the provider.'))}
    </p>
  </div>;
}
