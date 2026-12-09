import test from 'node:test';import assert from 'node:assert/strict';import {shiftTextTrack, positionTextTrack, normalizeCaptionHeight} from '../src/subtitle-timing.js';
test('subtitle offsets do not accumulate and can reset',()=>{
 const cue={startTime:5,endTime:7},track={cues:[cue]},map=new WeakMap();
 shiftTextTrack(track,1.5,map);assert.equal(cue.startTime,6.5);
 shiftTextTrack(track,-2,map);assert.equal(cue.startTime,3);assert.equal(cue.endTime,5);
 shiftTextTrack(track,0,map);assert.equal(cue.startTime,5);assert.equal(cue.endTime,7);
});
test('caption times cannot become negative',()=>{
 const track={cues:[{startTime:1,endTime:2}]};shiftTextTrack(track,-8);assert.equal(track.cues[0].startTime,0);assert.ok(track.cues[0].endTime>0);
});

test('caption height is measured from the bottom and does not accumulate',()=>{
 const cue={line:'auto',snapToLines:true,lineAlign:'start'},track={cues:[cue]},map=new WeakMap();
 positionTextTrack(track,12,map);assert.equal(cue.line,88);assert.equal(cue.snapToLines,false);assert.equal(cue.lineAlign,'end');
 positionTextTrack(track,30,map);assert.equal(cue.line,70);
 positionTextTrack(track,30,map);assert.equal(cue.line,70);
 positionTextTrack(track,0,map);assert.deepEqual(cue,{line:'auto',snapToLines:true,lineAlign:'start'});
});
test('caption height restores authored placement and handles later cues',()=>{
 const cue={line:-2,snapToLines:true,lineAlign:'center'},later={line:75,snapToLines:false,lineAlign:'end'};
 const track={cues:[cue]},map=new WeakMap();
 positionTextTrack(track,20,map);track.cues.push(later);positionTextTrack(track,20,map);
 assert.equal(later.line,80);positionTextTrack(track,0,map);
 assert.deepEqual(cue,{line:-2,snapToLines:true,lineAlign:'center'});
 assert.deepEqual(later,{line:75,snapToLines:false,lineAlign:'end'});
});
test('caption height clamps invalid inputs and ignores missing positioning APIs',()=>{
 assert.equal(normalizeCaptionHeight(-5),0);assert.equal(normalizeCaptionHeight(99),45);
 assert.equal(normalizeCaptionHeight(NaN),0);assert.equal(normalizeCaptionHeight(12.4),12);
 assert.equal(positionTextTrack({cues:[{startTime:1,endTime:2}]},15),0);
 assert.equal(positionTextTrack(null,15),0);
});
