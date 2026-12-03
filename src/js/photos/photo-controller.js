/**
 * src/js/photos/photo-controller.js
 *
 * 写真タブ全体の状態・描画・初期化を調整するController。
 * - DOMイベントは photo-interactions.js
 * - Record操作/保存は photo-record-actions.js
 * - サムネイル/プレビュー管理は photo-preview-manager.js
 * - Viewer用写真集合は photo-viewer-data.js
 * - 看板編集は photo-board-editor.js 以下の専用module
 * に分離し、このControllerは画面状態と各機能の接続を担当する。
 */

import * as photoRecordStore from '../store/photo-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { PHOTO_TYPES, SHOOTING_TYPES } from '../records/photo-record.js';
import { normalizeRoomId } from '../records/room-id.js';
import { buildVisualPhotoView, buildSamplingPhotoView, buildOrphanPhotoView } from './photo-view-model.js';
import { getMaterialUsageRoomOptions } from '../finish-table/material-usage-derived.js';
import { resolveSamplingBoardPlace } from '../finish-table/room-location.js';
import { renderPhotoShell, renderVisualView, renderSamplingView, renderOrphanPhotoView, renderVisualTargetBlock, renderSamplingPointBlock } from './photo-renderer.js';
import { initializePhotoViewer, closePhotoViewer, openDirectPhotoCompare } from './photo-viewer.js';
import { photosForViewer, compareTargetsForViewer } from './photo-viewer-data.js';
import {
  previewSourceForPhoto,
  setLocalPhotoPreview,
  hydrateThumbnailImages,
  hydrateCurrentPhotoPreviews,
  retryPhotoThumbnail,
  resetPhotoPreviewManager,
  getLocalPreviewCount
} from './photo-preview-manager.js';
import { initializeCameraController } from '../camera/camera-controller.js';
import { initializePhotoBoardEditor, openPhotoBoardEditor } from './photo-board-editor.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import {
  importPickedPhotoFiles,
  registerCapturedPhoto,
  startPhotoEditSequence,
  deletePhotos
} from './photo-record-actions.js';
import { bindPhotoInteractions } from './photo-interactions.js';
import { requestSamplingLocationChange } from './sampling-location-change.js';

const state = {
  mode: 'visual',
  selectedRoomKey: '',
  selectedMaterialId: '',
  openVisualKeys: new Set(),
  openSamplingKeys: new Set(),
  collapsedLocationGroups: new Set(),
  pendingImportContext: null,
  listScrollTop: { visual: 0, sampling: 0, orphan: 0 },
  reviewScrollTop: { visual: 0, sampling: 0, orphan: 0 },
  selectionMode: null,
  selectedPhotoIds: new Set(),
  samplingLocationEditKey: ''
};

let root = null;
let body = null;
let renderedMode = 'visual';
let renderedOrphanPhotos = [];
let photoTabChangeBound = false;

/**
 * 目視/採取それぞれの左ペインscrollTopを保存する。タブ再描画やmode切替後の位置復元用。
 */
function rememberPhotoScroll(mode = renderedMode) {
  if (!body) return;
  const list = body.querySelector('.photo-target-list');
  const review = body.querySelector('.photo-review-panel');
  if (list) state.listScrollTop[mode] = list.scrollTop;
  if (review) state.reviewScrollTop[mode] = review.scrollTop;
}

/**
 * 保存済みscrollTopを現在のPhoto UIへ戻す。Record更新は行わない。
 */
function restorePhotoScroll() {
  if (!body) return;
  const list = body.querySelector('.photo-target-list');
  const review = body.querySelector('.photo-review-panel');
  const listTop = Number(state.listScrollTop[state.mode] || 0);
  const reviewTop = Number(state.reviewScrollTop[state.mode] || 0);
  requestAnimationFrame(() => {
    if (list) list.scrollTop = listTop;
    if (review) review.scrollTop = reviewTop;
  });
}

/**
 * 選択mode中の写真checkbox/件数/操作barを現在選択集合に合わせて更新する。削除や編集操作の前提UI。
 */
