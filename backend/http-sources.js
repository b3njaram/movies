// HTTP media discovery. The administrator owns this configuration; callers
// can only supply validated title coordinates, never an outbound URL.
import fs from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import {resolve4} from 'node:dns';
import {isIP} from 'node:net';
import {createHash,randomUUID} from 'node:crypto';
import {resolveWebProviders,validateWebProviders,playerPresets,needsImdb,needsKinopoisk,activeWebProviders} from './web-providers.js';
import {matchCatalogSources} from './catalog-match.js';

const LIMIT = 16, MAX_RESPONSE = 256 * 1024, DEADLINE = 3500;
const namePattern = /^[a-zA-Z0-9_-]{1,64}$/;
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i;
const presetIds=new Set(playerPresets().map(p=>p.id));
const qualities = new Set(['2160p','1080p','720p','480p','SD','Auto']);
const err = message => Object.assign(new Error(message), {status:400});
const integer = (value,min,max) => {
  if (!/^\d+$/.test(String(value??''))) return null;
  const n=Number(value);
  return Number.isSafeInteger(n)&&n>=min&&n<=max?n:null;
};

export function parseHttpTarget(input={}) {
  const {type}=input;
  const tmdbId=integer(input.tmdbId,1,Number.MAX_SAFE_INTEGER);
  if (!['movie','tv'].includes(type)||tmdbId===null) throw err('Invalid HTTP source title.');
  const season=type==='tv'?integer(input.season,0,9999):null;
  const episode=type==='tv'?integer(input.episode,1,99999):null;
  if (type==='tv'&&(season===null||episode===null)) throw err('Invalid HTTP source episode.');
  return {type,tmdbId,season,episode,contentKey:type==='movie'?`movie:${tmdbId}`:`tv:${tmdbId}:s${season}e${episode}`};
}

export function safeHttpsUrl(value, hosts) {
  if (typeof value!=='string'||value.length>4096||/[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port||!hostPattern.test(u.hostname)||isIP(u.hostname))return null;
    if(hosts&&!hosts.includes(u.hostname.toLowerCase()))return null;
    return u;
  }catch{return null;}
}

