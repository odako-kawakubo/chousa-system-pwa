#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# 本番CIに蓄積されていた回帰検証。実行場所のみ共通CIへ移行。
# 旧実装の削除を確認する静的検証も、代替検証が整うまで維持する。

# Output formatting regression checks
printf '%s\n' "Output formatting regression checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import { formatSamplingCode, formatPartDisplay } from './src/js/output/output-format.js';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
assert(formatSamplingCode({ projectNo:'260701014', materialNo:'8', sampleNo:'1', branch:1 }) === '260701014-1 1', 'sampling code format changed');
assert(formatSamplingCode({ projectNo:'２６０７０１０１４', materialNo:'８', sampleNo:'１', branch:'２' }) === '260701014-1 2', 'sampling code digits should be half-width');
assert(formatPartDisplay('壁、床').split === false, 'short two-part label should remain one line');
const split = formatPartDisplay('壁、天井');
assert(split.split === true && split.lines.join('|') === '壁|天井', 'long multi-part label should split at delimiter');
assert(formatPartDisplay('ハト小屋').split === false, 'single long part should stay one line');
NODE
)

# M-03 variable room restoration checks
printf '%s\n' "M-03 variable room restoration checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import { restoreFinishRecordsFromSparse, getRequiredStructureRecordIds } from './src/js/sync/finish-sparse-structure.js';
import { computeCellPosition, buildFloorRoomPosition } from './src/js/records/finish-record.js';

const marker = (areaCode, floor, index) => {
  const roomPosition = areaCode === 'I' || areaCode === 'B'
    ? buildFloorRoomPosition(floor, index)
    : String(index).padStart(3, '0');
  return {
    finishId: `${areaCode}-${roomPosition}-${computeCellPosition(6, 2)}`,
    areaCode,
    roomPosition,
    floor,
    roomNo: areaCode === 'B' ? `B${floor}-${index}` : `${floor}-${index}`,
    roomName: '',
    roomNote: '',
    position: computeCellPosition(6, 2),
    part: '',
    materialId: '',
    materialName: '',
    inputId: '',
    status: 'active',
    fieldEditedAt: {}
  };
};

const roomsInFloor = (records, areaCode, floor) =>
  new Set(records
    .filter((record) => record.areaCode === areaCode && Number(record.floor) === Number(floor))
    .map((record) => record.roomPosition)).size;

let restored = restoreFinishRecordsFromSparse([marker('I', 4, 3)]);
if (roomsInFloor(restored, 'I', 4) !== 3) throw new Error('added 3-room floor did not restore as 3 rooms');

restored = restoreFinishRecordsFromSparse([marker('B', 1, 4)]);
if (roomsInFloor(restored, 'B', 1) !== 4) throw new Error('4-room basement floor did not restore as 4 rooms');

restored = restoreFinishRecordsFromSparse([marker('I', 1, 11)]);
if (roomsInFloor(restored, 'I', 1) !== 11) throw new Error('default floor extended to 11 rooms did not restore as 11 rooms');

restored = restoreFinishRecordsFromSparse([marker('I', 4, 3), marker('I', 5, 7)]);
const required = getRequiredStructureRecordIds(restored);
if (!required.has(marker('I', 4, 3).finishId)) throw new Error('floor 4 tip marker is not retained');
if (!required.has(marker('I', 5, 7).finishId)) throw new Error('floor 5 tip marker is not retained');
NODE
)

# M-04 field conflict merge checks
printf '%s\n' "M-04 field conflict merge checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import { mergeRecordByFieldEditedAt } from './src/js/sync/record-field-merge.js';

const local = {
  materialId:'R001',
  name:'端末Aの名称',
  note:'旧備考',
  fieldEditedAt:{ name:200, note:100 }
};
const incoming = {
  materialId:'R001',
  name:'旧名称',
  note:'端末Bの備考',
  fieldEditedAt:{ name:100, note:300 }
};
let result = mergeRecordByFieldEditedAt('material', local, incoming);
if (result.record.name !== '端末Aの名称') throw new Error('newer local field was lost');
if (result.record.note !== '端末Bの備考') throw new Error('newer incoming field was lost');

result = mergeRecordByFieldEditedAt(
  'material',
  { materialId:'R001', note:'local', fieldEditedAt:{note:100} },
  { materialId:'R001', note:'remote', fieldEditedAt:{note:200} }
);
if (result.record.note !== 'remote') throw new Error('newer incoming same-field edit did not win');

result = mergeRecordByFieldEditedAt(
  'material',
  { materialId:'R001', note:'local', fieldEditedAt:{note:200} },
  { materialId:'R001', note:'remote', fieldEditedAt:{note:200} },
  { prefer:'local' }
);
if (result.record.note !== 'local') throw new Error('unsent tie did not prefer local');

result = mergeRecordByFieldEditedAt(
  'material',
  { materialId:'R001', note:'legacy-local', fieldEditedAt:{} },
  { materialId:'R001', note:'legacy-remote', fieldEditedAt:{} }
);
if (result.record.note !== 'legacy-remote') throw new Error('legacy tie should prefer incoming');

result = mergeRecordByFieldEditedAt(
  'photo',
  { photoId:'P001', photoType:'visual', part:'壁', fieldEditedAt:{} },
  { photoId:'P001', photoType:'visual', fileName:'a.jpg', fieldEditedAt:{} }
);
if (result.record.part !== '壁') throw new Error('field absent from remote schema erased local-only value');
NODE
)

# M-05 room carrier and other cells checks
printf '%s\n' "M-05 room carrier and other cells checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import { restoreFinishRecordsFromSparse } from './src/js/sync/finish-sparse-structure.js';
import { computeCellPosition, buildFloorRoomPosition } from './src/js/records/finish-record.js';

const roomPosition = buildFloorRoomPosition(1, 1);
const nonCarrier = {
  finishId:`I-${roomPosition}-${computeCellPosition(1,1)}`,
  areaCode:'I',
  roomPosition,
  floor:1,
  roomNo:'1-1',
  roomName:'古い部屋名',
  roomNote:'古い備考',
  position:computeCellPosition(1,1),
  part:'床',
  materialId:'',
  materialName:''
};
let restored = restoreFinishRecordsFromSparse([nonCarrier]);
const room = restored.filter((r)=>r.areaCode==='I' && r.roomPosition===roomPosition);
if (room.some((r)=>r.roomName==='古い部屋名')) throw new Error('non-602 roomName resurrected');
if (room.some((r)=>r.roomNote==='古い備考')) throw new Error('non-602 roomNote resurrected');

const carrier = {
  finishId:`I-${roomPosition}-${computeCellPosition(6,2)}`,
  areaCode:'I',
  roomPosition,
  floor:1,
  roomNo:'101',
  roomName:'機械室',
  roomNote:'確認済み',
  position:computeCellPosition(6,2),
  part:'',
  materialId:'',
  materialName:''
};
restored = restoreFinishRecordsFromSparse([carrier]);
const room2 = restored.filter((r)=>r.areaCode==='I' && r.roomPosition===roomPosition);
if (!room2.length || room2.some((r)=>r.roomNo!=='101' || r.roomName!=='機械室' || r.roomNote!=='確認済み')) {
  throw new Error('602 room common fields did not expand to whole room');
}
NODE

grep -q "return !materialName && !String(record.part || '').trim();" src/js/sync/finish-sparse-structure.js || { echo "other part/materialName independent sparse keep missing"; exit 1; }
grep -q "partPatchForExistingMaterial(currentCell, partIndex, material)" src/js/finish-table/finish-table-cell-actions.js || { echo "name-selection other part autofill missing"; exit 1; }
)

# M-06 project metadata and board settings checks
printf '%s\n' "M-06 project metadata and board settings checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
const storage = new Map();
globalThis.localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(key, String(value)); },
  removeItem(key) { storage.delete(key); }
};

const board = await import('./src/js/settings/board-settings-store.js');

localStorage.setItem('chousa-board-settings:P1', JSON.stringify({
  projectNo:'OLD',
  projectName:'旧案件名',
  address:'旧住所',
  surveyDate:'2026-01-01',
  surveyor:'旧調査者',
  subjectText:'旧看板案件名',
  addressText:'旧看板住所',
  subjectFontSize:12,
  addressFontSize:11
}));

board.activateProject({
  projectId:'P1',
  projectNo:'260001',
  projectName:'Firestore案件名',
  address:'Firestore住所',
  boardSettings:{
    surveyDate:'2026-10-05',
    surveyor:'Firestore調査者',
    subjectText:'Firestore看板案件名',
    addressText:'Firestore看板住所',
    subjectFontSize:22,
    addressFontSize:21
  }
});
let current = board.get();
if (current.projectNo !== '260001' || current.projectName !== 'Firestore案件名' || current.address !== 'Firestore住所') {
  throw new Error('Firestore project fields did not override legacy local cache');
}
if (current.surveyDate !== '2026-10-05' || current.surveyor !== 'Firestore調査者') {
  throw new Error('Firestore board settings did not override legacy local cache');
}
if (current.subjectText !== 'Firestore看板案件名' || current.addressText !== 'Firestore看板住所') {
  throw new Error('Firestore board text did not override legacy local cache');
}

localStorage.setItem('chousa-board-settings:P2', JSON.stringify({
  projectNo:'P2',
  projectName:'旧案件',
  address:'旧住所',
  surveyDate:'2026-09-01',
  surveyor:'移行対象調査者',
  subjectText:'移行対象看板名',
  addressText:'移行対象住所',
  subjectFontSize:19,
  addressFontSize:18
}));
board.activateProject({
  projectId:'P2',
  projectNo:'P2',
  projectName:'案件名',
  address:'住所'
});
current = board.get();
if (current.surveyor !== '移行対象調査者' || current.subjectText !== '移行対象看板名') {
  throw new Error('legacy local board settings were not preserved for migration');
}
NODE

grep -q "boardSettings: normalizeBoardSettings" src/js/firestore/firestore-repository.js || { echo "Firestore project metadata does not save boardSettings"; exit 1; }
grep -q "export async function readProjectMetadata" src/js/firestore/firestore-repository.js || { echo "project metadata read API missing"; exit 1; }
grep -q "export function subscribeProjectMetadata" src/js/firestore/firestore-repository.js || { echo "project metadata realtime API missing"; exit 1; }
grep -q "readProjectMetadataForProject" src/js/projects/project-controller.js || { echo "project metadata initial read missing"; exit 1; }
grep -q "subscribeProjectMetadataForProject" src/js/projects/project-controller.js || { echo "project metadata realtime subscription missing"; exit 1; }
grep -q "PROJECT_METADATA_BOARD_MIGRATED" src/js/projects/project-controller.js || { echo "legacy board migration missing"; exit 1; }
grep -q "updateProjectFields(currentProject.projectId" src/js/settings/settings-controller.js || { echo "settings projectStore update missing"; exit 1; }
grep -q "syncQueuedProjectMetadataOnRecovery(project)" src/js/settings/settings-controller.js || { echo "settings Firestore metadata save missing"; exit 1; }
grep -q "applyProjectMetadata" src/js/settings/board-settings-store.js || { echo "board settings realtime apply missing"; exit 1; }
grep -q "String(item.projectId || '') === projectInfo.projectNo" src/js/projects/onedrive-project-browser.js || { echo "OneDrive stable projectId matching missing"; exit 1; }
)

# M-07 offline project and recovery checks
printf '%s\n' "M-07 offline project and recovery checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import fs from 'node:fs';
import { createTemporaryProject, nextTemporaryProjectNo } from './src/js/projects/project-factory.js';

const project = createTemporaryProject({
  projectName:'圏外案件',
  address:'神奈川県',
  deviceCode:'AB12',
  existingProjects:[],
  existingProjectNos:[]
});
if (project.projectId === project.projectNo) throw new Error('temporary projectId still equals projectNo');
if (!project.projectId.startsWith('tmp-') || !project.projectId.includes('-AB12-')) {
  throw new Error('temporary projectId is not device-scoped');
}
if (!/^\d{6}-\d+$/.test(project.projectNo)) throw new Error('temporary display projectNo format changed');

const nextNo = nextTemporaryProjectNo(
  '261006',
  [{ projectNo:'261006-01' }, { projectNo:'261006-02' }],
  ['261006-03']
);
if (nextNo !== '261006-04') throw new Error('temporary project number allocation changed');