function applySelectionUi() {
  if (!root) return;
  const panel = root.querySelector('.photo-panel');
  const mode = state.selectionMode;
  panel?.classList.toggle('photo-selection-mode', Boolean(mode));
  panel?.classList.toggle('photo-selection-edit', mode === 'edit');
  panel?.classList.toggle('photo-selection-delete', mode === 'delete');
  panel?.classList.toggle('photo-selection-compare', mode === 'compare');

  root.querySelectorAll('[data-photo-selection-mode]').forEach((button) => {
    const buttonMode = button.dataset.photoSelectionMode;
    const active = mode === buttonMode;
    const count = state.selectedPhotoIds.size;
    button.classList.toggle('active', active);
    const defaultLabel = buttonMode === 'delete' ? '削除' : (buttonMode === 'compare' ? '比較' : '編集');
    const activeLabel = buttonMode === 'delete' ? '削除する' : (buttonMode === 'compare' ? '比較する' : '編集する');
    button.textContent = active && count ? `${activeLabel}（${count}）` : defaultLabel;
    if (buttonMode === 'compare') {
      button.toggleAttribute('disabled', active && count > 0 && count < 2);
    }
  });

  root.querySelectorAll('.photo-thumb-card[data-photo-id]').forEach((card) => {
    card.classList.toggle('photo-selected', state.selectedPhotoIds.has(card.dataset.photoId || ''));
  });
}

/**
 * 写真複数選択状態を解除し、選択集合と選択UIを初期化する。タブ離脱時にも呼ぶ。
 */
function clearSelectionMode({ renderNow = false } = {}) {
  state.selectionMode = null;
  state.selectedPhotoIds.clear();
  if (renderNow) render();
  else applySelectionUi();
}

/**
 * 現在の写真表示mode・選択対象・Preview状態からDOMを再構築する。描画後にthumbnail hydrateと選択UI復元を行う。
 */
function notifyGuideLayoutChanged() {
  window.dispatchEvent(new CustomEvent('chousa:guide-layout-change'));
}

function render() {
  if (!root) return;
  rememberPhotoScroll(renderedMode);
  if (!body) body = root.querySelector('#photoModeBody');

  root.querySelectorAll('[data-photo-mode]').forEach((button) => {
    button.classList.toggle('active', button.dataset.photoMode === state.mode);
  });

  const actions = root.querySelector('.photo-top-actions');
  if (actions) actions.style.display = state.mode === 'orphan' ? 'none' : '';

  if (state.mode === 'orphan') {
    const orphanView = buildOrphanPhotoView();
    renderedOrphanPhotos = orphanView.items.map(({ photo }) => photo);
    renderOrphanPhotoView(body, orphanView);
    hydrateThumbnailImages(root);
    applySelectionUi();
    renderedMode = state.mode;
    restorePhotoScroll();
    notifyGuideLayoutChanged();
    return;
  }

  if (state.mode === 'sampling') {
    const view = buildSamplingPhotoView(state.selectedMaterialId);
    state.selectedMaterialId = view.activeMaterial?.materialId || '';
    renderSamplingView(body, view, state);
    hydrateThumbnailImages(root);
    applySelectionUi();
    renderedMode = state.mode;
    restorePhotoScroll();
    notifyGuideLayoutChanged();
    return;
  }

  const view = buildVisualPhotoView(state.selectedRoomKey);
  state.selectedRoomKey = view.activeRoom?.roomKey || '';
  renderVisualView(body, view, state);
  hydrateThumbnailImages(root);
  applySelectionUi();
  renderedMode = state.mode;
  restorePhotoScroll();
  notifyGuideLayoutChanged();
}

/**
 * photoRecordStoreからphotoId一致のRecordを取得する薄いhelper。Viewer/編集開始時の存在確認に使う。
 */
function photoById(photoId) {
  return photoRecordStore.get(photoId);
}

/**
 * 現在の目視/採取contextを保存して外部ファイル選択inputを開く。選択後のRecord属性決定に必要。
 */
