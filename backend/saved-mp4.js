import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

const ROOT=path.resolve(path.dirname(process.env.DB_PATH||'/app/data/streamhub.db'),'compatible');
const GB=1024**3;
const jobs=new Map();
const readers=new Map();
const CACHE_LIMIT=40*GB, DISK_RESERVE=5*GB, RECENT_MS=120000;
const CACHE_NAME=/^[1-9]\d*-[a-f0-9]{20}\.mp4$/;
let active=null;
function target(id,source){
 const s=fs.statSync(source);
 const key=createHash('sha256').update(`${source}:${s.size}:${s.mtimeMs}`).digest('hex').slice(0,20);
 return path.join(ROOT,`${Number(id)}-${key}.mp4`);
}
function generatedFile(file){
 try{const s=fs.lstatSync(file);return s.isFile()&&s.nlink===1?s:null;}catch{return null;}
}
function safeRoot(){
 fs.mkdirSync(ROOT,{recursive:true});
 if(!fs.lstatSync(ROOT).isDirectory())throw Error('Unsafe compatibility cache directory.');
}
function touch(file,stat){
 // mtime is the last use of a cached conversion, not the source mtime.
 if(Date.now()-stat.mtimeMs>30000){try{const now=new Date();fs.utimesSync(file,now,now);}catch{}}
}
export function compatibleFile(id,source){
 const file=target(id,source);
 if(!fs.existsSync(ROOT))return null;
 safeRoot();
 const stat=generatedFile(file);
 if(!stat||!stat.size)return null;
 touch(file,stat);
 return file;
}
// Protect open byte-range responses as well as recently accessed files between
// requests. Release on both response completion and client disconnect.
export function leaseCompatible(file,res){
 readers.set(file,(readers.get(file)||0)+1);
 let released=false;
 const release=()=>{if(released)return;released=true;
  const n=(readers.get(file)||1)-1;if(n)readers.set(file,n);else readers.delete(file);
  res.removeListener('finish',release);res.removeListener('close',release);
 };
 res.once('finish',release);res.once('close',release);
 return release;
}
function ensureSpace(size,source,file,{completed=false}={}){
 safeRoot();
 const sourceReal=fs.realpathSync(source);
 const entries=[];
 let existing=0;
 const now=Date.now();
 for(const name of fs.readdirSync(ROOT)){
  const p=path.join(ROOT,name);
  const stat=generatedFile(p);if(!stat)continue;
  if(CACHE_NAME.test(name)){
   existing+=stat.size;entries.push({p,stat});
  }else if(name.endsWith('.part')&&CACHE_NAME.test(name.slice(0,-5))&&p!==active+'.part'&&now-stat.mtimeMs>3600000&&p!==source&&fs.realpathSync(p)!==sourceReal){
   // Only abandoned, recognizably generated conversion temporaries.
   try{fs.unlinkSync(p);}catch{}
  }
 }
 // Impossible requests must not evict anything.
 if(size>CACHE_LIMIT)return false;
 const enough=()=>{
  const disk=fs.statfsSync(ROOT);
  return existing+size<=CACHE_LIMIT&&disk.bavail*disk.bsize>=(completed?0:size*2)+DISK_RESERVE;
 };
 for(const {p,stat} of entries.sort((a,b)=>a.stat.mtimeMs-b.stat.mtimeMs)){
  if(enough())return true;
  if(p===source||fs.realpathSync(p)===sourceReal||p===file||p===active||readers.has(p)||now-stat.mtimeMs<RECENT_MS)continue;
  // Never follow links or reclaim an unknown name, an original or an active response.
  try{const current=generatedFile(p);if(!current||current.ino!==stat.ino||current.mtimeMs!==stat.mtimeMs)continue;fs.unlinkSync(p);existing-=stat.size;}catch{}
 }
 return enough();
}
export function prepareCompatible(id,source,{track=0,copyAudio=false}={}){
 const file=target(id,source);
 if(compatibleFile(id,source))return {status:'ready'};
 const old=jobs.get(file);
 if(old?.status==='failed'&&Date.now()-old.at<15000)return {status:'failed',error:old.error};
 if(active)return {status:'preparing'};
 const size=fs.statSync(source).size;
 if(!ensureSpace(Math.ceil(size*1.1),path.resolve(source),file))return {status:'failed',error:'Not enough compatibility cache space. Original video is unchanged.'};
 const temp=file+'.part';
 // FFmpeg -y must never follow an existing temporary symlink or hard link.
 if(fs.existsSync(temp)||(()=>{try{fs.lstatSync(temp);return true;}catch{return false;}})()){
  if(!generatedFile(temp))return {status:'failed',error:'Unsafe cache temporary file.'};
  fs.unlinkSync(temp);
 }
 const state={status:'preparing'};jobs.set(file,state);active=file;
 const args=['-nostdin','-hide_banner','-loglevel','error','-y','-i',source,'-map','0:v:0','-map',`0:a:${track}?`,'-sn','-dn','-c:v','copy','-tag:v','avc1',...(copyAudio?['-c:a','copy']:['-c:a','aac','-b:a','192k','-ac','2']),'-movflags','+faststart','-f','mp4',temp];
 let child,timer,stderr='',done=false;
 const finish=(error)=>{
  if(done)return;done=true;clearTimeout(timer);
  if(!error){try{if(!fs.existsSync(temp)||!fs.statSync(temp).size)throw Error('Empty MP4');if(target(id,source)!==file)throw Error('Original video changed');if(!ensureSpace(fs.statSync(temp).size,path.resolve(source),file,{completed:true}))throw Error('Not enough compatibility cache space. Original video is unchanged.');fs.renameSync(temp,file);}catch(e){error=e.message;}}
  if(error){try{fs.unlinkSync(temp);}catch{}jobs.set(file,{status:'failed',error:String(error).slice(-300),at:Date.now()});}
  else jobs.delete(file);
  if(jobs.size>100)jobs.delete(jobs.keys().next().value);
  active=null;
 };
 try{child=spawn(process.env.FFMPEG_PATH||'ffmpeg',args,{stdio:['ignore','ignore','pipe']});}
 catch(e){finish(e.message);return {status:'failed',error:e.message};}
 child.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-1000);});
 child.once('error',e=>finish(e.message));
 child.once('close',code=>finish(code===0?null:stderr||'MP4 preparation failed'));
 timer=setTimeout(()=>{child.kill('SIGKILL');},20*60*1000);timer.unref?.();
 return {status:'preparing'};
}
export function removeCompatible(id){
 if(!fs.existsSync(ROOT))return;
 safeRoot();
 for(const name of fs.readdirSync(ROOT))if(name.startsWith(`${Number(id)}-`)&&CACHE_NAME.test(name)){const file=path.join(ROOT,name);if(!readers.has(file)&&generatedFile(file))try{fs.unlinkSync(file);}catch{}}
}
