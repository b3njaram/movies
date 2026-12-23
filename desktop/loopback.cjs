'use strict';
const http=require('node:http'),https=require('node:https');
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {pipeline}=require('node:stream');
const {normalizeServer,isApiPath,localPath,sameLocalRequest,cookieHeader,localCookies}=require('./server-policy.cjs');
const CSP="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; frame-src https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; connect-src 'self' https:; media-src 'self' https: blob:; worker-src 'self' blob:; manifest-src 'self'";
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2'};
const PASS_REQUEST=['accept','accept-language','content-type','content-length','range','if-range','if-none-match','if-modified-since','x-profile-id'];
const PASS_RESPONSE=['content-type','content-length','content-range','accept-ranges','content-disposition','content-encoding','etag','last-modified','retry-after'];
function error(res,status,message){
  if(res.headersSent){res.destroy();return;}
  const data=JSON.stringify({error:message});
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(data);
}
function createLoopback({root,setupRoot,token,port=39271,target=null}){
  let upstream=target?normalizeServer(target):null,origin;
  const active=new Set();
  // Test mode does not change URL policy; the loopback fixture is allowed by
  // the same policy as a user's local StreamHub appliance.
  const configTarget=value=>{upstream=value?normalizeServer(value):null;for(const req of active)req.destroy();};
  const serve=async(req,res,u)=>{
    if(!['GET','HEAD'].includes(req.method))return error(res,405,'Method not allowed.');
    let file,base;
    if(u.pathname==='/_desktop/setup'){base=setupRoot;file='setup.html';}
    else if(u.pathname==='/_desktop/setup.js'){base=setupRoot;file='setup.js';}
    else if(u.pathname==='/_desktop/setup.css'){base=setupRoot;file='setup.css';}
    else {base=root;try{file=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1));}catch{return error(res,400,'Invalid asset path.');}}
    if(!base)return error(res,404,'Not found.');
    try{
      const baseReal=await fsp.realpath(base),candidate=path.resolve(baseReal,file);
      if(!candidate.startsWith(baseReal+path.sep))return error(res,404,'Not found.');
      const real=await fsp.realpath(candidate);if(!real.startsWith(baseReal+path.sep))return error(res,404,'Not found.');
      const stat=await fsp.stat(real);if(!stat.isFile())return error(res,404,'Not found.');
      res.writeHead(200,{'content-type':MIME[path.extname(real)]||'application/octet-stream','content-length':stat.size,
        'content-security-policy':CSP,'x-content-type-options':'nosniff','referrer-policy':'no-referrer','cache-control':'no-store'});
      if(req.method==='HEAD')res.end();else pipeline(fs.createReadStream(real),res,()=>{});
    }catch{error(res,404,'Desktop asset not found. Build the frontend first.');}
  };
  const forward=(req,res,u)=>{
    if(!upstream)return error(res,503,'Configure your StreamHub server first.');
    const remote=new URL(u.pathname+u.search,upstream);
    if(remote.origin!==upstream)return error(res,400,'Invalid path.');
    const headers={};
    for(const name of PASS_REQUEST)if(req.headers[name]!==undefined)headers[name]=req.headers[name];
    const cookie=cookieHeader(req.headers.cookie);if(cookie)headers.cookie=cookie;
    // Translate only a validated local same-origin request to the selected
    // StreamHub origin. Never forward caller-provided Host or network headers.
    if(req.headers.origin===origin)headers.origin=upstream;
    headers['sec-fetch-site']='same-origin';
    const client=remote.protocol==='https:'?https:http;
    const out=client.request(remote,{method:req.method,headers,timeout:180000},up=>{
      const outHeaders={'cache-control':'no-store','x-content-type-options':'nosniff'};
      for(const h of PASS_RESPONSE)if(up.headers[h]!==undefined)outHeaders[h]=up.headers[h];
      const cookies=localCookies(up.headers['set-cookie']);if(cookies.length)outHeaders['set-cookie']=cookies;
      if(up.headers.location){
        try{const to=new URL(up.headers.location,remote);if(to.origin!==remote.origin||!isApiPath(to.pathname))throw Error();
          outHeaders.location=origin+to.pathname+to.search;
        }catch{up.destroy();return error(res,502,'The server redirected outside the StreamHub API.');}
      }
      res.writeHead(up.statusCode||502,outHeaders);pipeline(up,res,()=>{});
    });
    active.add(out);out.once('close',()=>active.delete(out));
    out.on('timeout',()=>out.destroy(new Error('Server timed out.')));
    out.on('error',()=>error(res,502,'Cannot reach the configured StreamHub server.'));
    req.once('aborted',()=>out.destroy());res.once('close',()=>out.destroy());
    pipeline(req,out,()=>{});
  };
  const server=http.createServer((req,res)=>{
    if(!origin||!sameLocalRequest(req,origin,token))return error(res,403,'Private desktop session required.');
    const u=localPath(req.url,origin);if(!u)return error(res,400,'Invalid path.');
    if(isApiPath(u.pathname))return forward(req,res,u);
    void serve(req,res,u);
  });
  return {
    start:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{
      origin='http://127.0.0.1:'+server.address().port;resolve(origin);
    });}),
    setTarget:configTarget,
    getTarget:()=>upstream,
    close:()=>new Promise(resolve=>{for(const req of active)req.destroy();server.close(resolve);server.closeAllConnections();})
  };
}
module.exports={createLoopback};
