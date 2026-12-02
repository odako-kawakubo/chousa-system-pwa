/**
 * src/js/finish-table/finish-table-controller.js
 *
 * 仕上表のイベント配線とユーザー操作の入口を担当する。
 * DOM描画はrenderer、UI専用状態はstate、業務ロジックは用途別モジュール、
 * 正本データは各Record Store、簡易リストはsimple-list、履歴はhistoryへ分離する。
 *
 * finishRecordStore／materialRecordStoreの購読（subscribe）を再描画トリガーには使わない。
 * 業務操作後はwithHistory()／commitAndRefresh()からrefreshFromStores()へ集約し、
 * Store単位・件単位で再描画が重複しない経路を維持する。
 * UI専用状態の変更だけはsubscribe経由でrefreshFromStores()へ反映する。
 *
 * Undo/Redo（戻る/進む）は、finishRecordStore／materialRecordStoreの
 * スナップショット（getUndoableSnapshot/restoreUndoableSnapshot、この
 * ファイルに定義）を対象にする。UI専用状態・階折りたたみ・コピー専用の
 * 「戻す」は対象に含めない（v0.1.4までと同じ方針。対象がRecordベースに
 * 変わっただけ）。
 *
 * 現在の表構造は「1個の2Dスクロール領域 + 部屋単位の左固定ペイン」。
 * Apple Pencilは単純タップを通常操作として扱い、ドラッグ時だけ編集開始を抑止する。
 */

import {
  initFinishTableState,
  getState,
  subscribe,
  setActiveBuildingId,
  getRoomCopyState,
  startRoomCopySource,
  cancelRoomCopySource,
  recordRoomCopyBackup,
  clearRoomCopyBackup,
  getRoomCopyBackup
} from './finish-table-state.js';
import { getCurrentProject, subscribe as subscribeProjects } from '../projects/project-store.js';
import { projectBuildingIds, normalizeProjectBuildings } from '../projects/project-buildings.js';
import { addBuildingForCurrentProject, renameBuildingForCurrentProject } from '../projects/project-building-service.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { runRecordTransaction } from './finish-table-record-transaction.js';
import {
  describeRoomCopyClick,
  executeRoomCopy,
  restoreRoomCopy,
  snapshotRoomRecords
} from './finish-table-room-copy.js';
import {
  addNormalFloor,
  addBasementFloor,
  addStairs,
  addRoof,
  addExternalRoom,
  addRoomToFloor,
  addInputRow,
  getNextNormalFloorNumber,
  getNextBasementFloorNumber
} from './finish-table-structure-actions.js';
import {
  renderFinishTab,
  renderToolbarState,
  renderRooms,
  showFinishConfirm,
  updateStickyMetrics
} from './finish-table-renderer.js';
import { recordHistory, canUndo, canRedo, popUndo, popRedo, resetHistory } from './finish-table-history.js';
import { persistUndoRedoSnapshotDiff } from './finish-table-history-persistence.js';
import { initSimpleList, renderSimpleList } from '../materials/simple-list.js';
import {
  configureFinishTableEditSession,
  resetFinishTableEditSession
} from './finish-table-edit-session.js';
import { bindFinishTableInteractions } from './finish-table-interactions.js';
import { isTutorialActionAllowed } from '../guide/tutorial-state.js';




/**
 * その他1/2の「建材名 <-> 部位」入力を往復しやすくする。
 * 明示確定（候補選択／登録／Enter）の後だけ相手セルへ移動し、
 * 単なるblurや別セルタップではユーザーの移動先を奪わない。
 */


export function initializeFinishTable() {
  const finishSection = document.getElementById('finish');
  if (!finishSection) return;

  initFinishTableState();
  resetHistory();
  configureFinishTableEditSession({
    getUndoableSnapshot,
    onHistoryChanged: updateUndoRedoButtons,
    onRefresh: refreshFromStores
  });
  renderFinishTab(finishSection);
  initSimpleList(document.getElementById('finishSimpleListPanel'));
  bindFinishTableInteractions(finishSection, {
    withHistory,
    commitAndRefresh,
    getUndoableSnapshot,
    handleCopyRoomClick,
    handleAction
  });
  bindDrawerFinishTools();
  bindUndoRedoButtons();
  bindBuildingSelector();
  updateUndoRedoButtons();
  setupStickyMetrics(finishSection);

  // UI専用状態（表示モード・選択・折りたたみ等）の変更は、ここで再描画に
  // 反映する。finishRecordStore／materialRecordStoreの変更はStore側の
  // subscribe()ではなく、各業務操作の直後にrefreshFromStores()を明示的に
  // 呼ぶことで反映する（withHistory()／commitAndRefresh()を参照）。
  subscribe(() => {
    refreshFromStores();
  });
  let lastBuildingSignature = '';
  subscribeProjects(() => {
    const project = getCurrentProject();
    const signature = JSON.stringify([project?.projectId, project?.buildings]);
    if (signature === lastBuildingSignature) return;
    lastBuildingSignature = signature;
    if (!projectBuildingIds(project).includes(getState()?.activeBuildingId || '')) setActiveBuildingId('');
    refreshFromStores();
  });
}

