import { Localized } from './locale';
import HttpSourceStatus from './HttpSourceStatus';
import React, { useEffect, useMemo, useState } from 'react';
import { api, BASE } from './api';
import {discoverHttp,sourceQuery,httpDiscoveryStatus} from './http-playback';
import {isExternalSource,isWebSource} from './web-playback';
import { scanSource, serialSourceCheck, applyProbedLanguage } from './source-check';
import { contentKeyOf } from './utils';
import { useApp } from './context';
import { DownloadIcon, PlayIcon, VolumeIcon, WarningIcon } from './Icons';
import { cx } from './utils';
import { getRankedSources, getQualityPref, setQualityPref } from './compat';
import { useLocale } from './locale';
import {useTorrentExclusions,isExcluded,ExcludeSourceButton,ExcludedSources} from './source-exclusions';

const QUALITY_STYLE = {
  '2160p': 'bg-purple-600',
  '1080p': 'bg-emerald-600',
  '720p': 'bg-sky-600',
  '480p': 'bg-zinc-600',
  SD: 'bg-zinc-700',
};

const SAFE_AUDIO = new Set(['AAC', 'Opus', 'MP3']);

// Audio language of a release, e.g. EN, ES·LAT, EN+ES·LAT. Green = matches your preference.
export function LangChip({ lang, langMatch, langAssumed, className = '' }) {
  if (!lang) return null;
  const tone =
    langMatch === 'preferred'
      ? 'border-emerald-500/70 text-emerald-400'
      : langMatch === 'other'
        ? 'border-red-400/60 text-red-300'
        : 'border-white/30 text-white/70';
  return (
    <span
      className={cx('rounded border px-1.5 py-px text-[10px] font-bold leading-4', tone, langAssumed && 'opacity-70', className)}
      title={
        langAssumed
          ? 'No audio language is confirmed by the release name'
          : langMatch === 'other'
            ? 'Not in your preferred language'
            : 'Audio language'
      }
    >
      {lang}
      {langAssumed ? '?' : ''}
    </span>
  );
}

// English / Español switch for the profile's preferred audio language.
export function LangToggle({ className = '' }) {
  const { profile, setLang } = useApp();
  const { t } = useLocale();
  if (!profile || !setLang) return null;
  const btn = (code, label) => (
    <button
      key={code}
      onClick={() => setLang(code)}
      aria-pressed={profile.lang === code}
      className={cx(
        'px-3 py-1 text-xs font-bold transition-colors',
        profile.lang === code ? 'bg-white text-black' : 'text-white/70 hover:bg-white/10'
      )}
    >
      {label}
    </button>
  );
  return (
    <div className={cx('flex items-center gap-2 text-xs text-[#b3b3b3]', className)}>
      {t('Preferred audio language')}
      <span className="flex overflow-hidden rounded border border-white/30">
        {btn('en', 'English')}
        {btn('es', 'Español')}
      </span>
    </div>
  );
}

const STATUS = {
  playing: { text: '▶ Playing', cls: 'bg-emerald-500/20 text-emerald-300' },
  trying: { text: 'Trying…', cls: 'bg-sky-500/20 text-sky-300' },
  failed: { text: '✕ Would not play', cls: 'bg-red-500/20 text-red-300' },
  switched: { text: 'Replaced', cls: 'bg-white/10 text-white/60' },
};

