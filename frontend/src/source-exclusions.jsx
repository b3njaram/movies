import React,{useCallback,useEffect,useState} from 'react';
import {api} from './api';
import {useLocale} from './locale';

const eventName='sh:source-exclusions';
const readItems=d=>Array.isArray(d?.items)?d.items:[];
function linkKey(link){
  if(typeof link!=='string')return null;
  try{
    const hash=/^[a-f0-9]{40}$/i.test(link)?link:
      /^magnet:/i.test(link)?new URL(link).searchParams.getAll('xt').find(v=>/^urn:btih:[a-f0-9]{40}$/i.test(v))?.slice(9):null;
    return hash?'btih:'+hash.toLowerCase():null;
  }catch{return null;}
}
export function isExcluded(items,source){
  if(!source||source.kind==='http'||source.kind==='web')return false;
  const keys=[source.exclusionKey,linkKey(source.link),linkKey(source.hash)].filter(Boolean);
  return items.some(row=>keys.includes(row.key)||keys.includes(row.hashKey));
}
export function useTorrentExclusions(profileId){
  const [items,setItems]=useState([]);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let alive=true,updated=false;
    const listener=e=>{if(String(e.detail?.profileId)===String(profileId)){updated=true;setItems(e.detail.items);setLoaded(true);}};
    window.addEventListener(eventName,listener);
    setLoaded(false);setItems([]);setError('');
    api('/api/source-exclusions').then(d=>{if(alive&&!updated){setItems(readItems(d));setLoaded(true);}})
      .catch(e=>{if(alive){setError(e.message);setLoaded(true);}});
    return ()=>{alive=false;window.removeEventListener(eventName,listener);};
  },[profileId]);
  const change=useCallback(async(path,options)=>{
    setError('');
    try{
      const rows=readItems(await api(path,options));
      window.dispatchEvent(new CustomEvent(eventName,{detail:{profileId,items:rows}}));
      return true;
    }catch(e){setError(e.message);return false;}
  },[profileId]);
  return {items,loaded,error,
    exclude:source=>change('/api/source-exclusions',{method:'POST',body:{link:source.link,exclusionKey:source.exclusionKey,title:source.title,hash:source.hash}}),
    restore:key=>change('/api/source-exclusions/'+encodeURIComponent(key),{method:'DELETE'})};
}

export function ExcludeSourceButton({source,onExclude}){
  const {t}=useLocale(),[busy,setBusy]=useState(false);
  if(!onExclude||source.kind==='http'||source.kind==='web')return null;
  return <button type="button" disabled={busy} className="rounded border border-white/30 px-2.5 py-1.5 text-xs font-semibold text-white/70 hover:border-red-400 hover:text-red-300 disabled:opacity-50"
    title={t('Hide this torrent from future scans for this profile')}
    onClick={async()=>{setBusy(true);try{await onExclude(source);}finally{setBusy(false);}}}>
    {t(busy?'Excluding…':'Exclude source')}</button>;
}
export function ExcludedSources({exclusions,onRestore}){
  const {t}=useLocale(),[busy,setBusy]=useState(null);
  return <>
    {exclusions.error&&<p role="alert" className="px-3 py-2 text-xs text-red-300">{t(exclusions.error)}</p>}
    {!!exclusions.items.length&&<details className="mx-3 my-2 rounded border border-white/15 p-2 text-xs">
      <summary className="cursor-pointer text-white/70">{t('Excluded torrents')} ({exclusions.items.length})</summary>
      <div className="mt-2 max-h-52 space-y-2 overflow-auto">
        {exclusions.items.map(row=><div key={row.key} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words text-white/80">{row.title}</span>
          <button type="button" disabled={busy!==null} className="rounded border border-white/30 px-2 py-1 hover:bg-white/10 disabled:opacity-50"
            onClick={async()=>{setBusy(row.key);try{if(await exclusions.restore(row.key))onRestore?.();}finally{setBusy(null);}}}>{t('Restore')}</button>
        </div>)}
      </div>
    </details>}
  </>;
}