/**
 * finishRecordStore／materialRecordStore（＋UI専用状態）の現在の内容を、
 * 画面（仕上表本体・操作列・簡易リスト・ドロワーの＋挿入ボタン・sticky計測）
 * へ一括反映する唯一の再描画経路。renderRooms()は内部でViewModelを
 * 再構築する（finish-table-view-model.jsのbuildFinishTableViewModel()）ため、
 * ここで個別に呼ぶ必要はない。
 */
function refreshFromStores() {
  renderBuildingDrawer();
  renderToolbarState();
  renderRooms();
  renderSimpleList();
  const root = document.getElementById('finish');
  if (root) updateStickyMetrics(root);
}

/**
 * 他タブからmaterialRecordを更新した場合に、仕上表と簡易リストを
 * 現在のStore内容で再描画する公開入口。
 */
export function refreshFinishTableFromStores() {
  refreshFromStores();
}

/** 案件切替時にUndo/Redoと編集中状態を新案件向けに初期化する。 */
export function resetFinishTableForProject() {
  resetFinishTableEditSession();
  resetHistory();
  updateUndoRedoButtons();
}

/**
 * 操作バー・簡易リストの高さ変化を監視し、sticky位置（renderer側のCSS変数）へ
 * 反映する。簡易リストの開閉・チップ数増減・画面幅変更のいずれでも高さが
 * 変わり得るため、固定pxで決め打ちせずResizeObserverで実測する。
 *
 * @param {HTMLElement} root #finish セクション要素
 */
function setupStickyMetrics(root) {
  updateStickyMetrics(root);

  const toolbar = root.querySelector('.finish-toolbar');
  const list = root.querySelector('.finish-simple-list-panel');
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => updateStickyMetrics(root));
    if (toolbar) observer.observe(toolbar);
    if (list) observer.observe(list);
  }
  window.addEventListener('resize', () => updateStickyMetrics(root));
}

/**
 * 操作パネル（ドロワー）内の仕上表用ボタンを配線する。
 * src/js/ui/drawer.js（開閉ロジック）は一切変更しない。
 */
function normalizeDrawerRoomCount(value) {
  const count = Number(value);
  if (!Number.isFinite(count)) return 1;
  return Math.max(1, Math.min(99, Math.trunc(count)));
}

function roomCountForDrawerButton(button) {
  const fixed = button.dataset.roomCount;
  if (fixed) return normalizeDrawerRoomCount(fixed);

  const source = String(button.dataset.roomCountSource || '');
  const input = source
    ? document.querySelector(`[data-finish-room-count="${source}"]`)
    : null;
  return normalizeDrawerRoomCount(input?.value || 1);
}

async function confirmDrawerStructureAdd(kind, roomCount) {
  const count = normalizeDrawerRoomCount(roomCount);
  let label = '';
  let mutate = null;

  if (kind === 'basement') {
    label = `地下${getNextBasementFloorNumber()}階`;
    mutate = () => addBasementFloor(count);
  } else if (kind === 'normal') {
    label = `${getNextNormalFloorNumber()}階`;
    mutate = () => addNormalFloor(count);
  } else if (kind === 'stairs') {
    label = '階段';
    mutate = () => addStairs(count);
  } else if (kind === 'roof') {
    label = '屋上';
    mutate = () => addRoof(count);
  }

  if (!mutate) return;
  const confirmed = await showFinishConfirm(
    `${label}を${count}部屋で追加しますか？`,
    '追加する'
  );
  if (!confirmed) return;

  scrollToAddedFloor(withHistory(mutate));
}

