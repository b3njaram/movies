'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('streamHubDesktop',Object.freeze({
  version:1,
  getServer:()=>ipcRenderer.invoke('sh:get-server'),
  connect:(origin,acceptLegacy=false)=>ipcRenderer.invoke('sh:connect',origin,acceptLegacy),
  openProvider:request=>ipcRenderer.invoke('sh:provider-open',request),
  providerBounds:request=>ipcRenderer.send('sh:provider-bounds',request),
  closeProvider:requestId=>ipcRenderer.send('sh:provider-close',requestId),
  onProvider:callback=>{
    const listener=(_event,data)=>callback(data);
    ipcRenderer.on('sh:provider-event',listener);
    return ()=>ipcRenderer.removeListener('sh:provider-event',listener);
  }
}));
