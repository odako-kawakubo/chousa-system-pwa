/**
 * src/js/sync/sync-status.js
 *
 * Firestoreとの通信・同期状態を1か所で管理する。
 * ヘッダーと設定タブはこの状態だけを参照し、各所で独自判定しない。
 *
 * v0.1.6.7:
 * - 手動オフラインは端末全体ではなく projectId ごとの端末ローカル設定として保持する。
 * - 案件未選択（トップ）では手動オフラインを適用せず、実際のネットワーク状態を扱う。
 * - 案件を開く前は sessionStorage の遷移先projectIdも同期スコープ判定へ使い、
 *   呼び出し側のactivate順序に依存せず保存済みOFFLINE案件へ誤接続しない。
 * - 旧グローバルON設定は、アップデート後に最初に開いた案件へ1回だけ引き継ぐ。
 */

import { listUnsent } from './unsent-queue.js';
import { getCurrentProject, getLocalSnapshotWriteError } from '../projects/project-store.js';
import { getOpenProjectId } from '../projects/project-navigation.js';

const OFFLINE_BY_PROJECT_KEY = 'chousa-manual-offline-by-project';
const LEGACY_OFFLINE_KEY = 'chousa-manual-offline';

const listeners = [];
let activeProjectId = String(getCurrentProject()?.projectId || '');
let state = {
  phase: 'idle',
  lastSyncedAt: 0,
  serverConnected: false,
  error: null
};
let activityDepth = 0;
let activityTimer = null;

function readOfflineMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OFFLINE_BY_PROJECT_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeOfflineMap(map) {
  try {
    localStorage.setItem(OFFLINE_BY_PROJECT_KEY, JSON.stringify(map || {}));
    localStorage.removeItem(LEGACY_OFFLINE_KEY);
    return true;
  } catch {
    return false;
  }
}

function migrateLegacyOfflineToProject(projectId) {
  const id = String(projectId || '');
  if (!id) return;
  try {
    if (localStorage.getItem(LEGACY_OFFLINE_KEY) !== '1') return;
    const map = readOfflineMap();
    if (map[id] !== true) map[id] = true;
    writeOfflineMap(map);
  } catch {
    // 移行失敗時は旧キーを壊さず、通常の案件別設定処理へ任せる。
  }
}

/**
 * 同期判定に使う案件ID。
 * 通常はactiveProjectIdを使うが、案件遷移中だけはsessionStorageの遷移先を優先する。
 * これにより openProjectById() の呼び出し側が activateProjectSyncStatus() を先に呼び忘れても、
 * 前案件のOFFLINE設定で次案件のFirestore接続可否を判定しない。
 */
function effectiveProjectId() {
  const currentProjectId = String(getCurrentProject()?.projectId || '');
  const navigationTargetId = String(getOpenProjectId() || '');
  if (navigationTargetId && navigationTargetId !== currentProjectId) return navigationTargetId;
  return String(activeProjectId || currentProjectId || navigationTargetId || '');
}

function resetActivityState() {
  activityDepth = 0;
  if (activityTimer) clearTimeout(activityTimer);
  activityTimer = null;
}

function notify() {
  const snapshot = getSyncStatus();
  listeners.slice().forEach((callback) => callback(snapshot));
}

function setState(patch) {
  state = { ...state, ...patch };
  notify();
}

export function isNetworkOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export function isProjectManualOffline(projectId) {
  const id = String(projectId || '');
  if (!id) return false;
  return readOfflineMap()[id] === true;
}

export function isManualOffline() {
  const id = effectiveProjectId();
  return id ? isProjectManualOffline(id) : false;
}

export function canUseFirestoreForProject(projectId) {
  return !isProjectManualOffline(projectId) && isNetworkOnline();
}

export function canUseFirestore() {
  const id = effectiveProjectId();
  return id ? canUseFirestoreForProject(id) : isNetworkOnline();
}

export function getSyncStatus() {
  const networkOnline = isNetworkOnline();
  const currentProject = getCurrentProject();
  const currentProjectId = String(currentProject?.projectId || '');
  const scopedProjectId = effectiveProjectId();
  const manualOffline = scopedProjectId ? isProjectManualOffline(scopedProjectId) : false;
  const unsentProjectId = currentProjectId && currentProjectId === scopedProjectId ? currentProjectId : '';
  let unsentCount = 0;
  let queueReadError = null;
  try {
    if (unsentProjectId) unsentCount = listUnsent({ projectId: unsentProjectId }).length;
  } catch (error) {
    unsentCount = null;
    queueReadError = error;
  }
  const storageSaveError = getLocalSnapshotWriteError();
  let lamp = 'neutral';
  let text = '未接続';
  let blinking = false;

  if (storageSaveError) {
    lamp = 'error';
    text = /quota|exceeded|容量/i.test(storageSaveError.message) ? '端末の保存容量不足' : '端末保存エラー';
  } else if (queueReadError) {
    lamp = 'error';
    text = '端末読込エラー';
  } else if (manualOffline) {
    lamp = 'offline-mode';
    text = 'オフライン';
  } else if (currentProject?.isSample || state.phase === 'local' && !scopedProjectId) {
    lamp = 'neutral';
    text = '対象外';
  } else if (!networkOnline) {
    lamp = 'network-offline';
    text = '圏外';
  } else if (state.phase === 'local') {
    lamp = 'neutral';
    text = '対象外';
  } else if (state.phase === 'error') {
    lamp = 'error';
    text = 'エラー';
  } else if (state.phase === 'reconnecting') {
    lamp = 'unstable';
    text = '不安定';
    blinking = true;
  } else if (state.phase === 'connecting' || state.phase === 'activity') {
    lamp = state.phase === 'connecting' ? 'unstable' : 'connected';
    text = state.phase === 'connecting' ? '不安定' : '通信中';
    blinking = true;
  } else if (state.phase === 'ready') {
    lamp = 'connected';
    text = '良好';
  }

  return {
    ...state,
    activeProjectId: scopedProjectId,
    manualOffline,
    networkOnline,
    firestoreAvailable: !manualOffline && networkOnline,
    lamp,
    text,
    blinking,
    unsentCount,
    queueReadError,
    storageSaveError
  };
}