/**
 * 操作パネルの仕上表操作を配線する。
 * 追加数の入力と確認はUI側、Record生成・保存はstructure-actions側へ分離する。
 */
function setBuildingMessage(message) {
  const node = document.getElementById('finishBuildingMessage');
  if (node) node.textContent = message || '';
}

function renderBuildingDrawer() {
  const project = getCurrentProject();
  const rows = document.getElementById('finishBuildingRows');
  const count = document.getElementById('finishBuildingCount');
  const add = document.getElementById('finishAddBuildingBtn');
  if (!rows || !count || !add) return;
  const ids = projectBuildingIds(project);
  const buildings = normalizeProjectBuildings(project?.buildings);
  count.textContent = '現在' + ids.length + '棟';
  add.disabled = !project?.projectId || ids.length >= 26;
  const key = JSON.stringify([project?.projectId, ids, buildings, getState()?.activeBuildingId]);
  if (rows.dataset.renderKey === key) return;
  rows.dataset.renderKey = key;
  rows.replaceChildren(...ids.map((id) => {
    const row = document.createElement('div');
    row.className = 'finish-building-row';
    const choose = document.createElement('button');
    choose.type = 'button';
    choose.className = 'btn small';
    choose.dataset.finishBuildingSelect = id || 'A';
    choose.textContent = (id || 'A') + '｜' + (buildings[id || 'A']?.name || (id || 'A') + '棟')
      + ((getState()?.activeBuildingId || '') === id ? '（表示中）' : '');
    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'btn small finish-building-rename';
    rename.dataset.finishBuildingRename = id || 'A';
    rename.textContent = '名称変更';
    row.append(choose, rename);
    return row;
  }));
}

function bindBuildingSelector() {
  document.getElementById('finishBuildingSelect')?.addEventListener('change', (event) => {
    const id = String(event.target.value || '');
    if (projectBuildingIds(getCurrentProject()).includes(id)) setActiveBuildingId(id);
  });
  document.getElementById('finishCopyCancelBtn')?.addEventListener('click', cancelRoomCopySource);
}

function bindDrawerFinishTools() {
  const root = document.getElementById('finishDrawerTools');
  if (!root || root.dataset.finishDrawerBound === '1') return;
  root.dataset.finishDrawerBound = '1';

  root.addEventListener('click', async (event) => {
    const add = event.target.closest('#finishAddBuildingBtn');
    if (add) {
      if (add.disabled) return;
      add.disabled = true;
      setBuildingMessage('別棟を追加しています…');
      try {
        const result = await addBuildingForCurrentProject();
        if (!result.ok) {
          setBuildingMessage(result.reason === 'building-limit-reached' ? 'これ以上棟を追加できません。' : '別棟を追加できませんでした。');
        } else {
          setActiveBuildingId(result.buildingId);
          setBuildingMessage(result.definition.name + (result.queued ? 'を端末に追加しました。同期は通信復帰後に行います。' : 'を追加しました。'));
        }
      } catch (error) {
        setBuildingMessage(error?.message || '別棟を追加できませんでした。');
      } finally {
        refreshFromStores();
      }
      return;
    }
    const choose = event.target.closest('[data-finish-building-select]');
    if (choose) {
      const id = choose.dataset.finishBuildingSelect === 'A' ? '' : choose.dataset.finishBuildingSelect;
      if (projectBuildingIds(getCurrentProject()).includes(id)) setActiveBuildingId(id);
      return;
    }
    const rename = event.target.closest('[data-finish-building-rename]');
    if (!rename) return;
    const id = rename.dataset.finishBuildingRename;
    const project = getCurrentProject();
    const currentName = normalizeProjectBuildings(project?.buildings)[id]?.name || id + '棟';
    const name = window.prompt('棟名称を入力してください', currentName);
    if (name === null || String(name).trim() === currentName) return;
    if (!String(name).trim()) {
      setBuildingMessage('棟名称を入力してください。');
      return;
    }
    try {
      const result = await renameBuildingForCurrentProject(id === 'A' ? '' : id, name);
      setBuildingMessage(result.ok ? '棟名称を更新しました。' : '棟名称を端末に保存しました。同期状態を確認してください。');
    } catch (error) {
      setBuildingMessage(error?.message || '棟名称の変更に失敗しました。');
    }
    refreshFromStores();
  });

  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-finish-add-kind]');
    if (!button) return;
    const kind = String(button.dataset.finishAddKind || '');
    if (!isTutorialActionAllowed('finish.drawer.structure.add', { kind })) return;
    const roomCount = roomCountForDrawerButton(button);
    void confirmDrawerStructureAdd(kind, roomCount);
  });

  root.addEventListener('change', (event) => {
    const input = event.target.closest('[data-finish-room-count]');
    if (!input) return;
    input.value = String(normalizeDrawerRoomCount(input.value));
  });
}

