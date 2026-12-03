import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {streamFfmpeg} from '../ffmpeg-stream.js';
function fixture(){
 const res=new EventEmitter();Object.assign(res,{destroyed:false,writableEnded:false,headersSent:false,status(n){this.code=n;return this;},setHeader(){},json(body){this.body=body;this.writableEnded=true;},write(){this.headersSent=true;return true;},end(){this.writableEnded=true;},destroy(){this.destroyed=true;}});
 const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{child.killed=true;};
 let released=0;
 return {res,child,get released(){return released;},start(options={}){streamFfmpeg(res,{args:[],spawnProcess:()=>child,release:()=>released++,...options});}};
}
test('stalled startup releases repair slot even without child close',async()=>{
 const f=fixture();f.start({startupMs:10});await new Promise(r=>setTimeout(r,35));
 assert.equal(f.released,1);assert.equal(f.child.killed,true);assert.equal(f.res.code,502);
 f.child.emit('close',1);assert.equal(f.released,1);
});
test('disconnect destroys paused pipes and releases once',()=>{
 const f=fixture();f.start();f.res.write=()=>false;f.child.stdout.write(Buffer.from('video'));f.res.destroyed=true;f.res.emit('close');
 assert.equal(f.child.stdout.destroyed,true);assert.equal(f.released,1);
 f.child.emit('exit',1);f.child.emit('close',1);assert.equal(f.released,1);
});
test('normal completion delivers bytes and releases once',()=>{
 const f=fixture();f.start();f.child.stdout.write(Buffer.from('video'));f.child.emit('exit',0);f.child.emit('close',0);
 assert.equal(f.res.code,200);assert.equal(f.res.writableEnded,true);assert.equal(f.released,1);
});
test('idle output is bounded',async()=>{
 const f=fixture();f.start({idleMs:10});f.child.stdout.write(Buffer.from('video'));await new Promise(r=>setTimeout(r,35));
 assert.equal(f.released,1);assert.equal(f.res.destroyed,true);
});

test('clean child exit releases capacity even if stdout close is delayed',()=>{
 const f=fixture();f.start();f.res.write=()=>false;f.child.stdout.write(Buffer.from('video'));f.child.emit('exit',0);
 assert.equal(f.released,1);f.res.destroyed=true;f.res.emit('close');f.child.emit('close',0);assert.equal(f.released,1);
});
