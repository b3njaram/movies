import React,{useState,useEffect} from 'react';
import {api} from './api';
import {useLocale} from './locale';

const example={providers:[{id:'my-provider',name:'My provider',endpoint:'https://catalog.example.com/streams',mediaHosts:['video.example.com']}]};
export default function HttpProvidersAdmin(){
  const {t}=useLocale();
  const [draft,setDraft]=useState('');
  const [version,setVersion]=useState(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [count,setCount]=useState(null);
  const [presets,setPresets]=useState([]);
  const [selected,setSelected]=useState([]);
  const [titleKeys,setTitleKeys]=useState('');
  const [authorized,setAuthorized]=useState(false);
  const addPresets=()=>{
    setError('');setNotice('');
    try{
      const keys=[...new Set(titleKeys.trim().split(/[\s,]+/).filter(Boolean))];
      if(!authorized||!keys.length||keys.some(k=>! /^(?:movie:[1-9]\d*|tv:[1-9]\d*:s(?:0|[1-9]\d*)e[1-9]\d*)$/.test(k)))
        throw new Error('Confirm permission and enter valid movie or episode IDs.');
      const config=JSON.parse(draft);
      const existing=Array.isArray(config.webProviders)?config.webProviders:[];
      const chosen=selected.filter(id=>presets.some(p=>p.id===id&&p.mode!=='unsupported'&&!p.requiresImdb));
      const entries=chosen.map(id=>({id,authorized:true,titles:[...new Set([...(existing.find(p=>p.id===id)?.titles||[]),...keys])]}));
      setDraft(JSON.stringify({...config,webProviders:[...existing.filter(p=>!chosen.includes(p.id)),...entries]},null,2));
      setNotice('Provider presets added to the draft. Save to apply.');
    }catch(e){setError(e.message);}
  };
  const load=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await api('/api/admin/http-providers');setDraft(JSON.stringify(d.config,null,2));setVersion(d.version);setCount((d.config.providers?.length||0)+(d.config.webProviders?.length||0));setPresets(d.presets||[]);}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  useEffect(()=>{void load();},[]);
  const save=async(e)=>{
    e.preventDefault();
    setBusy(true);setError('');setNotice('');
    try{
      let config;
      try{config=JSON.parse(draft);}catch{throw new Error('Invalid HTTP provider configuration.');}
      const d=await api('/api/admin/http-providers',{method:'PUT',body:{config,version}});
      setDraft(JSON.stringify(d.config,null,2));setVersion(d.version);setCount(d.config.providers.length+(d.config.webProviders?.length||0));setPresets(d.presets||[]);setNotice('HTTP providers saved.');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  return <section className="mt-6 rounded-lg border border-white/10 bg-[#1b1b1b] p-4 sm:p-6">
    <h2 className="text-lg font-semibold">{t('HTTP/HLS providers')}</h2>
    <p className="my-2 text-sm text-white/60">{t('Add authorized media providers here. Saved files play first, then HTTP/HLS, web players with automatic fallback, and torrents.')}</p>
    {count===0&&<p className="my-2 text-sm text-amber-300">{t('No providers configured. Torrent playback remains available.')}</p>}
    {error&&<p role="alert" className="my-2 text-red-300">{t(error)}</p>}
    {notice&&<p role="status" className="my-2 text-green-300">{t(notice)}</p>}
    <div className="mb-4 mt-4 rounded border border-white/10 bg-black/20 p-3">
      <h3 className="font-semibold">{t('External web player presets')}</h3>
      <p className="my-2 text-xs text-white/60">{t('Only enable titles you are authorized to embed. External players have their own controls, ads and availability; they are not native HTTP/HLS sources.')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {presets.map(p=><label key={p.id} className="flex items-center gap-2 rounded border border-white/10 px-3 py-2 text-sm">
          <input type="checkbox" disabled={busy||p.mode==='unsupported'||p.requiresImdb} checked={selected.includes(p.id)}
            onChange={e=>setSelected(v=>e.target.checked?[...v,p.id]:v.filter(id=>id!==p.id))}/>
          <span className="flex-1">{p.name}</span>
          <span className="text-xs text-white/50">{t(p.mode==='unsupported'?'Not supported':p.requiresImdb?'IMDb mapping in JSON':p.mode==='automatic'?'Automatic fallback':'Manual only')}</span>
        </label>)}
      </div>
      <label className="mt-3 block text-sm">{t('Authorized title keys')}
        <textarea rows={2} value={titleKeys} onChange={e=>setTitleKeys(e.target.value)} placeholder="movie:123, tv:456:s1e2" className="mt-1 w-full rounded bg-[#272727] p-2 font-mono text-xs"/>
      </label>
      <label className="my-2 flex items-start gap-2 text-sm"><input type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/>
        {t('I have permission to embed these titles through the selected providers.')}</label>
      <button type="button" disabled={busy||version===null||!selected.length||!authorized||!titleKeys.trim()} className="rounded border border-white/30 px-3 py-2 text-sm disabled:opacity-40" onClick={addPresets}>{t('Add selected presets')}</button>
    </div>
    <form onSubmit={save}>
      <label className="block text-sm text-white/70">{t('Provider configuration (JSON)')}
        <textarea spellCheck={false} rows={8} className="mt-2 w-full rounded bg-[#272727] p-3 font-mono text-xs" value={draft} disabled={busy||version===null} onChange={e=>setDraft(e.target.value)} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="rounded bg-white px-4 py-2 font-semibold text-black disabled:opacity-50" disabled={busy||version===null} type="submit">{t('Save')}</button>
        <button className="rounded border border-white/30 px-4 py-2 disabled:opacity-50" disabled={busy} type="button" onClick={load}>{t('Refresh')}</button>
        {count===0&&<button className="rounded border border-white/30 px-4 py-2" disabled={busy} type="button" onClick={()=>setDraft(JSON.stringify(example,null,2))}>{t('Load example')}</button>}
      </div>
    </form>
  </section>;
}
