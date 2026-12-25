/** C8 app-session startup overlay must preserve every unsent operation. */
import assert from 'node:assert/strict';
import { mergeC8UnsentIntoSnapshot } from '../src/js/projects/project-c8-app-session.js';

const snapshot = {
  project: {projectId:'C8-P',name:'server',boardSettings:{fontSize:12},buildings:{A:{name:'A'}}},
  finishRecords:[{finishId:'F-DELETE',roomName:'old'},{finishId:'F-KEEP',roomName:'server'}],
  materialRecords:[{materialId:'R001',name:'server',fieldEditedAt:{}}],
  photoRecords:[{photoId:'PHOTO-DELETE',fileName:'old.jpg'}]
};
const unsent = [
  {recordType:'project',operation:'set',record:{name:'local',boardSettings:{fontSize:16},buildings:{B:{name:'B'}}}},
  {recordType:'finish',recordId:'F-DELETE',operation:'delete',record:{finishId:'F-DELETE',roomName:'previous'}},
  {recordType:'material',recordId:'R001',operation:'set',record:{materialId:'R001',name:'local',fieldEditedAt:{name:20}}},
  {recordType:'photo',recordId:'PHOTO-DELETE',operation:'delete',record:{photoId:'PHOTO-DELETE',fileName:'previous.jpg'}}
];

const merged = mergeC8UnsentIntoSnapshot(snapshot,unsent);
assert.equal(merged.project.name,'local');
assert.equal(merged.project.boardSettings.fontSize,16);
assert.deepEqual(merged.project.buildings,{A:{name:'A'},B:{name:'B'}});
assert.deepEqual(merged.finishRecords.map(row=>row.finishId),['F-KEEP']);
assert.equal(merged.materialRecords[0].name,'local');
assert.deepEqual(merged.photoRecords,[]);
assert.equal(snapshot.finishRecords.length,2,'input snapshot is immutable');
assert.equal(snapshot.photoRecords.length,1,'input snapshot is immutable');
console.log('C8 app-session overlay: project patches, records, and payload-bearing deletes PASS');
