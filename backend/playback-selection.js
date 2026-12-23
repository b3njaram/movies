import {episodeEvidence,episodeMatch,episodeScope} from './episode-match.js';
// Pure source and torrent-file selection rules, shared by search and playback.
// Never present subtitle/metadata-only releases as playable videos.
const VIDEO_EXT = /\.(?:mp4|mkv|avi|mov|webm|m4v|ts|wmv)$/i;
const NON_VIDEO_EXT = /\.(?:srt|vtt|ass|ssa|sub|idx|nfo|txt|jpg|jpeg|png|pdf|zip|rar|7z|exe|iso)$/i;
const MIN_RELEASE_BYTES = 8 * 1024 * 1024;
const MIN_VIDEO_FILE_BYTES = 2 * 1024 * 1024;

export function isLikelyVideoRelease(title, sizeBytes) {
  const name = String(title || '').trim();
  if (!name || NON_VIDEO_EXT.test(name)) return false;
  const size = Number(sizeBytes);
  if (Number.isFinite(size) && size > 0 && size < MIN_RELEASE_BYTES) return false;
  // Some subtitle torrents end in a language tag followed by "srt" without a dot.
  if (/(?:^|[\s._-])(?:srt|vtt|subrip|subtitles?)(?:\s*)$/i.test(name)) return false;
  return true;
}

export function isBrowserIncompatibleContainer(name) {
  // These are valid video files, but are rarely supported by an HTML5 video element.
  return /\.(?:avi|wmv)$/i.test(String(name || '').trim());
}

export function matchingPlayableFiles(fileStats, season, episode, releaseTitle = '', context = null) {
  if (!Array.isArray(fileStats)) return [];
  const videos = fileStats
    .map(f => ({ ...f, path: String(f.path || f.name || '') }))
    .filter(f => VIDEO_EXT.test(f.path) && !/(?:^|[\s._/-])sample(?:[\s._/-]|$)/i.test(f.path))
    .filter(f => !Number.isFinite(Number(f.length)) || Number(f.length) <= 0 || Number(f.length) >= MIN_VIDEO_FILE_BYTES);
  if (!videos.length) return [];
  if (season == null && episode == null) return videos;
  if (season == null || episode == null) return [];
  const s = Number(season), e = Number(episode);
  if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || s < 0 || e < 1) return [];
  const release=episodeEvidence(releaseTitle);
  const pack=release.kind==='pack';
  const releaseScope=episodeScope(releaseTitle,s,context,{collection:pack,extras:pack});
  if(!releaseScope.ok||release.kind==='ambiguous')return [];
  if(release.kind==='episode'&&!episodeMatch(releaseTitle,s,e,{context}))return [];
  const hits=[];
  const entries=videos.map(f=>({f,segments:f.path.split(/[\\/]/)}));
  for(const {f,segments} of entries){
    const leaf=segments.at(-1);
    const ancestors=segments.slice(0,-1);
    const parent=ancestors.map(name=>episodeScope(name,s,context,{collection:true,extras:true}));
    if(parent.some(p=>!p.ok)||ancestors.some(name=>{const ev=episodeEvidence(name);return ev.kind==='episode'&&!episodeMatch(name,s,e,{context,inheritedSeason:parent.some(p=>p.provenSeason)});}))continue;
    const leafScope=episodeScope(leaf,s,context);
    if(!leafScope.ok)continue;
    const inherited=parent.some(p=>p.provenSeason)||(!releaseScope.collection&&releaseScope.provenSeason);
    if(episodeMatch(leaf,s,e,{context,inheritedSeason:inherited})){
      // In a multi-season collection, a bare E01 cannot establish which
      // season it belongs to, even when season one was requested.
      const ev=episodeEvidence(leaf);
      if((releaseScope.collection||parent.some(p=>p.collection))&&!inherited&&!leafScope.provenSeason&&ev.season===null&&!ev.absolute)continue;
      const confidence=ev.season!==null?3:ev.absolute||leafScope.provenSeason||inherited?2:1;
      hits.push({...f,episodeConfidence:confidence});
    }else if(entries.length===1&&episodeEvidence(leaf).kind==='unknown'&&release.kind==='episode'&&episodeMatch(releaseTitle,s,e,{context})){
      hits.push({...f,episodeConfidence:0});
    }
  }
  return hits;
}
export function pickPlayableFile(fileStats, season, episode, releaseTitle = '', context=null) {
  return matchingPlayableFiles(fileStats,season,episode,releaseTitle,context)
    .sort((a,b)=>(b.episodeConfidence??0)-(a.episodeConfidence??0)||(Number(b.length)||0)-(Number(a.length)||0))[0]||null;
}
