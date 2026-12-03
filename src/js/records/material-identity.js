import { colorForInputId, normalizeMaterialName, splitBaseNameAndSuffix, nextMaterialSuffix } from './material-record.js';
/**
 * Q-22: 建材の不変IDと、現場入力用番号を分離する。
 * 既存のR001...を維持し、新規建材だけUUIDを用いた固有IDを発行する。
 * inputId/materialNoは表示・選択用。異なる建材が同じ番号を持った場合は
 * 既存番号を維持したまま、新規UUID建材の番号を後方へ割り当てる。
 */
export function createUniqueMaterialId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (!uuid || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
    // 端末が安全なUUIDを発行できないときは、衝突する仮IDで業務データを作らない。
    throw new Error('建材IDを安全に発行できません。端末・ブラウザを確認して再試行してください。');
  }
  return `M-${uuid}`;
}

export function legacyMaterialInputId(materialId) {
  const match = /^R(\d+)$/.exec(String(materialId || ''));
  return match ? Number(match[1]) : 0;
}

function validNumber(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
function priority(a,b) {
  // 新形式より既存のR番号を優先して維持。新形式同士は不変ID順に決定する。
  const aLegacy = legacyMaterialInputId(a.materialId) > 0;
  const bLegacy = legacyMaterialInputId(b.materialId) > 0;
  if (aLegacy !== bLegacy) return aLegacy ? -1 : 1;
  return String(a.materialId || '').localeCompare(String(b.materialId || ''), 'en');
}

/**
 * 部分同期時もローカルStoreで重複を残さない。関数は純粋であり、
 * フィールド時刻の更新・Firestore送信は呼出元が永続化した時に行う。
 * 古いR型のinputIdは変更しない。M型の割当先は同じID集合なら決定的。
 */
export function reconcileMaterialNumbers(records = []) {
  const ordered = [...records].sort(priority);
  const maxExistingInput = Math.max(0,...ordered.map(r=>validNumber(r.inputId)),
    ...ordered.map(r=>legacyMaterialInputId(r.materialId)));
  let nextInput = maxExistingInput;
  const usedInput = new Set();
  const materialById = new Map();
  const changed = [];

  for(const record of ordered) {
    const legacy = legacyMaterialInputId(record.materialId);
    let inputId = legacy || validNumber(record.inputId);
    if (!inputId || usedInput.has(inputId)) {
      if (legacy) {
        // レガシー同士の識別子重複は、データを自動で上書き・再採番せず停止する。
        throw new Error(`既存建材の入力ID ${inputId} が重複しています。内容を確認してください。`);
      }
      do { nextInput += 1; } while(usedInput.has(nextInput));
      if (!Number.isSafeInteger(nextInput)) throw new Error('入力IDの上限を超えました。');
      inputId = nextInput;
    }
    usedInput.add(inputId);
    const originalId = validNumber(record.inputId);
    const nextRecord = originalId===inputId ? record
      : {...record,inputId,color:colorForInputId(inputId)};
    if (originalId !== inputId) changed.push({materialId:record.materialId,field:'inputId',before:originalId,after:inputId});
    materialById.set(String(record.materialId),nextRecord);
  }

  // 表示順のmaterialNoは入力IDとは別。active建材で重複したときに限り、
  // 後勝ちのUUID建材を最大番号の次へ移し、未衝突の並びを変えない。
  const active=ordered.filter(r=>r.status==='active');
  let nextNo=Math.max(0,...active.map(r=>validNumber(r.materialNo)));
  const usedNo=new Set();
  for(const record of active){
    let no=validNumber(record.materialNo);
    if(!no || usedNo.has(no)){
      do{nextNo+=1;}while(usedNo.has(nextNo));
      if(!Number.isSafeInteger(nextNo))throw new Error('建材No.の上限を超えました。');
      no=nextNo;
    }
    usedNo.add(no);
    if(validNumber(record.materialNo)!==no){
      const id=String(record.materialId);
      materialById.set(id,{...materialById.get(id),materialNo:no});
      changed.push({materialId:id,field:'materialNo',before:validNumber(record.materialNo),after:no});
    }
  }
  // 両端末が同じ建材名・枝番で新規登録した場合も、別建材のまま
  // 順序の安定した次の枝番を発行する。既存R型の名称は自動変更しない。
  const usedNames = new Set();
  const namesById = ordered.map(record=>materialById.get(String(record.materialId)));
  for(const record of namesById) {
    if(record.status !== 'active')continue;
    const id=String(record.materialId);
    const currentName=normalizeMaterialName(record.name);
    if(!usedNames.has(currentName)) {
      usedNames.add(currentName);
      continue;
    }
    if (legacyMaterialInputId(id)) {
      // 旧データ同士の同名は自動改名せず、利用者の確認に委ねる。
      continue;
    }
    const parsed=splitBaseNameAndSuffix(currentName);
    const suffix=nextMaterialSuffix(parsed.baseName, namesById);
    let nextName=parsed.baseName+suffix;
    let nextSuffix=suffix;
    while(usedNames.has(nextName)){
      // 上限なく使用可能なExcel列方式の次枝番を再取得するため、
      // 暫定的な名前を使用済み候補に含める。
      const expanded=[...namesById,{status:'active',name:nextName}];
      nextSuffix=nextMaterialSuffix(parsed.baseName,expanded);
      nextName=parsed.baseName+nextSuffix;
    }
    materialById.set(id,{...materialById.get(id),name:nextName,baseName:parsed.baseName,suffixLetter:nextSuffix});
    changed.push({materialId:id,field:'name',before:currentName,after:nextName});
    usedNames.add(nextName);
  }

  // StoreやFirestoreのソートに依存しない元の配列順序を維持する。
  return {records:records.map(r=>materialById.get(String(r.materialId))),changed};
}
