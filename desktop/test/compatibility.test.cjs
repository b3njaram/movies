const {desktopCompatibility}=require('../compatibility.cjs'),test=require('node:test'),assert=require('node:assert/strict');
test('desktop capability probe never treats an older or unreachable server as a new backend',async()=>{
 const origin='https://server.example';
 const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 assert.equal(await desktopCompatibility(origin,async url=>{assert.equal(url,origin+'/api/desktop/capabilities');return response({desktopApi:1,hybridDiscovery:true});}),'desktop');
 assert.equal(await desktopCompatibility(origin,async()=>response({},404)),'legacy');
 assert.equal(await desktopCompatibility(origin,async()=>response({})),'legacy');
 assert.equal(await desktopCompatibility(origin,async()=>{throw Error('timeout');}),'unverified');
});