/**
 * 操作パネルから構造を追加した直後、該当見出しまで仕上表を移動する。
 */
function scrollToAddedFloor(floorKey) {
  if (!floorKey) return;

  requestAnimationFrame(() => {
    const scrollHost = document.getElementById('finishTableScroll');
    if (!scrollHost) return;

    const target = Array.from(scrollHost.querySelectorAll('.finish-floor-heading[data-floor-key]'))
      .find((element) => element.dataset.floorKey === String(floorKey));
    if (!target) return;

    const hostRect = scrollHost.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = Math.max(0, scrollHost.scrollTop + targetRect.top - hostRect.top);
    scrollHost.scrollTo({ top, behavior: 'smooth' });
  });
}

/** 「戻る／進む」ボタンを配線する。コピー専用の「戻す」とは別の履歴。 */
function bindUndoRedoButtons() {
  document.getElementById('finishUndoBtn')?.addEventListener('click', async () => {
    if (!isTutorialActionAllowed('finish.history.undo')) return;
    const before = getUndoableSnapshot();
    const restored = popUndo(before);
    if (restored) {
      restoreUndoableSnapshot(restored);
      try {
        await persistUndoRedoSnapshotDiff(before, restored, 'finish-history-undo');
      } catch (error) {
        // popUndoで動いた履歴cursorも元へ戻す。
        popRedo(restored);
        window.alert(error?.message || '戻る操作を端末に保存できませんでした。');
      }
      refreshFromStores();
    }
    updateUndoRedoButtons();
  });
  document.getElementById('finishRedoBtn')?.addEventListener('click', async () => {
    if (!isTutorialActionAllowed('finish.history.redo')) return;
    const before = getUndoableSnapshot();
    const restored = popRedo(before);
    if (restored) {
      restoreUndoableSnapshot(restored);
      try {
        await persistUndoRedoSnapshotDiff(before, restored, 'finish-history-redo');
      } catch (error) {
        // popRedoで動いた履歴cursorも元へ戻す。
        popUndo(restored);
        window.alert(error?.message || '進む操作を端末に保存できませんでした。');
      }
      refreshFromStores();
    }
    updateUndoRedoButtons();
  });
}

/**
 * 現在の履歴cursorからUndo/Redo buttonのdisabled状態を更新する。履歴自体の変更は行わない。
 */
function updateUndoRedoButtons() {
  const undoBtn = document.getElementById('finishUndoBtn');
  const redoBtn = document.getElementById('finishRedoBtn');
  if (undoBtn) undoBtn.disabled = !canUndo();
  if (redoBtn) redoBtn.disabled = !canRedo();
}

/**
 * Undo/Redo対象のスナップショットを組み立てる。対象はfinishRecordStore／
 * materialRecordStoreの内容だけ（UI専用状態・階折りたたみ・部屋コピーの
 * 進行状態は対象外。v0.1.4までと同じ方針）。
 */
function getUndoableSnapshot() {
  return {
    finish: finishRecordStore.exportSnapshot(),
    material: materialRecordStore.exportSnapshot()
  };
}

/**
 * getUndoableSnapshot()で取得したスナップショットへ両Storeを復元する。
 * runRecordTransaction()では両Storeの更新通知をbatch()でまとめる。
 * この仕上表自身は従来どおり復元完了後にrefreshFromStores()を1回だけ呼ぶ。
 * replaceAll()も通常通知を使い、外部ViewはStore.subscribe()だけで更新へ追従する。
 * 仕上表自身は従来どおり直後のrefreshFromStores()で1回だけ確定描画する。
 */
function restoreUndoableSnapshot(snapshot) {
  if (!snapshot) return;
  runRecordTransaction(() => {
    finishRecordStore.replaceAll(snapshot.finish);
    materialRecordStore.replaceAll(snapshot.material);
  });
  refreshFromStores();
}

