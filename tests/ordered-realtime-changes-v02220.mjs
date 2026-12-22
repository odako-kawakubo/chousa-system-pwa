import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOrderedRealtimeChanges } from '../src/js/sync/ordered-realtime-changes.js';

let release;
const wait = new Promise(resolve => { release = resolve; });
const events = [];
const dispatch = createOrderedRealtimeChanges({
  apply: (changes) => {
    events.push('apply:'+changes[0]);
    if (changes[0] === 'A') return wait.then(() => ({ durable:true }));
    return { durable:true };
  }
});
const first = dispatch.dispatch(['A'], {}, () => events.push('cursor:A'));
const second = dispatch.dispatch(['B'], {}, () => events.push('cursor:B'));
assert.deepEqual(events,['apply:A'],'B must wait for A durable storage');
release();
await Promise.all([first,second]);
assert.deepEqual(events,['apply:A','cursor:A','apply:B','cursor:B']);
assert.equal(dispatch.dispatch(['C'],{},() => 'saved'), 'saved',
  'synchronous legacy callbacks keep their immediate contract');

const source=readFileSync(new URL('../src/js/sync/project-record-persistence.js',import.meta.url),'utf8');
const start=source.indexOf('export function subscribeRealtimeProjectRecordsForProject(');
const end=source.indexOf('export function newestCursorsFromChanges(',start);
assert.ok(start>0 && end>start);
const fragment=source.slice(start,end).replace('export function ','function ');
let finish,other,stops=0;
const subscribe=new Function('createOrderedRealtimeChanges','shouldSyncProject',
  'projectEnvironment','subscribeFinishChangeLog','subscribeProjectRecordChanges',
  fragment+'\nreturn subscribeRealtimeProjectRecordsForProject;')(
    createOrderedRealtimeChanges,()=>true,()=> 'test',
    ({onChanges})=>{finish=onChanges;return ()=>{stops++;};},
    ({onChanges})=>{other=onChanges;return ()=>{stops++;};}
  );
let resolveFinish;
const delayed=new Promise(resolve=>{resolveFinish=resolve;});
const applied=[],cursors=[],errors=[];
const stop=subscribe({projectId:'P1'},{
  onChanges:(changes)=>{
    applied.push(changes[0]);
    return changes[0]==='finish' ? delayed : {durable:true};
  },
  onFinishCursor:cursor=>cursors.push(cursor),
  onError:error=>errors.push(error)
});
const finishResult=finish(['finish'],{changeId:'1'});
const otherResult=other(['other']);
assert.deepEqual(applied,['finish']);
assert.deepEqual(cursors,[],'finish cursor must not advance before async durability');
resolveFinish({durable:true,finishCachePersisted:true});
await Promise.all([finishResult,otherResult]);
assert.deepEqual(applied,['finish','other']);
assert.deepEqual(cursors,[{changeId:'1'}]);
assert.deepEqual(errors,[]);
stop();
await finish(['after-stop'],{changeId:'2'});
assert.deepEqual(cursors,[{changeId:'1'}]);
assert.equal(stops,2);
console.log('C8 ordered realtime: async durability before finish cursor, cross-type ordering, sync compatibility and stop PASS');