function openFilePicker(context) {
  const picker = root.querySelector('#photoFilePicker');
  if (!picker || !context) return;
  state.pendingImportContext = {
    ...context,
    projectId: String(getCurrentProject()?.projectId || '')
  };
  picker.value = '';
  picker.click();
}

/**
 * 外部ファイルpickerで選択した画像に付与する目視/採取contextを保持・取得する。pickerを開いてからchange発火まで対象情報を失わないための一時状態。
 */
function externalImportContext() {
  if (state.mode === 'orphan') return null;
  if (state.mode === 'sampling') {
    const view = buildSamplingPhotoView(state.selectedMaterialId);
    const material = view.activeMaterial;
    if (!material) return null;
    return { photoType: PHOTO_TYPES.SAMPLING, materialId: material.materialId };
  }

  const view = buildVisualPhotoView(state.selectedRoomKey);
  if (!view.activeRoom) return null;
  return {
    photoType: PHOTO_TYPES.VISUAL,
    areaCode: view.activeRoom.areaCode,
    buildingId: view.activeRoom.buildingId || '',
    roomPosition: view.activeRoom.roomPosition,
    roomNo: view.activeRoom.roomNo || ''
  };
}

/**
 * 外部ファイルpickerで選んだ画像を現在contextのPhoto Recordとして登録する。Record作成/Blob保存はphoto-record-actionsへ委譲する。
 */
async function addPickedFiles(fileList) {
  const context = state.pendingImportContext;
  state.pendingImportContext = null;
  const stored = await importPickedPhotoFiles(context, fileList);
  if (stored.length && String(getCurrentProject()?.projectId || '') === String(context?.projectId || '')) render();
}

/**
 * 目視写真のUIキーからroomPosition/part等のRecord作成contextを復元する。
 */
function visualContextFromKey(key) {
  const view = buildVisualPhotoView(state.selectedRoomKey);
  const target = view.targets.find((item) => item.key === key);
  if (!target) return null;
  return { photoType: PHOTO_TYPES.VISUAL, buildingId: target.buildingId || '', areaCode: target.areaCode, roomPosition: target.roomPosition, partSlot: target.partSlot, roomNo: view.activeRoom?.roomNo || '', part: target.part };
}

/**
 * 採取写真のUIキーからmaterialId/枝番/撮影区分等のRecord作成contextを復元する。
 */
function samplingContextFromKey(key, shootingType) {
  const view = buildSamplingPhotoView(state.selectedMaterialId);
  const material = view.activeMaterial;
  const point = material?.points.find((item) => item.key === key);
  if (!material || !point) return null;

  return {
    photoType: PHOTO_TYPES.SAMPLING,
    materialId: material.materialId,
    samplingPlace: point.samplingPlace,
    branch: point.branch,
    sampleNo: point.sampleNo,
    part: point.part,
    shootingType
  };
}

/**
 * 採取試料だけ指定された時に次に必要な撮影区分を含むdefault camera contextを組み立てる。
 */
function samplingDefaultContextFromKey(key) {
  const view = buildSamplingPhotoView(state.selectedMaterialId);
  const point = view.activeMaterial?.points.find((item) => item.key === key);
  const nextStage = point?.stages.find((stage) => stage.shootingType !== SHOOTING_TYPES.SECTION && stage.count === 0)?.shootingType || SHOOTING_TYPES.BEFORE;
  return samplingContextFromKey(key, nextStage);
}

/**
 * 写真タブ側contextを内蔵Cameraへ渡す起動optionに変換する。Camera側で独自に案件/建材情報を再計算させないためのadapter。
 */
