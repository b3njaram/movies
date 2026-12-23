'use strict';
// No bridge is installed in a third-party page. Only messages from that
// exact top-level origin are forwarded; main validates their schema/title.
const {ipcRenderer}=require('electron');
window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==window.location.origin)return;
  try{
    const data=typeof event.data==='string'?event.data:JSON.stringify(event.data);
    if(typeof data==='string'&&data.length<=12000)ipcRenderer.send('sh:provider-message',data);
  }catch{}
});

ipcRenderer.on('sh:provider-command',(_event,msg)=>{
  if(msg&&typeof msg==='object')window.postMessage(msg,window.location.origin);
});
