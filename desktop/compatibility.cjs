'use strict';
async function desktopCompatibility(origin,request=fetch){
  try{
    const r=await request(origin+'/api/desktop/capabilities',{redirect:'error',signal:AbortSignal.timeout(3500),headers:{Accept:'application/json'}});
    if([404,405].includes(r.status))return 'legacy';
    if(!r.ok)return 'unverified';
    if(!/json/i.test(r.headers.get('content-type')||''))return 'legacy';
    const data=await r.json();
    return data.desktopApi===1&&data.hybridDiscovery===true?'desktop':'legacy';
  }catch{return 'unverified';}
}
module.exports={desktopCompatibility};
