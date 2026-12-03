import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

const ROOT=path.join(path.dirname(process.env.DB_PATH||'/app/data/streamhub.db'),'compatible');
const GB=1024**3;
const jobs=new Map();
let active=null;
function target(id,source){
 const s=fs.statSync(source);
 const key=createHash('sha256').update(`${source}:${s.size}:${s.mtimeMs}`).digest('hex').slice(0,20);
 return path.join(ROOT,`${Number(id)}-${key}.mp4`);
}
export function compatibleFile(id,source){
 const file=target(id,source);
 return fs.existsSync(file)&&fs.statSync(file).size>0?file:null;
}
export function prepareCompatible(id,source,{track=0,copyAudio=false}={}){
 const file=target(id,source);
 if(compatibleFile(id,source))return {status:'ready'};
 const old=jobs.get(file);
 if(old?.status==='failed'&&Date.now()-old.at<15000)return {status:'failed',error:old.error};
 if(active)return {status:'preparing'};
 fs.mkdirSync(ROOT,{recursive:true});
 const size=fs.statSync(source).size;
 const existing=fs.readdirSync(ROOT).filter(n=>/\.mp4$/.test(n)).reduce((n,f)=>n+fs.statSync(path.join(ROOT,f)).size,0);
 const disk=fs.statfsSync(ROOT);
 if(existing+size*1.1>40*GB||disk.bavail*disk.bsize<size*2+5*GB)return {status:'failed',error:'Not enough compatibility cache space. Original video is unchanged.'};
 const temp=file+'.part';
 const state={status:'preparing'};jobs.set(file,state);active=file;
 const args=['-nostdin','-hide_banner','-loglevel','error','-y','-i',source,'-map','0:v:0','-map',`0:a:${track}?`,'-sn','-dn','-c:v','copy','-tag:v','avc1',...(copyAudio?['-c:a','copy']:['-c:a','aac','-b:a','192k','-ac','2']),'-movflags','+faststart','-f','mp4',temp];
 let child,timer,stderr='',done=false;
 const finish=(error)=>{
  if(done)return;done=true;clearTimeout(timer);
  if(!error){try{if(!fs.existsSync(temp)||!fs.statSync(temp).size)throw Error('Empty MP4');if(target(id,source)!==file)throw Error('Original video changed');fs.renameSync(temp,file);}catch(e){error=e.message;}}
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
 for(const name of fs.readdirSync(ROOT))if(name.startsWith(`${Number(id)}-`)&&name.endsWith('.mp4')){try{fs.unlinkSync(path.join(ROOT,name));}catch{}}
}
