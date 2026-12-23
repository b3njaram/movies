const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {createLoopback}=require('../loopback.cjs'),{normalizeServer,partitionFor}=require('../server-policy.cjs');
test('private loopback proxies only configured server, range bytes and safe session cookies',async()=>{
  const seen=[];
  const upstream=http.createServer((req,res)=>{
    seen.push(req.headers);
    if(req.url==='/api/redirect'){res.writeHead(302,{location:'https://example.com/'});return res.end();}
    res.writeHead(206,{'content-type':'video/mp4','content-range':'bytes 1-3/5','accept-ranges':'bytes','set-cookie':['sh_session=ok; HttpOnly; Secure; Path=/','other=secret; Path=/']});res.end('bcd');
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  const relay=createLoopback({root:path.join(__dirname,'../../frontend/dist'),setupRoot:path.join(__dirname,'..'),token:'secret',port:0,target:'http://127.0.0.1:'+upstream.address().port});
  const origin=await relay.start(),headers={'x-sh-desktop-session':'secret'};
  try{
    assert.equal((await fetch(origin+'/_desktop/setup')).status,403);
    assert.equal((await fetch(origin+'/_desktop/setup',{headers})).status,200);
    assert.equal((await fetch(origin+'/%zz',{headers})).status,400);
    assert.equal((await fetch(origin+'/api/auth/me',{headers:{...headers,origin:'https://example.com'}})).status,403);
    const r=await fetch(origin+'/stream/test',{headers:{...headers,range:'bytes=1-3',cookie:'sh_session=ok; other=secret',origin}});
    assert.equal(r.status,206);assert.equal(await r.text(),'bcd');assert.equal(r.headers.get('content-range'),'bytes 1-3/5');
    assert.match(r.headers.get('set-cookie'),/^sh_session=ok/);assert.doesNotMatch(r.headers.get('set-cookie'),/other=/);
    assert.equal(seen[0].cookie,'sh_session=ok');assert.equal(seen[0]['x-sh-desktop-session'],undefined);
    assert.equal(seen[0].origin,'http://127.0.0.1:'+upstream.address().port);
    assert.equal((await fetch(origin+'/api/redirect',{headers,redirect:'manual'})).status,502);
  }finally{await relay.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));}
});
test('server origin policy and per-server partition',()=>{
  assert.equal(normalizeServer('http://192.168.1.20:3112'),'http://192.168.1.20:3112');
  assert.equal(normalizeServer('https://movies.example.com'),'https://movies.example.com');
  for(const url of ['http://example.com','file:///etc/passwd','https://user:pass@example.com','https://example.com/a','https://example.com/?token=x'])assert.throws(()=>normalizeServer(url));
  assert.notEqual(partitionFor('https://a.example.com'),partitionFor('https://b.example.com'));
});
