import React,{useEffect,useRef,useState} from 'react';
import {useLocale} from './locale';
import {getProfileId} from './api';

// The actual provider occupies a native Electron view, not an iframe in the UI.
export default function NativeWebPlayer({source,spec,resumeAt,onProgress,onFail,onFinished,onBack,onSources,onTorrent,onSave,onRestart,automatic,suspended}){
  const {t}=useLocale(),host=useRef(null),callbacks=useRef(null),hidden=useRef(suspended),active=useRef(null);
  callbacks.current={onProgress,onFail,onFinished};hidden.current=suspended;
  const [started,setStarted]=useState(false);
  function place(){
    if(!active.current||!host.current)return;
    const r=host.current.getBoundingClientRect();
    window.streamHubDesktop.providerBounds({requestId:active.current,bounds:{x:r.x,y:r.y,width:r.width,height:r.height},visible:!hidden.current&&!document.hidden});
  }
  useEffect(()=>{
    const bridge=window.streamHubDesktop,id=crypto.randomUUID();let closed=false;
    active.current=id;setStarted(false);
    const fail=reason=>{if(!closed){closed=true;bridge.closeProvider(id);callbacks.current.onFail(reason);}};
    const unsubscribe=bridge.onProvider(e=>{
      if(closed||e.requestId!==id)return;
      if(e.type==='failure')fail(e.reason);
      else if(e.type==='playing')setStarted(true);
      else if(e.type==='progress')callbacks.current.onProgress(e.position,e.duration,e.paused,e.verified===true,e.seeked===true);
      else if(e.type==='ended'){closed=true;callbacks.current.onFinished(e.duration);}
    });
    const observer=new ResizeObserver(place);observer.observe(host.current);
    window.addEventListener('resize',place);document.addEventListener('visibilitychange',place);
    const target={type:spec.type,tmdbId:spec.tmdbId,season:spec.season,episode:spec.episode};
    bridge.openProvider({requestId:id,link:source.link,spec:target,profileId:String(getProfileId()||''),resume:resumeAt,automatic})
      .then(()=>{if(!closed)place();else bridge.closeProvider(id);})
      .catch(e=>fail(e.message||'External player could not open.'));
    return()=>{closed=true;active.current=null;unsubscribe();observer.disconnect();window.removeEventListener('resize',place);document.removeEventListener('visibilitychange',place);bridge.closeProvider(id);};
  },[source.link,spec.type,spec.tmdbId,spec.season,spec.episode,resumeAt,automatic]);
  useEffect(()=>{place();},[suspended]);
  return <div className="flex h-full flex-col bg-black text-white">
    <header className="flex flex-wrap items-center gap-3 border-b border-white/15 px-3 py-2 sm:px-5">
      <button className="rounded border border-white/30 px-3 py-2" onClick={onBack}>{t('Go back')}</button>
      <div className="min-w-0 flex-1"><p className="truncate font-semibold">{spec.title}</p><p className="text-xs text-white/60">{source.title} · {t('External web player')}</p></div>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onSources}>{t('Sources')}</button>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onRestart}>{t('Start over')}</button>
      <button className="rounded border border-white/30 px-3 py-2" onClick={onSave}>{t('Save to server')}</button>
      <button className="rounded bg-white px-3 py-2 font-semibold text-black" onClick={onTorrent}>{t('Use torrent instead')}</button>
    </header>
    <div ref={host} className="relative min-h-0 flex-1"/>
    <p className="px-3 py-1 text-center text-xs text-white/60" role="status">{t(started?'External playback is controlled by the provider.':automatic?'Press play if the provider requires it. StreamHub will switch if playback does not start.':'Use the provider’s own controls; playback and resume may not be verified.')}</p>
  </div>;
}