const storage = new Map();
globalThis.localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(key, String(value)); },
  removeItem(key) { storage.delete(key); }
};
const unsent = await import('./src/js/sync/unsent-queue.js');
const { startMemoryLocalData } = await import('./tests/helpers/start-memory-local-data.mjs');
await startMemoryLocalData();
unsent.putUnsent({
  projectId:'tmp-test',
  recordType:'project',
  recordId:'tmp-test',
  operation:'set',
  record:{ projectId:'tmp-test', projectName:'初回' },
  meta:{ initializeChangeLog:true }
});
unsent.putUnsent({
  projectId:'tmp-test',
  recordType:'project',
  recordId:'tmp-test',
  operation:'set',
  record:{ projectId:'tmp-test', projectName:'更新後' },
  meta:{ initializeChangeLog:false }
});
const queued = unsent.listUnsent({ projectId:'tmp-test' });
if (queued.length !== 1) throw new Error('project UNSENT was not compressed to latest one');
if (queued[0].record?.projectName !== '更新後') throw new Error('project UNSENT did not keep latest record');
if (queued[0].meta?.initializeChangeLog !== true) throw new Error('project initialization flag was lost');

const controller = fs.readFileSync('./src/js/projects/project-controller.js','utf8');
const projectRecovery = controller.indexOf('PROJECT_UNSENT_RECOVERY_RESULT');
const catchup = controller.indexOf("SYNC_CATCHUP_START");
const recordRecovery = controller.indexOf('RECORD_UNSENT_RECOVERY_RESULT');
const listener = controller.indexOf("SYNC_LISTENER_START");
if (!(projectRecovery >= 0 && catchup > projectRecovery && recordRecovery > catchup && listener > recordRecovery)) {
  throw new Error('M-07 recovery order is not project -> remote merge -> record retry -> realtime');
}
NODE

grep -q "recordType === 'project'" src/js/firestore/firestore-repository.js || { echo "project UNSENT repository handling missing"; exit 1; }
grep -q "recordType !== 'project'" src/js/firestore/firestore-repository.js || { echo "project write may retry records before M-04 merge"; exit 1; }
grep -q "readTemporaryProjectEntries" src/js/firestore/firestore-repository.js || { echo "temporary project ownership lookup missing"; exit 1; }
grep -q "syncQueuedProjectMetadataOnRecovery" src/js/sync/project-record-persistence.js || { echo "project metadata recovery sync missing"; exit 1; }
grep -q "syncQueuedRecordsOnRecovery" src/js/sync/project-record-persistence.js || { echo "record recovery sync missing"; exit 1; }
grep -q "excludeRecordTypes: \['project'\]" src/js/sync/project-record-persistence.js || { echo "record recovery does not exclude project entries"; exit 1; }
grep -q "PROJECT_METADATA_MISSING_RECREATED" src/js/projects/project-controller.js || { echo "v0.1.9.30 offline project migration missing"; exit 1; }
grep -q "TEMP_PROJECT_NO_REASSIGNED" src/js/projects/project-controller.js || { echo "temporary project number collision recovery missing"; exit 1; }
grep -q "new Set(\['project', 'finish', 'material', 'photo'\])" src/js/projects/project-transfer.js || { echo "project pending write missing from offline JSON transfer"; exit 1; }
grep -q "replaceUnsentForProject(projectId, \[...incomingPending, ...localPending\])" src/js/projects/project-transfer.js || { echo "project queue metadata and local entries must be preserved in offline JSON import"; exit 1; }
)

# M-08 server-clock change log retention checks
printf '%s\n' "M-08 server-clock change log retention checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import fs from 'node:fs';
import {
  buildChangeLogRetentionState,
  canDeleteChangeLogCursor,
  compareFinishCursors
} from './src/js/sync/change-log-retention.js';

const DAY = 24 * 60 * 60 * 1000;
const serverNow = 1_800_000_000_000;
const ts = (ms) => ({
  seconds: Math.floor(ms / 1000),
  nanoseconds: (ms % 1000) * 1_000_000
});
const cursor = (seconds, id) => ({ seconds, nanoseconds:0, changeId:id });

const state = buildChangeLogRetentionState([
  { deviceCode:'A', lastSeenAt:ts(serverNow), finishChangeCursor:cursor(200,'B') },
  { deviceCode:'B', lastSeenAt:ts(serverNow - 10 * DAY), finishChangeCursor:cursor(150,'A') },
  { deviceCode:'OLD', lastSeenAt:ts(serverNow - 40 * DAY), finishChangeCursor:cursor(50,'Z') }
], 30 * DAY);

if (state.serverNowMs !== serverNow) throw new Error('serverNow did not come from syncDevices lastSeenAt');
if (state.activeDevices.length !== 2) throw new Error('dormant device was not excluded');
if (state.oldestActiveCursor?.seconds !== 150 || state.oldestActiveCursor?.changeId !== 'A') {
  throw new Error('oldest active device cursor was not selected');
}
if (!canDeleteChangeLogCursor(cursor(149,'Z'), state.oldestActiveCursor)) {
  throw new Error('change before oldest active cursor should be deletable');
}
if (canDeleteChangeLogCursor(cursor(150,'A'), state.oldestActiveCursor)) {
  throw new Error('oldest active cursor document itself must remain');
}
if (canDeleteChangeLogCursor(cursor(151,'A'), state.oldestActiveCursor)) {
  throw new Error('change after oldest active cursor must remain');
}
if (compareFinishCursors(cursor(100,'A'), cursor(100,'B')) >= 0) {
  throw new Error('cursor changeId tiebreak ordering changed');
}

const persistence = fs.readFileSync('./src/js/sync/project-record-persistence.js','utf8');
const freshFnStart = persistence.indexOf('export function isFinishChangeCursorFresh');
const freshFnEnd = persistence.indexOf('/**', freshFnStart + 10);
const freshFn = persistence.slice(freshFnStart, freshFnEnd);
if (freshFn.includes('Date.now()')) {
  throw new Error('adapter cursor freshness still depends on client Date.now');
}

const repository = fs.readFileSync('./src/js/firestore/firestore-repository.js','utf8');
if (/expiresAt\s*:/.test(repository)) {
  throw new Error('client-derived expiresAt write remains in Firestore repository');
}
const cursorFnStart = repository.indexOf('export async function isFinishChangeCursorAvailable');
const cursorFnEnd = repository.indexOf('/**', cursorFnStart + 10);
const cursorFn = repository.slice(cursorFnStart, cursorFnEnd);
if (cursorFn.includes('Date.now()')) {
  throw new Error('cursor availability still depends on client Date.now');
}

const controller = fs.readFileSync('./src/js/projects/project-controller.js','utf8');
const touch = controller.indexOf('await recordProjectSyncDeviceContact');
const cleanup = controller.indexOf('await cleanupProjectFinishChangeLogIfDue');
if (!(touch >= 0 && cleanup > touch)) {
  throw new Error('change log cleanup is not sequenced after device touch');
}
NODE

test -f src/js/sync/change-log-retention.js
grep -q "buildChangeLogRetentionState" src/js/firestore/firestore-repository.js || { echo "server-clock retention state missing"; exit 1; }
grep -q "SYNC_DEVICE_COLLECTION" src/js/firestore/firestore-repository.js || { echo "syncDevices cleanup read missing"; exit 1; }
grep -q "where('committedAt', '<=', Timestamp.fromMillis(retentionCutoffMs))" src/js/firestore/firestore-repository.js || { echo "committedAt retention query missing"; exit 1; }
grep -q "canDeleteChangeLogCursor" src/js/firestore/firestore-repository.js || { echo "active cursor protection missing"; exit 1; }
grep -q "CHANGELOG_CLEANUP_SKIP_NO_SERVER_TIME" src/js/firestore/firestore-repository.js || { echo "safe skip without server time missing"; exit 1; }
grep -q "change-log-retention.js" src/service-worker.js || { echo "M-08 retention helper missing from app shell"; exit 1; }
)

# M-09 visual photo roomNo and part checks
printf '%s\n' "M-09 visual photo roomNo and part checks"
(
set -euo pipefail
node --input-type=module <<'NODE'
import fs from 'node:fs';
import { createPhotoRecord } from './src/js/records/photo-record.js';
import { serializePhotoRecord } from './src/js/firestore/record-serializer.js';
import { resolveVisualPhotoMetadata } from './src/js/sync/photo-visual-metadata.js';
import { mergeRecordByFieldEditedAt } from './src/js/sync/record-field-merge.js';

const visual = createPhotoRecord({
  photoId:'P001',
  photoType:'visual',
  areaCode:'I',
  roomPosition:'001001',
  partSlot:3,
  roomNo:'101',
  part:'壁'
});
const payload = serializePhotoRecord(visual, { updatedAt:null });
if (payload.roomNo !== '101' || payload.part !== '壁') {
  throw new Error('visual roomNo / part are not serialized to Firestore payload');
}

const legacy = createPhotoRecord({
  photoId:'P002',
  photoType:'visual',
  areaCode:'I',
  roomPosition:'001001',
  partSlot:3,
  roomNo:'',
  part:'',
  fieldEditedAt:{}
});
const finish = [{
  finishId:'I-001001-301',
  status:'active',
  areaCode:'I',
  roomPosition:'001001',
  roomNo:'101',
  position:301,
  part:'壁'
}];
const migrated = resolveVisualPhotoMetadata(legacy, finish);
if (migrated.record.roomNo !== '101' || migrated.record.part !== '壁') {
  throw new Error('legacy visual photo metadata was not backfilled from finish');
}
if (!migrated.changedFields.includes('roomNo') || !migrated.changedFields.includes('part')) {
  throw new Error('backfilled fields were not reported');
}
if (!(migrated.record.fieldEditedAt?.roomNo > 0) || !(migrated.record.fieldEditedAt?.part > 0)) {
  throw new Error('backfilled roomNo / part were not stamped in fieldEditedAt');
}

const preserved = resolveVisualPhotoMetadata(createPhotoRecord({
  ...legacy,
  photoId:'P003',
  roomNo:'撮影時101',
  part:'撮影時壁'
}), [{
  ...finish[0],
  roomNo:'現在102',
  part:'現在天井'
}]);
if (preserved.record.roomNo !== '撮影時101' || preserved.record.part !== '撮影時壁') {
  throw new Error('existing visual metadata was overwritten by finish fallback');
}
if (preserved.changedFields.length !== 0) {
  throw new Error('existing visual metadata should not be marked migrated');
}

const merged = mergeRecordByFieldEditedAt(
  'photo',
  { ...visual, roomNo:'101', fieldEditedAt:{ roomNo:100 } },
  { ...visual, roomNo:'102', fieldEditedAt:{ roomNo:200 } }
);
if (merged.record.roomNo !== '102') {
  throw new Error('photo roomNo is not participating in field-level conflict merge');
}

const controller = fs.readFileSync('./src/js/projects/project-controller.js','utf8');
const migrate = controller.indexOf('await migrateLegacyVisualPhotoMetadata(project)');
const retry = controller.indexOf('await syncQueuedRecordsOnRecovery(project)');
if (!(migrate >= 0 && retry > migrate)) {
  throw new Error('legacy photo migration must run after remote merge and before queued record retry');
}
NODE

grep -q "roomNo: text(record.roomNo)" src/js/firestore/record-serializer.js || { echo "visual roomNo serializer missing"; exit 1; }
grep -q "part: text(record.part)" src/js/firestore/record-serializer.js || { echo "visual part serializer missing"; exit 1; }
grep -q "'partSlot','roomNo'" src/js/sync/record-field-merge.js || { echo "photo roomNo merge field missing"; exit 1; }
grep -q "'partSlot', 'roomNo', 'part'" src/js/photos/photo-record-actions.js || { echo "visual import/create field stamps incomplete"; exit 1; }
grep -q "\['buildingId', 'areaCode', 'roomPosition', 'partSlot', 'roomNo', 'part'\]" src/js/camera/camera-controller.js || { echo "camera visual field stamps incomplete"; exit 1; }
grep -q "'partSlot', 'roomNo'" src/js/photos/photo-board-editor-persistence.js || { echo "board editor roomNo sync field missing"; exit 1; }
grep -q "visual-photo-metadata-backfill-realtime" src/js/projects/project-record-apply.js || { echo "realtime legacy photo backfill missing"; exit 1; }
grep -q "visual-photo-metadata-backfill" src/js/projects/project-controller.js || { echo "project-open legacy photo migration missing"; exit 1; }
grep -q "photo-visual-metadata.js" src/service-worker.js || { echo "M-09 helper missing from app shell"; exit 1; }
)

