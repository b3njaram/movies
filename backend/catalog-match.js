// Match search-style media catalogs without guessing an anime's local episode
// or part numbering. The catalog must supply canonical TMDB coordinates.
// A result with the right words but another series/season/episode is a miss;
// media URLs are subsequently validated by the existing host-allowlist logic.
const number=value=>typeof value==='number'&&Number.isSafeInteger(value)?value:
  typeof value==='string'&&/^(?:0|[1-9]\d*)$/.test(value)&&Number.isSafeInteger(Number(value))?Number(value):null;
export function matchCatalogSources(matches,target){
  if(!Array.isArray(matches)||matches.length>100)return null;
  const candidates=matches.filter(row=>row&&row.type===target.type&&number(row.tmdbId)===target.tmdbId);
  if(candidates.length!==1)return [];
  const item=candidates[0];
  if(target.type==='movie')return Array.isArray(item.sources)?item.sources:[];
  if(!Array.isArray(item.episodes)||item.episodes.length>10000)return [];
  // Both coordinates must be explicit. Never treat a local episode 1,
  // arc/part number, an array index, or an absolute number as season 1.
  const episodes=item.episodes.filter(row=>row&&number(row.season)===target.season&&number(row.episode)===target.episode);
  return episodes.length===1&&Array.isArray(episodes[0].sources)?episodes[0].sources:[];
}
