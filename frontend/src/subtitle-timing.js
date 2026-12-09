// TextTrackCue times are relative to their original source and adjusted
// without accumulating error as the viewer changes the offset.
export function shiftTextTrack(track, seconds, originals=new WeakMap()) {
  if(!Number.isFinite(seconds)||Math.abs(seconds)>20)return 0;
  let changed=0;
  for(const cue of track?.cues||[]){
    let source=originals.get(cue);
    if(!source){source={start:cue.startTime,end:cue.endTime};originals.set(cue,source);}
    try{
      cue.startTime=Math.max(0,source.start+seconds);
      cue.endTime=Math.max(cue.startTime+0.05,source.end+seconds);
      changed++;
    }catch{/* Some native caption tracks do not expose editable cues. */}
  }
  return changed;
}

// A zero height preserves the source/browser's original cue placement.
export function normalizeCaptionHeight(value) {
  return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(45, value))) : 0;
}

export function positionTextTrack(track, height, originals = new WeakMap()) {
  height = normalizeCaptionHeight(height);
  let changed = 0;
  for (const cue of track?.cues || []) {
    if (!('line' in cue) || !('snapToLines' in cue)) continue;
    let original = originals.get(cue);
    if (!original) {
      if (!height) continue;
      original = {line: cue.line, snapToLines: cue.snapToLines, lineAlign: cue.lineAlign};
      originals.set(cue, original);
    }
    try {
      const snap = height ? false : original.snapToLines;
      const line = height ? 100 - height : original.line;
      const align = height ? 'end' : original.lineAlign;
      if (cue.snapToLines !== snap) cue.snapToLines = snap;
      if (cue.line !== line) cue.line = line;
      if ('lineAlign' in cue && align !== undefined && cue.lineAlign !== align) cue.lineAlign = align;
      if (!height) originals.delete(cue);
      changed++;
    } catch { /* Native tracks may expose read-only or unsupported positioning. */ }
  }
  return changed;
}
