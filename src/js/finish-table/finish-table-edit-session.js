/**
 * src/js/finish-table/finish-table-edit-session.js
 *
 * 仕上表の「1回の文字編集」を管理する。
 * - focusin時の編集前スナップショット／値
 * - 候補選択・登録など明示確定後のfocusout二重commit防止
 * - 編集確定時のUndo履歴記録
 *
 * Storeの業務ロジックやDOM全体の再描画責務は持たず、
 * controller初期化時に必要なコールバックだけ受け取る。
 */

import { setFocusedInputKey } from './finish-table-state.js';
import { runRecordTransaction } from './finish-table-record-transaction.js';
import { recordHistory, getRemoteHistoryEpoch } from './finish-table-history.js';
import { getCurrentProject } from '../projects/project-store.js';
import {
  closeCandidatePopup,
  restoreDynamicRegisterButton
} from './finish-table-candidate-input.js';

let pendingEditSnapshot = null;
let pendingEditBeforeValue = null;
let pendingEditRemoteEpoch = 0;
let explicitlyCommittedInputKey = null;
let explicitCommitReleaseTimer = null;

let getUndoableSnapshot = () => null;
let onHistoryChanged = () => {};
let onRefresh = () => {};

export function configureFinishTableEditSession(options = {}) {
  getUndoableSnapshot = typeof options.getUndoableSnapshot === 'function'
    ? options.getUndoableSnapshot
    : () => null;
  onHistoryChanged = typeof options.onHistoryChanged === 'function'
    ? options.onHistoryChanged
    : () => {};
  onRefresh = typeof options.onRefresh === 'function'
    ? options.onRefresh
    : () => {};
}

export function beginFinishEdit(input, snapshot = null) {
  pendingEditSnapshot = snapshot || getUndoableSnapshot();
  pendingEditBeforeValue = input?.value ?? '';
  pendingEditRemoteEpoch = getRemoteHistoryEpoch();
}

function markExplicitlyCommitted(input) {
  const key = String(input?.dataset?.inputKey || '');
  explicitlyCommittedInputKey = key || null;

  if (explicitCommitReleaseTimer) clearTimeout(explicitCommitReleaseTimer);
  explicitCommitReleaseTimer = setTimeout(() => {
    explicitlyCommittedInputKey = null;
    explicitCommitReleaseTimer = null;
  }, 250);
}

export function consumeExplicitCommit(input) {
  const key = String(input?.dataset?.inputKey || '');
  if (!key || key !== explicitlyCommittedInputKey) return false;

  explicitlyCommittedInputKey = null;
  if (explicitCommitReleaseTimer) clearTimeout(explicitCommitReleaseTimer);
  explicitCommitReleaseTimer = null;
  return true;
}

function notifyCommitFailure(error) {
  console.error('仕上表の編集を端末へ保存できませんでした', error);
  window.alert('変更を端末へ保存できませんでした。変更前の内容を保持しています。空き容量をご確認ください。');
  onRefresh();
}

/**
 * 候補選択／登録／Enterなど、明示操作でセル編集を確定する共通経路。
 * Store確定・履歴追加・再描画は1操作につき1回だけ行う。
 */
export async function completeCellEdit(input, mutate) {
  if (!input || typeof mutate !== 'function') return;

  const before = pendingEditSnapshot || getUndoableSnapshot();
  markExplicitlyCommitted(input);
  closeCandidatePopup();
  restoreDynamicRegisterButton(input);
  setFocusedInputKey(null);

  try {
    await runRecordTransaction(mutate);
  } catch (error) {
    explicitlyCommittedInputKey = null;
    pendingEditSnapshot = null;
    pendingEditBeforeValue = null;
    notifyCommitFailure(error);
    return;
  }
  if (before && pendingEditRemoteEpoch === getRemoteHistoryEpoch()) {
    recordHistory(before, getUndoableSnapshot(), String(getCurrentProject()?.projectId || ''));
  }
  onHistoryChanged();

  pendingEditSnapshot = null;
  pendingEditBeforeValue = null;
  onRefresh();
}

/**
 * 通常focusout。Store確定後の状態をUndo履歴へ積む。
 * フォーカス中に他端末の差分を受信した場合は、遠隔変更を自操作と誤帰属
 * させないよう、この1編集だけ履歴には積まない（編集そのものは確定する）。
 */
export async function commitBlurredEdit(input, mutate) {
  if (!input || typeof mutate !== 'function') return;
  const before = pendingEditSnapshot || getUndoableSnapshot();
  const capturedEpoch = pendingEditRemoteEpoch;
  let result;
  try {
    result = await runRecordTransaction(() => mutate());
    if (before && capturedEpoch === getRemoteHistoryEpoch()) {
      recordHistory(before, getUndoableSnapshot(), String(getCurrentProject()?.projectId || ''));
    }
  } catch (error) {
    notifyCommitFailure(error);
    return null;
  } finally {
    pendingEditSnapshot = null;
    pendingEditBeforeValue = null;
  }
  onHistoryChanged();
  onRefresh();
  return result;
}

export function resetFinishTableEditSession() {
  pendingEditSnapshot = null;
  pendingEditBeforeValue = null;
  pendingEditRemoteEpoch = getRemoteHistoryEpoch();
  explicitlyCommittedInputKey = null;

  if (explicitCommitReleaseTimer) clearTimeout(explicitCommitReleaseTimer);
  explicitCommitReleaseTimer = null;
}