// Pin each provider lookup to a resolved public IPv4 address, with no redirects.
// DNS cannot redirect an upstream request into the appliance or Docker network.
export function publicIpv4(ip) {
  if(isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||
    a===192&&(b===168||b===0||b===88&&c===99)||a===100&&b>=64&&b<=127||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
function publicLookup(hostname,options,callback) {
  resolve4(hostname,(error,addresses)=>{
    if(error)return callback(error);
    if(!addresses.length||addresses.some(ip=>!publicIpv4(ip)))return callback(new Error('Provider address is not public.'));
    return options?.all?callback(null,addresses.map(address=>({address,family:4}))):callback(null,addresses[0],4);
  });
}
export function requestProvider(url, {timeout=DEADLINE}={}) {
  return new Promise((resolve,reject)=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeout);
    const finish=(fn,value)=>{clearTimeout(timer);fn(value);};
    const req=https.get(url,{lookup:publicLookup,family:4,signal:controller.signal,headers:{Accept:'application/json'}},res=>{
      if(res.statusCode===404){res.destroy();return finish(resolve,null);}
      if(res.statusCode!==200||!/^application\/(?:json|[^;]+\+json)(?:;|$)/i.test(res.headers['content-type']||'')){
        res.destroy();return finish(reject,new Error('Invalid provider response.'));
      }
      let size=0;const chunks=[];
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>MAX_RESPONSE){res.destroy(new Error('Provider response too large.'));return;}
        chunks.push(chunk);
      });
      res.on('error',e=>finish(reject,e));
      res.on('aborted',()=>finish(reject,new Error('Provider request aborted.')));
      res.on('end',()=>{
        try{finish(resolve,JSON.parse(Buffer.concat(chunks).toString('utf8')));}
        catch(e){finish(reject,e);}
      });
    });
    req.on('error',e=>finish(reject,e));
  });
}
function configProviders(config) {
  const providers=Array.isArray(config?.providers)?config.providers:[];
  const used=new Set();
  return providers.slice(0,LIMIT).flatMap(p=>{
    if(!p||p.presetId!==undefined&&(!presetIds.has(p.presetId)||p.authorized!==true)||typeof p.id!=='string'||!namePattern.test(p.id||'')||used.has(p.id))return [];
    const mediaHosts=(Array.isArray(p.mediaHosts)?p.mediaHosts:[]).filter(h=>typeof h==='string'&&hostPattern.test(h)).map(h=>h.toLowerCase());
    if(!mediaHosts.length)return [];
    const endpoint=safeHttpsUrl(p.endpoint);
    const catalog=p.catalog&&typeof p.catalog==='object'&&!Array.isArray(p.catalog)?p.catalog:null;
    const templates=Array.isArray(p.templates)?p.templates.slice(0,8):[];
    if(!endpoint&&!catalog&&!templates.length)return [];
    used.add(p.id);
    return [{id:p.id,name:String(p.name||p.id).slice(0,60),mediaHosts,endpoint,catalog,templates,presetId:p.presetId||null}];
  });
}
function normalize(provider,target,entries,lang) {
  if(!Array.isArray(entries))return [];
  const seen=new Set();
  return entries.slice(0,12).flatMap(item=>{
    if(!item||typeof item.id!=='string'||!namePattern.test(item.id||'')||seen.has(item.id)||!['hls','mp4','webm'].includes(item.format))return [];
    const url=safeHttpsUrl(item.url,provider.mediaHosts);
    if(!url)return [];
    const langs=[...new Set((Array.isArray(item.languages)?item.languages:[])
      .filter(v=>typeof v==='string'&&/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(v))
      .map(v=>v.toLowerCase()))].slice(0,8);
    const match=langs.some(l=>l.split('-')[0]===lang)?'preferred':langs.length?'other':'unknown';
    const id='http:'+createHash('sha256').update(JSON.stringify([provider.id,target.contentKey,item.id])).digest('hex').slice(0,32);
    seen.add(item.id);
    return [{id,link:id,kind:'http',format:item.format,providerId:provider.id,presetId:provider.presetId,streamUrl:url.href,contentKey:target.contentKey,
      title:provider.name+' · '+String(item.label||item.id).slice(0,100),
      quality:qualities.has(item.quality)?item.quality:'Auto',
      lang:langs.map(l=>l.toUpperCase()).join('+')||'UNKNOWN',langs,
      langMatch:match,langAssumed:!langs.length,score:match==='preferred'?150:match==='unknown'?50:0,
      indexer:provider.name,source:item.format==='hls'?'HLS':'HTTP'}];
  });
}
// A provider that already exposes stable direct URLs does not need a JSON
// adapter server. Only numeric title coordinates and the selected ISO language
// may be substituted, and the rendered URL still passes the media-host check.
function templateEntries(provider,target,language){
  return provider.templates.flatMap(t=>{
    if(!t||t.type!==target.type||typeof t.url!=='string'||!t.url.includes('{tmdbId}')||
      (target.type==='tv'&&(!t.url.includes('{season}')||!t.url.includes('{episode}'))))return [];
    const values={tmdbId:target.tmdbId,season:target.season,episode:target.episode,language};
    const url=t.url.replace(/\{(tmdbId|season|episode|language)\}/g,(_,key)=>String(values[key]??''));
    if(/[{}]/.test(url))return [];
    return [{...t,url}];
  });
}
export async function resolveHttpSources(config,target,lang='en',{request=requestProvider,adult=true}={}) {
  const providers=configProviders(config).filter(p=>adult||!p.presetId);
  const jobs=providers.map(async provider=>{
    const local=normalize(provider,target,[...(Array.isArray(provider.catalog?.[target.contentKey])?provider.catalog[target.contentKey]:[]),...templateEntries(provider,target,lang)],lang);
    if(!provider.endpoint)return {results:local};
    try {
      const url=new URL(provider.endpoint);
      for(const [key,value] of Object.entries({type:target.type,tmdbId:target.tmdbId,season:target.season,episode:target.episode,language:lang})){
        if(value!==null)url.searchParams.set(key,String(value));
      }
      const body=await request(url);
      if(body===null)return {results:local};
      // Search-style catalogs can supply their own series/episode matches;
      // only one unambiguous canonical match may return native media.
      const sources=Array.isArray(body?.matches)?(body.contentKey!==undefined&&body.contentKey!==target.contentKey?null:matchCatalogSources(body.matches,target)):
        body?.contentKey===target.contentKey&&Array.isArray(body.sources)?body.sources:null;
      if(sources===null)throw new Error('Wrong title or response schema.');
      const remote=normalize(provider,target,sources,lang);
      const seen=new Set(local.map(x=>x.id));
      return {results:[...local,...remote.filter(x=>!seen.has(x.id))]};
    }catch{return {results:local,skipped:provider.name};}
  });
  const result=await Promise.all(jobs);
  return {results:result.flatMap(x=>x.results),skipped:result.flatMap(x=>x.skipped?[x.skipped]:[]),configured:providers.length,lang};
}

