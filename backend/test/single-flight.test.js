import test from 'node:test';
import assert from 'node:assert/strict';
import {createSingleFlight} from '../single-flight.js';
test('identical overlapping work runs once and is not cached after finishing',async()=>{
  const once=createSingleFlight();
  let count=0,finish;
  const work=()=>{count++;return new Promise(resolve=>{finish=resolve;});};
  const p=once('one',work),q=once('one',work);
  assert.equal(p,q);
  await Promise.resolve();
  assert.equal(count,1);
  finish('ready');
  assert.deepEqual(await Promise.all([p,q]),['ready','ready']);
  assert.equal(await once('one',()=>++count),2);
});
test('different keys and failed requests remain independent',async()=>{
  const once=createSingleFlight();
  const error=()=>{throw Error('timeout');};
  await assert.rejects(once('a',error),/timeout/);
  assert.equal(await once('a',()=>true),true);
  assert.deepEqual(await Promise.all([once('b',()=>1),once('c',()=>2)]),[1,2]);
});
