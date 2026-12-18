/**
 * C8後半 第1ゲート: 案件単位の切替候補を安全に判定する。
 *
 * C8前半の全案件C5照合結果と、その前後で旧Snapshot/未送信キューが
 * 変わらないことを再確認する。候補は永続的な切替許可ではなく、
 * 保存先・起動復元・ACK/カーソル・旧データには一切変更を加えない。
 */
import { createDefaultC8ReadinessAssessment } from './project-c8-readiness.js';
import { readLegacySnapshotForTransition } from './project-snapshot-transition.js';

const QUEUE_KEY = 'chousa-firestore-unsent-v0161c';
const blocked = reason => ({ status: 'blocked', projectId: '', reason });

export function createC8ProjectCutoverPreflight({
  storage = globalThis.localStorage,
  assessment = createDefaultC8ReadinessAssessment()
} = {}) {
  if (!storage || !assessment || typeof assessment.assess !== 'function') {
    throw new Error('C8切替前検証の読み取り手段がありません。');
  }
  let running = Promise.resolve();
  function assessProject(projectId) {
    const task = running.catch(() => {}).then(async () => {
      const id = String(projectId || '');
      if (!id) return blocked('案件IDがありません。');
      try {
        const before = readLegacySnapshotForTransition({ storage });
        if (before.status !== 'valid' || !before.snapshots.length) {
          return { ...blocked(before.reason || '旧Snapshotがありません。'), projectId: id };
        }
        if (!before.snapshots.some(item => item.project.projectId === id)) {
          return { ...blocked('指定案件が旧Snapshotにありません。'), projectId: id };
        }
        const queueBefore = storage.getItem(QUEUE_KEY);
        if (queueBefore === null) {
          return { ...blocked('未送信キューの保存状態を確認できません。'), projectId: id };
        }
        const evaluated = await assessment.assess();
        if (evaluated.status !== 'verified') {
          return { ...blocked(evaluated.reason || 'C5との一致が確認できません。'), projectId: id };
        }
        const after = readLegacySnapshotForTransition({ storage });
        const queueAfter = storage.getItem(QUEUE_KEY);
        if (after.status !== 'valid' || after.raw !== before.raw || queueAfter !== queueBefore) {
          return { ...blocked('照合中に旧Snapshotまたは未送信キューが変化しました。'), projectId: id };
        }
        return {
          status: 'candidate', projectId: id, checked: evaluated.checked,
          reason: '現時点で一致を確認しました。切替は実行していません。'
        };
      } catch (error) {
        return { ...blocked(error?.message || '切替前の再確認に失敗しました。'), projectId: id };
      }
    });
    running = task;
    return task;
  }
  return { assessProject };
}