// One release found on the indexers: play, audio fix, device download or server save.
export function SourceRow({ source, onPick, onPickFix, onDownload, onSave, onExclude, check = null, status = null, compact = false }) {
  const { t } = useLocale();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving || !onSave) return;
    setSaving(true);
    try { await onSave(source); }
    finally { setSaving(false); }
  };
  const direct=isExternalSource(source);
  const safeAudio = SAFE_AUDIO.has(source.audio);
  const st = status && STATUS[status.status];
  return (
    <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 rounded px-3 py-2.5 transition-colors hover:bg-white/[0.07]', !compact && !onSave && 'sm:flex-nowrap')}>
      <span className={cx('w-[52px] shrink-0 rounded px-1.5 py-0.5 text-center text-[11px] font-bold', QUALITY_STYLE[source.quality] || 'bg-zinc-700')}>
        {source.quality}
      </span>

      <button onClick={() => onPick(source)} className={cx('min-w-0 flex-1 text-left', compact ? 'basis-[70%]' : 'basis-[55%]')}>
        <span className="line-clamp-2 break-all text-[13px] leading-snug text-white">{source.title}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#9a9a9a]">
          <LangChip lang={source.lang} langMatch={source.langMatch} langAssumed={source.langAssumed} />
          {source.langProbed && <span>{t('Audio track metadata')}</span>}
          <span>{source.size}</span>
          {!direct && <span className="text-emerald-400">▲ {source.seeders}</span>}
          <span>{source.indexer}</span>
          {source.codec && <span>{source.codec}</span>}
          {source.source && <span>{source.source}</span>}
          {isWebSource(source)&&<span>{t(source.autoEligible===false?'Manual only':source.requiresGesture?'Automatic attempt · may need play':source.experimental?'Automatic attempt · experimental':source.autoEligible?'Automatic fallback':'Manual only')}</span>}
          {source.audio && (
            <span className={cx('font-bold', safeAudio ? 'text-emerald-400' : 'text-amber-400')} title={safeAudio ? 'Plays everywhere' : 'This audio format is silent in many browsers'}>
              {source.audio}
            </span>
          )}
          {st && <span className={cx('rounded px-1.5 py-px font-bold', st.cls)}>{t(st.text)}</span>}
        </span>
        {check && <span className={cx('mt-1 block text-xs font-semibold', check.state === 'direct' || check.state === 'repair' ? 'text-emerald-400' : check.state === 'failed' ? 'text-red-300' : 'text-amber-300')} role="status">{t({
          waiting: 'Waiting to test', checking: 'Testing playback…', direct: 'Browser playback tested',
          repair: 'Plays with audio fix', uncertain: 'Playback not verified', failed: 'Playback test failed'
        }[check.state])}{check.reason ? ` — ${t(check.reason)}` : ''}</span>}
        {status?.reason && <span className="mt-0.5 block text-[11px] text-red-300/80">{status.reason}</span>}
        {(source.deviceWarning ?? source.videoRisk) && (
          <span className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-400">
            <WarningIcon size={12} /> {t('May not play on this device')}
          </span>
        )}
        {!source.videoRisk && source.audioRisk && (
          <span className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-400">
            <WarningIcon size={12} /> <Localized text={"Sound may be missing in some browsers — use Audio fix"} /></span>
        )}
      </button>

      <div className={cx('flex flex-wrap items-center gap-1.5', compact ? 'w-full sm:pl-[64px]' : 'ml-auto')}>
        <button
          onClick={() => onPick(source)}
          className="flex items-center gap-1 rounded bg-white px-3 py-1.5 text-xs font-bold text-black transition-colors hover:bg-white/75"
        >
          <PlayIcon size={13} /> {t('Play')}
        </button>
        {!direct && onPickFix && (
          <button
            onClick={() => onPickFix(source)}
            title="Play with audio fix: keeps the picture as it is and converts the sound to AAC, for releases that play without sound"
            className="flex items-center gap-1 rounded border border-white/40 px-2.5 py-1.5 text-xs font-bold transition-colors hover:border-white hover:bg-white/10"
          >
            <VolumeIcon size={14} /> {t('Audio fix')}
          </button>
        )}
        {!direct && onDownload && (
          <button
            onClick={() => onDownload(source)}
            aria-label={`Download ${source.title}`}
            title="Download this file to this device"
            className="flex h-[30px] w-[30px] items-center justify-center rounded border border-white/40 transition-colors hover:border-white hover:bg-white/10"
          >
            <DownloadIcon size={16} />
          </button>
        )}
        {!direct&&<ExcludeSourceButton source={source} onExclude={onExclude}/>}
        {!direct && onSave && (
          <button
            type="button"
            disabled={saving}
            onClick={save}
            aria-busy={saving}
            title={t('Save this video in the server library')}
            className="rounded border border-white/40 px-2.5 py-1.5 text-xs font-bold transition-colors hover:border-white hover:bg-white/10 disabled:opacity-50"
          >
            {t(saving ? 'Saving…' : 'Save to server')}
          </button>
        )}
      </div>
    </div>
  );
}