# Output first-open render check
printf '%s\n' "Output first-open render check"
(
set -euo pipefail
node --input-type=module <<'NODE'
import fs from 'node:fs';
const source = fs.readFileSync('./src/js/output/output-controller.js','utf8');
const start = source.indexOf("window.addEventListener('chousa:tab-change'");
const end = source.indexOf("window.addEventListener('chousa:output-settings-change'", start);
const block = source.slice(start, end);
if (!block.includes("currentTab!=='sync'")) throw new Error('output tab change guard missing');
if (!block.includes('renderOutputTab();')) throw new Error('output tab does not fully rerender on first open');
if (block.includes('rerenderOutputPdfPreview();')) throw new Error('tab open still only rerenders existing PDF canvas');
NODE
)

# Core architecture regression checks
printf '%s\n' "Core architecture regression checks"
(
set -euo pipefail

# Firestore差分保存・未送信・直列化
grep -q "const PASSIVE_RETRY_LIMIT = 3" src/js/firestore/firestore-repository.js
grep -q "BULK_SYNC_BATCH_SIZE = 50" src/js/firestore/firestore-repository.js
grep -q "repositoryWriteChain" src/js/firestore/firestore-repository.js
grep -q "bulk-required" src/js/firestore/firestore-repository.js

# 変更履歴 + cursor同期
grep -q "SYNC_APPLY_START" src/js/projects/project-record-apply.js
grep -q "SYNC_APPLY_CHANGE" src/js/projects/project-record-apply.js
grep -q "SYNC_STORE_AFTER" src/js/projects/project-record-apply.js
grep -q "SYNC_LISTENER_APPLY_RESULT" src/js/projects/project-controller.js
grep -q "SYNC_CURSOR_BEFORE" src/js/projects/project-sync-meta.js
grep -q "SYNC_CURSOR_AFTER" src/js/projects/project-sync-meta.js
grep -q "SYNC_BASELINE_CHECK" src/js/projects/project-controller.js
grep -q "LOCAL_SNAPSHOT_BEFORE_SAVE" src/js/projects/project-store.js
grep -q "LOCAL_SNAPSHOT_AFTER_SAVE" src/js/projects/project-store.js

# Firebase認証とGraph/MSALを分離
grep -q "PublicClientApplication" src/js/auth/graph-session.js
grep -q "handleRedirectPromise" src/js/auth/graph-session.js
grep -q "acquireTokenSilent" src/js/auth/graph-session.js
grep -q "cacheLocation: 'localStorage'" src/js/auth/graph-session.js
if grep -q "graphAccessToken" src/js/auth/microsoft-auth.js; then
  echo "Firebase auth owns Graph token storage"
  exit 1
fi

# OneDriveルートは固定IDを利用し、実体と案件一覧を確認する
grep -q "export async function getSurveyRoot" src/js/onedrive/onedrive-root.js
grep -q "surveyRootDriveId" src/config/microsoft-config.js
grep -q "surveyRootItemId" src/config/microsoft-config.js
grep -q "rootSource: 'configured-id'" src/js/onedrive/onedrive-root.js
if grep -Eq 'resolveSharedUrl|searchDriveFolders' src/js/onedrive/onedrive-root.js; then
  echo "Legacy shared link or name search used for survey root"
  exit 1
fi
grep -q "getSurveyRoot" src/js/onedrive/onedrive-connection.js
grep -q "await getDriveItem(candidate)" src/js/onedrive/onedrive-connection.js
grep -q "await listDriveChildren(verified)" src/js/onedrive/onedrive-connection.js
grep -q "getUsableSurveyRoot" src/js/onedrive/onedrive-project.js
grep -q "getUsableSurveyRoot" src/js/projects/onedrive-project-browser.js

# xlsx/xlsmはOpen XML reader経由
grep -q "export async function readOpenXmlCells" src/js/onedrive/openxml-workbook-reader.js
grep -q "DecompressionStream" src/js/onedrive/openxml-workbook-reader.js
grep -q "readOpenXmlCells" src/js/onedrive/onedrive-project-file.js
grep -q "isPhoneticTextNode" src/js/onedrive/openxml-workbook-reader.js || { echo "OpenXML phonetic text filter missing"; exit 1; }
grep -q "current.localName === 'rPh'" src/js/onedrive/openxml-workbook-reader.js || { echo "OpenXML rPh exclusion missing"; exit 1; }
# v0.1.9.2 部屋表示共通化・未登録対象外切替・陽性行表示
test -f src/js/materials/material-room-display-state.js
grep -q "sampleLocationOptions" src/js/materials/material-list-controller.js || { echo "material sample location display mapping missing"; exit 1; }
grep -q "getMaterialSampleLocationDisplay" src/js/photos/photo-view-model.js || { echo "photo sampling room display mapping missing"; exit 1; }
grep -q "materialLocationLabel" src/js/output/output-view-model.js || { echo "output material location header mapping missing"; exit 1; }
grep -q "includeUnregisteredExcluded" src/js/output/output-controller.js || { echo "unregistered excluded output toggle missing"; exit 1; }
if grep -q "data-output-location-mode" src/js/output/output-controller.js; then
  echo "legacy output room display switch remains"
  exit 1
fi
grep -q "xlsm" src/js/onedrive/onedrive-project-file.js
grep -q "F2" src/js/onedrive/onedrive-project-file.js
grep -q "K2" src/js/onedrive/onedrive-project-file.js
grep -q "L2" src/js/onedrive/onedrive-project-file.js
grep -q "isInternalRequestFile" src/js/onedrive/onedrive-project-file.js

# 正式案件起動と3レコードバックアップ
grep -q "tryReadProjectExcel" src/js/projects/onedrive-project-browser.js
grep -q "readFirestoreProjectList" src/js/projects/onedrive-project-browser.js
grep -q "createFormalProjectFromOneDriveSnapshot" src/js/projects/onedrive-project-browser.js
grep -q "const BACKUP_INTERVAL_MS = 10 \* 60 \* 1000" src/js/onedrive/system-data-backup.js
grep -q "const MAX_GENERATIONS_PER_DEVICE = 15" src/js/onedrive/system-data-backup.js
grep -q "finishRecords" src/js/onedrive/system-data-backup.js
grep -q "materialRecords" src/js/onedrive/system-data-backup.js
grep -q "photoRecords" src/js/onedrive/system-data-backup.js

# 写真Blob → OneDrive → photoRecord参照確定
grep -q "configurePhotoLocalStore" src/js/photos/photo-local-store.js
grep -q "resolveProjectId" src/js/photos/photo-local-store.js
grep -q "listPendingPhotoBlobEntries(project.projectId, photoIds)" src/js/photos/photo-onedrive-sync.js
grep -q "PHOTO_SYNC_BINDING_MISSING" src/js/photos/photo-onedrive-sync.js
grep -q "PHOTO_SYNC_PENDING" src/js/photos/photo-onedrive-sync.js
grep -q "PHOTO_UPLOAD_START" src/js/photos/photo-onedrive-sync.js
grep -q "PHOTO_VERIFY_OK" src/js/photos/photo-onedrive-sync.js
grep -q "oneDriveDriveId: text(record.oneDriveDriveId)" src/js/firestore/record-serializer.js
grep -q "originalItemId: text(record.originalItemId)" src/js/firestore/record-serializer.js
grep -q "completedItemId: text(record.completedItemId)" src/js/firestore/record-serializer.js
grep -q "fetchRemotePhotoThumbnail" src/js/photos/photo-remote-reader.js
grep -q "fetchRemoteCompletedPhoto" src/js/photos/photo-remote-reader.js
grep -q "remoteThumbnailUrls" src/js/photos/photo-preview-manager.js
grep -q "ensureRemoteThumbnail" src/js/photos/photo-preview-manager.js

# 明示アップデート・オフラインキャッシュ
grep -q "sameBuild" src/js/app-update.js
grep -q "cache: 'no-store'" src/js/app-update.js
grep -q "event.data?.type==='SKIP_WAITING'" src/service-worker.js
grep -q "worker.postMessage({ type: 'SKIP_WAITING' })" src/js/pwa/pwa-controller.js
if grep -q "then(() => self.skipWaiting())" src/service-worker.js; then
  echo "service worker auto activates on install"
  exit 1
fi

# ヘッダー通信状態と未送信件数を分離
grep -q "text = '良好'" src/js/sync/sync-status.js
if grep -q "text = unsentCount" src/js/sync/sync-status.js; then
  echo "unsent count is mixed into communication label"
  exit 1
fi
grep -q 'まとめて同期 ${status.unsentCount}件' src/js/ui/sync-ui.js

# M-09 目視写真roomNo / partのFirestore正本化
test -f src/js/sync/photo-visual-metadata.js
grep -q "roomNo: text(record.roomNo)" src/js/firestore/record-serializer.js || { echo "M-09 visual roomNo serializer missing"; exit 1; }
grep -q "'partSlot','roomNo'" src/js/sync/record-field-merge.js || { echo "M-09 photo roomNo merge missing"; exit 1; }
grep -q "migrateLegacyVisualPhotoMetadata" src/js/projects/project-controller.js || { echo "M-09 legacy migration missing"; exit 1; }
grep -q "resolveVisualPhotoMetadata" src/js/projects/project-record-apply.js || { echo "M-09 realtime backfill missing"; exit 1; }

# M-08 finishChangeLogsの端末時計依存解消
test -f src/js/sync/change-log-retention.js
grep -q "buildChangeLogRetentionState" src/js/firestore/firestore-repository.js || { echo "M-08 server-clock retention missing"; exit 1; }
grep -q "canDeleteChangeLogCursor" src/js/firestore/firestore-repository.js || { echo "M-08 active cursor guard missing"; exit 1; }
if grep -q "expiresAt:" src/js/firestore/firestore-repository.js; then
  echo "M-08 client-derived expiresAt remains"
  exit 1
fi
grep -q "await recordProjectSyncDeviceContact" src/js/projects/project-controller.js || { echo "M-08 awaited device touch missing"; exit 1; }
grep -q "await cleanupProjectFinishChangeLogIfDue" src/js/projects/project-controller.js || { echo "M-08 awaited cleanup missing"; exit 1; }
if sed -n '/export function isFinishChangeCursorFresh/,/^}/p' src/js/sync/project-record-persistence.js | grep -q "Date.now()"; then
  echo "M-08 adapter cursor age still uses client clock"
  exit 1
fi

# M-07 オフライン新規案件・復帰時未送信
grep -q "recordType === 'project'" src/js/firestore/firestore-repository.js || { echo "M-07 project queue handling missing"; exit 1; }
grep -q "syncQueuedProjectMetadataOnRecovery" src/js/projects/project-controller.js || { echo "M-07 project recovery hook missing"; exit 1; }
grep -q "syncQueuedRecordsOnRecovery" src/js/projects/project-controller.js || { echo "M-07 record recovery hook missing"; exit 1; }
grep -q "nextTemporaryProjectNo" src/js/projects/project-controller.js || { echo "M-07 temporary renumbering missing"; exit 1; }

# M-06 案件情報・看板設定のFirestore正本化
grep -q "boardSettings: normalizeBoardSettings" src/js/firestore/firestore-repository.js || { echo "M-06 boardSettings save missing"; exit 1; }
grep -q "subscribeProjectMetadataForProject" src/js/projects/project-controller.js || { echo "M-06 project metadata listener missing"; exit 1; }
grep -q "applyProjectMetadata(nextProject)" src/js/projects/project-controller.js || { echo "M-06 board cache realtime apply missing"; exit 1; }

# M-05 部屋共通情報とその他1/2の保存
grep -q "602以外の疎Recordに残っている古い部屋共通値は復元根拠にしない" src/js/sync/finish-sparse-structure.js || { echo "M-05 room carrier restore rule missing"; exit 1; }
grep -q "return !materialName && !String(record.part || '').trim();" src/js/sync/finish-sparse-structure.js || { echo "M-05 other sparse keep rule missing"; exit 1; }
grep -q "partPatchForExistingMaterial(currentCell, partIndex, material)" src/js/finish-table/finish-table-cell-actions.js || { echo "M-05 name selection part autofill missing"; exit 1; }

# M-04 項目単位競合マージ
test -f src/js/sync/record-field-merge.js
grep -q "mergeRecordByFieldEditedAt" src/js/projects/project-record-apply.js || { echo "M-04 realtime field merge missing"; exit 1; }
grep -q "mergeRecordByFieldEditedAt" src/js/sync/project-record-persistence.js || { echo "M-04 restore field merge missing"; exit 1; }
grep -q "putUnsent" src/js/projects/project-record-apply.js || { echo "M-04 unsent merge update missing"; exit 1; }
grep -q "conflict-merge-material" src/js/projects/project-record-apply.js || { echo "M-04 material convergence write missing"; exit 1; }
grep -q "conflict-merge-finish" src/js/projects/project-record-apply.js || { echo "M-04 finish convergence write missing"; exit 1; }
grep -q "conflict-merge-photo" src/js/projects/project-record-apply.js || { echo "M-04 photo convergence write missing"; exit 1; }
grep -q "record-field-merge.js" src/service-worker.js || { echo "M-04 merge module missing from app shell"; exit 1; }

# M-02 Undo/RedoのFirestore差分永続化
test -f src/js/finish-table/finish-table-history-persistence.js
grep -q "persistUndoRedoSnapshotDiff" src/js/finish-table/finish-table-controller.js || { echo "M-02 undo/redo persistence hook missing"; exit 1; }
grep -q "touchFieldEditedAt" src/js/finish-table/finish-table-history-persistence.js || { echo "M-02 history restore does not refresh fieldEditedAt"; exit 1; }
grep -q "status:'deleted'" src/js/finish-table/finish-table-history-persistence.js || { echo "M-02 material tombstone status missing"; exit 1; }
grep -q "operation:'set'" src/js/finish-table/finish-table-history-persistence.js || { echo "M-02 material tombstone set operation missing"; exit 1; }
grep -q "next=stamp({...current,status:'deleted'},fields)" src/js/finish-table/finish-table-history-persistence.js || { echo "M-02 material tombstone edit metadata missing"; exit 1; }
grep -q "persistFinishForProject(project, record, 'finish-sparse-cell')" src/js/finish-table/finish-table-persistence.js || { echo "M-02 sparse finish persistence is not awaitable"; exit 1; }
grep -q "finish-table-history-persistence.js" src/service-worker.js || { echo "M-02 history persistence module missing from app shell"; exit 1; }

# M-01 仕上表の削除漏れ防止
grep -q "previousWasPersistable" src/js/finish-table/finish-table-persistence.js || { echo "M-01 transition-aware delete missing"; exit 1; }
grep -q "deleteFinishForProject(project, record, 'finish-sparse-reset')" src/js/finish-table/finish-table-persistence.js || { echo "M-01 sparse delete missing"; exit 1; }
grep -q "committedEntries" src/js/firestore/firestore-repository.js || { echo "M-01 retry commit result missing"; exit 1; }
grep -q "applyCommittedFinishEntries" src/js/sync/project-record-persistence.js || { echo "M-01 known finish retry sync missing"; exit 1; }
grep -q "retryUnsentForProject" src/js/ui/sync-ui.js || { echo "manual retry bypasses sync adapter"; exit 1; }
)