function buildCameraOptions() {
  const visual = buildVisualPhotoView('');
  const visualRooms = visual.rooms.map((room) => {
    const roomView = buildVisualPhotoView(room.roomKey);
    return {
      roomKey: room.roomKey,
      buildingId: room.buildingId || '',
      areaCode: room.areaCode,
      roomPosition: room.roomPosition,
      roomNo: room.roomNo,
      roomName: room.roomName,
      targets: roomView.targets.map((target) => ({ partSlot: target.partSlot, part: target.part }))
    };
  });

  const sampling = buildSamplingPhotoView('');
  const samplingTargets = sampling.materials.flatMap((material) => {
    const placeOptions = getMaterialUsageRoomOptions(material.inputId, { preferRoomName:false });
    const partOptions = [];
    [material.part, material.samplePart].forEach((value) => {
      String(value || '')
        .split(/[、,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .forEach((item) => {
          if (!partOptions.includes(item)) partOptions.push(item);
        });
    });

    return material.points.map((point) => ({
      materialId: material.materialId,
      materialNo: material.materialNo,
      sampleBaseNo: String(material.sampleNo || ''),
      sampleNo: point.sampleNo,
      samplingPlace: resolveSamplingBoardPlace(point.samplingPlace, point.roomKey).display,
      areaCode: point.areaCode || '',
      roomKey: point.roomKey || '',
      branch: point.branch,
      part: point.part,
      placeOptions,
      partOptions
    }));
  });

  return { visualRooms, samplingTargets };
}

/**
 * Camera撮影直後のlocal Blob URLをPreview Managerへ登録し、OneDrive同期前でも即時表示できるようにする。
 */
async function registerCameraPreview(item, { renderAfter = true } = {}) {
  return registerCapturedPhoto(item, {
    renderAfter,
    refreshBlock: refreshCameraPhotoBlock
  });
}

/**
 * 写真タブで個別対象を選ばずCameraを開く場合の案件共通contextを返す。
 */
function globalCameraContext() {
  if (state.mode === 'orphan') return null;
  if (state.mode === 'sampling') {
    const view = buildSamplingPhotoView(state.selectedMaterialId);
    const material = view.activeMaterial;
    const point = material?.points?.[0];
    if (!material || !point) return null;
    return {
      photoType: PHOTO_TYPES.SAMPLING,
      materialId: material.materialId,
      branch: point.branch,
      samplingBranch: point.branch,
      shootingType: SHOOTING_TYPES.BEFORE
    };
  }
  const view = buildVisualPhotoView(state.selectedRoomKey);
  const target = view.targets?.[0];
  if (!view.activeRoom || !target) return null;
  return { photoType: PHOTO_TYPES.VISUAL, buildingId: view.activeRoom.buildingId || '', areaCode: view.activeRoom.areaCode, roomPosition: view.activeRoom.roomPosition, partSlot: target.partSlot, part: target.part };
}

/**
 * 特定data属性値を持つDOM要素を安全に探すhelper。CSS selector escape差異を避けるため直接比較する。
 */
function findElementByDataValue(selector, datasetKey, value) {
  return [...(root?.querySelectorAll(selector) || [])]
    .find((element) => String(element.dataset?.[datasetKey] || '') === String(value || '')) || null;
}

/**
 * Camera撮影で追加された写真が属する目視/採取blockだけを部分再描画する。全タブ再描画を避けて撮影直後の操作感を維持する。
 */
function refreshCameraPhotoBlock(record) {
  if (!root || !record?.photoId) return false;

  if (record.photoType === PHOTO_TYPES.VISUAL) {
    const view = buildVisualPhotoView(state.selectedRoomKey);
    if (!view.activeRoom
      || view.activeRoom.areaCode !== record.areaCode
      || view.activeRoom.roomPosition !== record.roomPosition
      || String(view.activeRoom.buildingId || '') !== String(record.buildingId || '')) {
      return false;
    }

    const recordPartSlot = Number(record.partSlot || 0);
    const recordPart = String(record.part || '').trim();
    const target = view.targets.find((item) => (
      Number(item.partSlot || 0) === recordPartSlot
      && (recordPartSlot <= 4 || String(item.part || '').trim() === recordPart)
    ));
    if (!target) return false;
    const current = findElementByDataValue('[data-photo-target-key]', 'photoTargetKey', target.key);
    if (!current) return false;
    current.outerHTML = renderVisualTargetBlock(target, state.openVisualKeys);
    const updated = findElementByDataValue('[data-photo-target-key]', 'photoTargetKey', target.key);
    hydrateThumbnailImages(updated);
    return Boolean(updated);
  }

  if (record.photoType === PHOTO_TYPES.SAMPLING) {
    const view = buildSamplingPhotoView(state.selectedMaterialId);
    if (!view.activeMaterial || view.activeMaterial.materialId !== record.materialId) return false;
    const point = view.activeMaterial.points.find((item) => Number(item.branch) === Number(record.samplingBranch));
    if (!point) return false;
    const current = findElementByDataValue('[data-photo-sampling-point-key]', 'photoSamplingPointKey', point.key);
    if (!current) return false;
    current.outerHTML = renderSamplingPointBlock(point, state.openSamplingKeys, state.samplingLocationEditKey);
    const updated = findElementByDataValue('[data-photo-sampling-point-key]', 'photoSamplingPointKey', point.key);
    hydrateThumbnailImages(updated);
    return Boolean(updated);
  }

  return false;
}

/** 写真タブの採取場所表示を同じ行のselectへ切り替える。 */
function startSamplingLocationEdit(key) {
  const value = String(key || '');
  if (!value) return;
  state.samplingLocationEditKey = value;
  render();
}

/** 写真タブで選択した新しい採取場所をHの共通変更処理へ渡す。 */
async function confirmSamplingLocationEdit(key, nextLocation) {
  const view = buildSamplingPhotoView(state.selectedMaterialId);
  const material = view.activeMaterial;
  const point = material?.points.find((item) => item.key === String(key || ''));
  if (!material || !point) {
    state.samplingLocationEditKey = '';
    render();
    return;
  }

  try {
    const result = await requestSamplingLocationChange({
      materialId:material.materialId,
      samplingBranch:point.branch,
      nextLocation:String(nextLocation || ''),
      nextRoomKey: normalizeRoomId(String(nextLocation || ''))
    });
    if (result?.changed || result?.decision === 'unchanged' || result?.decision === 'no-photo') {
      state.samplingLocationEditKey = '';
    }
    render();
  } catch (error) {
    console.error('採取場所の変更に失敗しました', error);
    window.alert(`採取場所の変更に失敗しました。\n${error.message || error}`);
    render();
  }
}

/**
 * 選択写真をPhoto Board Editorへ順番付きで渡す。編集session作成はphoto-record-actions側へ委譲する。
 */
async function startEditSequence(photoIds) {
  const selectedIds = [...(photoIds || [])];
  clearSelectionMode();
  try {
    await startPhotoEditSequence(selectedIds);
  } catch (error) {
    console.error(error);
    window.alert(`看板編集を開始できませんでした。\n${error.message || error}`);
  }
}

/**
 * 現在選択中の写真群を論理削除し、local previewと選択UIを整理する。OneDrive原本は即物理削除しない。
 */
async function deleteSelectedPhotos(photoIds) {
  const ids = [...photoIds].filter((photoId) => {
    const record = photoById(photoId);
    return record && !record.deleted;
  });
  if (!ids.length) return;
  if (!window.confirm(`選択した${ids.length}枚の写真を削除しますか？`)) return;

  await deletePhotos(ids);
  clearSelectionMode({ renderNow: true });
}

/**
 * photoIdの選択ON/OFFを切り替え、複数選択UIを更新する。
 */
function togglePhotoSelection(photoId) {
  if (!photoId || !state.selectionMode) return;
  if (state.selectedPhotoIds.has(photoId)) {
    state.selectedPhotoIds.delete(photoId);
  } else {
    if (state.selectionMode === 'compare' && state.selectedPhotoIds.size >= 4) {
      window.alert('比較できる写真は最大4枚です。');
      return;
    }
    state.selectedPhotoIds.add(photoId);
  }
  applySelectionUi();
}

function compareSelectedPhotos(photoIds) {
  const photos = [...photoIds]
    .map((photoId) => photoById(photoId))
    .filter((photo) => photo && !photo.deleted)
    .slice(0, 4);
  if (photos.length < 2) {
    window.alert('比較する写真を2枚以上選択してください。');
    return false;
  }
  clearSelectionMode();
  return openDirectPhotoCompare(photos);
}

export function capturePhotoUiState() {
  rememberPhotoScroll(renderedMode);
  return {
    mode: state.mode,
    selectedRoomKey: state.selectedRoomKey,
    selectedMaterialId: state.selectedMaterialId,
    openVisualKeys: [...state.openVisualKeys],
    openSamplingKeys: [...state.openSamplingKeys],
    collapsedLocationGroups: [...state.collapsedLocationGroups],
    listScrollTop: { ...state.listScrollTop },
    reviewScrollTop: { ...state.reviewScrollTop },
    selectionMode: state.selectionMode,
    selectedPhotoIds: [...state.selectedPhotoIds],
    samplingLocationEditKey: state.samplingLocationEditKey
  };
}

export function restorePhotoUiState(snapshot, { renderNow = true } = {}) {
  if (!snapshot) return;
  state.mode = ['visual', 'sampling', 'orphan'].includes(snapshot.mode) ? snapshot.mode : 'visual';
  state.selectedRoomKey = String(snapshot.selectedRoomKey || '');
  state.selectedMaterialId = String(snapshot.selectedMaterialId || '');
  state.openVisualKeys = new Set(snapshot.openVisualKeys || []);
  state.openSamplingKeys = new Set(snapshot.openSamplingKeys || []);
  state.collapsedLocationGroups = new Set(snapshot.collapsedLocationGroups || []);
  state.listScrollTop = {
    visual:Number(snapshot.listScrollTop?.visual || 0),
    sampling:Number(snapshot.listScrollTop?.sampling || 0),
    orphan:Number(snapshot.listScrollTop?.orphan || 0)
  };
  state.reviewScrollTop = {
    visual:Number(snapshot.reviewScrollTop?.visual || 0),
    sampling:Number(snapshot.reviewScrollTop?.sampling || 0),
    orphan:Number(snapshot.reviewScrollTop?.orphan || 0)
  };
  state.selectionMode = snapshot.selectionMode || null;
  state.selectedPhotoIds = new Set(snapshot.selectedPhotoIds || []);
  state.samplingLocationEditKey = String(snapshot.samplingLocationEditKey || '');
  state.pendingImportContext = null;
  renderedMode = state.mode;
  if (renderNow) render();
}

export function resetPhotoUiStateForTutorial({ renderNow = true } = {}) {
  state.mode = 'visual';
  renderedOrphanPhotos = [];
  state.selectedRoomKey = '';
  state.selectedMaterialId = '';
  state.openVisualKeys = new Set();
  state.openSamplingKeys = new Set();
  state.collapsedLocationGroups = new Set();
  state.pendingImportContext = null;
  state.listScrollTop = { visual:0, sampling:0, orphan:0 };
  state.reviewScrollTop = { visual:0, sampling:0, orphan:0 };
  state.selectionMode = null;
  state.selectedPhotoIds = new Set();
  state.samplingLocationEditKey = '';
  renderedMode = 'visual';
  if (renderNow) render();
}

/** 案件切替時だけ呼ぶ。写真UI状態と案件依存プレビューを次案件へ持ち越さない。 */
export function resetPhotoUiStateForProject() {
  resetPhotoPreviewManager();

  state.mode = 'visual';
  renderedOrphanPhotos = [];
  state.selectedRoomKey = '';
  state.selectedMaterialId = '';
  state.openVisualKeys = new Set();
  state.openSamplingKeys = new Set();
  state.collapsedLocationGroups = new Set();
  state.pendingImportContext = null;
  state.listScrollTop = { visual: 0, sampling: 0, orphan: 0 };
  state.reviewScrollTop = { visual: 0, sampling: 0, orphan: 0 };
  state.selectionMode = null;
  state.selectedPhotoIds = new Set();
  state.samplingLocationEditKey = '';
  renderedMode = 'visual';

  const visual = buildVisualPhotoView('');
  state.selectedRoomKey = visual.activeRoom?.roomKey || '';
  if (state.selectedRoomKey) buildVisualPhotoView(state.selectedRoomKey);
  const sampling = buildSamplingPhotoView('');
  state.selectedMaterialId = sampling.activeMaterial?.materialId || '';
}

/**
 * photo/material/finish StoreからPhoto ViewModelを再生成して写真タブを再描画する。目視/採取の選択位置と左ペインscrollを保持する。
 */
export function refreshPhotoTab() {
  syncDiagnosticLog('PHOTO_REFRESH_TAB', {
    mode: state.mode,
    selectedRoomKey: state.selectedRoomKey,
    selectedMaterialId: state.selectedMaterialId,
    localPreviewCount: getLocalPreviewCount()
  });
  render();
  void hydrateCurrentPhotoPreviews(root).then(() => hydrateThumbnailImages(root));
}

function bindPhotoTabRefresh() {
  if (photoTabChangeBound) return;
  photoTabChangeBound = true;

  window.addEventListener('chousa:tab-change', (event) => {
    if (String(event.detail?.currentTab || '') !== 'photos') return;
    requestAnimationFrame(refreshPhotoTab);
  });
}

/**
 * 写真タブの初期化入口。Interactions・Preview Manager・Viewer・Board Editor・Camera連携を接続し、Store購読と初回描画を設定する。
 */
export function initializePhotoTab() {
  root = document.getElementById('photos');
  if (!root) return;

  renderPhotoShell(root, state.mode);
  body = root.querySelector('#photoModeBody');
  bindPhotoInteractions({
    root,
    state,
    render,
    selectBuilding: (buildingId) => {
      const room = buildVisualPhotoView('').rooms.find((item) => (item.buildingId || '') === buildingId);
      if (!room) return;
      state.selectedRoomKey = room.roomKey;
      state.openVisualKeys.clear();
      state.collapsedLocationGroups.clear();
      render();
    },
    applySelectionUi,
    clearSelectionMode,
    togglePhotoSelection,
    deleteSelectedPhotos,
    startEditSequence,
    compareSelectedPhotos,
    startSamplingLocationEdit,
    confirmSamplingLocationEdit,
    visualContextFromKey,
    samplingContextFromKey,
    samplingDefaultContextFromKey,
    globalCameraContext,
    externalImportContext,
    openFilePicker,
    addPickedFiles,
    retryPhotoThumbnail,
    viewerContext: () => state.mode === 'orphan'
      ? { photos: renderedOrphanPhotos, readOnly: true }
      : {}
  });

  initializePhotoViewer({
    getPhotosForPhoto: photosForViewer,
    getPhotoSource: previewSourceForPhoto,
    getCompareTargets: compareTargetsForViewer,
    onEditPhoto: async (photoId) => {
      try {
        const opened = await openPhotoBoardEditor(photoId);
        if (opened) closePhotoViewer();
      } catch (error) {
        console.error('写真編集画面を開けませんでした。', error);
        window.alert(`看板編集を開始できませんでした。\n${error.message || error}`);
      }
    }
  });

  initializeCameraController({
    getOptions: buildCameraOptions,
    onPhotoSaved: registerCameraPreview
  });

  initializePhotoBoardEditor({
    getOptions: buildCameraOptions,
    onSaved: async ({ items = [] } = {}) => {
      items.forEach(({ record, completedBlob }) => {
        if (record?.photoId && completedBlob instanceof Blob) {
          setLocalPhotoPreview(record.photoId, completedBlob);
        }
      });
      render();
    }
  });

  bindPhotoTabRefresh();
  render();
  void hydrateCurrentPhotoPreviews(root).then(() => hydrateThumbnailImages(root));
  window.addEventListener('online', () => {
    void hydrateCurrentPhotoPreviews(root).then(() => hydrateThumbnailImages(root));
  });
  window.addEventListener('chousa:material-room-display-change', refreshPhotoTab);
}