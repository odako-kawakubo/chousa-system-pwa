/**
 * Emergency hotfix regression: sampling photo PDF must show current sample
 * sequence, not material display number or stale captured photo metadata.
 * No browser storage or network access.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatSamplingCode } from '../src/js/output/output-format.js';

assert.equal(formatSamplingCode({projectNo:'260001',materialNo:'9',sampleNo:'2',branch:'1'}),'260001-2 1');
assert.equal(formatSamplingCode({projectNo:'２６０００１',sampleNo:'３',branch:'２'}),'260001-3 2');
assert.equal(formatSamplingCode({projectNo:'260001',sampleNo:'1',branch:''}),'260001-1');

const source=readFileSync(new URL('../src/js/output/output-view-model.js',import.meta.url),'utf8');
const start=source.indexOf('export function buildSamplingPhotoOutput(){');
const end=source.indexOf('\nexport function buildOutputViewModel(',start);
assert.ok(start>=0&&end>start,'sampling builder must be present');
const definition=source.slice(start,end).replace(/^export /,'');
const records=[
 {materialId:'R004',materialNo:4,status:'active',analysisRequired:'採取・分析',sampleCount:2,name:'壁材'},
 {materialId:'R009',materialNo:9,status:'active',analysisRequired:'目視',sampleCount:0,name:'対象外'},
 {materialId:'R011',materialNo:11,status:'active',analysisRequired:'採取・分析',sampleCount:1,name:'天井材'},
 {materialId:'R020',materialNo:20,status:'deleted',analysisRequired:'採取・分析',sampleCount:1,name:'削除済'}
];
const mockedPhotos={
 'R004:1':{photoId:'old1',sampleBaseNo:'7',sampleNo:'7-1',capturedAt:'2025-01-01'},
 'R011:1':{photoId:'old2',sampleBaseNo:'9',sampleNo:'9-1',capturedAt:'2025-01-02'}
};
const deps={
 activeMaterials:()=>records.filter(x=>x.status==='active').sort((a,b)=>a.materialNo-b.materialNo),
 selectedSamplingStage:(materialId,branch,type,label)=>{
   const photo=mockedPhotos[materialId+':'+branch]||null;
   return {type,label,photoId:photo?.photoId||'',candidates:photo?[photo]:[]};
 },
 SHOOTING_TYPES:{BEFORE:'before',DURING:'during',AFTER:'after'},
 text:value=>String(value??'').trim(),
 numberText:value=>String(value??'').trim(),
 getMaterialDisplayNo:record=>record.materialNo,
 buildMaterialSampleName:record=>record.name,
 getCurrentProject:()=>({projectName:'試験案件',projectNo:'260001'}),
 samplePartsToText:value=>String(value||''),
 getMaterialSampleLocationDisplay:()=>({label:'部屋No.',value:'1-1',areaCode:'I',roomNo:'1-1',roomName:'',key:''}),
 getMaterialRoomNameMode:()=>false,
 outputBuildingLabel:()=> '',
 formatCapturedDate:()=> ''
};
const build=new Function(...Object.keys(deps),definition+'\nreturn buildSamplingPhotoOutput;')(...Object.values(deps));
const pages=build();
assert.deepEqual(pages.map(x=>[x.materialNo,x.sampleNo,x.branch]),[
 ['4','1','1'],['4','1','2'],['11','2','1']
]);
assert.deepEqual(pages.map(formatSamplingCode),['260001-1 1','260001-1 2','260001-2 1']);
assert.equal(pages[1].stages[0].photoId,'','photo-less branch must still have a sample number');
assert.equal(pages[2].stages[0].photoId,'old2','legacy photo selection is preserved');
console.log('Sampling photo header uses live sample order, ignores stale photo numbers, and preserves branches: PASS');
