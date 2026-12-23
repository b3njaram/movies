// Validate the indexer's result contract before advertising a playable link.
// Only the configured Prowlarr origin may receive its API key.
const HASH=/^(?:[a-f0-9]{40}|[a-z2-7]{32})$/i;
export function validMagnet(value){
  if(typeof value!=='string'||value.length>8192||/[\x00-\x20\x7f]/.test(value))return false;
  try{
    const url=new URL(value);
    return url.protocol==='magnet:'&&url.searchParams.getAll('xt').some(s=>/^urn:btih:/i.test(s)&&HASH.test(s.slice(9)));
  }catch{return false;}
}
export function trustedDownload(value,prowlarrUrl){
  if(typeof value!=='string'||!value.trim()||value.length>8192)return null;
  try{
    const base=new URL(prowlarrUrl),url=new URL(value,base.origin);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash)return null;
    // Prowlarr may report localhost in a containerized install. Only rewrite
    // the loopback form of the same configured service, not an arbitrary port.
    if(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.port===base.port){url.protocol=base.protocol;url.host=base.host;}
    if(url.origin!==base.origin)return null;
    const prefix=base.pathname.replace(/\/$/,'');
    const route=url.pathname.slice(prefix.length);
    if(!url.pathname.startsWith(prefix+'/')||!/^\/\d+\/download\/?$/.test(route))return null;
    return url.href;
  }catch{return null;}
}
export function releaseLink(raw,prowlarrUrl,makeRef){
  for(const value of [raw?.magnetUrl,raw?.downloadUrl]){
    if(validMagnet(value))return value;
  }
  if(typeof raw?.infoHash==='string'&&HASH.test(raw.infoHash))
    return 'magnet:?xt=urn:btih:'+raw.infoHash+'&dn='+encodeURIComponent(raw.title||raw.infoHash);
  // The magnetUrl field is not guaranteed to contain a magnet. Accept only
  // a recognized, server-owned download URL and never expose it to the UI.
  for(const value of [raw?.downloadUrl,raw?.magnetUrl]){
    const safe=trustedDownload(value,prowlarrUrl);if(safe)return makeRef(safe);
  }
  return null;
}

// A torrent's v1 info hash is stable across tracker URLs and magnet aliases.
export function torrentHashKey(value){
  if(typeof value!=='string')return null;
  let hash=value;
  if(validMagnet(value)){
    hash=new URL(value).searchParams.getAll('xt').find(s=>/^urn:btih:/i.test(s)&&HASH.test(s.slice(9)))?.slice(9)||'';
  }
  if(!HASH.test(hash))return null;
  if(hash.length===40)return 'btih:'+hash.toLowerCase();
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let carry=0,bits=0,hex='';
  for(const char of hash.toUpperCase()){
    carry=(carry<<5)|alphabet.indexOf(char);bits+=5;
    if(bits>=8){bits-=8;hex+=((carry>>bits)&255).toString(16).padStart(2,'0');}
  }
  return 'btih:'+hex;
}
