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
  const load=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await api('/api/admin/http-providers');setDraft(JSON.stringify(d.config,null,2));setVersion(d.version);setCount(d.config.providers?.length||0);}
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
      setDraft(JSON.stringify(d.config,null,2));setVersion(d.version);setCount(d.config.providers.length);setNotice('HTTP providers saved.');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  return <section className="mt-6 rounded-lg border border-white/10 bg-[#1b1b1b] p-4 sm:p-6">
    <h2 className="text-lg font-semibold">{t('HTTP/HLS providers')}</h2>
    <p className="my-2 text-sm text-white/60">{t('Add authorized direct media providers here. Saved files play first, then HTTP/HLS, then torrents.')}</p>
    {count===0&&<p className="my-2 text-sm text-amber-300">{t('No providers configured. Torrent playback remains available.')}</p>}
    {error&&<p role="alert" className="my-2 text-red-300">{t(error)}</p>}
    {notice&&<p role="status" className="my-2 text-green-300">{t(notice)}</p>}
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
