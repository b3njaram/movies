import {db} from './db.js';
const keyPattern=/^(?:btih:[a-f0-9]{40}|release:[a-f0-9]{64})$/;
const limit=1000;
const invalid=()=>Object.assign(new Error('Invalid torrent source exclusion.'),{status:400});
db.exec(`CREATE TABLE IF NOT EXISTS torrent_source_exclusions (
  profile_id INTEGER NOT NULL,
  source_key TEXT NOT NULL,
  hash_key TEXT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(profile_id,source_key),
  FOREIGN KEY(profile_id) REFERENCES profiles(id) ON DELETE CASCADE
)`);
const list=db.prepare('SELECT source_key AS key,hash_key AS hashKey,title,created_at AS createdAt FROM torrent_source_exclusions WHERE profile_id=? ORDER BY created_at DESC,source_key');
const put=db.prepare(`INSERT INTO torrent_source_exclusions(profile_id,source_key,hash_key,title) VALUES(?,?,?,?)
 ON CONFLICT(profile_id,source_key) DO UPDATE SET hash_key=COALESCE(excluded.hash_key,torrent_source_exclusions.hash_key),title=excluded.title`);
const remove=db.prepare('DELETE FROM torrent_source_exclusions WHERE profile_id=? AND source_key=?');
const exists=db.prepare('SELECT 1 FROM torrent_source_exclusions WHERE profile_id=? AND source_key=?');
const count=db.prepare('SELECT COUNT(*) AS n FROM torrent_source_exclusions WHERE profile_id=?');
const has=db.prepare('SELECT 1 FROM torrent_source_exclusions WHERE profile_id=? AND (source_key=? OR hash_key=?) LIMIT 1');
export const validSourceKey=key=>typeof key==='string'&&keyPattern.test(key);
export const listSourceExclusions=profileId=>list.all(profileId);
export const excludedSourceKeys=profileId=>new Set(listSourceExclusions(profileId).flatMap(r=>[r.key,r.hashKey].filter(Boolean)));
export const sourceExcluded=(profileId,key)=>validSourceKey(key)&&Boolean(has.get(profileId,key,key));
export const excludeSource=db.transaction((profileId,key,title,hashKey=null)=>{
  if(!validSourceKey(key)||hashKey!==null&&(!validSourceKey(hashKey)||!hashKey.startsWith('btih:')))throw invalid();
  if(!exists.get(profileId,key)&&count.get(profileId).n>=limit)throw Object.assign(new Error('Restore an excluded source before adding more.'),{status:409});
  put.run(profileId,key,hashKey,String(title||'Torrent source').slice(0,250));
  return listSourceExclusions(profileId);
});
export function restoreSource(profileId,key){
  if(!validSourceKey(key))throw invalid();
  remove.run(profileId,key);return listSourceExclusions(profileId);
}