# v0.1.9.38 photo workflow regression checks
printf '%s\n' "v0.1.9.38 photo workflow regression checks"
(
set -euo pipefail

# A: 完成画像再生成は共通composerへ一本化
test -f src/js/photos/photo-completed-composer.js
grep -q "composeCompletedPhotoBlob" src/js/photos/photo-board-editor-persistence.js
grep -q "photo-completed-composer.js" src/service-worker.js

# B/C: 看板編集は目視整理 + 採取の部屋No./採取部位を保持
grep -q "data-editor-room" src/js/photos/photo-board-editor-form.js
grep -q "data-editor-part" src/js/photos/photo-board-editor-form.js
grep -q "data-editor-sampling-place" src/js/photos/photo-board-editor-form.js
grep -q "data-editor-sampling-part" src/js/photos/photo-board-editor-form.js

# D/E: 目視比較は 部位 -> ベース名 -> 場所 の3段選択
test -f src/js/photos/photo-compare-data.js
grep -q "visualComparePartOptions" src/js/photos/photo-compare-data.js
grep -q "visualCompareBaseNameOptions" src/js/photos/photo-compare-data.js
grep -q "visualCompareLocationOptions" src/js/photos/photo-compare-data.js
grep -q "data-compare-part" src/js/photos/photo-viewer.js
grep -q "data-compare-base" src/js/photos/photo-viewer.js
grep -q "data-compare-target" src/js/photos/photo-viewer.js

# F/G: 任意写真比較 + 採取場所変更確認Viewer
grep -q "export function openDirectPhotoCompare" src/js/photos/photo-viewer.js
grep -q "export function openSamplingLocationReview" src/js/photos/photo-viewer.js
grep -q "samplingLocationReviewPhotos" src/js/photos/photo-viewer-data.js
grep -q "data-photo-selection-mode=\"compare\"" src/js/photos/photo-renderer.js

# H: 採取場所変更は3判断を共通処理へ集約
test -f src/js/photos/sampling-location-change.js
grep -q ">反映させる<" src/js/photos/sampling-location-change.js
grep -q ">撮り直す<" src/js/photos/sampling-location-change.js
grep -q ">確認する<" src/js/photos/sampling-location-change.js
grep -q "samplingBranch:0" src/js/photos/sampling-location-change.js
grep -q "shootingType:''" src/js/photos/sampling-location-change.js
grep -q "prepareCompletedPhotoUpdate" src/js/photos/sampling-location-change.js
grep -q "savePhotoOperationLocally" src/js/photos/sampling-location-change.js
grep -q "sampling-location-change.js" src/service-worker.js

# I/J/K: 写真タブ・建材リスト・看板編集から同じHへ接続
grep -q "requestSamplingLocationChange" src/js/photos/photo-controller.js
grep -q "requestSamplingLocationChange" src/js/materials/material-list-controller.js
grep -q "routed: 'sampling-location-change'" src/js/materials/material-list-edit-actions.js
grep -q "data-editor-reflect-sampling-place" src/js/photos/photo-board-editor-form.js
grep -q "requestSamplingLocationChange" src/js/photos/photo-board-editor.js
)

# projectQueueReady scope regression
printf '%s\n' "projectQueueReady scope regression"
(
set -euo pipefail
python - <<'PY'
from pathlib import Path
s = Path("src/js/projects/project-controller.js").read_text(encoding="utf-8")
start = s.index("async function openFirestoreProjectSession")
end = s.index("\nexport async function openProjectById", start)
block = s[start:end]
assert "let projectQueueReady = true;" in block
assert "let projectQueueReady = projectQueueResult" not in block
assert "projectQueueReady = projectQueueResult?.ok !== false;" in block
assert "const recordQueueResult = projectQueueReady" in block
PY
)

# v0.1.9.38 camera and compare regression checks
printf '%s\n' "v0.1.9.38 camera and compare regression checks"
(
set -euo pipefail

grep -q "data-camera-location-targets" src/js/camera/camera-controller.js || { echo "camera location target host missing"; exit 1; }
grep -q "data-camera-part" src/js/camera/camera-controller.js || { echo "visual part button missing"; exit 1; }
grep -q "if (state.photoType === PHOTO_TYPES.VISUAL) openSidePanel('room')" src/js/camera/camera-controller.js || { echo "visual default location panel open missing"; exit 1; }
grep -q "sampleSlot.hidden = true" src/js/camera/camera-controller.js || { echo "visual sample slot hide missing"; exit 1; }
grep -q "camera-board-control-panel.panel-open .camera-panel-slot:not(.active)" src/css/camera.css || { echo "standalone-style panel open behavior missing"; exit 1; }
grep -q "width: 58px" src/css/camera.css || { echo "58px expanded control width missing"; exit 1; }
grep -q "export function selectVisualRoom" src/js/camera/camera-state.js || { echo "visual direct room select helper missing"; exit 1; }
grep -q "export function selectSamplingTarget" src/js/camera/camera-state.js || { echo "sampling direct target select helper missing"; exit 1; }

grep -q '<option value="__all__"' src/js/photos/photo-viewer.js || { echo "compare all-locations option missing"; exit 1; }
grep -q "function comparePanePhotos" src/js/photos/photo-viewer.js || { echo "compare all-locations photo aggregation missing"; exit 1; }
grep -q "pane.allLocations = true" src/js/photos/photo-viewer.js || { echo "compare all-locations selection handling missing"; exit 1; }
)

