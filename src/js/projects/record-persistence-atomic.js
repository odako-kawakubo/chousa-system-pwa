/**
 * C5: 原子的Record・未送信キュー・同期メタの検証用IndexedDB保存基盤。
 *
 * 従来B/C4のIndexedDBとは別領域。起動・通常保存・Firestore ACKには接続しない。
 * 既存localStorageの削除・自動移行・Firestore通信は一切行わない。
 */
export const ATOMIC_RECORD_DB = 'chousa-record-atomic-c5-v1';
const ID_FIELDS = Object.freeze({ finishRecords: 'finishId', materialRecords: 'materialId', photoRecords: 'photoId' });
const TYPES = Object.keys(ID_FIELDS);
const clone = value => JSON.parse(JSON.stringify(value));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const assertId = value => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('空のIDは保存できません。');
  return value;
};
const recordKey = (projectId,type,id) => {
  if (!Object.hasOwn(ID_FIELDS,type)) throw new Error('Record種別が不正です。');
  return [assertId(projectId),type,assertId(id)];
};
const queueKey = entry => [assertId(entry.projectId),assertId(entry.recordType),assertId(entry.recordId)];
const token = key => JSON.stringify(key);

function validateQueue(item, projectId) {
  if (!item || item.projectId !== projectId || item.key !== [item.projectId,item.recordType,item.recordId].join('|') ||
      !['set','delete'].includes(item.operation) || !['production','test'].includes(item.environment || 'production')) {
    throw new Error('未送信キューの形式・案件・環境が不正です。');
  }
  queueKey(item);
  return clone(item);
}

function validateEdits(projectId, puts, deletes) {
  const used = new Set();
  const normalizedPuts = puts.map(({type,record}) => {
    const id = record?.[ID_FIELDS[type]];
    const key = recordKey(projectId,type,id);
    const idToken = token(key);
    if (used.has(idToken)) throw new Error('同一Recordへの変更が重複しています。');
    used.add(idToken);
    return {key,value:clone(record),type,id};
  });
  const normalizedDeletes = deletes.map(({type,id}) => {
    const key = recordKey(projectId,type,id);
    const idToken = token(key);
    if (used.has(idToken)) throw new Error('同一Recordへの変更が重複しています。');
    used.add(idToken);
    return {key,type,id};
  });
  return {normalizedPuts,normalizedDeletes};
}

function openDb(factory, dbName) {
  return new Promise((resolve,reject) => {
    const request=factory.open(dbName,1);
    request.onupgradeneeded=()=>{
      const db=request.result;
      for(const [name,keyPath] of [['projects','projectId'],['records','key'],['unsent','key']]) {
        if(!db.objectStoreNames.contains(name))db.createObjectStore(name,{keyPath});
      }
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error || new Error('IndexedDBを開けません。'));
    request.onblocked=()=>reject(new Error('IndexedDBが使用中です。'));
  });
}
function transact(db,mode,work) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['projects','records','unsent'],mode);
    let result,ended=false;
    const fail=error=>{
      if(ended)return;
      ended=true;
      try{tx.abort();}catch{}
      reject(error || new Error('IndexedDB transaction失敗'));
    };
    tx.onabort=()=>fail(tx.error || new Error('IndexedDB transaction中断'));
    tx.onerror=()=>fail(tx.error || new Error('IndexedDB transaction失敗'));
    tx.oncomplete=()=>{if(ended)return;ended=true;resolve(result);};
    const done=value=>{result=value;};
    const get=(store,key,next)=>{
      const request=store.get(key);
      request.onsuccess=()=>{try{next(request.result);}catch(error){fail(error);}};
      request.onerror=()=>fail(request.error || new Error('IndexedDB読み取り失敗'));
    };
    try{work({projects:tx.objectStore('projects'),records:tx.objectStore('records'),
      unsent:tx.objectStore('unsent')},done,get,fail);}catch(error){fail(error);}
  });
}

function prepareSnapshot(snapshot) {
  const projectId=assertId(snapshot?.project?.projectId);
  const orders={},puts=[],allIds=new Set();
  for(const type of TYPES){
    if(!Array.isArray(snapshot[type]))throw new Error(type+'がありません。');
    orders[type]=[];
    for(const record of snapshot[type]){
      const key=recordKey(projectId,type,record?.[ID_FIELDS[type]]);
      if(allIds.has(token(key)))throw new Error('Record IDが重複しています。');
      allIds.add(token(key));
      orders[type].push(key[2]);
      puts.push({key,value:clone(record)});
    }
  }
  return {projectId,orders,puts,project:clone(snapshot.project),syncMeta:clone(snapshot.syncMeta || {})};
}

