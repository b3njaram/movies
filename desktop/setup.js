'use strict';
const input=document.getElementById('server'),form=document.getElementById('connect'),status=document.getElementById('status'),button=form.querySelector('button');
let acknowledged=null;
window.streamHubDesktop.getServer().then(s=>{if(s)input.value=s;}).catch(()=>{});
input.addEventListener('input',()=>{acknowledged=null;button.textContent='Check and connect';status.textContent='';});
form.addEventListener('submit',async e=>{
  e.preventDefault();button.disabled=true;status.textContent='Checking server capabilities…';
  const address=input.value;
  try{
    const answer=await window.streamHubDesktop.connect(address,acknowledged===address);
    if(!answer.connected){
      acknowledged=address;
      status.textContent=answer.compatibility==='legacy'?'This server is running the original StreamHub backend. New desktop providers and source-link fixes are not available on it. Connect to the Desktop backend instead, or continue in legacy mode.':'Desktop capabilities could not be verified. Check the server address, or continue in compatibility mode.';
      button.textContent='Continue in legacy mode';button.disabled=false;
    }
  }catch(err){status.textContent=err?.message||'Connection failed.';button.disabled=false;}
});