# v0.2.0 stable consistency checks
printf '%s\n' "v0.2.0 stable consistency checks"
(
set -euo pipefail
grep -q "chousa-output-libs-v0199" src/service-worker.js
grep -q "function nextMaterialNoForMaterials" src/js/finish-table/finish-table-cell-actions.js || { echo "materialNo independent numbering helper missing"; exit 1; }
grep -q "export function normalizeActiveMaterialNumbers" src/js/materials/material-list-persistence.js || { echo "materialNo normalization missing"; exit 1; }
grep -q "part: photo.part" src/js/photos/photo-viewer-data.js || { echo "visual photo viewer actual-part identity missing"; exit 1; }
grep -q "visualPartValue" src/js/photos/photo-board-editor-form.js || { echo "board editor visual target identity missing"; exit 1; }
grep -q "part: record.part" src/js/photos/photo-compare-data.js || { echo "visual compare actual-part identity missing"; exit 1; }
grep -q "recordPartSlot <= 4" src/js/photos/photo-controller.js || { echo "camera photo partial refresh actual-part identity missing"; exit 1; }
if grep -q "find((item) => Number(item.partSlot || 0) === Number(record.partSlot || 0))" src/js/photos/photo-board-editor.js; then echo "board editor snapshot still matches visual part by slot only"; exit 1; fi
if grep -q "materialNo: inputId" src/js/finish-table/finish-table-sample-seed.js; then echo "sample seed still couples materialNo to inputId"; exit 1; fi
grep -q "export function getMaterialDisplayNo" src/js/records/material-record.js || { echo "material display number compatibility helper missing"; exit 1; }
grep -q "export function normalizeOutputDigits" src/js/output/output-format.js || { echo "output digit normalization missing"; exit 1; }
grep -q "function text(value){return String(value??'').trim();}" src/js/output/output-view-model.js || { echo "output text helper must preserve record text"; exit 1; }
grep -q "function numberText(value){return normalizeOutputDigits(value).trim();}" src/js/output/output-view-model.js || { echo "output number helper missing"; exit 1; }
if grep -q "const text = normalizeOutputDigits(value)" src/js/output/output-format.js; then echo "output part text still normalizes all digits"; exit 1; fi
grep -q "const sampleNo = normalizeOutputDigits(item.sampleNo)" src/js/output/output-format.js || { echo "sampling code must use current sampleNo"; exit 1; }
grep -q "roomNo:record.areaCode === 'E' ? '-' : numberText(record.roomNo),roomName:record.areaCode === 'E' ? roomLocationDisplay(record, { context:'photo' })" src/js/output/output-view-model.js || { echo "room number normalization and exterior location display missing"; exit 1; }
grep -q "projectNo:numberText" src/js/output/output-view-model.js || { echo "project number normalization missing"; exit 1; }
if sed -n '/export function refreshMaterialList()/,/^}/p' src/js/materials/material-list-controller.js | grep -q "normalizeActiveMaterialNumbers\|applyMaterialSamplingAutofill"; then echo "material list refresh still mutates records"; exit 1; fi
grep -q "export function prepareMaterialListProjectData" src/js/materials/material-list-controller.js || { echo "project-open material preparation missing"; exit 1; }
grep -q "prepareMaterialListProjectData();" src/js/projects/project-session.js || { echo "project-open material preparation is not called"; exit 1; }
grep -q "export function renderMaterialListRow" src/js/materials/material-list-renderer.js || { echo "material row renderer missing"; exit 1; }
grep -q "function refreshMaterialRow" src/js/materials/material-list-controller.js || { echo "material row refresh missing"; exit 1; }
grep -q "chousa-material-room-name-mode-v1" src/js/materials/material-room-display-state.js || { echo "room-name display persistence missing"; exit 1; }
grep -q "partSlot,part:usage.part" src/js/output/output-view-model.js || { echo "visual output actual-part identity missing"; exit 1; }
grep -q "slot <= 4" src/js/records/photo-record.js || { echo "visual photo other-part key split missing"; exit 1; }
grep -q "partRecords.filter" src/js/photos/photo-view-model.js || { echo "visual other-part target split missing"; exit 1; }
for file in camera-preferences.js camera-state.js camera-session.js camera-capture.js camera-photo-id.js camera-orientation.js camera-shutter-sound.js; do
  test -f "src/js/camera/$file" || { echo "camera module split is incomplete: $file"; exit 1; }
done
if grep -q "sampleProject" src/js/camera/camera-*.js; then
  echo "camera module still depends on sampleProject"
  exit 1
fi
grep -q "import { nextPhotoId } from './camera-photo-id.js';" src/js/camera/camera-controller.js || { echo "nextPhotoId import is missing"; exit 1; }
grep -q "export function nextPhotoId" src/js/camera/camera-photo-id.js || { echo "nextPhotoId definition is missing"; exit 1; }
grep -q "export function isCameraLandscape" src/js/camera/camera-orientation.js || { echo "camera landscape gate missing"; exit 1; }
grep -q "export async function playShutterSound" src/js/camera/camera-shutter-sound.js || { echo "camera shutter sound module missing"; exit 1; }
grep -q "DecompressionStream('gzip')" src/js/camera/camera-shutter-sound.js || { echo "bundled shutter sound decompression missing"; exit 1; }
grep -q "createGain()" src/js/camera/camera-shutter-sound.js || { echo "GainNode volume control missing"; exit 1; }
grep -q "gainNode.gain.value = volumeGain(volume)" src/js/camera/camera-shutter-sound.js || { echo "shutter volume gain assignment missing"; exit 1; }
grep -q "{ value:'small', label:'小', gain:0.10 }" src/js/camera/camera-shutter-sound.js || { echo "small shutter volume gain changed"; exit 1; }
grep -q "{ value:'medium', label:'中', gain:0.40 }" src/js/camera/camera-shutter-sound.js || { echo "medium shutter volume gain changed"; exit 1; }
grep -q "{ value:'large', label:'大', gain:1 }" src/js/camera/camera-shutter-sound.js || { echo "large shutter volume gain changed"; exit 1; }
grep -q "createBufferSource()" src/js/camera/camera-shutter-sound.js || { echo "AudioBuffer playback missing"; exit 1; }
if grep -q "new Audio(url)\|audio.volume" src/js/camera/camera-shutter-sound.js; then
  echo "legacy HTMLAudio volume control remains"
  exit 1
fi
for sound in camera1 camera2 click chime; do
  test -s "src/assets/audio/${sound}.mp3.gz" || { echo "bundled shutter sound missing: ${sound}"; exit 1; }
  grep -q "./assets/audio/${sound}.mp3.gz" src/service-worker.js || { echo "shutter sound not cached: ${sound}"; exit 1; }
done
grep -q "OtoLogic" src/js/settings/settings-renderer.js || { echo "OtoLogic credit missing"; exit 1; }
grep -q "https://otologic.jp/" src/js/settings/settings-renderer.js || { echo "OtoLogic credit link missing"; exit 1; }
if grep -R "landscapeFlipped\|camera-landscape-flip" -n src/js/camera src/css/camera.css; then
  echo "obsolete camera flip implementation remains"
  exit 1
fi
grep -q "supportsTorch" src/js/camera/camera-session.js || { echo "camera torch capability missing"; exit 1; }
grep -q "applyConstraints({ advanced:\[{ torch:next }\] })" src/js/camera/camera-session.js || { echo "camera torch constraint missing"; exit 1; }
grep -q "data-camera-settings-open" src/js/camera/camera-controller.js || { echo "camera settings gear missing"; exit 1; }
grep -q "data-camera-sound-preview" src/js/camera/camera-controller.js || { echo "camera sound preview missing"; exit 1; }
grep -q "handleCameraCapturePointerUp" src/js/camera/camera-controller.js || { echo "camera torch double tap handler missing"; exit 1; }
grep -q "getBoardRect(rect.width, rect.height" src/js/camera/camera-controller.js || { echo "camera torch board exclusion missing"; exit 1; }
grep -q "ライト ON" src/js/camera/camera-controller.js || { echo "camera torch ON toast missing"; exit 1; }
grep -q "ライト OFF" src/js/camera/camera-controller.js || { echo "camera torch OFF toast missing"; exit 1; }
grep -q "shutterSound" src/js/camera/camera-preferences.js || { echo "camera shutter sound preference missing"; exit 1; }
grep -q "shutterVolume" src/js/camera/camera-preferences.js || { echo "camera shutter volume preference missing"; exit 1; }
grep -q "camera-orientation.js" src/service-worker.js || { echo "camera orientation module not cached"; exit 1; }
grep -q "camera-shutter-sound.js" src/service-worker.js || { echo "camera shutter sound module not cached"; exit 1; }
if grep -q "rotate(90deg)\|rotate(-90deg)" src/css/camera.css; then
  echo "obsolete portrait forced rotation remains"
  exit 1
fi
if grep -q "currentSamplingTarget()" src/js/camera/camera-controller.js; then
  echo "camera state argument missing: currentSamplingTarget"
  exit 1
fi
if grep -q "currentVisualTarget()" src/js/camera/camera-controller.js; then
  echo "camera state argument missing: currentVisualTarget"
  exit 1
fi
if grep -q "currentStageInfo()" src/js/camera/camera-controller.js; then
  echo "camera state argument missing: currentStageInfo"
  exit 1
fi
if grep -q "saveCapturedPhoto" src/js/camera/camera-controller.js; then
  echo "camera controller still owns captured photo persistence"
  exit 1
fi
if grep -q "photoRecordStore.set(record)" src/js/camera/camera-controller.js; then
  echo "camera controller still owns photo record registration"
  exit 1
fi
grep -q "currentStillMatches ? photoRecordStore.set(record) : record" src/js/photos/photo-record-actions.js || { echo "photo record actions must guard against switching projects"; exit 1; }
grep -q "await saveCapturedPhoto({" src/js/photos/photo-record-actions.js || { echo "photo record actions do not own captured photo persistence"; exit 1; }
grep -q "persistCompletedPhotoUpdate({" src/js/photos/photo-board-editor-persistence.js && grep -q "'photo-board-editor-save'" src/js/photos/photo-board-editor-persistence.js || { echo "board editor does not persist edited photo record"; exit 1; }
if grep -q "registerCameraPreview(item, { renderAfter: false })" src/js/photos/photo-controller.js; then
  echo "board editor still reuses camera persistence path"
  exit 1
fi
grep -q "const isLocalPreview = localPreviewUrls.has(photoId);" src/js/photos/photo-preview-manager.js || { echo "local thumbnail eager loading is missing"; exit 1; }
grep -q "image.loading = isLocalPreview ? 'eager' : 'lazy';" src/js/photos/photo-preview-manager.js || { echo "local thumbnail loading policy is missing"; exit 1; }
grep -q "function refreshCameraPhotoBlock(record)" src/js/photos/photo-controller.js || { echo "camera photo local block refresh is missing"; exit 1; }
grep -q "refreshBlock: refreshCameraPhotoBlock" src/js/photos/photo-controller.js || { echo "camera photo does not use local block refresh"; exit 1; }
grep -q "export function hydrateThumbnailImages(scope)" src/js/photos/photo-preview-manager.js || { echo "block scoped thumbnail hydrate is missing"; exit 1; }
grep -q "hydrateThumbnailImages(updated);" src/js/photos/photo-controller.js || { echo "local photo block is not hydrated after replacement"; exit 1; }
grep -q "PHOTO_LOCAL_PREVIEW_SET" src/js/photos/photo-preview-manager.js || { echo "photo local preview diagnostic missing"; exit 1; }
grep -q "PHOTO_THUMB_READY" src/js/photos/photo-preview-manager.js || { echo "photo thumb ready diagnostic missing"; exit 1; }
grep -q "PHOTO_THUMB_LOADING" src/js/photos/photo-preview-manager.js || { echo "photo thumb loading diagnostic missing"; exit 1; }
grep -q "PHOTO_SYNC_REFERENCE_UPDATE" src/js/photos/photo-onedrive-sync.js || { echo "photo OneDrive diagnostic missing"; exit 1; }
grep -q "SYNC_APPLY_PHOTO" src/js/projects/project-record-apply.js || { echo "photo sync apply diagnostic missing"; exit 1; }
grep -q "listener-query-removed-not-record-delete" src/js/projects/project-record-apply.js || { echo "photo listener removed guard is missing"; exit 1; }
grep -q "export function renderVisualTargetBlock" src/js/photos/photo-renderer.js || { echo "visual local block renderer is missing"; exit 1; }
grep -q "export function renderSamplingPointBlock" src/js/photos/photo-renderer.js || { echo "sampling local block renderer is missing"; exit 1; }
if grep -R "caseHeaderTitle" -n src; then
  echo "legacy caseHeaderTitle remains"
  exit 1
fi
if grep -q "sampleProject" src/js/camera/camera-controller.js; then
  echo "camera still depends on sampleProject"
  exit 1
fi
if grep -q "finishProjectBanner" src/js/finish-table/finish-table-renderer.js src/js/finish-table/finish-table-controller.js; then
  echo "legacy finish project banner remains"
  exit 1
fi
if grep -q "formatProjectLabel" src/js/finish-table/finish-table-controller.js src/js/projects/project-session.js; then
  echo "legacy project label writer remains"
  exit 1
fi

# チュートリアル操作制限はアプリ側permission stateへ集約
test -f src/js/guide/tutorial-state.js
test -f src/js/guide/tutorial-snapshot.js
test -f src/js/guide/tutorial-action.js
test -f src/js/guide/tutorial-steps.js
test -f src/js/guide/tutorial-steps-finish.js
test -f src/js/guide/tutorial-steps-materials.js
test -f src/js/guide/tutorial-steps-photos.js
test -f src/js/guide/tutorial-steps-output.js
test -f src/js/guide/operation-guide-data.js
grep -q "export function isTutorialActionAllowed" src/js/guide/tutorial-state.js || { echo "tutorial permission API missing"; exit 1; }
grep -q "export function captureTutorialSnapshot" src/js/guide/tutorial-snapshot.js || { echo "tutorial snapshot API missing"; exit 1; }
if test -e src/js/guide/tutorial-runtime.js; then
  echo "obsolete tutorial runtime still exists"
  exit 1
fi
if test -e src/js/guide/guide-data.js; then
  echo "obsolete combined guide-data still exists"
  exit 1
fi
if grep -R "new MutationObserver" -n src/js/guide; then
  echo "guide MutationObserver must not return"
  exit 1
fi
grep -q "isTutorialActionAllowed" src/js/finish-table/finish-table-interactions.js || { echo "finish interactions are not tutorial guarded"; exit 1; }
grep -q "isTutorialActionAllowed" src/js/finish-table/finish-table-controller.js || { echo "finish structure actions are not tutorial guarded"; exit 1; }
grep -q "isTutorialActionAllowed" src/js/ui/tabs.js || { echo "tab user actions are not tutorial guarded"; exit 1; }
grep -q "chousa:guide-layout-change" src/js/finish-table/finish-table-candidate-input.js || { echo "generic finish guide layout notification missing"; exit 1; }
grep -q "chousa:guide-layout-change" src/js/materials/material-list-interactions.js || { echo "generic material guide layout notification missing"; exit 1; }
grep -q "roomFieldInput.blur()" src/js/finish-table/finish-table-interactions.js || { echo "room field Enter commit missing"; exit 1; }
grep -q "openHomePage({ replace:true })" src/js/guide/guide-controller.js || { echo "tutorial interrupt home return missing"; exit 1; }
grep -q "watchStores" src/js/guide/guide-controller.js || { echo "generic tutorial store watch missing"; exit 1; }
grep -q "FINISH_TUTORIAL_STEPS" src/js/guide/tutorial-steps-finish.js || { echo "finish tutorial section missing"; exit 1; }
grep -q "finish-existing-material-id-note" src/js/guide/tutorial-steps-finish.js || { echo "existing material ID guidance missing"; exit 1; }
grep -q "MATERIAL_TUTORIAL_STEPS" src/js/guide/tutorial-steps-materials.js || { echo "material tutorial section missing"; exit 1; }
grep -q "PHOTO_TUTORIAL_STEPS" src/js/guide/tutorial-steps-photos.js || { echo "photo tutorial section missing"; exit 1; }
grep -q "OUTPUT_TUTORIAL_STEPS" src/js/guide/tutorial-steps-output.js || { echo "output tutorial section missing"; exit 1; }
grep -q "analysis-show-columns" src/js/guide/tutorial-steps-output.js || { echo "analysis columns tutorial step missing"; exit 1; }
grep -q "output-rooms" src/js/guide/tutorial-steps-output.js || { echo "output rooms tutorial step missing"; exit 1; }
grep -q "output-visual-photos" src/js/guide/tutorial-steps-output.js || { echo "output visual photos tutorial step missing"; exit 1; }
grep -q "output-sampling-photos" src/js/guide/tutorial-steps-output.js || { echo "output sampling photos tutorial step missing"; exit 1; }
grep -q "output-export-info" src/js/guide/tutorial-steps-output.js || { echo "output export guidance missing"; exit 1; }
grep -q "isTutorialActionAllowed" src/js/output/output-controller.js || { echo "output tutorial guard missing"; exit 1; }
grep -q "isTutorialActionAllowed" src/js/output/output-export-controller.js || { echo "output export tutorial guard missing"; exit 1; }

# v0.1.9.217 Tutorial State Lifecycle
grep -q "captureFinishUiState" src/js/finish-table/finish-table-state.js || { echo "finish tutorial UI snapshot missing"; exit 1; }
grep -q "captureMaterialListUiState" src/js/materials/material-list-controller.js || { echo "material tutorial UI snapshot missing"; exit 1; }
grep -q "capturePhotoUiState" src/js/photos/photo-controller.js || { echo "photo tutorial UI snapshot missing"; exit 1; }
grep -q "captureOutputUiState" src/js/output/output-controller.js || { echo "output tutorial UI snapshot missing"; exit 1; }
grep -q "subscribeTutorialActions" src/js/guide/guide-controller.js || { echo "tutorial semantic action subscription missing"; exit 1; }
grep -q "notifyTutorialAction" src/js/photos/photo-interactions.js || { echo "photo semantic action notification missing"; exit 1; }
grep -q "notifyTutorialAction" src/js/materials/material-list-controller.js || { echo "material semantic action notification missing"; exit 1; }
grep -q "notifyTutorialAction" src/js/output/output-controller.js || { echo "output semantic action notification missing"; exit 1; }
if grep -q "tutorialMode && step?.interactive && typeof step.completeWhen" src/js/guide/guide-controller.js; then
  echo "guide-layout-change still owns completion checks"
  exit 1
fi
if grep -q "document.querySelectorAll('.tabs .tab\[data-tab\]')" src/js/photos/photo-interactions.js; then
  echo "photo tab exit still uses direct tab click listeners"
  exit 1
fi
grep -q "photos-switch-sampling" src/js/guide/tutorial-steps-photos.js || { echo "photo sampling switch step missing"; exit 1; }
grep -q "photos-sampling-reflection" src/js/guide/tutorial-steps-photos.js || { echo "photo sampling reflection step missing"; exit 1; }
grep -q "photos-before-stage" src/js/guide/tutorial-steps-photos.js || { echo "photo before-stage step missing"; exit 1; }
grep -q "photos-section-stage" src/js/guide/tutorial-steps-photos.js || { echo "photo section-stage step missing"; exit 1; }
grep -q "isTutorialActionAllowed" src/js/photos/photo-interactions.js || { echo "photo tutorial guard missing"; exit 1; }
grep -q "chousa:guide-layout-change" src/js/photos/photo-controller.js || { echo "photo guide layout notification missing"; exit 1; }
grep -q "materials-analysis-required" src/js/guide/tutorial-steps-materials.js || { echo "material analysis tutorial step missing"; exit 1; }
grep -q "materials-sample-done" src/js/guide/tutorial-steps-materials.js || { echo "material sample-done tutorial step missing"; exit 1; }
grep -q "materials-note-info" src/js/guide/tutorial-steps-materials.js || { echo "material note guidance step missing"; exit 1; }
if grep -q "id: 'materials-note'" src/js/guide/tutorial-steps-materials.js; then
  echo "obsolete interactive material note step remains"
  exit 1
fi
grep -q "sampleLocation1" src/js/guide/tutorial-steps-materials.js || { echo "sample location1 tutorial target missing"; exit 1; }
grep -q "sampleLocation2" src/js/guide/tutorial-steps-materials.js || { echo "sample location2 tutorial target missing"; exit 1; }
grep -q "refreshMaterialList();" src/js/materials/material-list-controller.js || { echo "material list tab refresh missing"; exit 1; }
grep -q "materialInteractionAllowed" src/js/materials/material-list-controller.js || { echo "material tutorial guard missing"; exit 1; }

if grep -R "guide-blocker\|guide-layer\|lockTargets\|resolveGuideLockTargets\|blockOutsideTutorialTarget\|stopImmediatePropagation" -n src/js/guide src/css/guide.css; then
  echo "obsolete tutorial event/blocker lock remains"
  exit 1
fi

# 仕上表候補入力UIをcontrollerから分離
test -f src/js/finish-table/finish-table-candidate-input.js
grep -q "getActiveCandidateSelection" src/js/finish-table/finish-table-candidate-input.js || { echo "finish candidate module API missing"; exit 1; }
grep -q "from './finish-table-candidate-input.js'" src/js/finish-table/finish-table-interactions.js || { echo "finish interactions do not use candidate module"; exit 1; }
if grep -q "let activeCandidateInput" src/js/finish-table/finish-table-controller.js; then
  echo "finish controller still owns candidate popup state"
  exit 1
fi

# 仕上表編集セッションをcontrollerから分離
test -f src/js/finish-table/finish-table-edit-session.js
grep -q "configureFinishTableEditSession" src/js/finish-table/finish-table-controller.js || { echo "finish edit session is not configured"; exit 1; }
grep -q "beginFinishEdit" src/js/finish-table/finish-table-interactions.js || { echo "finish edit session begin hook missing"; exit 1; }
grep -q "resetFinishTableEditSession" src/js/finish-table/finish-table-controller.js || { echo "finish edit session reset hook missing"; exit 1; }
if grep -q "pendingEditSnapshot\|pendingEditBeforeValue\|explicitlyCommittedInputKey\|explicitCommitReleaseTimer" src/js/finish-table/finish-table-controller.js; then
  echo "finish controller still owns edit session state"
  exit 1
fi

# 仕上表の構造操作と疎保存をactionsから分離
test -f src/js/finish-table/finish-table-structure-actions.js
test -f src/js/finish-table/finish-table-persistence.js
grep -q "from './finish-table-structure-actions.js'" src/js/finish-table/finish-table-controller.js || { echo "finish controller does not use structure module"; exit 1; }
grep -q "export function addNormalFloor" src/js/finish-table/finish-table-structure-actions.js || { echo "normal floor structure action missing"; exit 1; }
grep -q "export function persistSparseFinishRecord" src/js/finish-table/finish-table-persistence.js || { echo "sparse persistence API missing"; exit 1; }

# 仕上表セル編集・建材登録・使用箇所派生をactionsから分離
test -f src/js/finish-table/finish-table-cell-actions.js
test -f src/js/finish-table/material-usage-derived.js
grep -q "from './finish-table-cell-actions.js'" src/js/finish-table/finish-table-interactions.js || { echo "finish interactions do not use cell actions"; exit 1; }
grep -q "from './finish-table-cell-actions.js'" src/js/finish-table/finish-table-candidate-input.js || { echo "finish candidate input does not use cell actions"; exit 1; }
grep -q "material-usage-derived.js" src/js/output/output-view-model.js || { echo "output does not use usage derived module"; exit 1; }
grep -q "material-usage-derived.js" src/js/materials/material-list-controller.js || { echo "material list does not use usage derived module"; exit 1; }
grep -q "export function registerMaterialForCell" src/js/finish-table/finish-table-cell-actions.js || { echo "material registration cell action missing"; exit 1; }
grep -q "export function refreshMaterialUsageDerivedFields" src/js/finish-table/material-usage-derived.js || { echo "material usage derivation API missing"; exit 1; }

# 部屋コピー責務をactionsから分離
test -f src/js/finish-table/finish-table-room-copy.js
grep -q "from './finish-table-room-copy.js'" src/js/finish-table/finish-table-controller.js || { echo "finish controller does not use room copy module"; exit 1; }
grep -q "from './finish-table-room-copy.js'" src/js/finish-table/finish-table-view-model.js || { echo "finish view model does not use room copy module"; exit 1; }
grep -q "export function executeRoomCopy" src/js/finish-table/finish-table-room-copy.js || { echo "room copy execution API missing"; exit 1; }
grep -q "export function restoreRoomCopy" src/js/finish-table/finish-table-room-copy.js || { echo "room copy restore API missing"; exit 1; }

# サンプル初期データ生成と派生値参照をactionsから分離
test -f src/js/finish-table/finish-table-sample-seed.js
grep -q "finish-table-sample-seed.js" src/js/demo/sample-session.js || { echo "sample session does not use sample seed module"; exit 1; }
grep -q "material-usage-derived.js" src/js/projects/project-controller.js || { echo "project controller still uses old usage import"; exit 1; }
grep -q "material-usage-derived.js" src/js/materials/simple-list.js || { echo "simple list still uses old usage import"; exit 1; }
grep -q "material-usage-derived.js" src/js/materials/material-operations.js || { echo "material operations still uses old usage import"; exit 1; }
grep -q "export function seedInitialMaterials" src/js/finish-table/finish-table-sample-seed.js || { echo "sample material seed API missing"; exit 1; }
grep -q "export function seedInitialFinishRecords" src/js/finish-table/finish-table-sample-seed.js || { echo "sample finish seed API missing"; exit 1; }
if grep -R "refreshMaterialUsageDerivedFields.*finish-table-actions\|getMaterialUsageRoomLabels.*finish-table-actions\|getMaterialUsageRoomNos.*finish-table-actions" -n src/js; then
  echo "legacy material usage imports remain"
  exit 1
fi

# 旧finish-table-actions facadeは完全撤去
test ! -e src/js/finish-table/finish-table-actions.js || { echo "obsolete finish-table-actions facade remains"; exit 1; }
test -f src/js/finish-table/finish-table-room-actions.js
test -f src/js/finish-table/finish-table-record-transaction.js
grep -q "finish-table-room-actions.js" src/js/finish-table/finish-table-interactions.js || { echo "finish interactions do not use room actions"; exit 1; }
grep -q "finish-table-record-transaction.js" src/js/finish-table/finish-table-controller.js || { echo "finish controller does not use record transaction"; exit 1; }
grep -q "finish-table-record-transaction.js" src/js/finish-table/finish-table-edit-session.js || { echo "finish edit session does not use record transaction"; exit 1; }
if grep -R "finish-table-actions.js" -n src/js; then
  echo "obsolete finish-table-actions reference remains"
  exit 1
fi

# 最終整理: 現役moduleのAPP_SHELL収録
grep -q "./js/materials/material-list-renderer.js" src/service-worker.js
grep -q "./js/materials/material-list-view-model.js" src/service-worker.js
grep -q "./js/materials/material-operations-renderer.js" src/service-worker.js
grep -q "./js/materials/material-operations.js" src/service-worker.js
grep -q "./js/materials/material-sampling-autofill.js" src/service-worker.js
grep -q "./js/photos/photo-renderer.js" src/service-worker.js

# Output PDF Preview状態/生成をcontrollerから分離
test -f src/js/output/output-pdf-preview-controller.js
grep -q "from './output-pdf-preview-controller.js'" src/js/output/output-controller.js || { echo "output controller does not use pdf preview controller"; exit 1; }
grep -q "export function getOutputPdfPreviewState" src/js/output/output-pdf-preview-controller.js || { echo "output preview state API missing"; exit 1; }
grep -q "export async function renderOutputPdfPreview" src/js/output/output-pdf-preview-controller.js || { echo "output preview render API missing"; exit 1; }
grep -q "export async function setOutputPdfPreviewPage" src/js/output/output-pdf-preview-controller.js || { echo "output preview page API missing"; exit 1; }
grep -q "export async function setOutputPdfPreviewZoom" src/js/output/output-pdf-preview-controller.js || { echo "output preview zoom API missing"; exit 1; }
if grep -q "let previewPage\|let previewPageCount\|let previewZoom\|let previewRenderer\|let renderSerial\|function renderPdfPreview\|function applyPreviewPage\|function applyPreviewZoom" src/js/output/output-controller.js; then
  echo "output controller still owns pdf preview state"
  exit 1
fi

# Outputサイドパネル描画をcontrollerから分離
test -f src/js/output/output-side-panels.js
grep -q "from './output-side-panels.js'" src/js/output/output-controller.js || { echo "output controller does not use side panels module"; exit 1; }
grep -q "export function renderOutputSidePanels" src/js/output/output-side-panels.js || { echo "output side panels render API missing"; exit 1; }
grep -q "export function hasOutputSidePanel" src/js/output/output-side-panels.js || { echo "output side panels state API missing"; exit 1; }
if grep -q "function renderVisualEditor\|function renderSamplingEditor\|function renderEditorPanel\|function renderSettingsPanel\|function renderSidePanels" src/js/output/output-controller.js; then
  echo "output controller still owns side panel rendering"
  exit 1
fi

# Material Listの編集ルールをcontrollerから分離
test -f src/js/materials/material-list-edit-actions.js
grep -q "from './material-list-edit-actions.js'" src/js/materials/material-list-controller.js || { echo "material list controller does not use edit actions module"; exit 1; }
grep -q "export async function updateMaterialControlValue" src/js/materials/material-list-edit-actions.js || { echo "material control async edit API missing"; exit 1; }
grep -q "export async function updateMaterialNameValue" src/js/materials/material-list-edit-actions.js || { echo "material name async edit API missing"; exit 1; }
grep -q "export function applyMaterialSamplingAutofill" src/js/materials/material-list-edit-actions.js || { echo "material autofill edit API missing"; exit 1; }
if grep -q "normalizeMaterialName\|splitBaseNameAndSuffix\|setAndPersistMaterialRecord\|applySingleRecordSamplingAutofill" src/js/materials/material-list-controller.js; then
  echo "material list controller still owns edit rules"
  exit 1
fi

# Material ListのDOMイベント/Pencil操作をcontrollerから分離
test -f src/js/materials/material-list-interactions.js
grep -q "from './material-list-interactions.js'" src/js/materials/material-list-controller.js || { echo "material list controller does not use interactions module"; exit 1; }
grep -q "export function bindMaterialListInteractions" src/js/materials/material-list-interactions.js || { echo "material list interactions API missing"; exit 1; }
grep -q "pointerdown" src/js/materials/material-list-interactions.js || { echo "material list pencil pointerdown missing"; exit 1; }
grep -q "pointerup" src/js/materials/material-list-interactions.js || { echo "material list pencil pointerup missing"; exit 1; }
if grep -q "function bindMaterialListEvents\|function handlePenPointerDown\|function handlePenPointerMove\|function handlePenPointerUp\|function handlePenPointerCancel" src/js/materials/material-list-controller.js; then
  echo "material list controller still owns DOM/Pencil interactions"
  exit 1
fi

# Material Listの保存責務をedit-actions経由で分離
test -f src/js/materials/material-list-persistence.js
grep -q "from './material-list-persistence.js'" src/js/materials/material-list-edit-actions.js || { echo "material list edit actions do not use persistence module"; exit 1; }
grep -q "export async function setAndPersistMaterialRecord" src/js/materials/material-list-persistence.js || { echo "material list async persistence API missing"; exit 1; }
grep -q "export function changedMaterialBusinessFields" src/js/materials/material-list-persistence.js || { echo "material business field diff API missing"; exit 1; }
if grep -q "touchFieldEditedAt\|persistMaterialForProject" src/js/materials/material-list-controller.js src/js/materials/material-list-edit-actions.js; then
  echo "material list controller/edit actions still own persistence primitives"
  exit 1
fi

# Project Realtime差分適用をcontrollerから分離
test -f src/js/projects/project-record-apply.js
grep -q "from './project-record-apply.js'" src/js/projects/project-controller.js || { echo "project controller does not use record apply module"; exit 1; }
grep -q "export function applyProjectRecordChanges" src/js/projects/project-record-apply.js || { echo "project record apply API missing"; exit 1; }
grep -q "listener-query-removed-not-record-delete" src/js/projects/project-record-apply.js || { echo "photo listener removed guard moved incorrectly"; exit 1; }
grep -q "SYNC_APPLY_CHANGE" src/js/projects/project-record-apply.js || { echo "project record apply diagnostics missing"; exit 1; }
if grep -q "function applyProjectRecordChanges\|hydrateIncomingMaterialRecord\|applyKnownFinishChange\|restoreKnownFinishRecords" src/js/projects/project-controller.js; then
  echo "project controller still owns realtime record apply logic"
  exit 1
fi

# Project同期meta/cursor管理をcontrollerから分離
test -f src/js/projects/project-sync-meta.js
grep -q "from './project-sync-meta.js'" src/js/projects/project-controller.js || { echo "project controller does not use sync meta module"; exit 1; }
grep -q "export function getProjectRecordCursors" src/js/projects/project-sync-meta.js || { echo "project cursor API missing"; exit 1; }
grep -q "export function updateProjectRecordCursors" src/js/projects/project-sync-meta.js || { echo "project cursor update API missing"; exit 1; }
grep -q "export function normalizeProjectFinishChangeCursor" src/js/projects/project-sync-meta.js || { echo "finish cursor normalize API missing"; exit 1; }
grep -q "export async function recordProjectSyncDeviceContact" src/js/projects/project-sync-meta.js || { echo "project device contact API missing"; exit 1; }
if grep -q "function normalizeRecordCursors\|function normalizeFinishChangeCursor\|function updateProjectSyncCursors\|function recordProjectDeviceContact\|function cleanupFinishChangeLogIfDue" src/js/projects/project-controller.js; then
  echo "project controller still owns sync meta logic"
  exit 1
fi

# Project同期差分の画面影響判定をcontrollerから分離
test -f src/js/projects/project-view-impact.js
grep -q "from './project-view-impact.js'" src/js/projects/project-controller.js || { echo "project controller does not use view impact module"; exit 1; }
grep -q "export function createEmptyProjectViewImpact" src/js/projects/project-view-impact.js || { echo "project view impact API missing"; exit 1; }
grep -q "export function registerFinishProjectViewImpact" src/js/projects/project-view-impact.js || { echo "finish impact API missing"; exit 1; }
grep -q "export function registerMaterialProjectViewImpact" src/js/projects/project-view-impact.js || { echo "material impact API missing"; exit 1; }
grep -q "export function registerPhotoProjectViewImpact" src/js/projects/project-view-impact.js || { echo "photo impact API missing"; exit 1; }
if grep -q "function equalRecordValue\|function changedFields\|FINISH_IMPACT_FIELDS\|MATERIAL_IMPACT_FIELDS" src/js/projects/project-controller.js; then
  echo "project controller still owns view impact logic"
  exit 1
fi

# Photo構造整理の最終掃除
if grep -q "function createPhotoViewerTransformState\|function resetPhotoViewerTransform" src/js/photos/photo-viewer.js; then
  echo "photo viewer still contains stale local transform definitions"
  exit 1
fi
if grep -q "const STAGES =" src/js/photos/photo-board-editor.js; then
  echo "photo board editor still contains obsolete stage constant"
  exit 1
fi
if grep -R "finish-table-actions.js" -n src/js; then
  echo "obsolete finish-table-actions reference remains"
  exit 1
fi

# Photo ViewerのGesture処理を分離
test -f src/js/photos/photo-viewer-gesture.js
grep -q "from './photo-viewer-gesture.js'" src/js/photos/photo-viewer.js || { echo "photo viewer does not use gesture module"; exit 1; }
grep -q "export function bindPhotoViewerGestureStage" src/js/photos/photo-viewer-gesture.js || { echo "photo viewer gesture bind API missing"; exit 1; }
grep -q "export function createPhotoViewerTransformState" src/js/photos/photo-viewer-gesture.js || { echo "photo viewer transform state API missing"; exit 1; }
grep -q "export function resetPhotoViewerTransform" src/js/photos/photo-viewer-gesture.js || { echo "photo viewer reset transform API missing"; exit 1; }
grep -q "export function applyPhotoViewerTransform" src/js/photos/photo-viewer-gesture.js || { echo "photo viewer apply transform API missing"; exit 1; }
if grep -q "function createTransformState\|function bindGestureStage\|function clamp(value, min, max)\|function pointDistance" src/js/photos/photo-viewer.js; then
  echo "photo viewer still owns gesture primitives"
  exit 1
fi

# Photo Board Editorのフォーム/draft編集を分離
test -f src/js/photos/photo-board-editor-form.js
grep -q "from './photo-board-editor-form.js'" src/js/photos/photo-board-editor.js || { echo "board editor does not use form module"; exit 1; }
grep -q "export function renderBoardEditorForm" src/js/photos/photo-board-editor-form.js || { echo "board editor form render API missing"; exit 1; }
grep -q "export function updateBoardEditorDraftFromEvent" src/js/photos/photo-board-editor-form.js || { echo "board editor draft update API missing"; exit 1; }
grep -q "export function boardEditorSamplingMaterials" src/js/photos/photo-board-editor-form.js || { echo "board editor sampling form API missing"; exit 1; }
if grep -q "function visualFields\|function samplingFields\|function syncSamplingPlace" src/js/photos/photo-board-editor.js; then
  echo "board editor still owns form/draft logic"
  exit 1
fi

# Photo Board Editorの完成画像生成/保存を分離
test -f src/js/photos/photo-board-editor-persistence.js
grep -q "from './photo-board-editor-persistence.js'" src/js/photos/photo-board-editor.js || { echo "board editor does not use persistence module"; exit 1; }
grep -q "export async function persistBoardEditorEntry" src/js/photos/photo-board-editor-persistence.js || { echo "board editor persistence API missing"; exit 1; }
grep -q "savePhotoOperationLocally" src/js/photos/photo-completed-update.js || { echo "board editor persistence does not save blobs"; exit 1; }
grep -q "photoRecordStore.planSet" src/js/photos/photo-completed-update.js || { echo "board editor persistence does not update local record"; exit 1; }
grep -q "getAvailablePhotoFileName" src/js/photos/photo-board-editor-persistence.js || { echo "board editor persistence does not own filename resolution"; exit 1; }
if grep -q "composeCompletedBlob_\|persistEntry_\|savePhotoBlob\|updateCameraPhotoRecord\|getAvailablePhotoFileName\|touchFieldEditedAt\|getDeviceCode" src/js/photos/photo-board-editor.js; then
  echo "board editor still owns persistence"
  exit 1
fi

# Photo Board EditorのDOMイベント/スワイプを分離
test -f src/js/photos/photo-board-editor-interactions.js
grep -q "from './photo-board-editor-interactions.js'" src/js/photos/photo-board-editor.js || { echo "board editor does not use interactions module"; exit 1; }
grep -q "export function bindPhotoBoardEditorInteractions" src/js/photos/photo-board-editor-interactions.js || { echo "board editor interactions API missing"; exit 1; }
grep -q "pointerdown" src/js/photos/photo-board-editor-interactions.js || { echo "board editor swipe start missing"; exit 1; }
grep -q "pointerup" src/js/photos/photo-board-editor-interactions.js || { echo "board editor swipe end missing"; exit 1; }
if grep -q "function bindEvents\|handleEditorSwipeStart\|handleEditorSwipeEnd\|let swipeStart" src/js/photos/photo-board-editor.js; then
  echo "board editor still owns DOM interactions"
  exit 1
fi

# Photo Board Editorのセッション/履歴を分離
test -f src/js/photos/photo-board-editor-session.js
grep -q "from './photo-board-editor-session.js'" src/js/photos/photo-board-editor.js || { echo "board editor does not use session module"; exit 1; }
grep -q "export function createEmptyBoardEditorSession" src/js/photos/photo-board-editor-session.js || { echo "board editor session API missing"; exit 1; }
grep -q "export function pushBoardEditorHistory" src/js/photos/photo-board-editor-session.js || { echo "board editor history API missing"; exit 1; }
grep -q "export function applyBoardEditorHistory" src/js/photos/photo-board-editor-session.js || { echo "board editor history restore API missing"; exit 1; }
grep -q "export function settleBoardEditorEntry" src/js/photos/photo-board-editor-session.js || { echo "board editor settle API missing"; exit 1; }
if grep -q "function createEmptySession_\|function sameDraft_\|function clone(value)" src/js/photos/photo-board-editor.js; then
  echo "board editor still owns session primitives"
  exit 1
fi

# 写真DOMイベントをcontrollerから分離
test -f src/js/photos/photo-interactions.js
grep -q "from './photo-interactions.js'" src/js/photos/photo-controller.js || { echo "photo controller does not use interactions module"; exit 1; }
grep -q "export function bindPhotoInteractions" src/js/photos/photo-interactions.js || { echo "photo interactions API missing"; exit 1; }
grep -q "openPhotoViewer" src/js/photos/photo-interactions.js || { echo "photo viewer interaction missing"; exit 1; }
grep -q "openCamera" src/js/photos/photo-interactions.js || { echo "photo camera interaction missing"; exit 1; }
if grep -q "function bindEvents\|function bindPhotoTabExitReset\|data-photo-camera-visual\|data-photo-picker" src/js/photos/photo-controller.js; then
  echo "photo controller still owns DOM interactions"
  exit 1
fi

# 写真Record操作をcontrollerから分離
test -f src/js/photos/photo-record-actions.js
grep -q "from './photo-record-actions.js'" src/js/photos/photo-controller.js || { echo "photo controller does not use record actions"; exit 1; }
grep -q "export async function importPickedPhotoFiles" src/js/photos/photo-record-actions.js || { echo "photo import action missing"; exit 1; }
grep -q "export async function registerCapturedPhoto" src/js/photos/photo-record-actions.js || { echo "photo capture action missing"; exit 1; }
grep -q "export async function deletePhotos" src/js/photos/photo-record-actions.js || { echo "photo delete action missing"; exit 1; }
grep -q "export async function setRepresentativePhoto" src/js/photos/photo-record-actions.js || { echo "photo representative action missing"; exit 1; }
if grep -q "function nextPhotoId\|PHOTO_COMMON_CREATE_EDIT_FIELDS\|saveCapturedPhoto\|updateCameraPhotoRecord\|touchFieldEditedAt\|persistPhotoForProject\|openPhotoBoardEditorSequence" src/js/photos/photo-controller.js; then
  echo "photo controller still owns record actions"
  exit 1
fi

# 写真サムネイル/プレビュー管理をcontrollerから分離
test -f src/js/photos/photo-preview-manager.js
grep -q "from './photo-preview-manager.js'" src/js/photos/photo-controller.js || { echo "photo controller does not use preview manager"; exit 1; }
grep -q "export function setLocalPhotoPreview" src/js/photos/photo-preview-manager.js || { echo "photo preview local API missing"; exit 1; }
grep -q "export function hydrateThumbnailImages" src/js/photos/photo-preview-manager.js || { echo "photo preview hydrate API missing"; exit 1; }
grep -q "export async function hydrateCurrentPhotoPreviews" src/js/photos/photo-preview-manager.js || { echo "photo preview restore API missing"; exit 1; }
grep -q "export function resetPhotoPreviewManager" src/js/photos/photo-preview-manager.js || { echo "photo preview reset API missing"; exit 1; }
if grep -q "localPreviewUrls\|remoteThumbnailUrls\|remoteThumbnailFetches\|previewSessionId\|function demoPreviewSource\|function previewSourceForPhoto\|function revokePreviewUrl\|function hydrateThumbnailImages" src/js/photos/photo-controller.js; then
  echo "photo controller still owns preview management"
  exit 1
fi

# PhotoViewer用データ組立をcontrollerから分離
test -f src/js/photos/photo-viewer-data.js
grep -q "from './photo-viewer-data.js'" src/js/photos/photo-controller.js || { echo "photo controller does not use viewer data module"; exit 1; }
grep -q "export function photosForViewer" src/js/photos/photo-viewer-data.js || { echo "photo viewer photo-set API missing"; exit 1; }
grep -q "export function compareTargetsForViewer" src/js/photos/photo-viewer-data.js || { echo "photo viewer compare-target API missing"; exit 1; }
grep -q "photoRecordStore.get(photoId)" src/js/photos/photo-viewer-data.js || { echo "photo viewer data does not resolve photo from store"; exit 1; }
if grep -q "photoById(" src/js/photos/photo-viewer-data.js; then
  echo "photo viewer data still depends on controller-local lookup"
  exit 1
fi
if grep -q "function photosForViewer\|function compareTargetsForViewer" src/js/photos/photo-controller.js; then
  echo "photo controller still owns viewer data assembly"
  exit 1
fi

# 仕上表DOMイベントをcontrollerから分離
test -f src/js/finish-table/finish-table-interactions.js
grep -q "bindFinishTableInteractions" src/js/finish-table/finish-table-controller.js || { echo "finish interactions are not bound"; exit 1; }
grep -q "export function bindFinishTableInteractions" src/js/finish-table/finish-table-interactions.js || { echo "finish interactions API missing"; exit 1; }
if grep -q "function bindEvents\|PEN_DRAG_THRESHOLD_PX" src/js/finish-table/finish-table-controller.js; then
  echo "finish controller still owns DOM interaction wiring"
  exit 1
fi

# 建材リスト分析結果／備考
grep -q "analysisResult: String(record.analysisResult || '')" src/js/materials/material-list-view-model.js || { echo "material list analysisResult mapping missing"; exit 1; }
grep -q "remarks: String(record.remarks || '')" src/js/materials/material-list-view-model.js || { echo "material list remarks mapping missing"; exit 1; }
grep -q "toggle-material-analysis-columns" src/js/materials/material-list-controller.js || { echo "material analysis column toggle missing"; exit 1; }
grep -q "data-editor-kind=.*analysisResult\|renderTextDisplay(row, 'analysisResult'" src/js/materials/material-list-renderer.js || { echo "material analysis result editor missing"; exit 1; }
grep -q "renderTextDisplay(row, 'remarks'" src/js/materials/material-list-renderer.js || { echo "material analysis remarks editor missing"; exit 1; }

# 分析結果取込は「無 / 石綿含有」のみを結果へ保持し、その他は分析備考へ送る
grep -q "function normalizeAnalysisResult" src/js/analysis/analysis-import-controller.js || { echo "analysis result normalization missing"; exit 1; }
grep -q "analysisResult = '石綿含有'" src/js/analysis/analysis-import-controller.js || { echo "asbestos-containing result mapping missing"; exit 1; }
grep -q "analysisResult = '無'" src/js/analysis/analysis-import-controller.js || { echo "none result mapping missing"; exit 1; }

# 出力帳票の調査備考は material.note のみ
grep -q "note:text(record.note)" src/js/output/output-view-model.js || { echo "material output note source is not survey note"; exit 1; }
grep -q "note:material?text(material.note):''" src/js/output/output-view-model.js || { echo "room output note source is not survey note"; exit 1; }

# 報告書用の分析区分・結果を現場区分から変換
grep -q "function reportAnalysisFields" src/js/output/output-view-model.js || { echo "report analysis mapping missing"; exit 1; }
grep -q "sourceRequired==='みなし'.*analysisRequired:'目視'.*analysisResult:'石綿含有みなし'" src/js/output/output-view-model.js || { echo "assumed asbestos mapping missing"; exit 1; }
grep -q "sourceRequired==='対象外'.*analysisRequired:'目視'.*analysisResult:'調査対象外'" src/js/output/output-view-model.js || { echo "out-of-scope mapping missing"; exit 1; }
grep -q "sourceRequired==='目視'.*analysisResult:sourceResult||'-'" src/js/output/output-view-model.js || { echo "visual report fallback missing"; exit 1; }
grep -q "analysisRequired:'採取・分析'.*analysisResult:sourceResult||'-'" src/js/output/output-view-model.js || { echo "sampling report fallback missing"; exit 1; }
grep -q "cell.col===8.*drawSingleLineFit" src/js/output/output-pdf-renderer.js || { echo "room analysis result single-line fit missing"; exit 1; }

# 表示文字とは別に元の分析結果から陽性色を保持
grep -q "function sourceResultIsPositive" src/js/output/output-view-model.js || { echo "source positive mapping missing"; exit 1; }
grep -q "sourceRequired==='みなし'.*positive:true" src/js/output/output-view-model.js || { echo "assumed asbestos must be positive"; exit 1; }
grep -q "sourceRequired==='対象外'.*positive:sourcePositive" src/js/output/output-view-model.js || { echo "out-of-scope positive source mapping missing"; exit 1; }
grep -q "positive:reportAnalysis.positive" src/js/output/output-view-model.js || { echo "report positive flag missing"; exit 1; }
grep -q "row.positive??isPositive" src/js/output/output-pdf-renderer.js || { echo "PDF does not use report positive flag"; exit 1; }
if sed -n '/function wrapRoomNoLines/,/^}/p' src/js/output/output-pdf-renderer.js | grep -q "setFont(pdf"; then
  echo "wrapRoomNoLines must not reset text color"
  exit 1
fi
grep -q "positive: isMaterialPositive(record)" src/js/materials/material-list-view-model.js || { echo "material list positive mapping missing"; exit 1; }
grep -q "positive-material-row" src/js/materials/material-list-renderer.js || { echo "material list positive row class missing"; exit 1; }
grep -q "positive-material-row" src/css/material-list.css || { echo "material list positive red style missing"; exit 1; }
grep -q "if(r.positive)row.font" src/js/output/output-export-controller.js || { echo "Excel material positive row color missing"; exit 1; }
# 部屋別リストは陽性行の部屋No.・部屋名・部屋備考も含めて赤表示
grep -q "roomRows.some.*RED:BLACK" src/js/output/output-pdf-renderer.js || { echo "room group positive color mapping missing"; exit 1; }
grep -q "roomNo.*color:roomColor" src/js/output/output-pdf-renderer.js || { echo "room number does not follow positive row color"; exit 1; }
grep -q "roomName.*color:roomColor" src/js/output/output-pdf-renderer.js || { echo "room name does not follow positive row color"; exit 1; }
grep -q "roomNote.*color:roomColor" src/js/output/output-pdf-renderer.js || { echo "room note does not follow positive row color"; exit 1; }
grep -q "row.floor.*color:BLACK" src/js/output/output-pdf-renderer.js || { echo "room floor color rule changed"; exit 1; }
if grep -q "remarks||record.note\|remarks||material.note" src/js/output/output-view-model.js; then
  echo "analysis remarks are still mixed into survey note output"
  exit 1
fi

test -f src/js/output/output-pdf-preview.js
test -f src/js/output/output-format.js
test -f src/js/output/output-targets.js
grep -q "OutputPdfPreview" src/js/output/output-pdf-preview-controller.js
grep -q "formatSamplingCode" src/js/output/output-pdf-renderer.js
grep -q "formatSamplingCode" src/js/output/output-export-controller.js
grep -Fq "['no','建材No.',6],['name','建材名称',33],['part','部位',12]," src/js/output/output-table-layout.js && grep -Fq "['location','施工範囲',42],['level','建材Lv.',6],['required','分析の要否',19]," src/js/output/output-table-layout.js || { echo "material table width defaults missing"; exit 1; }
grep -Fq "['floor','階',10],['roomNo','部屋No.',12],['roomName','部屋名',22]," src/js/output/output-table-layout.js && grep -Fq "['part','部位',12],['no','建材No.',6],['name','建材名称',38]," src/js/output/output-table-layout.js || { echo "room table width defaults missing"; exit 1; }

if grep -R "output-report-renderer\|output-photo-layout" -n src; then
  echo "obsolete HTML output path remains"
  exit 1
fi
if test -e src/js/debug/h-log.js; then
  echo "legacy h-log.js remains"
  exit 1
fi
if test -e .firebase/hosting..cache; then
  echo "generated Firebase cache is tracked"
  exit 1
fi
)
