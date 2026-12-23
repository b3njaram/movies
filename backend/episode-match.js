// Release, directory and filename evidence are separate. A local episode
// number inside a part/arc is NOT a TMDB season or absolute episode number.
const norm=s=>String(s||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const unique=a=>[...new Set(a)];
const roman={i:1,ii:2,iii:3,iv:4,v:5,vi:6,vii:7,viii:8,ix:9,x:10,xi:11,xii:12,xiii:13,xiv:14,xv:15};
function markerNumber(v){return /^\d+$/.test(v)?Number(v):roman[v.toLowerCase()];}
function partTags(name){
  return unique([...name.matchAll(/\b(part|cour)[ ._-]*(\d{1,3}|xv|xiv|xiii|xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi)]
    .map(m=>m[1].toLowerCase()+':'+markerNumber(m[2])));
}
function scopeOf(input){
  const name=String(input||'').replace(/_/g,' ');
  const seasons=unique([...name.matchAll(/\b(?:season[ .-]*|s)(\d{1,2})(?=e\d|\b)/gi)].map(m=>Number(m[1])));
  // S01-S05, Season 1 to 5, S01-05, Part 1-6 are collections, not a
  // promise that their first filename is the first episode of the show.
  const seasonRange=[...name.matchAll(/\b(?:season[ .-]*|s)(\d{1,2})\s*(?:[-–—~]|\bto\b|\bthrough\b)\s*(?:season[ .-]*|s)?(\d{1,2})(?!\d|[a-z])/gi)].map(m=>[+m[1],+m[2]]);
  const parts=partTags(name);
  const partRange=/\b(?:part|cour)[ .-]*\d{1,3}\s*(?:[-–—~]|\bto\b)\s*(?:(?:part|cour)[ .-]*)?\d{1,3}\b/i.test(name);
  const extra=/(?:^|[\s.\-\[\]()])(?:ova|oad|ona|specials?|extras?|ncop|nced|creditless|trailer|preview|bonus)(?:[\s.\-\[\]()\d]|$)/i.test(name);
  return {name,seasons,seasonRange,parts,partRange,extra,multiSeason:seasons.length>1||seasonRange.length>0,multiPart:parts.length>1||partRange};
}
export function episodeEvidence(input) {
  const name=String(input||'').replace(/\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv)$/i,'').replace(/_/g,' ');
  const scope=scopeOf(name);
  const explicit=[...name.matchAll(/\bs(\d{1,2})[ .-]*e(\d{1,4})(?:v\d+)?(?!\d)|\b(\d{1,2})x(\d{1,4})(?!\d)|\bseason[ .-]*(\d{1,2})[ ./-]+(?:episode|ep|e)[ .-]*(\d{1,4})(?!\d)/gi)];
  if(explicit.length) {
    const pairs=explicit.map(m=>({season:Number(m[1]??m[3]??m[5]),episode:Number(m[2]??m[4]??m[6])}));
    const first=pairs[0],rest=name.slice(explicit[0].index+explicit[0][0].length);
    if(scope.multiSeason||scope.seasons.some(s=>s!==first.season)||pairs.some(p=>p.season!==first.season||p.episode!==first.episode)||
      /^(?:[ .-]*e\d|[ .-]*[-–—~][ .-]*(?:e)?\d{1,4}(?!\d|p\b|i\b))/i.test(rest))return {kind:'ambiguous'};
    return {kind:'episode',...first};
  }
  const absolute=/\b(?:absolute(?:[ .-]*episode)?|abs)[ .-]*(\d{1,5})(?!\d)/i.exec(name);
  if(absolute&&!scope.multiSeason&&!scope.multiPart)return {kind:'episode',season:null,episode:+absolute[1],absolute:true};
  const loose=[...name.matchAll(/\b(?:episode|episodio|ep)[ .-]*(\d{1,4})(?!\d)|(?:^|\s)-\s*(\d{1,4})(?:v\d+)?(?=\s|\[|\(|$)/gi)];
  // Bare numeric filenames are only accepted when a separate directory or
  // release establishes a season, and are never inferred from file order.
  const bare=/^(\d{1,4})(?:v\d+)?$/i.exec(name.trim());
  if(loose.length||bare){
    const nums=loose.length?loose.map(m=>Number(m[1]??m[2])):[+bare[1]];
    const rest=loose.length?name.slice(loose[0].index+loose[0][0].length):'';
    if(scope.multiSeason||scope.multiPart||nums.some(n=>n!==nums[0])||/^\s*[-–—~]\s*\d/.test(rest))return {kind:'ambiguous'};
    if(nums[0]>=1900&&nums[0]<=2099||[480,576,720,1080,2160].includes(nums[0]))return {kind:'unknown'};
    return {kind:'episode',season:scope.seasons[0]??null,episode:nums[0],...(bare?{bare:true}:{})};
  }
  if(scope.multiSeason||scope.multiPart)return {kind:'pack',season:null};
  if(scope.seasons.length)return {kind:'pack',season:scope.seasons[0]};
  if(scope.parts.length||/\b(?:complete|collection|all[ .-]seasons|batch)\b/i.test(name))return {kind:'pack',season:null};
  return {kind:'unknown'};
}

// Only explicit catalog labels can establish an arc-to-season mapping. A
// show's Part 7 is not assumed to be TMDB season 7 (or season 1).
export function unknownEpisodeContext(){return {seasonCount:0,labels:[],parts:[],showParts:[],absoluteEpisode:null};}
export function episodeContext(detail,season,episode){
  if(!detail||!Array.isArray(detail.seasons))return null;
  const rows=detail.seasons.filter(r=>Number.isSafeInteger(r.number)&&r.number>=0);
  const labels=[],parts=[];
  for(const row of rows){
    const name=String(row.name||'');
    const tags=partTags(name);
    for(const tag of tags)parts.push({tag,season:row.number,whole:tags.length===1&&!/[&+]|\band\b/i.test(name)});
    const whole=norm(name);
    if(whole.length>=5&&!/^(?:season|series|part|cour|specials?)\s*\d*$/.test(whole)){
      labels.push({label:whole,season:row.number,whole:true});
      const suffix=norm(name.replace(/^(?:part|cour)\s*(?:\d+|[ivx]+)\s*[:–—-]\s*/i,''));
      if(suffix!==whole&&suffix.length>=6&&!/[&+]|\band\b/i.test(name))labels.push({label:suffix,season:row.number,whole:true});
      for(const fragment of name.split(/\s+(?:and|&)\s+|\s*\+\s*/i)){
        const label=norm(fragment);if(label!==whole&&label.length>=6)labels.push({label,season:row.number,whole:false});
      }
    }
  }
  const showParts=unique([detail.title,detail.originalTitle].flatMap(t=>partTags(String(t||''))));
  const regular=rows.filter(r=>r.number>0).sort((a,b)=>a.number-b.number);
  const previous=regular.filter(r=>r.number<season);
  const countsValid=season>=1&&previous.length===season-1&&previous.every((r,i)=>r.number===i+1&&Number.isSafeInteger(r.episodeCount)&&r.episodeCount>0);
  const current=regular.find(r=>r.number===season);
  const absoluteEpisode=countsValid&&current&&Number.isSafeInteger(current.episodeCount)&&episode>=1&&episode<=current.episodeCount
    ?previous.reduce((sum,r)=>sum+r.episodeCount,0)+episode:null;
  return {seasonCount:regular.length,labels,parts,showParts,absoluteEpisode};
}

// Scope checks run independently for the release, every ancestor folder, and
// the filename; a conflicting Part/Season anywhere cannot be hidden by E01.
export function episodeScope(input,season,context,{collection=false,extras=false}={}){
  const q=scopeOf(input),s=Number(season);
  if(q.extra&&s!==0&&!(extras&&q.multiSeason))return {ok:false};
  if(q.multiSeason){
    if(!collection)return {ok:false};
    const inRange=q.seasonRange.some(([a,b])=>a<=s&&s<=b);
    if(!q.seasons.includes(s)&&!inRange)return {ok:false};
  }else if(q.seasons.some(n=>n!==s))return {ok:false};
  let proven=!q.multiSeason&&q.seasons.includes(s);
  const text=' '+norm(q.name)+' ';
  const matching=(context?.labels||[]).filter(row=>text.includes(' '+row.label+' '));
  // A distinctive label reused in multiple seasons provides no proof.
  const distinctive=matching.filter(row=>new Set(context.labels.filter(x=>x.label===row.label).map(x=>x.season)).size===1);
  if(distinctive.some(row=>row.season!==s)&&!(collection&&q.multiSeason))return {ok:false};
  if(distinctive.some(row=>row.season===s&&!row.whole)&&!distinctive.some(row=>row.season===s&&row.whole)&&!q.multiSeason)return {ok:false};
  if(distinctive.some(row=>row.season===s&&row.whole)&&!distinctive.some(row=>row.season!==s))proven=true;
  if(q.multiPart){
    if(!collection||!q.multiSeason)return {ok:false};
  }else for(const tag of q.parts){
    if(context?.showParts?.includes(tag))continue;
    const mappings=(context?.parts||[]).filter(row=>row.tag===tag);
    if(mappings.length!==1||mappings[0].season!==s||!mappings[0].whole)return {ok:false};
    proven=true;
  }
  return {ok:true,provenSeason:proven&&!q.multiSeason&&!q.multiPart,collection:q.multiSeason||q.multiPart};
}

export function matchesEpisode(evidence, season, episode, {absoluteEpisode=null,seasonlessAllowed=true}={}) {
  if(evidence?.kind!=='episode'||!Number.isSafeInteger(Number(season))||!Number.isSafeInteger(Number(episode))||Number(episode)<1||Number(season)<0)return false;
  if(evidence.absolute)return absoluteEpisode!=null&&evidence.episode===Number(absoluteEpisode);
  if(evidence.season!==null)return evidence.season===Number(season)&&evidence.episode===Number(episode);
  return seasonlessAllowed&&!evidence.bare&&Number(season)===1&&evidence.episode===Number(episode);
}
export function episodeMatch(input,season,episode,{context=null,inheritedSeason=false}={}){
  const ev=episodeEvidence(input),scope=episodeScope(input,season,context);
  if(!scope.ok||ev.kind!=='episode')return false;
  if(ev.absolute)return matchesEpisode(ev,season,episode,{absoluteEpisode:context?.absoluteEpisode});
  if(ev.season===null&&(scope.provenSeason||inheritedSeason))return ev.episode===Number(episode);
  return matchesEpisode(ev,season,episode,{seasonlessAllowed:!context||context.seasonCount===1});
}
export function eligibleEpisodeRelease(title, season, episode, options={}) {
  const e=episodeEvidence(title);
  if(e.kind==='episode')return episodeMatch(title,season,episode,options);
  if(e.kind==='pack'){
    const scope=episodeScope(title,season,options.context,{collection:true,extras:true});
    return scope.ok&&(e.season===null||e.season===Number(season));
  }
  // A distinctive catalog season label can denote a season pack.
  return e.kind==='unknown'&&episodeScope(title,season,options.context).provenSeason===true;
}
