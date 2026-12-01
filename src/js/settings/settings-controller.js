/**
 * src/js/settings/settings-controller.js
 * 設定タブの入口。
 */

import { getCurrentProject, updateProjectFields } from '../projects/project-store.js';
import * as surveyCandidateStore from '../store/survey-candidate-store.js';
import { renderSettingsTab } from './settings-renderer.js';
import * as boardSettingsStore from './board-settings-store.js';
import { renderBoardSample } from '../camera/camera-board.js';
import { getSyncStatus, subscribeSyncStatus } from '../sync/sync-status.js';
import { putUnsent } from '../sync/unsent-queue.js';
import { getAuthUiState, subscribeAuthUiState } from '../ui/auth-ui.js';
import { getDeviceCode, getDeviceDisplayName, setDeviceName, subscribeDeviceName } from '../device-code.js';
import { formatSyncDiagnosticLog, clearSyncDiagnosticLog, subscribeSyncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import { getOneDriveConnectionState, subscribeOneDriveConnection } from '../onedrive/onedrive-connection.js';
import { listSystemDataBackups, saveSystemDataNow } from '../onedrive/system-data-backup.js';
import { mountOutputSettingsSection, bindOutputSettingsSection } from './output-settings-section.js';
import { persistProjectMetadataForProject } from '../sync/project-record-persistence.js';

let root = null;
let unsubscribe = null;
let unsubscribeSync = null;
let unsubscribeAuth = null;
let unsubscribeDevice = null;
let unsubscribeOneDrive = null;
let unsubscribeSyncDiagnosticLog = null;
const projectMetadataSaveTimers = new Map();

function buildViewModel() {
  const board = boardSettingsStore.get();
  const currentProject = getCurrentProject() || {};
  return {
    project: {
      projectNo: board.projectNo || currentProject.projectNo || '',
      projectName: board.projectName || currentProject.projectName || '',
      address: board.address || currentProject.address || '',
      surveyDate: board.surveyDate || '',
      surveyor: board.surveyor || ''
    },
    materialCandidates: surveyCandidateStore.getConfiguredMaterialCandidates(),
    partCandidates: surveyCandidateStore.getConfiguredPartCandidates(),
    board,
    sync: getSyncStatus(),
    auth: getAuthUiState(),
    oneDrive: getOneDriveConnectionState(),
    device: {
      code: getDeviceCode(),
      name: getDeviceDisplayName()
    }
  };
}

function formatSyncTime(value) {
  const time = Number(value || 0);
  if (!time) return '未同期';
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return '未同期';
  return new Intl.DateTimeFormat('ja-JP', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit' }).format(date);
}

function refreshSyncStatusFields(status = getSyncStatus()) {
  if (!root) return;
  const statusPill = root.querySelector('[data-settings-sync-status]');
  const firestore = root.querySelector('[data-settings-sync-firestore]');
  const time = root.querySelector('[data-settings-sync-time]');
  const unsent = root.querySelector('[data-settings-sync-unsent]');
  const toggle = root.querySelector('[data-settings-offline-toggle]');
  if (statusPill) statusPill.textContent = status.text;
  if (firestore) firestore.textContent = status.text;
  if (time) time.textContent = formatSyncTime(status.lastSyncedAt);
  if (unsent) unsent.textContent = status.unsentCount === null ? '読込エラー' : `${status.unsentCount || 0}件`;
  if (toggle) {
    toggle.textContent = status.manualOffline ? 'ON' : 'OFF';
    toggle.classList.toggle('active', status.manualOffline);
    toggle.setAttribute('aria-pressed', status.manualOffline ? 'true' : 'false');
  }
}

function refreshAuthStatusFields(auth = getAuthUiState()) {
  if (!root) return;
  const user = root.querySelector('[data-settings-auth-user]');
  const graph = root.querySelector('[data-settings-graph-state]');
  if (user) user.textContent = auth.displayName || '未ログイン';
  if (graph) graph.textContent = auth.graphTokenReady ? '取得済み' : '未取得';
}

function refreshOneDriveStatusFields(oneDrive = getOneDriveConnectionState()) {
  if (!root) return;
  const state = root.querySelector('[data-settings-onedrive-state]');
  const rootName = root.querySelector('[data-settings-onedrive-root]');
  const restoreButton = root.querySelector('[data-action="show-system-data-backups"]');
  const systemDataCard = root.querySelector('[data-action="save-system-data-now"]')?.closest('.settings-card');
  const systemDataState = systemDataCard?.querySelector('.settings-card-head .pill');
  if (state) { state.textContent = oneDrive.text; state.title = oneDrive.error || ''; }
  if (rootName) rootName.textContent = oneDrive.connected ? (oneDrive.root?.name || '04 調査') : '-';
  if (systemDataState) {
    systemDataState.textContent = oneDrive.connected ? 'OneDrive接続済み' : 'OneDrive未接続';
    systemDataState.classList.toggle('ok', oneDrive.connected);
    systemDataState.title = oneDrive.error || '';
  }
  if (restoreButton) restoreButton.disabled = !oneDrive.connected;
}

function refreshSyncDiagnosticLogView() {
  if (!root) return;
  const output = root.querySelector('[data-settings-sync-diagnostic-log]');
  if (output) { output.value = formatSyncDiagnosticLog(); output.scrollTop = output.scrollHeight; }
}

function downloadSyncDiagnosticLog() {
  const blob = new Blob([formatSyncDiagnosticLog() || '(ログなし)'], { type:'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'sync-diagnostic.log';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function refreshDeviceFields(name = getDeviceDisplayName()) {
  if (!root) return;
  const input = root.querySelector('[data-setting-device-name]');
  if (input && document.activeElement !== input) input.value = name;
}

function render() {
  if (!root) return;
  const activeSection = root.querySelector('.settings-subtab.active')?.dataset.settingsSection || 'survey';
  renderSettingsTab(root, buildViewModel());
  mountOutputSettingsSection(root);
  showInnerSection(activeSection);
  renderBoardPreview();
  refreshSyncDiagnosticLogView();
}

function showInnerSection(section) {
  if (!root) return;
  root.querySelectorAll('[data-settings-section]').forEach((button) => button.classList.toggle('active', button.dataset.settingsSection === section));
  root.querySelectorAll('[data-settings-panel]').forEach((panel) => { panel.hidden = panel.dataset.settingsPanel !== section; });
}

function boardPreviewData() {
  const settings = boardSettingsStore.get();
  return {
    photoType:'visual',
    projectName:settings.subjectText || settings.projectName,
    address:settings.addressText || settings.address,
    subjectFontSize:settings.subjectFontSize,
    addressFontSize:settings.addressFontSize,
    roomNo:'1-1', part:'壁', statusCode:'5',
    date:new Intl.DateTimeFormat('ja-JP',{ year:'numeric', month:'long', day:'numeric' }).format(new Date())
  };
}

function renderBoardPreview() {
  const canvas = root?.querySelector('[data-settings-board-preview]');
  if (canvas) renderBoardSample(canvas, boardPreviewData());
}

function changedProjectMetadataFields(previous = {}, next = {}) {
  const patch = {};
  for (const field of ['projectNo', 'projectName', 'address', 'surveyDate', 'surveyor']) {
    if (String(previous[field] ?? '') !== String(next[field] ?? '')) patch[field] = next[field];
  }
  const board = {};
  for (const [field, value] of Object.entries(next.boardSettings || {})) {
    if (String(previous.boardSettings?.[field] ?? '') !== String(value ?? '')) board[field] = value;
  }
  if (Object.keys(board).length) patch.boardSettings = board;
  return patch;
}

function mergeProjectMetadataPatch(previous = {}, next = {}) {
  return {
    ...previous,
    ...next,
    ...(previous.boardSettings || next.boardSettings
      ? { boardSettings: { ...(previous.boardSettings || {}), ...(next.boardSettings || {}) } }
      : {})
  };
}

function scheduleProjectMetadataPersist(project, patch) {
  if (!project?.projectId || project.isSample || !Object.keys(patch || {}).length) return;
  const projectId = String(project.projectId);
  const previous = projectMetadataSaveTimers.get(projectId);
  const combined = mergeProjectMetadataPatch(previous?.patch, patch);
  // 編集確定時点で未送信差分を保持し、送信待ちの間の遠隔更新から守る。
  try {
    putUnsent({
      projectId,
      environment: project.environment === 'test' ? 'test' : 'production',
      recordType: 'project', recordId: projectId, operation: 'set',
      record: combined, meta: { partialProjectMetadata: true }
    });
  } catch (error) {
    // Keep the earlier durable reservation. Do not silently report this edit as queued.
    console.error('案件情報の未送信保存に失敗しました。', error);
    window.alert('案件情報の未送信保存に失敗しました。変更内容は他端末に反映されない可能性があります。端末の保存状態を確認してください。');
    refreshSyncStatusFields();
    return false;
  }
  if (previous?.timer) window.clearTimeout(previous.timer);
  const timer = window.setTimeout(() => {
    projectMetadataSaveTimers.delete(projectId);
    void persistProjectMetadataForProject(project, { patch: combined }).then((result) => {
      if (!result?.ok && !result?.queued && !result?.skipped) {
        window.alert('案件情報の同期用保存に失敗しました。端末の保存状態を確認してください。');
      }
    }).catch((error) => {
      console.error('[11A] 案件情報の差分をFirestoreへ保存できませんでした。', error);
      window.alert('案件情報の同期処理に失敗しました。');
    });
  }, 350);
  projectMetadataSaveTimers.set(projectId, { timer, patch: combined });
}

function currentBoardSettingsPayload(values = {}) {
  return {
    surveyDate: String(values.surveyDate || ''),
    surveyor: String(values.surveyor || ''),
    subjectText: String(values.subjectText || ''),
    addressText: String(values.addressText || ''),
    subjectFontSize: Number(values.subjectFontSize) || 18,
    addressFontSize: Number(values.addressFontSize) || 17
  };
}

function syncBoardFromInputs(changedElement = null) {
  if (!root) return;
  const projectNoInput = root.querySelector('[data-setting-project-field="projectNo"]');
  const projectNameInput = root.querySelector('[data-setting-project-field="projectName"]');
  const addressInput = root.querySelector('[data-setting-project-field="address"]');
  const surveyDateInput = root.querySelector('[data-setting-project-field="surveyDate"]');
  const surveyorInput = root.querySelector('[data-setting-project-field="surveyor"]');
  const subjectTextInput = root.querySelector('[data-board-setting="subjectText"]');
  const addressTextInput = root.querySelector('[data-board-setting="addressText"]');

  const projectNo = projectNoInput?.value || '';
  const projectName = projectNameInput?.value || '';
  const address = addressInput?.value || '';
  const surveyDate = surveyDateInput?.value || '';
  const surveyor = surveyorInput?.value || '';

  if (changedElement?.matches('[data-setting-project-field="projectName"]') && subjectTextInput) subjectTextInput.value = projectName;
  if (changedElement?.matches('[data-setting-project-field="address"]') && addressTextInput) addressTextInput.value = address;

  const boardSettings = currentBoardSettingsPayload({
    surveyDate,
    surveyor,
    subjectText: subjectTextInput?.value ?? projectName,
    addressText: addressTextInput?.value ?? address,
    subjectFontSize: root.querySelector('[data-board-setting="subjectFontSize"]')?.value,
    addressFontSize: root.querySelector('[data-board-setting="addressFontSize"]')?.value
  });

  boardSettingsStore.set({
    projectNo,
    projectName,
    address,
    ...boardSettings
  });

  const currentProject = getCurrentProject();
  if (currentProject?.projectId) {
    const nextProject = updateProjectFields(currentProject.projectId, {
      projectNo,
      projectName,
      address,
      surveyDate,
      surveyor,
      boardSettings
    }) || {
      ...currentProject,
      projectNo,
      projectName,
      address,
      surveyDate,
      surveyor,
      boardSettings
    };
    scheduleProjectMetadataPersist(nextProject, changedProjectMetadataFields(currentProject, nextProject));
  }

  renderBoardPreview();
}

function adjustBoardFontSize(field, delta) {
  const input = root?.querySelector(`[data-board-setting="${field}"]`);
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 999);
  input.value = String(Math.max(min, Math.min(max, Number(input.value || 0) + delta)));
  syncBoardFromInputs(input);
}

async function saveSystemDataManually() {
  const button = root?.querySelector('[data-action="save-system-data-now"]');
  if (button) { button.disabled = true; button.textContent = '保存中…'; }
  try {
    const result = await saveSystemDataNow();
    if (result?.ok && result.saved) { window.alert('システムデータをOneDriveへ保存しました。'); return; }
    if (result?.reason === 'busy') { window.alert('システムデータを保存中です。完了後にもう一度お試しください。'); return; }
    if (result?.reason === 'onedrive-unavailable') { window.alert('OneDrive保存先を利用できません。接続状態を確認してください。'); return; }
    window.alert('システムデータを保存できませんでした。');
  } catch (error) { window.alert(error?.message || 'システムデータを保存できませんでした。'); }
  finally { if (button) { button.disabled = false; button.textContent = '今すぐバックアップ'; } }
}

async function showSystemDataBackups() {
  try {
    const backups = await listSystemDataBackups();
    if (!backups.length) { window.alert('この案件の復元データはまだありません。'); return; }
    const names = backups.slice(0,15).map((item)=>`・${item.name}`).join('\n');
    window.alert(`復元データを確認しました。\n\n${names}\n\n復元処理は後続フェーズで接続します。`);
  } catch (error) { window.alert(error?.message || '復元データを確認できませんでした。'); }
}

async function handleClick(event) {
  const subtab = event.target.closest('[data-settings-section]');
  if (subtab) { showInnerSection(subtab.dataset.settingsSection); return; }
  if (event.target.closest('[data-action="save-system-data-now"]')) { await saveSystemDataManually(); return; }
  if (event.target.closest('[data-action="show-system-data-backups"]')) { await showSystemDataBackups(); return; }
  if (event.target.closest('[data-action="toggle-manual-offline"]')) { const next = !getSyncStatus().manualOffline; window.dispatchEvent(new CustomEvent('chousa:manual-offline-change',{detail:{enabled:next}})); window.setTimeout(render,0); return; }
  if (event.target.closest('[data-action="save-device-name"]')) { const value=root.querySelector('[data-setting-device-name]')?.value||''; if(!setDeviceName(value)){window.alert('端末名を入力してください。');return;} render(); return; }
  if (event.target.closest('[data-action="copy-sync-diagnostic-log"]')) { navigator.clipboard?.writeText(formatSyncDiagnosticLog()).then(()=>window.alert('同期ログをコピーしました。')).catch(()=>window.alert('コピーできませんでした。診断ログ保存を使用してください。')); return; }
  if (event.target.closest('[data-action="download-sync-diagnostic-log"]')) { downloadSyncDiagnosticLog(); return; }
  if (event.target.closest('[data-action="clear-sync-diagnostic-log"]')) { clearSyncDiagnosticLog(); refreshSyncDiagnosticLogView(); return; }
  const fontAdjust=event.target.closest('[data-board-font-adjust]');
  if(fontAdjust){adjustBoardFontSize(fontAdjust.dataset.boardFontAdjust,Number(fontAdjust.dataset.boardFontDelta||0));return;}
  if(event.target.closest('[data-action="reset-board-settings"]')){
    const board = boardSettingsStore.resetFormatting();
    const currentProject = getCurrentProject();
    if (currentProject?.projectId) {
      const boardSettings = currentBoardSettingsPayload(board);
      const nextProject = updateProjectFields(currentProject.projectId, {
        surveyDate: board.surveyDate,
        surveyor: board.surveyor,
        boardSettings
      }) || { ...currentProject, boardSettings };
      scheduleProjectMetadataPersist(nextProject, changedProjectMetadataFields(currentProject, nextProject));
    }
    render();
    return;
  }
  if(event.target.closest('[data-action="add-setting-material"]')){
    const part=root.querySelector('[data-setting-add-material-part]')?.value||'';
    const baseName=root.querySelector('[data-setting-add-material-name]')?.value||'';
    if(!part.trim()||!baseName.trim()){window.alert('部位と建材名称を入力してください。');return;}
    if(!surveyCandidateStore.addMaterialCandidate(part,baseName))window.alert('同じ建材名称候補が登録済み、または入力内容が正しくありません。');
    return;
  }
  if(event.target.closest('[data-action="add-setting-part"]')){
    const name=root.querySelector('[data-setting-add-part-name]')?.value||'';
    if(!name.trim()){window.alert('部位名称を入力してください。');return;}
    if(!surveyCandidateStore.addPartCandidate(name))window.alert('同じ部位名称候補が登録済みです。');
  }
}

function handleChange(event) {
  // 入力中の部分値は保存せず、change（確定・フォーカス離脱）時にまとめて反映する。
  if (event.target.matches('[data-board-setting], [data-setting-project-field]')) {
    syncBoardFromInputs(event.target);
    return;
  }
  const materialRow=event.target.closest('[data-setting-material-row]');
  if(materialRow&&event.target.matches('[data-setting-material-field]')){
    const candidateId=materialRow.dataset.settingMaterialRow; const fields={};
    materialRow.querySelectorAll('[data-setting-material-field]').forEach((input)=>{fields[input.dataset.settingMaterialField]=input.value;});
    if(!surveyCandidateStore.updateMaterialCandidate(candidateId,fields)){window.alert('同じ候補が登録済み、または入力内容が正しくありません。');render();}
    return;
  }
  const partRow=event.target.closest('[data-setting-part-row]');
  if(partRow&&event.target.matches('[data-setting-part-field]')){
    const candidateId=partRow.dataset.settingPartRow;
    if(!surveyCandidateStore.updatePartCandidate(candidateId,event.target.value)){window.alert('同じ部位名称候補が登録済み、または入力内容が正しくありません。');render();}
  }
}

export function refreshSettingsTab(){ render(); }

export function initializeSettingsTab(){
  root=document.getElementById('settings'); if(!root)return;
  render();
  bindOutputSettingsSection(root);
  if(root.dataset.settingsEventsBound!=='1'){
    root.dataset.settingsEventsBound='1';
    root.addEventListener('click',(event)=>void handleClick(event));
    root.addEventListener('change',handleChange);
    root.addEventListener('keydown',(event)=>{
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      const input = event.target;
      if (input?.tagName === 'INPUT' && input.matches('[data-board-setting], [data-setting-project-field]')) {
        event.preventDefault();
        input.blur(); // change が発火し、編集完了時に一度だけ保存される。
      }
    });
    window.addEventListener('resize',renderBoardPreview);
  }
  if(unsubscribe)unsubscribe(); unsubscribe=surveyCandidateStore.subscribe(render);
  if(unsubscribeSync)unsubscribeSync(); unsubscribeSync=subscribeSyncStatus(refreshSyncStatusFields);
  if(unsubscribeAuth)unsubscribeAuth(); unsubscribeAuth=subscribeAuthUiState(refreshAuthStatusFields);
  if(unsubscribeOneDrive)unsubscribeOneDrive(); unsubscribeOneDrive=subscribeOneDriveConnection(refreshOneDriveStatusFields);
  if(unsubscribeDevice)unsubscribeDevice(); unsubscribeDevice=subscribeDeviceName(refreshDeviceFields);
  if(unsubscribeSyncDiagnosticLog)unsubscribeSyncDiagnosticLog(); unsubscribeSyncDiagnosticLog=subscribeSyncDiagnosticLog(refreshSyncDiagnosticLogView);
  refreshSyncDiagnosticLogView();
}
