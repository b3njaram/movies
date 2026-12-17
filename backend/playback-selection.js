import {episodeEvidence,matchesEpisode} from './episode-match.js';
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

export function pickPlayableFile(fileStats, season, episode, releaseTitle = '') {
  if (!Array.isArray(fileStats)) return null;
  const videos = fileStats
    .map(f => ({ ...f, path: String(f.path || f.name || '') }))
    .filter(f => VIDEO_EXT.test(f.path) && !/(?:^|[\s._/-])sample(?:[\s._/-]|$)/i.test(f.path))
    .filter(f => !Number.isFinite(Number(f.length)) || Number(f.length) <= 0 || Number(f.length) >= MIN_VIDEO_FILE_BYTES);
  if (!videos.length) return null;
  const largest = arr => [...arr].sort((a, b) => (Number(b.length) || 0) - (Number(a.length) || 0))[0];
  if (season == null || episode == null) return largest(videos);
  const s = Number(season), e = Number(episode);
  if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || s < 0 || e < 1) return null;
  // Parse the actual filename, not its containing folder. A season-pack
  // folder named S01E01 must not turn every file inside it into episode one.
  const entries=videos.map(f=>({f,e:episodeEvidence(f.path.split(/[\\/]/).pop())}));
  const hits=entries.filter(({f,e:ev})=>{
    if(ev.kind!=='episode')return false;
    if(ev.season!==null)return matchesEpisode(ev,s,e);
    const parent=f.path.split(/[\\/]/).slice(0,-1).reverse().map(episodeEvidence).find(x=>x.kind==='pack'&&x.season!==null);
    if(parent)return matchesEpisode({...ev,season:parent.season},s,e);
    const release=episodeEvidence(releaseTitle);
    if(release.kind==='pack'&&release.season!==null)return matchesEpisode({...ev,season:release.season},s,e);
    return matchesEpisode(ev,s,e);
  });
  if(hits.length)return largest(hits.map(x=>x.f));
  // Only trust an untagged singleton when the verified release name is an
  // exact episode. No largest-file fallback for unknown or conflicting packs.
  if(entries.length===1&&entries[0].e.kind==='unknown'&&matchesEpisode(episodeEvidence(releaseTitle),s,e))return entries[0].f;
  return null;
}
