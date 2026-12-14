/**
 * C2前半: 非同期の保存完了・復元・削除を検証可能な共通入口。
 * 現行のproject-store / 同期ACK / 起動復元へは未接続。
 * 旧localStorageと未送信キューの切替・削除を行わず、C2後半のためのAPI契約を確立する。
 */
import { createRecordPersistence } from './record-persistence-idb.js';
import { createParallelRecordMirror } from './record-persistence-parallel.js';

const TYPES = ['finishRecords', 'materialRecords', 'photoRecords'];
const clone = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const equivalent = (a, b) => Boolean(a && b) &&
  same(a.project, b.project) && same(a.syncMeta || {}, b.syncMeta || {}) &&
  TYPES.every(type => same(a[type], b[type]));

function checkedSnapshots(snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length) {
    throw new Error('保存・復元の照合には1件以上の案件が必要です。');
  }
  const ids = new Set();
  for (const entry of snapshots) {
    const projectId = entry?.project?.projectId;
    if (typeof projectId !== 'string' || !projectId || entry.project.isSample || ids.has(projectId)) {
      throw new Error('案件IDが不足・重複またはサンプルです。');
    }
    ids.add(projectId);
    for (const type of TYPES) {
      if (!Array.isArray(entry[type])) throw new Error(type + 'がありません。');
    }
  }
  return clone(snapshots);
}

/**
 * 明示的に注入されたDBだけを使用。実アプリの自動保存とは別の入口。
 * 他の非同期書込との直列化はC2後半の統合作業で必須。
 */
export function createProjectSnapshotAsyncGateway({ persistence, mirror } = {}) {
  if (!persistence || !mirror) throw new Error('保存APIと並行保存APIが必要です。');
  let pending = Promise.resolve();

  function serialize(work) {
    const task = pending.catch(() => {}).then(work);
    pending = task;
    return task;
  }

  async function verifySnapshots(expected) {
    const restored = [];
    for (const entry of expected) {
      const result = await persistence.restoreProject(entry.project.projectId);
      if (!result?.snapshot || !equivalent(result.snapshot, entry)) {
        throw new Error('IndexedDBから復元した案件が一致しません。');
      }
      restored.push(clone(result.snapshot));
    }
    return restored;
  }

  function restoreVerified(snapshots) {
    const frozen = checkedSnapshots(snapshots);
    return serialize(() => verifySnapshots(frozen));
  }

  /**
   * 非同期保存が完了し、全案件の再読込まで一致したときだけsuccessを返す。
   * sourceTokenは既存localStorageなど呼出元の変更検知用。未送信ACKは呼ばない。
   */
  function persistVerified(snapshots, { expectedSourceToken, readSourceToken } = {}) {
    const frozen = checkedSnapshots(snapshots);
    if (typeof readSourceToken !== 'function' || typeof expectedSourceToken !== 'string') {
      throw new Error('元Snapshotの変更監視が必要です。');
    }
    return serialize(async () => {
      if (readSourceToken() !== expectedSourceToken) {
        throw new Error('保存開始前に元Snapshotが変更されました。');
      }
      const result = await mirror.queue(frozen);
      if (result.status !== '一致') throw new Error(result.error || 'IndexedDBの保存に失敗しました。');
      const inspected = await mirror.inspect(frozen);
      if (!inspected.equal || inspected.mismatches) throw new Error('IndexedDB保存後の復元確認に失敗しました。');
      const restored = await verifySnapshots(frozen);
      if (readSourceToken() !== expectedSourceToken) {
        throw new Error('保存確認中に元Snapshotが変更されました。');
      }
      return { persisted: true, writes: result.writes, projects: restored.length };
    });
  }

  /**
   * 案件削除は呼出元が未送信データ等の安全性を判断してから明示実行。
   * 削除そのものはIndexedDB内のメタとRecordを一括transactionで行う。
   */
  function removeVerified(projectId, { expectedRevision, canRemove } = {}) {
    if (typeof canRemove !== 'function') throw new Error('案件削除の安全確認関数が必要です。');
    return serialize(async () => {
      if (await canRemove(projectId) !== true) throw new Error('未送信等の確認が取れず案件削除を拒否しました。');
      const result = await persistence.removeProject(projectId, { expectedRevision });
      if (result.removed && await persistence.restoreProject(projectId) !== null) {
        throw new Error('IndexedDBから案件を削除した後の復元結果が不正です。');
      }
      return result;
    });
  }

  return { persistVerified, restoreVerified, removeVerified };
}

/** C2後半用factory。現段階では呼び出し元から明示実行しない限りDBを開かない。 */
export function createDefaultProjectSnapshotAsyncGateway() {
  const persistence = createRecordPersistence();
  return createProjectSnapshotAsyncGateway({
    persistence,
    mirror: createParallelRecordMirror({ persistence })
  });
}
