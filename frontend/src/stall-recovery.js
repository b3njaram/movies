// Watch playhead advancement, including first-frame stalls and stalled seeks.
// Never silently switch a viewer-selected or local file.
export const STALL_MS = 22000;
export const RETRY_MS = 28000;
export function decideStall({now,lastProgress,softAt=0,paused,ended=false,seeking,started=true,startupMs=45000,direct=false,forced,local,failures=0,maxFailures=8}) {
  if (paused || ended) return 'none';
  const elapsed=now-lastProgress;
  if (direct && !forced && !local && failures<maxFailures) {
    if(!started&&!softAt)return elapsed>=10000?'switch':'none';
    if(!softAt)return elapsed>=16000?'retry':'none';
    return now-softAt>=10000?'switch':'none';
  }
  if (!softAt) {
    // Give an initial load or seek a bounded grace period, even if the media
    // engine never fires onPlaying/onSeeked.
    const limit=(!started || seeking) ? startupMs : STALL_MS;
    return elapsed>=limit ? 'retry' : 'none';
  }
  if (now-softAt<RETRY_MS) return 'none';
  return forced || local || failures>=maxFailures ? 'notify' : 'switch';
}