export function createAtomicRecordStore({idbFactory=globalThis.indexedDB,dbName=ATOMIC_RECORD_DB}={}) {
  if(!idbFactory)throw new Error('IndexedDBを使用できません。');
  if(typeof dbName!=='string'||!dbName.trim())throw new Error('IndexedDB名が不正です。');
  async function run(mode,work){
    const db=await openDb(idbFactory,dbName);
    try{return await transact(db,mode,work);}finally{db.close();}
  }
  return {
    /** IndexedDBの案件一覧だけを取得。Firestore正本の一覧とは混同しない。 */
    async listProjects(){
      return run('readonly',({projects},done,_get,fail)=>{
        const request=projects.getAll();
        request.onsuccess=()=>{
          try{
            done(request.result.map(row=>{
              if(!row?.projectId||row.project?.projectId!==row.projectId||
                !Number.isSafeInteger(row.revision)||row.revision<1) {
                throw new Error('端末案件一覧の保存状態が不正です。');
              }
              return {project:clone(row.project),syncMeta:clone(row.syncMeta||{}),revision:row.revision};
            }));
          }catch(error){fail(error);}
        };
        request.onerror=()=>fail(request.error||new Error('端末案件一覧の読込に失敗しました。'));
      });
    },
    /** 端末整理専用。未送信が一つでも存在する案件は削除しない。 */
    async removeIfSynced(projectId,{expectedRevision}={}){
      assertId(projectId);
      if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1) {
        throw new Error('案件削除には期待revisionが必要です。');
      }
      return run('readwrite',({projects,records,unsent},done,get,fail)=>{
        get(projects,projectId,current=>{
          if(!current)throw new Error('削除対象案件が見つかりません。');
          if(current.revision!==expectedRevision)throw new Error('案件revisionが一致しません。');
          const request=unsent.getAll();
          request.onsuccess=()=>{
            try{
              if(request.result.some(item=>Array.isArray(item.key)&&item.key[0]===projectId)) {
                throw new Error('未送信データがある案件は削除できません。');
              }
              if(!(current.syncMeta?.hasSyncedOnce || Number(current.syncMeta?.lastSyncedAt||0)>0)) {
                throw new Error('クラウド同期を確認できない案件は削除できません。');
              }
              for(const type of TYPES) for(const id of current.orders[type]||[]) {
                records.delete(recordKey(projectId,type,id));
              }
              projects.delete(projectId);
              done({projectId,removed:true});
            }catch(error){fail(error);}
          };
          request.onerror=()=>fail(request.error||new Error('未送信キューを確認できません。'));
        });
      });
    },
    /** 明示呼出し限定。空案件を含む新規Snapshotと初期未送信を一括登録する。 */
    async initialize(snapshot,{unsentEntries=[]}={}){
      const data=prepareSnapshot(snapshot);
      const queue=unsentEntries.map(item=>validateQueue(item,data.projectId));
      if(new Set(queue.map(item=>token(queueKey(item)))).size!==queue.length)throw new Error('未送信キーが重複しています。');
      return run('readwrite',({projects,records,unsent},done,get)=>{
        get(projects,data.projectId,current=>{
          if(current)throw new Error('登録済み案件の上書きはできません。');
          projects.put({projectId:data.projectId,project:data.project,syncMeta:data.syncMeta,
            orders:data.orders,revision:1});
          for(const item of data.puts)records.put(item);
          for(const item of queue)unsent.put({key:queueKey(item),value:item});
          done({projectId:data.projectId,revision:1,recordWrites:data.puts.length,queueWrites:queue.length});
        });
      });
    },
    /**
     * 変更Record・未送信登録/ACK・同期メタを同一transactionで確定。
     * 端末間/タブ間競合は案件revisionで拒否。ACKは送信時の内容と完全一致する場合だけ削除。
     * 未送信キューの上書きは同一案件・同一Recordの最新1件へ圧縮。
     */
    async commit(projectId,{expectedRevision,puts=[],deletes=[],queuePuts=[],queueAcks=[],
      syncMeta=undefined,project=undefined,orderByType=null}={}){
      assertId(projectId);
      if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1)throw new Error('期待revisionが必要です。');
      const {normalizedPuts,normalizedDeletes}=validateEdits(projectId,puts,deletes);
      const queued=queuePuts.map(x=>validateQueue(x,projectId));
      const acked=queueAcks.map(x=>validateQueue(x,projectId));
      // 同一キーのACK+再登録は旧内容が一致した場合だけ同一transactionで置換する。
      // 各操作内の重複は拒否し、古いACKが新しい編集を消すことを防ぐ。
      for(const entries of [queued,acked]){
        const keys=entries.map(x=>token(queueKey(x)));
        if(new Set(keys).size!==keys.length)throw new Error('未送信キューの変更が重複しています。');
      }
      if(project!==undefined && project?.projectId!==projectId)throw new Error('案件IDは変更できません。');
      if(syncMeta!==undefined && (!syncMeta || typeof syncMeta!=='object' || Array.isArray(syncMeta)))throw new Error('同期メタが不正です。');
      if(orderByType!==null && (typeof orderByType!=='object'||Array.isArray(orderByType)))throw new Error('Record順序が不正です。');
      const prepared={project:project===undefined?undefined:clone(project),
        syncMeta:syncMeta===undefined?undefined:clone(syncMeta)};
      return run('readwrite',({projects,records,unsent},done,get)=>{
        get(projects,projectId,current=>{
          if(!current)throw new Error('案件が初期化されていません。');
          if(current.revision!==expectedRevision)throw new Error('案件revisionが一致しません。');
          const next=clone(current);
          for(const item of normalizedDeletes){
            next.orders[item.type]=next.orders[item.type].filter(id=>id!==item.id);
            records.delete(item.key);
          }
          for(const item of normalizedPuts){
            if(!next.orders[item.type].includes(item.id))next.orders[item.type].push(item.id);
            records.put({key:item.key,value:item.value});
          }
          if(orderByType!==null){
            for(const [type,order] of Object.entries(orderByType)){
              if(!Object.hasOwn(ID_FIELDS,type)||!Array.isArray(order)||
                order.length!==next.orders[type].length||new Set(order).size!==order.length||
                order.some(id=>!next.orders[type].includes(id)))throw new Error('Record順序が一致しません。');
              next.orders[type]=[...order];
            }
          }
          if(prepared.project!==undefined)next.project=prepared.project;
          if(prepared.syncMeta!==undefined)next.syncMeta=prepared.syncMeta;
          const finishAcks=index=>{
            if(index===acked.length){
              for(const item of queued)unsent.put({key:queueKey(item),value:item});
              next.revision+=1;
              projects.put(next);
              done({projectId,revision:next.revision,recordWrites:normalizedPuts.length+normalizedDeletes.length,
                queueWrites:queued.length,queueDeletes:acked.length});
              return;
            }
            const item=acked[index];
            get(unsent,queueKey(item),stored=>{
              if(!stored || !same(stored.value,item))throw new Error('未送信ACK対象が更新・消失しています。');
              unsent.delete(queueKey(item));
              finishAcks(index+1);
            });
          };
          finishAcks(0);
        });
      });
    },
    /** 検証用：1案件のみ復元。旧localStorageや他案件への書込は発生しない。 */
    async restore(projectId){
      assertId(projectId);
      return run('readonly',({projects,records,unsent},done,get)=>{
        get(projects,projectId,meta=>{
          if(!meta){done(null);return;}
          const types=Object.fromEntries(TYPES.map(x=>[x,[]]));
          const ids=TYPES.flatMap(type=>(meta.orders[type]||[]).map(id=>({type,key:recordKey(projectId,type,id)})));
          const entries=[];
          const next=index=>{
            if(index===ids.length){
              const request=unsent.getAll();
              request.onsuccess=()=>{
                try {
                  const queue=request.result.filter(x=>Array.isArray(x.key) && x.key[0]===projectId)
                    .map(x=>clone(x.value));
                  done({revision:meta.revision,snapshot:{project:clone(meta.project),syncMeta:clone(meta.syncMeta),...types},
                    unsent:queue});
                } catch(error) { fail(error); }
              };
              request.onerror=()=>fail(request.error || new Error('未送信キューの読込に失敗しました。'));
              return;
            }
            const item=ids[index];
            get(records,item.key,row=>{
              if(!row)throw new Error('IndexedDB Recordが欠損しています。');
              types[item.type].push(clone(row.value));
              next(index+1);
            });
          };
          next(0);
        });
      });
    }
  };
}