export function SkippedNote({ skipped }) {
  if (!skipped?.length) return null;
  return (
    <p className="px-3 pb-2 pt-2 text-[11px] text-[#808080]">
      {skipped.length} provider{skipped.length > 1 ? 's' : ''} <Localized text={"did not answer in time ("} />{skipped.slice(0, 4).join(', ')}
      {skipped.length > 4 ? '…' : ''}<Localized text={"), so this list may be incomplete."} /></p>
  );
}

// Lists releases found through Prowlarr for a movie / episode, best match for your language first.
// `preloaded` lets the player hand over the search it already ran, so the list opens instantly.
export default function SourcePicker({ spec, onPick, onPickFix, onDownload, statusOf, preloaded, inheritedHttpStatus, onExcluded, showLang = true, compact = false, suspended = false, saveOnly = false, className = '' }) {
  const { profile, saveToLibrary } = useApp();
  const onSave = saveToLibrary && spec.tmdbId && (spec.type === 'movie' || (spec.type === 'tv' && spec.season != null && spec.episode != null))
    ? (source) => saveToLibrary(source, spec) : null;
  const lang = profile?.lang || 'en';
  const { t } = useLocale();
  const [quality, setQuality] = useState(getQualityPref);
  const [checks, setChecks] = useState({});
  const [httpStatus,setHttpStatus]=useState(null);
  const [scanPaused, setScanPaused] = useState(false);
  const exclusions=useTorrentExclusions(profile?.id);
  const [refresh,setRefresh]=useState(0);
  const usable = !saveOnly&&!refresh&&preloaded && preloaded.lang === lang ? preloaded : null;
  const [state, setState] = useState(() =>
    usable ? { loading: false, results: usable.results, skipped: usable.skipped || [], error: '' } : { loading: true, results: [], skipped: [], error: '' }
  );

  useEffect(() => {
    if (usable) {
      setState({ loading: false, results: usable.results, skipped: usable.skipped || [], error: '' });
      return undefined;
    }
    let alive = true;
    const controller=new AbortController();
    setState({loading:true,results:[],skipped:[],error:''});
    const params=sourceQuery(spec);
    const tasks=[
      discoverHttp(api,spec,controller.signal),
      api(`/api/sources?${params}`,{signal:controller.signal})
    ];
    // Show direct results immediately even if a torrent indexer is still slow.
    tasks[0].then(d=>{if(alive){setState(v=>({...v,results:d.results||[]}));setHttpStatus(httpDiscoveryStatus(d));}}).catch(e=>{if(alive)setHttpStatus(httpDiscoveryStatus(null,e));});
    Promise.allSettled(tasks).then(([http,torrent])=>{
      if(!alive)return;
      const direct=http.status==='fulfilled'?http.value:{results:[],skipped:[]};
      const peer=torrent.status==='fulfilled'?torrent.value:{results:[],skipped:[]};
      const results=[...(direct.results||[]),...(peer.results||[])];
      setState({loading:false,results,skipped:[...(direct.skipped||[]),...(peer.skipped||[])],
        error:!results.length&&torrent.status==='rejected'?torrent.reason.message:''});
    });
    return ()=>{alive=false;controller.abort();};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.type, spec.title, spec.year, spec.tmdbId, spec.season, spec.episode, lang, usable, refresh]);

  const visibleResults=useMemo(()=>state.results.filter(s=>!isExcluded(exclusions.items,s)&&(!saveOnly||!isExternalSource(s))),[state.results,exclusions.items,saveOnly]);
  const exclude=async source=>{if(await exclusions.exclude(source))onExcluded?.(source);};
  useEffect(() => {
    setChecks({});
    if (state.loading || !exclusions.loaded || !visibleResults.length || suspended || scanPaused) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const ranked = getRankedSources(visibleResults, contentKeyOf(spec));
    const run = async () => {
      for (const source of ranked) {
        if (signal.aborted) return;
        const id = String(source.id);
        try {
          await serialSourceCheck(signal, async () => {
            if (signal.aborted) return;
            setChecks(prev => ({...prev, [id]: {state:'checking'}}));
            const result = await scanSource(source, spec, {api, base:BASE, signal});
            if (!signal.aborted) setChecks(prev => ({...prev, [id]:result}));
          });
        } catch {
          if (!signal.aborted) setChecks(prev => ({...prev, [id]:{state:'uncertain', reason:'Test interrupted'}}));
        }
      }
    };
    void run();
    return () => controller.abort();
  }, [visibleResults, exclusions.loaded, state.loading, suspended, scanPaused, profile?.id, spec.type, spec.tmdbId, spec.season, spec.episode]);

  const checked = Object.values(checks).filter(c => !['waiting','checking'].includes(c.state)).length;
  return (
    <div className={cx('rounded-md bg-[#1f1f1f] p-2', className)}>
      <div className="flex flex-wrap items-center gap-3 px-3 pb-2 pt-1">
        {showLang && <LangToggle />}
        <label className="flex items-center gap-2 text-xs text-[#b3b3b3]">
          {t('Compatible quality')}
          <select aria-label={t('Compatible quality')} className="rounded border border-white/30 bg-[#222] px-2 py-1 text-white"
            value={quality} onChange={(e) => { setQuality(e.target.value); setQualityPref(e.target.value); }}>
            {['auto','2160p','1080p','720p'].map(q => <option key={q} value={q}>{q === 'auto' ? t('Auto') : q === '2160p' ? '4K' : q}</option>)}
          </select>
        </label>
      </div>
      {!inheritedHttpStatus&&<HttpSourceStatus status={httpStatus}/>}
      {state.loading && (
        <div className="flex items-center gap-3 px-3 py-6 text-sm text-[#b3b3b3]">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-nf-red" />
          {t('Searching HTTP and torrent sources…')}
        </div>
      )}
      {state.error && <p className="px-3 py-4 text-sm text-[#e87c03]">{t(state.error)}</p>}
      {!state.loading && !state.error && visibleResults.length === 0 && (
        <p className="px-3 py-4 text-sm text-[#b3b3b3]">{t(saveOnly?'No downloadable sources found for this title.':'No HTTP or torrent sources found for this title.')}</p>
      )}
      {!state.loading && visibleResults.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2 text-xs text-white/60">
          <span>{(scanPaused || suspended) ? t('Playback testing paused') : `${t('Playback tests')}: ${checked}/${visibleResults.length}`}</span>
          <button type="button" disabled={suspended} className="rounded border border-white/30 px-2 py-1 hover:bg-white/10 disabled:opacity-50" onClick={()=>setScanPaused(v=>!v)}>
            {t(scanPaused ? 'Restart tests' : 'Pause tests')}
          </button>
          <p className="w-full">{t('Short muted tests on this browser; full playback and audible sound are not guaranteed.')}</p>
        </div>
      )}
      <div className={cx('thin-scroll', !compact && 'max-h-[340px] overflow-y-auto')}>
        {getRankedSources(visibleResults.map(s=>applyProbedLanguage(s,checks[String(s.id)],lang)), contentKeyOf(spec)).map((s) => (
          <SourceRow key={s.id} source={s} onPick={onPick} onPickFix={onPickFix} onDownload={onDownload} onSave={onSave} onExclude={exclude} check={checks[String(s.id)] || (!scanPaused && !suspended ? {state:'waiting'} : null)} status={statusOf ? statusOf(s) : null} compact={compact} />
        ))}
      </div>
      <ExcludedSources exclusions={exclusions} onRestore={()=>setRefresh(n=>n+1)}/>
      <SkippedNote skipped={state.skipped} />
    </div>
  );
}
