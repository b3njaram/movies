'use strict';
const {app,BrowserWindow,WebContentsView,session,ipcMain,Menu,dialog}=require('electron');
const {randomBytes}=require('node:crypto');
const fs=require('node:fs/promises'),path=require('node:path');
const {createLoopback}=require('./loopback.cjs');
const {normalizeServer,partitionFor,isAllowedNavigation,cookieHeader}=require('./server-policy.cjs');
const {createProviderController}=require('./provider-session.cjs');
const {desktopCompatibility}=require('./compatibility.cjs');

app.enableSandbox();
const lock=app.requestSingleInstanceLock();
if(!lock){app.quit();}else{
  let win=null,proxy=null,localOrigin=null,controller=null,serverOrigin=null,decode=null,resumeMessage=null,changing=false,shuttingDown=false,shownCompatibility=false;
  const secret=randomBytes(32).toString('hex');
  const conf=()=>path.join(app.getPath('userData'),'server.json');
  const assetRoot=path.join(__dirname,'..','frontend','dist');
  const tell=(data)=>{if(win&&!win.isDestroyed())win.webContents.send('sh:provider-event',data);};
  function trusted(event,setupOnly=false){
    if(!win||win.isDestroyed()||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)return false;
    try{const u=new URL(event.senderFrame.url);return u.origin===localOrigin&&
      (setupOnly?u.pathname==='/_desktop/setup':u.pathname==='/');}catch{return false;}
  }
  async function readConfig(){
    try{const data=JSON.parse(await fs.readFile(conf(),'utf8'));shownCompatibility=data.compatibilityConfirmed===true;return normalizeServer(data.server);}
    catch{return null;}
  }
  async function writeConfig(server){
    await fs.mkdir(path.dirname(conf()),{recursive:true});
    const temp=conf()+'.tmp';
    await fs.writeFile(temp,JSON.stringify({server,compatibilityConfirmed:true})+'\n',{mode:0o600});
    await fs.rename(temp,conf());
  }
  async function checkServer(origin){
    let response;
    try{response=await fetch(origin+'/api/auth/me',{redirect:'error',signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'}});}
    catch{throw Error('Cannot reach StreamHub at that address. Check the URL and server connection.');}
    if(![200,401].includes(response.status)||!/json/i.test(response.headers.get('content-type')||''))
      throw Error('The selected address does not appear to be a compatible StreamHub server.');
    const data=await response.json().catch(()=>null);
    if(!data||typeof data!=='object')throw Error('Invalid server response.');
  }
  async function authorize(t,link,profileId){
    if(!serverOrigin||typeof profileId!=='string'||!/^\d+$/.test(profileId)||typeof link!=='string'||link.length>150)return null;
    const cookies=await win.webContents.session.cookies.get({url:localOrigin});
    const cookie=cookieHeader(cookies.map(c=>c.name+'='+c.value).join('; '));
    if(!cookie)return null;
    const u=new URL('/api/sources/http',serverOrigin);
    for(const [k,v] of Object.entries({type:t.type,tmdbId:t.tmdbId,season:t.season,episode:t.episode,desktop:1}))if(v!==null)u.searchParams.set(k,String(v));
    const r=await fetch(u,{redirect:'error',headers:{Cookie:cookie,'X-Profile-Id':profileId,Accept:'application/json'},signal:AbortSignal.timeout(8000)});
    if(!r.ok)return null;
    const d=await r.json();
    return Array.isArray(d.results)?d.results.find(s=>s.kind==='web'&&s.contentKey===t.contentKey&&s.link===link)||null:null;
  }
  function protectWindow(w,ses){
    ses.webRequest.onBeforeSendHeaders({urls:['http://127.0.0.1:*/*']},(details,callback)=>{
      const headers={...details.requestHeaders};
      try{
        const u=new URL(details.url);
        const initiator=details.initiatorOrigin;
        // The loopback relay is accessible only from this trusted UI window.
        if(u.origin===localOrigin&&details.webContentsId===w.webContents.id&&(!initiator||initiator===localOrigin)){
          headers['X-SH-Desktop-Session']=secret;
        }
      }catch{}
      callback({requestHeaders:headers});
    });
    ses.setPermissionRequestHandler((wc,permission,cb)=>cb(wc===w.webContents&&permission==='fullscreen'));
    ses.setPermissionCheckHandler((wc,permission)=>wc===w.webContents&&permission==='fullscreen');
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    w.webContents.on('will-navigate',(e,url)=>{if(!isAllowedNavigation(typeof url==='string'?url:e.url,localOrigin))e.preventDefault();});
    w.webContents.on('will-redirect',(e,url,_inPlace,isMainFrame)=>{if((isMainFrame??e.isMainFrame??true)&&!isAllowedNavigation(typeof url==='string'?url:e.url,localOrigin))e.preventDefault();});
    w.webContents.on('will-attach-webview',e=>e.preventDefault());
    w.webContents.on('render-process-gone',()=>controller?.dispose());
    w.on('close',()=>controller?.dispose());
  }
  function menu(){
    const template=[
      {label:'StreamHub',submenu:[{label:'Change server…',click:()=>void openWindow(true)},{type:'separator'},
        {label:'Reload',accelerator:'CmdOrCtrl+R',click:()=>{controller?.dispose();win?.reload();}},
        {role:'quit'}]},
      {label:'View',submenu:[{role:'togglefullscreen'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'}]},
      {label:'Window',submenu:[{role:'minimize'},{role:'close'}]}
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
  async function openWindow(setup=false){
    if(changing||shuttingDown)return;
    changing=true;
    try{
      controller?.dispose();controller=null;
      if(win&&!win.isDestroyed())win.destroy();
      const partition=setup||!serverOrigin?'sh-desktop-setup':partitionFor(serverOrigin);
      const ses=session.fromPartition(partition);
      const w=new BrowserWindow({width:1360,height:850,minWidth:720,minHeight:480,backgroundColor:'#101010',
        title:'StreamHub Desktop',show:false,webPreferences:{session:ses,preload:path.join(__dirname,'preload.cjs'),
          nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false}});
      win=w;protectWindow(w,ses);
      controller=createProviderController({WebContentsView,session,window:w,send:tell,authorize,decode,resumeMessage});
      w.once('ready-to-show',()=>w.show());
      w.on('closed',()=>{if(win===w){controller?.dispose();controller=null;win=null;}});
      await w.loadURL(localOrigin+(setup||!serverOrigin?'/_desktop/setup':'/'));
    }catch(error){dialog.showErrorBox('StreamHub Desktop',String(error.message||error));}
    finally{changing=false;}
  }
  ipcMain.handle('sh:get-server',event=>{if(!trusted(event,true))throw Error('Unauthorized request.');return serverOrigin;});
  ipcMain.handle('sh:connect',async(event,input,acceptLegacy=false)=>{
    if(!trusted(event,true))throw Error('Unauthorized request.');
    const origin=normalizeServer(input);await checkServer(origin);
    const compatibility=await desktopCompatibility(origin);
    if(compatibility!=='desktop'&&acceptLegacy!==true)return {connected:false,compatibility};
    await writeConfig(origin);shownCompatibility=true;
    // Finish the IPC exchange before destroying the setup renderer.
    serverOrigin=origin;proxy.setTarget(origin);setTimeout(()=>void openWindow(false),50);
    return {connected:true,compatibility};
  });
  ipcMain.handle('sh:provider-open',async(event,request)=>{
    if(!trusted(event))throw Error('Unauthorized player request.');
    return controller.open(request);
  });
  ipcMain.on('sh:provider-bounds',(event,args)=>{if(trusted(event))controller?.bounds(args);});
  ipcMain.on('sh:provider-close',(event,id)=>{if(trusted(event))controller?.close(id);});
  ipcMain.on('sh:provider-message',(event,raw)=>controller?.message(event,raw));
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.on('activate',()=>{if(!win)void openWindow(!serverOrigin);});
  app.on('window-all-closed',()=>{if(!changing&&process.platform!=='darwin')app.quit();});
  app.on('before-quit',()=>{shuttingDown=true;controller?.dispose();void proxy?.close();});
  app.whenReady().then(async()=>{
    const modules=await import('../frontend/src/web-playback.js');decode=modules.decodeWebMessage;resumeMessage=modules.resumeMessage;
    serverOrigin=await readConfig();
    proxy=createLoopback({root:assetRoot,setupRoot:__dirname,token:secret,target:serverOrigin});
    try{localOrigin=await proxy.start();}
    catch{dialog.showErrorBox('StreamHub Desktop','The private loopback port 39271 is already in use. Close the conflicting application and restart.');app.quit();return;}
    menu();await openWindow(!serverOrigin||!shownCompatibility);
  }).catch(e=>{dialog.showErrorBox('StreamHub Desktop',String(e.message||e));app.quit();});
}
