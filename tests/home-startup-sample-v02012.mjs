/**
 * v0.2.0.12 regression: homepage startup must not persist sample-derived fields
 * before a project is selected. Exercises the actual exported seed, refresh,
 * snapshot and home-init functions with isolated in-memory dependencies.
 *
 * No Firebase, OneDrive, browser storage, network, or real-case data.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const usageCode = read('src/js/finish-table/material-usage-derived.js');
const seedCode = read('src/js/finish-table/finish-table-sample-seed.js');
const sessionCode = read('src/js/demo/sample-session.js');
const homeCode = read('src/js/home/home-init.js');

function sliceBetween(text, begin, end = '') {
  const start = text.indexOf(begin);
  assert.ok(start >= 0, 'missing function: ' + begin);
  const finish = end ? text.indexOf(end, start + begin.length) : text.length;
  assert.ok(finish > start, 'missing end of ' + begin);
  return text.slice(start, finish).replace(/^export /, '');
}
function compile(text, names, deps) {
  return new Function(...Object.keys(deps), text + '\nreturn {' + names.join(',') + '};')
    (...Object.values(deps));
}
function store(key) {
  let rows = [];
  return {
    getAll: () => rows,
    set: value => { rows = rows.filter(row => row[key] !== value[key]).concat(value); },
    replaceAll: values => { rows = values.map(value => ({...value})); },
    exportSnapshot: () => rows.map(value => ({...value})),
    clearAll: () => {rows = [];},
    batch: callback => callback()
  };
}
const finishRecordStore = store('finishId');
const materialRecordStore = store('materialId');
const photoRecordStore = store('photoId');
let activeProject = null, remoteWrites = 0, snapshots = 0, savedSnapshot = null;
const derive = compile(sliceBetween(usageCode,
  'export function deriveMaterialUsageChanges(', '\nexport function refreshMaterialUsageDerivedFields('),
  ['deriveMaterialUsageChanges'], {
    materialUsageDisplay: record => String(record.roomNo || ''),
    touchFieldEditedAt: (meta, fields) => ({...(meta || {}), [fields[0]]: 123456})
  }).deriveMaterialUsageChanges;
const refresh = compile(sliceBetween(usageCode,
  'export function refreshMaterialUsageDerivedFields(', '\nfunction materialUsageSortKey('),
  ['refreshMaterialUsageDerivedFields'], {
    finishRecordStore, materialRecordStore, deriveMaterialUsageChanges: derive,
    getCurrentProject: () => activeProject,
    queueRelatedRecordsForProject: () => {
      remoteWrites++;
      return { queuedCount: 1 };
    }
  }).refreshMaterialUsageDerivedFields;

// A no-project attempt to persist a derived field must still fail for real edits.
// This is the existing G1 safety rule, intentionally preserved.
materialRecordStore.replaceAll([{materialId:'R001',part:'',usageLocation:'',fieldEditedAt:{}}]);
finishRecordStore.replaceAll([{
  finishId:'I-101-103', status:'active', areaCode:'I', roomPosition:'101',
  roomNo:'1-1', materialId:'R001', part:'壁'
}]);
assert.throws(() => refresh('real-edit'), /案件がありません/);
assert.equal(materialRecordStore.getAll()[0].part, '');
assert.equal(remoteWrites, 0);
console.log('Homepage regression: real editing without project still rejects persistence PASS');

// Run the actual sample finish seed function, with a minimal structure fixture.
const seed = compile(sliceBetween(seedCode, 'export function seedInitialFinishRecords('),
  ['seedInitialFinishRecords'], {
    INITIAL_STRUCTURE_SEED:{
      floors:[{areaCode:'I',floor:1,roomCount:1}],
      stairsCount:0,roofCount:0,externalRoomNames:[]
    },
    buildFloorRoomSeed:() => [{
      finishId:'I-101-103',status:'active',areaCode:'I',roomPosition:'101',
      roomNo:'1-1', materialId:'R001',part:'壁'
    }],
    buildFlatRoomSeed:()=>[],
    assignSamplePlacements:()=>{},
    finishRecordStore,
    refreshMaterialUsageDerivedFields:refresh
  }).seedInitialFinishRecords;
const snapshot = compile(sliceBetween(sessionCode,
  'export function initializeSampleProjectSnapshot('),
  ['initializeSampleProjectSnapshot'], {
    finishRecordStore,materialRecordStore,photoRecordStore,
    seedInitialMaterials:() => {
      materialRecordStore.replaceAll([{
        materialId:'R001',inputId:1,part:'',usageLocation:'',fieldEditedAt:{}
      }]);
    },
    seedInitialFinishRecords:seed,
    seedInitialPhotoRecords:() => {
      photoRecordStore.replaceAll([{photoId:'P001',isRepresentative:true}]);
    },
    saveProjectSnapshot:value => {
      snapshots++;
      savedSnapshot = value;
      return value;
    },
    sampleProject:{projectId:'SAMPLE-001',isSample:true}
  }).initializeSampleProjectSnapshot;

// Execute the actual home startup function to ensure it passes the sample step
// and reaches the last event-binding phase. This is the user's broken scenario.
const homeInitCode = sliceBetween(homeCode,'async function initHome() {',
  '\nif (document.readyState');
const steps = [];
const names = [
  'initializePwa','bindAppUpdateEvents','initializeDeviceIdentity',
  'initializeNetworkStatusEvents','initializeSampleProjectSnapshot',
  'initializeTutorialProjectSnapshot','initializeProjectEntryUi',
  'bindModalEvents','initializeFirestoreProjectBrowser',
  'initializeOneDriveProjectBrowser','bindAuthUiEvents',
  'initializeOneDriveConnection','initializeHome'
];
const deps = Object.fromEntries(names.map(name => [name, () => {
  steps.push(name);
  if (name === 'initializeSampleProjectSnapshot') snapshot();
}]));

// Exercise the real button-binding function, not only the call to initializeHome.
// This is the Chrome symptom: "version works, other homepage controls do nothing".
const homeControllerSource = read('src/js/home/home-controller.js');
const buttons = new Map();
const uiActions = [];
const buttonFor = id => {
  if (!buttons.has(id)) {
    const handlers = new Map();
    buttons.set(id, {
      handlers,
      addEventListener: (name, callback) => handlers.set(name, callback),
      click: () => handlers.get('click')?.({currentTarget:buttons.get(id)})
    });
  }
  return buttons.get(id);
};
const homeEvents = compile(sliceBetween(homeControllerSource,
  'function bindHomeEvents() {', '\nexport function initializeHome()'),
  ['bindHomeEvents'], {
    document: {getElementById: id => buttonFor(id)},
    window: {addEventListener:()=>{},dispatchEvent:()=>{}},
    currentAvailability:{firestore:false,oneDrive:false},
    openModal:id => uiActions.push('modal:'+id),
    createNewProject:()=>uiActions.push('create'),
    openProjectPage:id => uiActions.push('open:'+id),
    sampleProject:{projectId:'SAMPLE-001'},
    TUTORIAL_PROJECT_ID:'TUTORIAL-001',
    resetTutorialProjectSnapshot:()=>uiActions.push('reset-tutorial'),
    requestTutorialAutoStart:()=>uiActions.push('start-tutorial'),
    reconnectMicrosoftAuth:async()=>{},
    refreshOneDriveConnection:async()=>{},
    checkAvailability:async()=>{},
    beginLoading:()=>'', endLoading:()=>{},renderIdentity:()=>{}
  }).bindHomeEvents;
deps.initializeHome = () => { steps.push('initializeHome'); homeEvents(); };
deps.startLocalDataOrExplain = async () => false;
await compile(homeInitCode,['initHome'],deps).initHome();
assert.deepEqual(steps, [], '保存データを読み込めなければ画面を始めない');
deps.startLocalDataOrExplain = async () => { steps.push('startLocalData'); return true; };
await compile(homeInitCode,['initHome'],deps).initHome();
assert.equal(steps.shift(), 'startLocalData', '保存データの読込が最初');
assert.deepEqual(steps, names, 'all home controls must be initialized after the sample');
assert.equal(typeof buttonFor('homeNewProjectButton').handlers.get('click'),'function');
assert.equal(typeof buttonFor('homeOpenSampleButton').handlers.get('click'),'function');
assert.equal(typeof buttonFor('homeOpenTutorialButton').handlers.get('click'),'function');
buttonFor('homeNewProjectButton').click();
buttonFor('homeOpenSampleButton').click();
buttonFor('homeOpenTutorialButton').click();
assert.deepEqual(uiActions,[
  'modal:newProjectModal','open:SAMPLE-001',
  'reset-tutorial','start-tutorial','open:TUTORIAL-001'
]);
assert.equal(snapshots,1);
assert.equal(activeProject,null,'sample setup must not open a real project');
assert.equal(remoteWrites,0,'sample initialization must not persist to an external queue');
assert.equal(savedSnapshot.project.projectId,'SAMPLE-001');
assert.equal(savedSnapshot.materialRecords[0].materialId,'R001');
assert.equal(savedSnapshot.materialRecords[0].part,'壁');
assert.equal(savedSnapshot.materialRecords[0].usageLocation,'1-1');
assert.deepEqual(savedSnapshot.materialRecords[0].fieldEditedAt,{},
  'sample must not create real-edit timestamps');
assert.equal(savedSnapshot.finishRecords.length,1);
assert.equal(savedSnapshot.photoRecords[0].photoId,'P001');
assert.equal(materialRecordStore.getAll().length,0,'sample working Store must be cleared');
assert.equal(finishRecordStore.getAll().length,0);
assert.equal(photoRecordStore.getAll().length,0);
console.log('Homepage regression: version button and ALL later home buttons initialize PASS');
console.log('Homepage regression: sample fields derive without queue/timestamp and leave Store clean PASS');
