import {spawn} from 'node:child_process';

// A paused stdout pipe can delay "close" even after the child has exited.
// Release exactly once, on exit/error or explicit teardown; never leave a
// stalled HTTP connection holding a repair/conversion slot indefinitely.
export function streamFfmpeg(res,{command='ffmpeg',args,release,onHeartbeat=()=>{},startupMs=25000,idleMs=120000,spawnProcess=spawn}){
  let child,finished=false,started=false,released=false,stderr='',timer,heartbeat;
  const releaseOnce=()=>{if(!released){released=true;release();}};
  const clear=()=>{clearTimeout(timer);clearInterval(heartbeat);};
  const complete=(reason,kill=false)=>{
    if(finished)return;
    finished=true;clear();
    if(reason&&reason!=='Playback connection closed.')console.warn('[media-stream]',reason);
    if(kill&&child){child.kill('SIGKILL');child.stdout?.destroy();child.stderr?.destroy();}
    releaseOnce();
    if(res.destroyed||res.writableEnded)return;
    if(!started&&!res.headersSent)res.status(502).json({error:reason||'Media conversion produced no video.'});
    else if(reason)res.destroy();
    else res.end();
  };
  const arm=(ms,message)=>{clearTimeout(timer);timer=setTimeout(()=>complete(message,true),ms);timer.unref?.();};
  try{child=spawnProcess(command,args,{stdio:['ignore','pipe','pipe']});}
  catch(e){complete(e.message);return;}
  res.once('close',()=>complete('Playback connection closed.',true));
  if(res.destroyed){complete('Playback connection closed.',true);return;}
  arm(startupMs,'Media preparation timed out.');
  heartbeat=setInterval(onHeartbeat,30000);heartbeat.unref?.();
  child.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-1000);});
  child.on('error',e=>complete(e.message,true));
  child.on('exit',(code)=>{ // output can still be buffered; let normal close flush it
    if(code!==0)complete(stderr.trim().split('\n').pop()||'Media conversion failed.',true);
    else {releaseOnce();clearInterval(heartbeat);if(!finished)arm(idleMs,'Media output did not finish.');}
  });
  child.on('close',code=>complete(code===0?null:stderr.trim().split('\n').pop()||'Media conversion failed.'));
  child.stdout.on('data',chunk=>{
    if(finished)return;
    if(!started){started=true;res.status(200);res.setHeader('Content-Type','video/mp4');
      res.setHeader('Cache-Control','no-store');res.setHeader('Accept-Ranges','none');res.setHeader('X-Accel-Buffering','no');}
    arm(idleMs,'Media stream stopped producing data.');
    if(!res.write(chunk)){child.stdout.pause();res.once('drain',()=>{if(!finished){arm(idleMs,'Media stream stopped producing data.');child.stdout.resume();}});}
  });
}
