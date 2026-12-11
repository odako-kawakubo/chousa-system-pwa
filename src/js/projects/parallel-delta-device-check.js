/**
 * v0.2.2.9 B段階: 独立IndexedDBで1件・10件の差分保存を実機確認。
 * 実案件や通常B段階ミラーDBには触れず、人工的な12件を検証してDBを削除する。
 */
import { createRecordPersistence } from './record-persistence-idb.js';
import { createParallelRecordMirror, PARALLEL_SNAPSHOT_KEY } from './record-persistence-parallel.js';

export const B_DELTA_TEST_DB = 'chousa-b-delta-device-test-v0229';
const clone = value => JSON.parse(JSON.stringify(value));
const TYPES = ['finishRecords', 'materialRecords', 'photoRecords'];

export function makeBDeltaFixture() {
  return {
    project: {
      projectId: '__SHIRABE_B_DELTA_DEVICE_V0229__',
      projectName: 'B段階差分検証専用',
      environment: 'test',
      isSample: false
    },
    finishRecords: Array.from({ length: 12 }, (_, index) => ({
      finishId: 'B29-F-' + String(index + 1).padStart(3, '0'),
      testValue: 'baseline',
      fieldEditedAt: {}
    })),
    materialRecords: [],
    photoRecords: [],
    syncMeta: { isolatedTest: true }
  };
}

function isolatedIdbFactory(factory) {
  // A/B通常基盤のロジックを変更せず、この検証のopenのみ専用DBへ向ける。
  return { open(_ignoredName, version) { return factory.open(B_DELTA_TEST_DB, version); } };
}

export function deleteBDeltaTestDb(factory) {
  if (!factory?.deleteDatabase) return Promise.reject(new Error('検証専用DBを削除できません。'));
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(B_DELTA_TEST_DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error('検証専用DBの削除に失敗しました。'));
    request.onblocked = () => reject(new Error('検証専用DBを使用中の画面があります。'));
  });
}

function checkResult(result, inspected, count, label) {
  if (result.status !== '一致') throw new Error(label + 'の差分保存に失敗: ' + (result.error || result.status));
  if (result.writes !== count) throw new Error(label + 'の書込件数が不正: ' + result.writes + '件（期待 ' + count + '件）');
  if (!inspected.equal || inspected.mismatches !== 0) throw new Error(label + 'の再読込内容が一致しません。');
}

export async function runBDeltaDeviceTest({
  idbFactory = globalThis.indexedDB,
  storage = globalThis.localStorage,
  mirrorFactory = factory => createParallelRecordMirror({
    persistence: createRecordPersistence({ idbFactory: factory })
  }),
  clear = deleteBDeltaTestDb,
  clock = () => performance.now()
} = {}) {
  if (!idbFactory?.open) throw new Error('IndexedDBが利用できません。');
  const original = storage?.getItem(PARALLEL_SNAPSHOT_KEY) ?? null;
  const base = makeBDeltaFixture();
  const baseline = [base];
  const frozen = JSON.stringify(baseline);
  const reports = [];
  // 過去に異常終了した同名のテスト領域があっても、毎回独立した初期状態を確保する。
  await clear(idbFactory);
  try {
    const mirror = mirrorFactory(isolatedIdbFactory(idbFactory));
    const initial = await mirror.queue(baseline);
    const initialCheck = await mirror.inspect(baseline);
    checkResult(initial, initialCheck, base.finishRecords.length, '初期保存');

    for (const count of [1, 10]) {
      const modified = clone(baseline);
      for (let index = 0; index < count; index++) {
        modified[0].finishRecords[index].testValue = 'edited-' + String(count) + '-' + String(index);
      }
      const started = clock();
      const result = await mirror.queue(modified);
      const inspected = await mirror.inspect(modified);
      const elapsedMs = Math.round((clock() - started) * 10) / 10;
      checkResult(result, inspected, count, count + '件変更');
      reports.push({ edited: count, writes: result.writes, equal: true, elapsedMs });

      const reset = await mirror.queue(baseline);
      const resetCheck = await mirror.inspect(baseline);
      checkResult(reset, resetCheck, count, '元の検証状態への復元');
    }
    const unchanged = await mirror.queue(baseline);
    checkResult(unchanged, await mirror.inspect(baseline), 0, '無変更');
    if (JSON.stringify(baseline) !== frozen) throw new Error('検証元の人工データが変更されました。');
    if ((storage?.getItem(PARALLEL_SNAPSHOT_KEY) ?? null) !== original) {
      throw new Error('検証中に端末の通常Snapshotが変更されました。');
    }
    if (TYPES.reduce((n, type) => n + base[type].length, 0) !== 12) {
      throw new Error('検証用Recordの数が不正です。');
    }
    return { equal: true, initialWrites: initial.writes, reports, unchangedWrites: unchanged.writes,
      sourceUnchanged: true, dbName: B_DELTA_TEST_DB };
  } finally {
    // 成功・失敗のいずれでも、元アプリDBと混同しない検証専用DBだけ削除する。
    await clear(idbFactory);
  }
}
