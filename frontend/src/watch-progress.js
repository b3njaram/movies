// A reload can race an in-flight progress POST (especially pagehide beacons).
// Keep just the latest unacknowledged snapshot per title in this tab, and give
// every write a sequence so the server can reject delayed older snapshots.
const prefix='sh_watch_progress_v2:';
const maxAge=5*60*1000;
const get=(key)=>{try{return JSON.parse(sessionStorage.getItem(prefix+key));}catch{return null;}};
const put=(key,value)=>{try{sessionStorage.setItem(prefix+key,JSON.stringify(value));}catch{}};
const remove=key=>{try{sessionStorage.removeItem(prefix+key);}catch{}};
const client=get('client')||globalThis.crypto?.randomUUID?.()||('session-'+Math.random().toString(36).slice(2)+Date.now().toString(36));
put('client',client);
let sequence=get('sequence')||0;
const keyOf=(profileId,contentKey)=>'pending:'+profileId+':'+contentKey;
export function recordProgress(body){
  sequence=Math.max(sequence,Number(get('sequence'))||0)+1;
  put('sequence',sequence);
  const snapshot={...body,progressClient:client,progressSequence:sequence};
  put(keyOf(body.profileId,body.contentKey),{at:Date.now(),snapshot});
  return snapshot;
}
export function pendingProgress(profileId,contentKey){
  const key=keyOf(profileId,contentKey),entry=get(key);
  if(!entry||Date.now()-entry.at>maxAge){remove(key);return null;}
  return entry.snapshot;
}
export function acknowledgeProgress(body){
  const key=keyOf(body.profileId,body.contentKey),entry=get(key);
  if(entry?.snapshot?.progressClient===body.progressClient&&entry.snapshot.progressSequence===body.progressSequence)remove(key);
}
export function resumePosition(snapshot){
  const p=Math.max(0,Number(snapshot?.positionSeconds)||0),d=Number(snapshot?.durationSeconds)||0;
  return snapshot?.completed||(d>0&&(p/d>=.93||(d>900&&d-p<75)))?0:p;
}