export const PROVIDER_CONFIG_PATH=path.join(path.dirname(process.env.DB_PATH||'/app/data/streamhub.db'),'http-providers.json');
export function validateProviderConfig(config) {
  validateWebProviders(config?.webProviders);
  if(!config||!Array.isArray(config.providers)||config.providers.length>LIMIT||
    configProviders(config).length!==config.providers.length)throw err('Invalid HTTP provider configuration.');
  for(const p of config.providers){
    if(p.endpoint&&!safeHttpsUrl(p.endpoint))throw err('Provider endpoint must be a public HTTPS URL.');
    if(!Array.isArray(p.mediaHosts)||!p.mediaHosts.every(h=>typeof h==='string'&&hostPattern.test(h)))throw err('Invalid provider media hosts.');
    if(p.templates!==undefined){
      if(!Array.isArray(p.templates)||!p.templates.length||p.templates.length>8)throw err('Invalid HTTP URL templates.');
      const provider=configProviders({providers:[p]})[0];
      const ids=new Set();
      for(const t of p.templates){
        const target=parseHttpTarget({type:t?.type,tmdbId:1,season:1,episode:1});
        if(ids.has(t.id)||normalize(provider,target,templateEntries({...provider,templates:[t]},target,'en'),'en').length!==1)
          throw err('Invalid HTTP URL template.');
        ids.add(t.id);
      }
    }
    if(p.catalog!==undefined){
      if(!p.catalog||typeof p.catalog!=='object'||Array.isArray(p.catalog))throw err('Invalid HTTP media catalog.');
      const provider=configProviders({providers:[p]})[0];
      for(const [key,items] of Object.entries(p.catalog)){
        const match=/^(movie|tv):(\d+)(?::s(\d+)e(\d+))?$/.exec(key);
        if(!match)throw err('Invalid HTTP catalog title or episode.');
        const target=parseHttpTarget({type:match[1],tmdbId:match[2],season:match[3],episode:match[4]});
        if(key!==target.contentKey||!Array.isArray(items)||normalize(provider,target,items,'en').length!==items.length)
          throw err('Invalid HTTP catalog source.');
      }
    }
  }
  return config;
}
export function createProviderSettings(configPath=PROVIDER_CONFIG_PATH){
  const version=raw=>createHash('sha256').update(raw).digest('hex');
  const read=async()=>{
    let raw;
    try{
      const stat=await fs.stat(configPath);
      if(stat.size>1024*1024)throw err('HTTP provider configuration is too large.');
      raw=await fs.readFile(configPath,'utf8');
    }catch(e){if(e.code!=='ENOENT')throw e;raw='{"providers":[]}';}
    // Invalid manually-edited JSON must not silently be replaced.
    let config;
    try{config=JSON.parse(raw);}catch{throw err('HTTP provider configuration contains invalid JSON.');}
    return {config,version:version(raw)};
  };
  let queue=Promise.resolve();
  const save=(config,expectedVersion)=>{
    const work=queue.then(async()=>{
      validateProviderConfig(config);
      const raw=JSON.stringify(config,null,2)+'\n';
      if(Buffer.byteLength(raw)>240*1024)throw err('HTTP provider configuration is too large.');
      if((await read()).version!==expectedVersion)throw Object.assign(new Error('HTTP provider configuration changed. Reload before saving.'),{status:409});
      const temp=configPath+'.'+randomUUID()+'.tmp';
      await fs.mkdir(path.dirname(configPath),{recursive:true});
      try{await fs.writeFile(temp,raw,{flag:'wx',mode:0o600});await fs.rename(temp,configPath);}
      finally{await fs.unlink(temp).catch(()=>{});}
      return {config,version:version(raw)};
    });
    queue=work.catch(()=>{});
    return work;
  };
  return {read,save};
}

