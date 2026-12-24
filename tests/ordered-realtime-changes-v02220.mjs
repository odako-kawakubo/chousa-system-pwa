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
let rejectedResolve;
const rejected=new Promise(resolve=>{rejectedResolve=resolve;});
const failureEvents=[];
const failClosed=createOrderedRealtimeChanges({
  apply:changes=>{
    failureEvents.push(changes[0]);
    return changes[0]==='invalid' ? rejected : {durable:true};
  },
  onError:error=>failureEvents.push(error.message)
});
const inFlight=failClosed.dispatch(['invalid'],{},() => {throw Error('cursor failed');});
const waiting=failClosed.dispatch(['must-not-run']);
rejectedResolve({durable:true});
await Promise.all([inFlight,waiting]);
assert.deepEqual(failureEvents,['invalid','cursor failed'],
  'a failed cursor stops all queued updates until the listener is restarted');

let failureFinish, failureOther;
const subscribeFailure=new Function('createOrderedRealtimeChanges','shouldSyncProject',
  'projectEnvironment','subscribeFinishChangeLog','subscribeProjectRecordChanges',
  fragment+'\nreturn subscribeRealtimeProjectRecordsForProject;')(
    createOrderedRealtimeChanges,()=>true,()=> 'test',
    ({onChanges})=>{failureFinish=onChanges;return ()=>{};},
    ({onChanges})=>{failureOther=onChanges;return ()=>{};}
  );
const failedCursors=[],failedErrors=[],failedApplies=[];
subscribeFailure({projectId:'P2'},{
  onChanges:changes=>{failedApplies.push(changes[0]);return Promise.resolve({durable:true});},
  onFinishCursor:cursor=>{failedCursors.push(cursor);return Promise.resolve({persisted:false});},
  onError:error=>failedErrors.push(error.message)
});
await failureFinish(['one'],{changeId:'unsafe'});
await failureOther(['two']);
assert.deepEqual(failedApplies,['one']);
assert.equal(failedCursors.length,1);
assert.match(failedErrors[0],/保存できません/);

const metaStart=source.indexOf('export function subscribeProjectMetadataForProject(');
const metaEnd=source.indexOf('\n/**',metaStart);
assert.ok(metaStart>=0 && metaEnd>metaStart);
const metadataFragment=source.slice(metaStart,metaEnd).replace(/^export /,'');
let metadataNotify,metadataStops=0;
const subscribeMetadata=new Function('createOrderedRealtimeChanges','shouldSyncProject',
  'projectEnvironment','subscribeProjectMetadata',metadataFragment+
  ';return subscribeProjectMetadataForProject;')(
  createOrderedRealtimeChanges,()=>true,()=> 'test',
  ({onProject})=>{metadataNotify=onProject;return ()=>metadataStops++;});
let completeMetadata;
const metadataWait=new Promise(resolve=>{completeMetadata=resolve;});
const metadataApplied=[];
const stopMetadata=subscribeMetadata({projectId:'P3'},{
  onProject: remote=>{
    metadataApplied.push(remote.name);
    return remote.name==='first' ? metadataWait : undefined;
  }
});
const firstMetadata=metadataNotify({name:'first'});
const secondMetadata=metadataNotify({name:'second'});
assert.deepEqual(metadataApplied,['first'],'the next metadata event waits for durable processing');
completeMetadata();
await Promise.all([firstMetadata,secondMetadata]);
assert.deepEqual(metadataApplied,['first','second']);
stopMetadata();
await metadataNotify({name:'after-stop'});
assert.deepEqual(metadataApplied,['first','second']);
assert.equal(metadataStops,1);
console.log('C8 ordered realtime: async durability before finish cursor, cross-type ordering, sync compatibility and stop PASS');
