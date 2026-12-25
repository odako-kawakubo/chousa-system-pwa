/**
 * 同じ枠を、保存の完了を待たずに続けて編集しても、先の入力が消えないことを確認する。
 * 2026-12-25の 685efebd で起きた消失の再発防止。実際の編集・未送信・保存処理を使う。
 */
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(s,c,n){return /^https?:/.test(s)?{url:'stub:'+s,shortCircuit:true}:n(s,c);}
  export async function load(u,c,n){return u.startsWith('stub:')?{format:'module',shortCircuit:true,source:
    'initializeApp getApp getApps getAuth getFirestore collection doc setDoc getDoc getDocs deleteDoc query where orderBy limit onSnapshot serverTimestamp writeBatch Timestamp startAfter deleteField updateDoc runTransaction documentId getDocsFromServer getDocFromServer initializeFirestore'
      .split(' ').map(x=>'export const '+x+'=()=>({});').join('')}:n(u,c);}`));
globalThis.localStorage = { getItem:() => null, setItem:() => {}, removeItem:() => {} };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.document = { querySelector:() => null, querySelectorAll:() => [], getElementById:() => null, addEventListener() {} };
Object.defineProperty(globalThis, 'navigator', { value:{ onLine:false }, configurable:true });
for (const name of ['log','info']) { const original = console[name]; console[name] = (...args) => (String(args[0]).startsWith('[SYNC-DIAG') ? undefined : original(...args)); }

const { startMemoryLocalData } = await import('./helpers/start-memory-local-data.mjs');
const { flushLocalData } = await import('../src/js/local-data/local-persistence.js');
const projects = await import('../src/js/projects/project-store.js');
const finishes = await import('../src/js/store/finish-record-store.js');
const cells = await import('../src/js/finish-table/finish-table-cell-actions.js');
const { createDefaultFinishRecords } = await import('../src/js/default/default-finish-data.js');
const { roomIdFor } = await import('../src/js/records/room-id.js');
const { listUnsent } = await import('../src/js/sync/unsent-queue.js');

const { database } = await startMemoryLocalData();
const project = { projectId:'QUICK', projectName:'検証', environment:'production' };
const records = createDefaultFinishRecords();
projects.saveProjectSnapshot({ project, finishRecords:records });
finishes.replaceAll(records, { notify:false });
projects.setCurrentProject(project);
const target = records.find(record => record.areaCode === 'I' && record.position === 501);
const room = roomIdFor(target.areaCode, target.roomPosition, target.buildingId);

await Promise.all([
  cells.commitCellName(room, 5, 1, '検証建材'),
  cells.commitCellActualPart(room, 5, 1, '検証部位')
]);
const shown = finishes.get(target.finishId);
assert.equal(shown.materialName, '検証建材');
assert.equal(shown.part, '検証部位');
const queued = listUnsent({ projectId:'QUICK' }).find(item => item.recordId === target.finishId).record;
assert.equal(queued.materialName, '検証建材');
assert.equal(queued.part, '検証部位');
await flushLocalData('QUICK');
const saved = (await database.loadAll()).unsent.find(row => row.value.recordId === target.finishId).value.record;
assert.equal(saved.materialName, '検証建材');
assert.equal(saved.part, '検証部位');
console.log('Quick consecutive edits on one cell keep both inputs PASS');
process.exit(0);