export function subscribeSyncStatus(callback) {
  listeners.push(callback);
  callback(getSyncStatus());
  return () => {
    const index = listeners.indexOf(callback);
    if (index >= 0) listeners.splice(index, 1);
  };
}

export function activateProjectSyncStatus(projectId) {
  const id = String(projectId || '');
  if (id) migrateLegacyOfflineToProject(id);
  activeProjectId = id;
  const manualOffline = id ? isProjectManualOffline(id) : false;
  resetActivityState();
  setState({
    phase: manualOffline ? 'idle' : (id && isNetworkOnline() ? 'connecting' : 'idle'),
    serverConnected: false,
    error: null,
    ...(!id ? { lastSyncedAt: 0 } : {})
  });
}

export function setManualOffline(enabled) {
  if (!activeProjectId) {
    activateProjectSyncStatus('');
    return false;
  }

  const next = Boolean(enabled);
  const map = readOfflineMap();
  if (next) map[activeProjectId] = true;
  else delete map[activeProjectId];
  writeOfflineMap(map);

  resetActivityState();
  setState({
    phase: next ? 'idle' : (isNetworkOnline() ? 'connecting' : 'idle'),
    serverConnected: false,
    error: null
  });
  return true;
}

export function markLocalOnly() {
  if (isManualOffline()) return;
  setState({ phase: 'local', serverConnected: false, lastSyncedAt: 0, error: null });
}

export function markConnecting() {
  if (isManualOffline()) return;
  setState({ phase: isNetworkOnline() ? 'connecting' : 'idle', serverConnected: false, error: null });
}

export function markReconnecting() {
  if (isManualOffline()) return;
  setState({ phase: isNetworkOnline() ? 'reconnecting' : 'idle', serverConnected: false, error: null });
}

export function markReady(lastSyncedAt = 0) {
  if (isManualOffline() || !isNetworkOnline()) return;
  setState({
    phase: 'ready',
    serverConnected: true,
    lastSyncedAt: Math.max(Number(state.lastSyncedAt || 0), Number(lastSyncedAt || 0)),
    error: null
  });
}

export function markError(error) {
  if (isManualOffline()) return;
  if (!isNetworkOnline()) {
    setState({ phase: 'idle', serverConnected: false, error: error || null });
    return;
  }
  setState({ phase: 'error', serverConnected: false, error: error || null });
}

export function beginFirestoreActivity() {
  if (!canUseFirestore()) return;
  activityDepth += 1;
  if (activityTimer) {
    clearTimeout(activityTimer);
    activityTimer = null;
  }
  if (state.serverConnected) setState({ phase: 'activity', error: null });
}

export function endFirestoreActivity(lastSyncedAt = 0) {
  if (isManualOffline()) return;
  activityDepth = Math.max(0, activityDepth - 1);
  if (activityDepth > 0) return;
  const synced = Math.max(Number(state.lastSyncedAt || 0), Number(lastSyncedAt || 0));
  if (activityTimer) clearTimeout(activityTimer);
  activityTimer = setTimeout(() => {
    activityTimer = null;
    if (activityDepth === 0 && !isManualOffline()) {
      if (state.error) return;
      const phase = !isNetworkOnline()
        ? 'idle'
        : (state.serverConnected ? 'ready' : (state.phase === 'reconnecting' ? 'reconnecting' : 'connecting'));
      setState({ phase, lastSyncedAt: synced, error: null });
    }
  }, 220);
}

export function setSyncBaseline(value) {
  const next = Number(value || 0);
  setState({ lastSyncedAt: Number.isFinite(next) ? Math.max(0, next) : 0 });
}

export function setLastSyncedAt(value) {
  const next = Number(value || 0);
  if (!next || next <= Number(state.lastSyncedAt || 0)) return;
  setState({ lastSyncedAt: next });
}

export function initializeNetworkStatusEvents() {
  window.addEventListener('offline', () => {
    if (isManualOffline()) return;
    setState({ phase: 'idle', serverConnected: false });
  });
  window.addEventListener('online', () => {
    if (isManualOffline()) return;
    setState({ phase: effectiveProjectId() ? 'reconnecting' : 'idle', serverConnected: false, error: null });
  });
}
