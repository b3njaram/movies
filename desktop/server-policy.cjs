'use strict';
const net=require('node:net');
const crypto=require('node:crypto');
function privateIPv4(host){
  if(net.isIP(host)!==4)return false;
  const [a,b]=host.split('.').map(Number);
  return a===127||a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127;
}
function normalizeServer(input){
  if(typeof input!=='string'||input.length>512||/[\x00-\x20\x7f]/.test(input.trim()))throw Error('Enter a valid server URL.');
  const url=new URL(input.trim());
  if(url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Enter the server origin only, without credentials or a path.');
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&(privateIPv4(url.hostname)||url.hostname==='localhost'||url.hostname==='[::1]')))
    throw Error('Use HTTPS for remote servers. Plain HTTP is supported only on a private LAN or loopback.');
  return url.origin;
}
const partitionFor=origin=>'persist:streamhub-ui-'+crypto.createHash('sha256').update(origin).digest('hex').slice(0,20);
const isApiPath=pathname=>!/%(?:2f|5c)/i.test(pathname)&&(pathname.startsWith('/api/')||pathname.startsWith('/stream/'));
function localPath(raw,origin){
  if(typeof raw!=='string'||!raw.startsWith('/')||raw.startsWith('//')||/[\\\x00-\x1f]/.test(raw))return null;
  try{const u=new URL(raw,origin);return u.origin===origin?u:null;}catch{return null;}
}
function sameLocalRequest(req,origin,token){
  const host=new URL(origin).host;
  if(req.headers.host!==host||req.headers['x-sh-desktop-session']!==token)return false;
  if(req.headers['sec-fetch-site']==='cross-site')return false;
  if(req.headers.origin&&req.headers.origin!==origin)return false;
  return true;
}
function isAllowedNavigation(raw,origin){
  try{const u=new URL(raw);return u.origin===origin&&(u.pathname==='/'||u.pathname==='/_desktop/setup')&&!u.search&&!u.hash;}catch{return false;}
}
function cookieHeader(value){
  if(typeof value!=='string')return '';
  return value.split(';').map(s=>s.trim()).filter(s=>/^(?:sh_session|sh_active_profile)=/.test(s)).join('; ');
}
function localCookies(values){
  return (Array.isArray(values)?values:[]).flatMap(value=>{
    const parts=value.split(';'),key=parts[0].split('=')[0].trim();
    if(!['sh_session','sh_active_profile'].includes(key))return [];
    // Scope upstream session cookies to the loopback app partition, with no
    // domain overrides; retain expiry and security flags.
    const flags=parts.slice(1).map(s=>s.trim()).filter(s=>/^(?:expires=|max-age=|secure$)/i.test(s));
    return [[parts[0].trim(),...flags,'Path=/','HttpOnly','SameSite=Lax'].join('; ')];
  });
}
module.exports={normalizeServer,partitionFor,isApiPath,localPath,sameLocalRequest,isAllowedNavigation,cookieHeader,localCookies};
