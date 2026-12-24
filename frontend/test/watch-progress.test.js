import test from 'node:test';
import assert from 'node:assert/strict';

test('tab journal keeps latest zero seek through reload, ignores earlier acknowledgments, and separates profiles',async()=>{
  const stored=new Map();
  globalThis.sessionStorage={
    getItem:key=>stored.get(key)??null,
    setItem:(key,value)=>stored.set(key,value),
    removeItem:key=>stored.delete(key),
  };
  try{
    const journal=await import('../src/watch-progress.js?first');
    const key={profileId:1,contentKey:'movie:12',durationSeconds:7200};
    const earlier=journal.recordProgress({...key,positionSeconds:1800});
    const rewind=journal.recordProgress({...key,positionSeconds:0});
    journal.acknowledgeProgress(earlier);
    assert.deepEqual(journal.pendingProgress(1,key.contentKey),rewind);
    assert.equal(journal.pendingProgress(2,key.contentKey),null);
    const reload=await import('../src/watch-progress.js?reload');
    assert.deepEqual(reload.pendingProgress(1,key.contentKey),rewind);
    assert.equal(reload.resumePosition(rewind),0);
    const next=reload.recordProgress({...key,positionSeconds:1});
    assert.equal(next.progressClient,rewind.progressClient);
    assert.ok(next.progressSequence>rewind.progressSequence);
    reload.acknowledgeProgress(rewind);
    assert.deepEqual(reload.pendingProgress(1,key.contentKey),next);
    reload.acknowledgeProgress(next);
    assert.equal(reload.pendingProgress(1,key.contentKey),null);
    assert.equal(reload.resumePosition({...key,positionSeconds:7100}),0);
  }finally{delete globalThis.sessionStorage;}
});