/**
 * Undo/Redo対象の操作を、操作前スナップショットの記録とセットで実行する。
 * mutate自体はrunRecordTransaction()でくるみ、Store通知はbatch()でまとめる。
 * 実行後に仕上表自身はrefreshFromStores()を1回だけ呼ぶ。
 *
 * @param {() => any} mutate 実際にfinishRecordStore／materialRecordStoreを
 *   変更する処理（用途別の業務モジュールを呼ぶ）
 * @returns {any} mutateの戻り値。階追加時は追加した既存floorGroupKeyを表示処理へ渡す。
 */
function withHistory(mutate) {
  const before = getUndoableSnapshot();
  let result;
  runRecordTransaction(() => {
    result = mutate();
  });
  recordHistory(before);
  updateUndoRedoButtons();
  refreshFromStores();
  return result;
}

/**
 * Undo/Redo履歴には積まない（finalizePendingEdit側が別途判定して積む、
 * または階折りたたみのように積む必要がない）Store書き込みのための、
 * withHistory()の対にあたる軽量版。runRecordTransaction()でまとめ、
 * refreshFromStores()を1回だけ呼ぶ。
 *
 * @param {() => void} mutate
 */
function commitAndRefresh(mutate) {
  runRecordTransaction(mutate);
  refreshFromStores();
}

/** セルの未登録名（pending名）を管理する際に使うキー。finish-table-view-model.jsのpendingKeyと同じ形式。 */




/**
 * 部屋コピーボタンのクリックを処理する。
 *
 * @param {string} roomKeyValue
 */
async function handleCopyRoomClick(roomKeyValue) {
  const info = describeRoomCopyClick(getRoomCopyState(), roomKeyValue);

  if (info.type === 'become-source') {
    startRoomCopySource(roomKeyValue);
    return;
  }
  if (info.type === 'cancel-source') {
    cancelRoomCopySource();
    return;
  }
  if (info.type === 'restore') {
    // コピー専用の「戻す」。仕上表全体のUndo/Redo（戻る/進む）とは別物のため、
    // ここではwithHistory()を使わない。
    const backup = getRoomCopyBackup(roomKeyValue);
    if (backup) commitAndRefresh(() => restoreRoomCopy(roomKeyValue, backup));
    clearRoomCopyBackup(roomKeyValue);
    return;
  }
  if (info.type !== 'copy') return;

  if (info.crossFamily) {
    const confirmed = await showFinishConfirm(
      '内部・外部をまたいでコピーします。',
      'コピーする'
    );
    if (!confirmed) return;
  }

  if (info.overwrite) {
    const confirmed = await showFinishConfirm(
      'この部屋にはすでに入力があります。\n現在の内容を上書きします。',
      '上書きする'
    );
    if (!confirmed) return;
  }

  const sourceKey = getRoomCopyState().sourceRoomKey;
  // コピー実行前の状態をバックアップとして記録する（「戻す」用。
  // バックアップの取得元はfinishRecordStoreからsnapshotRoomRecords()で取得）。
  recordRoomCopyBackup(roomKeyValue, snapshotRoomRecords(roomKeyValue));
  withHistory(() => executeRoomCopy(sourceKey, roomKeyValue));
}

/**
 * Controllerへ集約された仕上表共通actionを種類別moduleへ振り分ける。直接業務ロジックを持たず、描画/履歴更新の接着点として使う。
 */
function handleAction(button) {
  switch (button.dataset.action) {
    case 'add-normal-floor':
      withHistory(() => addNormalFloor());
      return true;
    case 'add-basement-floor':
      withHistory(() => addBasementFloor());
      return true;
    case 'add-stairs':
      withHistory(() => addStairs());
      return true;
    case 'add-roof':
      withHistory(() => addRoof());
      return true;
    case 'add-external-room':
      withHistory(() => addExternalRoom());
      return true;
    case 'add-row':
      withHistory(() => addInputRow(button.dataset.roomKey));
      return true;
    case 'add-room': {
      if (button.dataset.floorKey && !button.dataset.floorKey.includes('group')) {
        withHistory(() => addRoomToFloor(button.dataset.floorKey));
      } else if (button.dataset.floorKey === 'external-group') {
        withHistory(() => addExternalRoom());
      } else if (button.dataset.floorKey === 'stairs-group') {
        withHistory(() => addStairs());
      } else if (button.dataset.floorKey === 'roof-group') {
        withHistory(() => addRoof());
      } else {
        return false;
      }
      return true;
    }
    default:
      return false;
  }
}
