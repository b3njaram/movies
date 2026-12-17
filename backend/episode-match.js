// Shared release-title and file-name episode evidence. Never infer an episode
// from resolution, year, file order or file size.
export function episodeEvidence(input) {
  const name=String(input||'').replace(/\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv)$/i,'');
  const explicit=[...name.matchAll(/\bs(\d{1,2})[ ._-]*e(\d{1,4})(?!\d)|\b(\d{1,2})x(\d{1,4})(?!\d)|\bseason[ ._-]*(\d{1,2})[ ._/-]+(?:episode|ep|e)[ ._-]*(\d{1,4})(?!\d)/gi)];
  if(explicit.length) {
    const pairs=explicit.map(m=>({season:Number(m[1]??m[3]??m[5]),episode:Number(m[2]??m[4]??m[6])}));
    const first=pairs[0];
    const rest=name.slice(explicit[0].index+explicit[0][0].length);
    if(pairs.some(p=>p.season!==first.season||p.episode!==first.episode)||/^(?:[ ._-]*e\d|[ ._-]*-[ ._-]*(?:e)?\d{1,4}(?!\d|p\b|i\b))/i.test(rest))return {kind:'ambiguous'};
    return {kind:'episode',...first};
  }
  const loose=[...name.matchAll(/\b(?:episode|ep)[ ._-]*(\d{1,4})(?!\d)|(?:^|\s)-\s*(\d{1,4})(?:v\d+)?(?=\s|\[|\(|$)/gi)];
  if(loose.length){
    const nums=loose.map(m=>Number(m[1]??m[2]));
    const rest=name.slice(loose[0].index+loose[0][0].length);
    if(nums.some(n=>n!==nums[0])||/^\s*[-~]\s*\d/.test(rest))return {kind:'ambiguous'};
    if(nums[0]>=1900&&nums[0]<=2099||[480,576,720,1080,2160].includes(nums[0]))return {kind:'unknown'};
    const s=name.match(/\b(?:season[ ._-]*|s)(\d{1,2})\b/i);
    return {kind:'episode',season:s?Number(s[1]):null,episode:nums[0]};
  }
  const s=name.match(/\b(?:season[ ._-]*|s)(\d{1,2})\b/i);
  if(s)return {kind:'pack',season:Number(s[1])};
  if(/\b(?:complete|collection|all[ ._-]seasons|batch)\b/i.test(name))return {kind:'pack',season:null};
  return {kind:'unknown'};
}

export function matchesEpisode(evidence, season, episode, {absoluteEpisode=null}={}) {
  if(evidence.kind!=='episode'||!Number.isSafeInteger(Number(season))||!Number.isSafeInteger(Number(episode))||Number(episode)<1||Number(season)<0)return false;
  if(evidence.season!==null)return evidence.season===Number(season)&&evidence.episode===Number(episode);
  // A seasonless number is safe in season one, or with a deliberately
  // supplied absolute number from a verified episode mapping.
  return (Number(season)===1&&evidence.episode===Number(episode))||
    (absoluteEpisode!=null&&evidence.episode===Number(absoluteEpisode));
}

export function eligibleEpisodeRelease(title, season, episode, options={}) {
  const e=episodeEvidence(title);
  if(e.kind==='episode')return matchesEpisode(e,season,episode,options);
  if(e.kind==='pack')return e.season===null||e.season===Number(season);
  return false;
}