export function createHttpDiscovery({configPath=PROVIDER_CONFIG_PATH,request=requestProvider,lookupImdb=async()=>null,lookupKinopoisk=async()=>null,automaticWeb=true}={}) {
  // A bounded single-flight map prevents repeat lookups during fallback and
  // manual source picking. Short-lived URLs are deliberately not cached.
  const pending=new Map(),cooldowns=new Map();
  const boundedRequest=async url=>{
    const key=url.origin+url.pathname;
    if((cooldowns.get(key)||0)>Date.now())throw new Error('Provider temporarily unavailable.');
    try{
      const body=await request(url);
      cooldowns.delete(key);
      return body;
    }catch(e){
      if(cooldowns.size>=64)cooldowns.delete(cooldowns.keys().next().value);
      cooldowns.set(key,Date.now()+20000);
      throw e;
    }
  };
  return async (target,lang,{adult=false,desktop=false}={})=>{
    const key=target.contentKey+':'+lang+':'+adult+':'+desktop;
    if(pending.has(key))return pending.get(key);
    if(pending.size>=12)return {results:[],skipped:['HTTP providers busy'],configured:0,lang,configuration:'busy'};
    const work=(async()=>{
      let config={providers:[]},invalid=false;
      try{
        const stat=await fs.stat(configPath);
        if(stat.size>1024*1024)throw new Error('Provider configuration too large.');
        const candidate=JSON.parse(await fs.readFile(configPath,'utf8'));
        validateProviderConfig(candidate);
        config=candidate;
      }catch(e){
        if(e.code!=='ENOENT'){invalid=true;console.warn('[HTTP sources] Invalid custom provider configuration.');}
      }
      // Built-in routes must still be available on a fresh installation or
      // when an unrelated optional custom catalog file is invalid.
      if(invalid&&!automaticWeb)return {results:[],skipped:[],configured:0,lang,configuration:'invalid'};
      const options={automatic:automaticWeb,desktop};
      const [direct,imdbId,kinopoiskId]=await Promise.all([
        resolveHttpSources(config,target,lang,{request:boundedRequest,adult}),
        needsImdb(config,target,adult,options)?Promise.resolve().then(()=>lookupImdb(target)).catch(()=>null):null,
        needsKinopoisk(config,target,adult,desktop,options)?Promise.resolve().then(()=>lookupKinopoisk(target)).catch(()=>null):null
      ]);
      const web=resolveWebProviders(config,target,lang,adult,imdbId,{...options,kinopoiskId});
      const configured=direct.configured+(adult?activeWebProviders(config,options).length:0);
      return {...direct,configured,results:[...direct.results,...web],
        skipped:[...direct.skipped,...(invalid?['Invalid optional provider configuration']:[])],
        configuration:configured?'configured':invalid?'invalid':automaticWeb&&!adult?'restricted':'unconfigured'};

    })();
    pending.set(key,work);
    try{return await work;}finally{pending.delete(key);}
  };
}
