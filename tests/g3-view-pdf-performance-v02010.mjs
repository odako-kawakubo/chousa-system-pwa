/**
 * G3 Q-04/Q-13/Q-20 project views and output PDF preview regression.
 * In-memory browser mocks only; no Firestore, OneDrive, network or real DOM.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

const session=read('src/js/projects/project-session.js');
const start=session.indexOf('export async function refreshOpenProjectSessionViews() {');
const end=session.indexOf('\n/**\n * Firestore',start);
assert.ok(start>=0&&end>start);
let tab='finish', calls={};
const deps=['prepareMaterialListProjectData','refreshDerivedFinishInputIds','refreshFinishTableFromStores',
  'refreshMaterialList','refreshMaterialOperations','refreshRecordView','refreshPhotoTab','refreshSettingsTab','renderOutputTab'];
const refresh=new Function('document',...deps,
  session.slice(start,end).replace(/^export /,'')+'\nreturn refreshOpenProjectSessionViews;'
)({querySelector:()=>({dataset:{tab}})},...deps.map(key=>()=>{calls[key]=(calls[key]||0)+1;}));
for(const [name,extra] of [
  ['finish',[]],['materials',['refreshMaterialList','refreshMaterialOperations']],
  ['records',['refreshRecordView']],['photos',['refreshPhotoTab']],
  ['settings',['refreshSettingsTab']],['sync',['renderOutputTab']]
]){
  tab=name;calls={};await refresh();
  assert.deepEqual(calls,{
    prepareMaterialListProjectData:1,
    refreshDerivedFinishInputIds:1,
    refreshFinishTableFromStores:1,
    ...Object.fromEntries(extra.map(key=>[key,1]))
  },'project opening tab '+name);
}
for(const [path,fragment] of [
 ['src/js/materials/material-list-controller.js',"currentTab === 'materials'"],
 ['src/js/materials/material-operations-controller.js',"currentTab === 'materials'"],
 ['src/js/record-view/record-view-controller.js',"currentTab === 'records'"],
 ['src/js/settings/settings-controller.js',"currentTab === 'settings'"],
 ['src/js/photos/photo-controller.js',"currentTab || '') !== 'photos'"]
])assert.ok(read(path).includes(fragment),'missing tab activation: '+path);
console.log('G3 Q-04 mandatory data preparation and deferred tab rendering PASS');

// Coalescing hidden and visible Store notifications.
const output=read('src/js/output/output-controller.js');
const p=output.indexOf('let pendingOutputRenderFrame=null;');
const q=output.indexOf('/**\n * Output専用CSS link',p);
assert.ok(p>=0&&q>p);
let visible=false, nextId=0, totalRenders=0;
const frames=new Map(), root={style:{display:'none'}};
const helper=new Function('outputRoot','document','requestAnimationFrame','cancelAnimationFrame','renderOutputTab',
  output.slice(p,q)+'\nreturn {requestOutputTabRender,cancelScheduledOutputTabRender};'
)(()=>root,{querySelector:()=>visible?{}:null},
  callback=>{frames.set(++nextId,callback);return nextId;},
  id=>frames.delete(id),()=>{totalRenders++;});
for(let i=0;i<6;i++)helper.requestOutputTabRender();
assert.equal(frames.size,0);
visible=true;root.style.display='block';
for(let i=0;i<6;i++)helper.requestOutputTabRender();
assert.equal(frames.size,1);
for(const callback of [...frames.values()])callback();
frames.clear();
assert.equal(totalRenders,1);
helper.requestOutputTabRender();
helper.cancelScheduledOutputTabRender();
assert.equal(frames.size,0);
visible=false;root.style.display='none';
helper.requestOutputTabRender();
assert.equal(totalRenders,1);
assert.match(output,/export function renderOutputTab\(\)\{\s*outputTabDirty=true;\s*if\(!outputTabIsVisible\(\)\)return;/);
assert.match(output,/outputActivationPending=true;/);
assert.match(output,/finishRecordStore\.subscribe\(requestOutputTabRender\)/);
console.log('G3 Q-13/Q-20 hidden output does not render; active updates coalesce PASS');

// A slow obsolete PDF generation may resolve after a newer generation.
const controllerText=read('src/js/output/output-pdf-preview-controller.js');
const controllerBody=controllerText.split('\n').filter(line=>!line.startsWith('import ')).join('\n')
  .replace(/^export /gm,'');
const status={textContent:'',classList:{toggle:()=>{}}}, host={innerHTML:''};
const fakeRoot={
  querySelector:selector=>selector==='[data-output-pdf-host]'?host
    :selector==='[data-output-preview-status]'?status:null,
  querySelectorAll:()=>[]
};
let generation=0,finishFirst=null;
const instances=[];
class FakeRenderer{
  constructor(host){this.host=host;this.destroyed=false;instances.push(this);}
  async load(blob,{page,zoom}){this.blob=blob;return {pageCount:3,page,zoom};}
  destroy(){this.destroyed=true;}
}
const timers=new Map();let timerId=0;
const controller=new Function('prepareOutputPhotoSources','createVectorPdfPreview','OutputPdfPreview',
  'setTimeout','clearTimeout','console',controllerBody
  +'\nreturn {beginOutputPdfPreviewRender,renderOutputPdfPreview,scheduleOutputPdfPreviewRefresh,getOutputPdfPreviewState};'
)(
  async()=>[],async()=>{
    if(++generation===1)return await new Promise(resolve=>{finishFirst=resolve;});
    return {blob:'latest'};
  },FakeRenderer,callback=>{timers.set(++timerId,callback);return timerId;},
  id=>timers.delete(id),{error:()=>{}}
);
const ctx={root:fakeRoot,activeView:'materials',vm:{},settings:{}};
const s1=controller.beginOutputPdfPreviewRender();
const first=controller.renderOutputPdfPreview({...ctx,serial:s1});
for(let i=0;i<12&&!finishFirst;i++)await Promise.resolve();
assert.ok(finishFirst,'slow first vector PDF must start');
const s2=controller.beginOutputPdfPreviewRender();
await controller.renderOutputPdfPreview({...ctx,serial:s2});
finishFirst({blob:'obsolete'});
await first;
assert.equal(instances.length,1,'stale generation must not create preview');
assert.equal(instances[0].blob,'latest');
assert.equal(controller.getOutputPdfPreviewState().pageCount,3);
controller.scheduleOutputPdfPreviewRefresh(()=>ctx,250);
assert.equal(timers.size,1);
controller.beginOutputPdfPreviewRender();
assert.equal(timers.size,0);
assert.equal(instances[0].destroyed,true);
console.log('G3 Q-20 latest PDF wins; obsolete debounce and old preview are canceled PASS');

// PDF.js document load finishing after the view closes must never clear the new host.
const pdfText=read('src/js/output/output-pdf-preview.js');
const index=pdfText.indexOf('export class OutputPdfPreview{');
assert.ok(index>=0);
let finishDocument, destroyedTask=0, destroyedPdf=0;
const PdfClass=new Function('loadPdfJs','window',
  pdfText.slice(index).replace('export class ','class ')
    +'\nreturn OutputPdfPreview;'
)(async()=>({getDocument:()=>({
  promise:new Promise(resolve=>{finishDocument=resolve;}),
  destroy:()=>{destroyedTask++;}
})}),{devicePixelRatio:1});
const oldHost={innerHTML:'loading'};
const preview=new PdfClass(oldHost);
const pending=preview.load({arrayBuffer:async()=>new ArrayBuffer(2)});
for(let i=0;i<12&&!finishDocument;i++)await Promise.resolve();
assert.ok(finishDocument);
preview.destroy();
oldHost.innerHTML='new-view';
preview.destroy();
finishDocument({destroy:()=>{destroyedPdf++;}});
assert.equal(await pending,null);
assert.equal(oldHost.innerHTML,'new-view');
assert.equal(destroyedTask,1);
assert.equal(destroyedPdf,1);
console.log('G3 Q-20 canceled PDF.js load does not damage newer view PASS');

assert.match(read('src/js/output/output-export-controller.js'),
  /const vm=viewModelProvider\?\.\(\)\|\|buildOutputViewModel\(\)/);
console.log('G3 PDF/Excel/print export retains independent latest ViewModel PASS');
