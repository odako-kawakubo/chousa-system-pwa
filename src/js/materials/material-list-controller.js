/**
 * src/js/materials/material-list-controller.js
 *
 * 建材リスト全体の画面状態・選択・編集UI進行・再描画を調整するController。
 * - データ正本は materialRecordStore。
 * - DOM / Apple Pencilイベントは material-list-interactions.js。
 * - 建材の編集ルールは material-list-edit-actions.js。
 * - 単一Record保存は material-list-persistence.js。
 * - 表示データはViewModel、DOM生成はRendererへ分離する。
 * - 案件ごとのスクロール位置を保持し、行選択だけでは一覧全体を再描画しない。
 */

import { normalizeSampleParts } from '../records/material-record.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { getMaterialUsageRoomOptions } from '../finish-table/material-usage-derived.js';
import { getMaterialRoomNameMode, setMaterialRoomNameMode, toggleMaterialRoomNameMode } from './material-room-display-state.js';
import { getCurrentProject } from '../projects/project-store.js';
import { projectBuildingIds, normalizeProjectBuildings } from '../projects/project-buildings.js';
import { refreshFinishTableFromStores } from '../finish-table/finish-table-controller.js';
import { refreshRecordView } from '../record-view/record-view-controller.js';
import { buildMaterialListRows } from './material-list-view-model.js';
import { renderMaterialList, renderMaterialListRow } from './material-list-renderer.js';
import {
  updateMaterialControlValue,
  updateMaterialSampleParts,
  updateMaterialNameValue,
  updateMaterialNoteValue,
  updateMaterialAnalysisTextValue,
  applyMaterialSamplingAutofill
} from './material-list-edit-actions.js';
import { bindMaterialListInteractions } from './material-list-interactions.js';
import { isTutorialActionAllowed } from '../guide/tutorial-state.js';
import { notifyTutorialAction } from '../guide/tutorial-action.js';
import { requestSamplingLocationChange } from '../photos/sampling-location-change.js';
import { refreshPhotoTab } from '../photos/photo-controller.js';
import { normalizeActiveMaterialNumbers } from './material-list-persistence.js';
import { getExcelMaterialWarnings, getExcelMaterialIssues } from '../excel/excel-transfer-data.js';

let rootElement = null;
let selectedMaterialId = null;
let materialListTabScrollBound = false;
let renderedProjectId = '';
const scrollStateByProject = new Map();

// 建材リスト専用の表示状態。仕上表／簡易リストとは独立して切り替える。
let materialListColorMode = false;
// 部屋表示状態は共有stateへ集約し、出力・採取写真と共通利用する。
// 調査中は横幅を圧迫しないよう、分析結果／分析備考は初期非表示。
let materialListAnalysisColumnsOpen = false;
// Excel転記から修正へ移動した場合だけ有効にする、案件ごとの一時表示状態。
let excelWarningProjectId = '';
let excelWarningOverride = null;


/**
 * 現在案件の建材リストscroll位置をUI stateへ保存する。全体再描画前やタブ離脱時に呼ぶ。
 */
function captureMaterialListScroll() {
  if (!rootElement || !renderedProjectId) return;
  const wrap = rootElement.querySelector('.material-list-table-wrap');
  if (!wrap) return;
  scrollStateByProject.set(renderedProjectId, {
    top: Number(wrap.scrollTop || 0),
    left: Number(wrap.scrollLeft || 0)
  });
}

/**
 * 現在案件に保存されているscroll位置を一覧へ戻す。案件ごとに独立して保持する。
 */
function restoreMaterialListScroll(projectId) {
  if (!rootElement) return;
  const wrap = rootElement.querySelector('.material-list-table-wrap');
  if (!wrap) return;
  const saved = scrollStateByProject.get(String(projectId || '')) || { top: 0, left: 0 };
  wrap.scrollTop = Number(saved.top || 0);
  wrap.scrollLeft = Number(saved.left || 0);
}

/**
 * 建材リストタブの離脱/復帰イベントへscroll保存・復元処理を接続する。
 */
function bindMaterialListTabScrollState() {
  if (materialListTabScrollBound) return;
  materialListTabScrollBound = true;

  window.addEventListener('chousa:tab-change', (event) => {
    const previousTab = String(event.detail?.previousTab || '');
    const currentTab = String(event.detail?.currentTab || '');

    if (previousTab === 'materials') captureMaterialListScroll();
    if (currentTab === 'materials') {
      requestAnimationFrame(() => {
        refreshMaterialList();
      });
    }
  });
}

/**
 * 建材リストタブの初期化入口。DOMイベント・Store購読・スクロール保持を設定し、初回一覧を描画する。
 */
export function initializeMaterialList() {
  rootElement = document.getElementById('materials');
  if (!rootElement) return;

  bindMaterialListInteractions({
    root: rootElement,
    getRoot: () => rootElement,
    activateTarget: handleMaterialActivation,
    activateTextDisplay,
    commitTextEditor,
    updateSampleParts: updateSamplePartsFromChecklist,
    updateControl: updateMaterialControl,
    allowInteraction: materialInteractionAllowed
  });
  bindMaterialListTabScrollState();
  refreshMaterialList();
}

/**
 * material Storeから最新ViewModelを作り一覧を再描画する。選択材・スクロール位置・カラー表示等のUI状態を維持する。
 */

/**
 * 使用箇所だけを棟単位で表示する。建材・採取候補・保存値は案件共通のまま。
 * A棟は互換性のため buildingId が空欄になる。
 */
function buildUsageLocationLines(roomOptions, project, fallback = '') {
  const buildingIds = projectBuildingIds(project);
  if (buildingIds.length <= 1) {
    const text = roomOptions.map((item) => item.display).filter(Boolean).join('、') || fallback;
    return text ? [text] : [];
  }
  const buildings = normalizeProjectBuildings(project?.buildings);
  const byBuilding = new Map(buildingIds.map((id) => [id, []]));
  roomOptions.forEach((item) => {
    const id = item.buildingId === 'A' ? '' : String(item.buildingId || '');
    const label = String(item.display || '').trim();
    const rooms = byBuilding.get(id);
    if (rooms && label && !rooms.includes(label)) rooms.push(label);
  });
  const lines = buildingIds
    .filter((id) => (byBuilding.get(id) || []).length > 0)
    .map((id) => {
      const name = id ? (buildings[id]?.name || id + '棟') : (buildings.A?.name || 'A棟');
      return name + '：' + byBuilding.get(id).join('、');
    });
  // 部屋情報を復元できない旧レコードは、誤った棟名を推測して付けない。
  return lines.length ? lines : (fallback ? [fallback] : []);
}

function buildMaterialListDisplayRows(roomNameMode = getMaterialRoomNameMode()) {
  const project = getCurrentProject();
  return buildMaterialListRows(materialRecordStore.getAll()).map((row) => {
    const roomOptions = getMaterialUsageRoomOptions(row.inputId, { preferRoomName: roomNameMode });
    const usageLocationLines = buildUsageLocationLines(roomOptions, project, row.usageLocation);
    return {
      ...row,
      usageLocationLines,
      usageLocationDisplay: usageLocationLines.join('、'),
      sampleLocationOptions: roomOptions.map((option) => ({
        ...option,
        // 複数棟のみ短い棟IDを選択ラベルへ付ける。保存キー・看板表示値は変えない。
        display: projectBuildingIds(project).length > 1
          ? `${option.buildingId || 'A'}：${option.selectDisplay}`
          : option.selectDisplay
      }))
    };
  });
}

/**
 * 編集された建材1件だけDOM差し替えする。
 * 一覧全体のinnerHTML再生成を避け、select操作時のちらつきとフォーカス再生成を抑える。
 */
function currentExcelWarningMap() {
  const projectId = String(getCurrentProject()?.projectId || '');
  return excelWarningProjectId && excelWarningProjectId === projectId
    ? (excelWarningOverride || getExcelMaterialWarnings(materialRecordStore.getAll())) : new Map();
}

function refreshMaterialRow(materialId) {
  if (!rootElement) return false;
  const roomNameMode = getMaterialRoomNameMode();
  const row = buildMaterialListDisplayRows(roomNameMode)
    .find((item) => String(item.materialId) === String(materialId));
  if (!row) return false;

  const currentRow = [...rootElement.querySelectorAll('[data-material-row]')]
    .find((node) => String(node.dataset.materialId || '') === String(materialId));
  if (!currentRow) return false;

  currentRow.outerHTML = renderMaterialListRow(row, selectedMaterialId, {
    colorMode: materialListColorMode,
    analysisColumnsOpen: materialListAnalysisColumnsOpen,
    warningFields: currentExcelWarningMap().get(String(materialId)) || []
  });
  return true;
}

/**
 * 案件を開く時だけ行う建材Record整備。
 * 旧データのmaterialNo正規化と既存Recordの採取設定自動補完をここで1回行い、
 * 通常のrefreshMaterialList()には書き込み処理を持ち込まない。
 */
export async function prepareMaterialListProjectData() {
  await normalizeActiveMaterialNumbers();
  await applyMaterialSamplingAutofill();
}

export function refreshMaterialList() {
  if (!rootElement) rootElement = document.getElementById('materials');
  if (!rootElement) return;

  captureMaterialListScroll();

  // refreshは読み取り＋描画だけに限定する。Record補正や保存は編集操作側で完結させる。
  const roomNameMode = getMaterialRoomNameMode();
  const rows = buildMaterialListDisplayRows(roomNameMode);
  if (selectedMaterialId && !rows.some((row) => row.materialId === selectedMaterialId)) {
    selectedMaterialId = null;
  }

  const projectId = String(getCurrentProject()?.projectId || '');
  renderMaterialList(rootElement, rows, selectedMaterialId, {
    colorMode: materialListColorMode,
    roomNameMode,
    analysisColumnsOpen: materialListAnalysisColumnsOpen,
    warningMap: currentExcelWarningMap()
  });
  renderedProjectId = projectId;
  restoreMaterialListScroll(projectId);
  window.dispatchEvent(new CustomEvent('chousa:guide-layout-change'));
}

function materialInteractionRule(target) {
  const node = target?.closest
    ? target.closest(
      '[data-material-multi-part], [data-material-control], [data-material-text-display], [data-material-text-input], [data-material-multi-select], [data-action], [data-material-row]'
    )
    : null;
  if (!node) return null;

  const multiPart = target.closest('[data-material-multi-part]');
  if (multiPart) {
    return {
      actionId: 'material.sample-part.change',
      context: { materialId: String(multiPart.dataset.materialId || '') }
    };
  }

  const control = target.closest('[data-material-control]');
  if (control) {
    return {
      actionId: 'material.control.change',
      context: {
        materialId: String(control.dataset.materialId || ''),
        field: String(control.dataset.field || '')
      }
    };
  }

  const text = target.closest('[data-material-text-display], [data-material-text-input]');
  if (text) {
    return {
      actionId: 'material.text.edit',
      context: {
        materialId: String(text.dataset.materialId || ''),
        kind: String(text.dataset.editorKind || '')
      }
    };
  }

  const multiSelect = target.closest('[data-material-multi-select]');
  if (multiSelect) {
    const row = multiSelect.closest('[data-material-row]');
    return {
      actionId: 'material.sample-part.open',
      context: { materialId: String(row?.dataset.materialId || '') }
    };
  }

  const action = target.closest('[data-action]');
  if (action) {
    return {
      actionId: `material.action.${String(action.dataset.action || 'unknown')}`,
      context: {}
    };
  }

  const row = target.closest('[data-material-row]');
  if (row) {
    return {
      actionId: 'material.row.select',
      context: { materialId: String(row.dataset.materialId || '') }
    };
  }

  return null;
}

function materialInteractionAllowed(_phase, target) {
  const rule = materialInteractionRule(target);
  if (!rule) return true;
  return isTutorialActionAllowed(rule.actionId, rule.context);
}

/**
 * 行/セルの操作対象を判定し、テキスト編集・select操作・行選択へ振り分ける。業務ルール自体はedit-actionsへ委譲する。
 */
function handleMaterialActivation(target, options = {}) {
  const closeMultiSelect = target.closest('[data-action="close-material-multi-select"]');
  if (closeMultiSelect) {
    closeMultiSelect.closest('[data-material-multi-select]')?.removeAttribute('open');
    return;
  }

  const colorButton = target.closest('[data-action="toggle-material-color"]');
  if (colorButton) {
    materialListColorMode = !materialListColorMode;
    refreshMaterialList();
    return;
  }

  const roomNameButton = target.closest('[data-action="toggle-material-room-name"]');
  if (roomNameButton) {
    toggleMaterialRoomNameMode();
    refreshMaterialList();
    return;
  }

  const analysisColumnsButton = target.closest('[data-action="toggle-material-analysis-columns"]');
  if (analysisColumnsButton) {
    materialListAnalysisColumnsOpen = !materialListAnalysisColumnsOpen;
    refreshMaterialList();
    notifyTutorialAction('material.action.toggle-material-analysis-columns', {});
    return;
  }

  const row = target.closest('[data-material-row]');
  if (row) setSelectedMaterial(row.dataset.materialId);

  const textDisplay = target.closest('[data-material-text-display]');
  if (textDisplay) {
    activateTextDisplay(textDisplay);
    return;
  }

  if (options.fromPen) {
    const control = target.closest('[data-material-control]');
    if (control && !control.disabled) activateNativeControl(control);
  }
}

/**
 * 選択中materialIdを更新し、一覧・簡易リスト等の選択強調へ反映する。
 */
function setSelectedMaterial(materialId) {
  selectedMaterialId = materialId || null;
  applySelectedRowState();
}

/**
 * selectedMaterialIdに一致する行/関連表示へ選択強調classを適用する。Record更新はしない。
 */
function applySelectedRowState() {
  if (!rootElement) return;
  rootElement.querySelectorAll('[data-material-row]').forEach((row) => {
    row.classList.toggle('selected-material-row', row.dataset.materialId === selectedMaterialId);
  });

  const label = rootElement.querySelector('[data-material-selected-label]');
  if (!label) return;
  const record = selectedMaterialId ? materialRecordStore.get(selectedMaterialId) : null;
  label.textContent = record ? `選択中：【${record.inputId}】${record.name}` : '選択なし';
}

/**
 * 通常span表示のセルをinput/textarea編集状態へ切り替える。値保存はcommitTextEditor側で行う。
 */
function activateTextDisplay(display) {
  const materialId = display.dataset.materialId;
  const kind = display.dataset.editorKind;
  if (!materialId || !kind) return;
  setSelectedMaterial(materialId);

  const record = materialRecordStore.get(materialId);
  if (!record) return;
  const value = kind === 'note'
    ? String(record.note || '')
    : kind === 'analysisResult'
      ? String(record.analysisResult || '')
      : kind === 'remarks'
        ? String(record.remarks || '')
        : String(record.name || '');

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'material-cell-input';
  input.value = value;
  input.dataset.materialTextInput = '1';
  input.dataset.materialId = materialId;
  input.dataset.editorKind = kind;
  input.setAttribute('aria-label', display.getAttribute('aria-label') || kind);

  display.replaceWith(input);
  input.focus();
}

/**
 * 編集UIの値を種類別の更新関数へ渡し、保存後に表示状態へ戻す。建材名/備考/分析欄で更新規則が異なる。
 */
async function commitTextEditor(input) {
  if (!materialInteractionAllowed('text', input)) {
    refreshMaterialList();
    return;
  }
  const materialId = input.dataset.materialId;
  const kind = input.dataset.editorKind;
  if (kind === 'name') await updateMaterialName(materialId, input.value);
  else if (kind === 'note') await updateMaterialNote(materialId, input.value);
  else if (kind === 'analysisResult') await updateMaterialAnalysisText(materialId, 'analysisResult', input.value);
  else if (kind === 'remarks') await updateMaterialAnalysisText(materialId, 'remarks', input.value);
  else refreshMaterialList();
}

/**
 * select/date/checkbox等のネイティブcontrolを操作可能状態にする。Record更新はchangeイベント側で行う。
 */
function activateNativeControl(control) {
  control.focus({ preventScroll: true });

  if (control instanceof HTMLInputElement && control.type === 'checkbox') {
    control.click();
    return;
  }

  if (typeof control.showPicker === 'function') {
    try {
      control.showPicker();
      return;
    } catch (_) {
      // Safari等でshowPickerが拒否された場合は通常clickへフォールバック。
    }
  }
  control.click();
}

/**
 * Q-01: 建材通常編集の端末保存失敗をUIへ伝え、実際のStore値で行を復元する。
 * 圏外でも未送信キューへの永続保存が成功すれば編集を続行する。
 */
async function runMaterialListEdit(edit, materialId) {
  try {
    return await edit();
  } catch (error) {
    console.error('建材リストの端末保存に失敗しました', error);
    window.alert(error?.message || '建材の変更を保存できませんでした。');
    if (!refreshMaterialRow(materialId)) refreshMaterialList();
    refreshRecordView();
    return null;
  }
}

/**
 * level・分析要否・採取数・採取場所・採取日等のcontrol値をedit-actionsへ渡し、必要な画面を再描画する。
 */
async function updateMaterialControl(control) {
  if (!materialInteractionAllowed('change', control)) {
    refreshMaterialList();
    return;
  }

  const materialId = String(control.dataset.materialId || '');
  const field = String(control.dataset.field || '');
  const locationMatch = /^sampleLocation([1-3])$/.exec(field);

  if (locationMatch) {
    try {
      const result = await requestSamplingLocationChange({
        materialId,
        samplingBranch:Number(locationMatch[1]),
        nextLocation:String(control.selectedOptions?.[0]?.dataset?.locationLabel || ''),
        nextRoomKey:String(control.value || '')
      });

      // 採取場所は対象行だけ正本から描き直し、一覧全体の再生成を避ける。
      if (!refreshMaterialRow(materialId)) refreshMaterialList();
      refreshRecordView();
      refreshPhotoTab();

      if (result?.changed) {
        notifyTutorialAction('material.control.change', { materialId, field });
      }
    } catch (error) {
      console.error('建材リストの採取場所変更に失敗しました', error);
      window.alert(`採取場所の変更に失敗しました。\n${error.message || error}`);
      if (!refreshMaterialRow(materialId)) refreshMaterialList();
    }
    return;
  }

  const result = await runMaterialListEdit(() => updateMaterialControlValue(control), materialId);
  if (!result?.changed) return;

  // 分析要否はツールバー集計も変わるため全体更新。それ以外は行だけ差し替える。
  if (field === 'analysisRequired') refreshMaterialList();
  else if (!refreshMaterialRow(materialId)) refreshMaterialList();

  refreshRecordView();
  notifyTutorialAction('material.control.change', { materialId, field });
}

/**
 * 採取部位の複数checkboxを配列へ集約してedit-actionsへ渡す。保存後はsummary表示とRecord Viewを更新する。
 */
async function updateSamplePartsFromChecklist(materialId) {
  if (!rootElement) return;

  const inputs = [...rootElement.querySelectorAll('[data-material-multi-part]')]
    .filter((input) => input.dataset.materialId === materialId);
  if (inputs[0] && !materialInteractionAllowed('change', inputs[0])) {
    refreshMaterialList();
    return;
  }

  const selected = inputs
    .filter((input) => input.checked)
    .map((input) => String(input.value || '').trim())
    .filter(Boolean);

  const result = await runMaterialListEdit(() => updateMaterialSampleParts(materialId, selected), materialId);
  if (!result?.changed) return;

  const details = inputs[0]?.closest('[data-material-multi-select]');
  const summary = details?.querySelector('.material-multi-select-summary');
  if (summary) {
    const label = result.selected.length ? result.selected.join('、') : '選択';
    summary.textContent = label;
    summary.title = label;
  }
  // 採取部位チェックボックスは行再描画をしないため、警告表示だけ更新する。
  const issueFields = getExcelMaterialIssues(materialRecordStore.get(materialId));
  details?.closest('.col-sample-part')?.classList.toggle(
    'excel-transfer-missing-cell',
    Boolean(excelWarningProjectId && excelWarningProjectId === String(getCurrentProject()?.projectId || '') && issueFields.includes('samplePart'))
  );
  refreshRecordView();
}

/**
 * 建材名称変更をedit-actionsへ委譲し、重複/未入力エラーをUI表示する。成功時は仕上表等の関連画面も更新する。
 */
async function updateMaterialName(materialId, rawValue) {
  const result = await runMaterialListEdit(() => updateMaterialNameValue(materialId, rawValue), materialId);
  if (!result) return;
  if (result.error) window.alert(result.error);
  if (result.refreshConnected) {
    refreshConnectedViews();
    return;
  }
  if (result.refreshList) refreshMaterialList();
}

/**
 * 調査備考の更新をedit-actionsへ委譲し、変更があれば関連画面を再描画する。
 */
async function updateMaterialNote(materialId, rawValue) {
  const result = await runMaterialListEdit(() => updateMaterialNoteValue(materialId, rawValue), materialId);
  if (!result) return;
  if (result.refreshConnected) {
    refreshConnectedViews();
    return;
  }
  if (result.refreshList) refreshMaterialList();
}

/**
 * 分析結果/分析備考の文字列更新をedit-actionsへ渡す。保存後は一覧とRecord Viewを同期表示する。
 */
async function updateMaterialAnalysisText(materialId, field, rawValue) {
  const result = await runMaterialListEdit(() => updateMaterialAnalysisTextValue(materialId, field, rawValue), materialId);
  if (!result) return;
  if (result.refreshList) refreshMaterialList();
  if (result.refreshRecordView) refreshRecordView();
}

/**
 * 建材変更が仕上表・簡易リスト・Record View等へ影響する場合に関連画面をまとめて再描画する。
 */
function refreshConnectedViews() {
  refreshMaterialList();
  refreshFinishTableFromStores();
  refreshRecordView();
}

export function captureMaterialListUiState() {
  captureMaterialListScroll();
  const projectId = String(getCurrentProject()?.projectId || '');
  const scroll = scrollStateByProject.get(projectId) || { top:0, left:0 };
  return {
    selectedMaterialId,
    colorMode: materialListColorMode,
    roomNameMode: getMaterialRoomNameMode(),
    analysisColumnsOpen: materialListAnalysisColumnsOpen,
    scroll: {
      top:Number(scroll.top || 0),
      left:Number(scroll.left || 0)
    }
  };
}

export function restoreMaterialListUiState(snapshot, { renderNow = true } = {}) {
  if (!snapshot) return;
  selectedMaterialId = snapshot.selectedMaterialId || null;
  materialListColorMode = Boolean(snapshot.colorMode);
  setMaterialRoomNameMode(Boolean(snapshot.roomNameMode));
  materialListAnalysisColumnsOpen = Boolean(snapshot.analysisColumnsOpen);

  const projectId = String(getCurrentProject()?.projectId || '');
  scrollStateByProject.set(projectId, {
    top:Number(snapshot.scroll?.top || 0),
    left:Number(snapshot.scroll?.left || 0)
  });

  if (renderNow) refreshMaterialList();
}

export function resetMaterialListUiStateForTutorial({ renderNow = true } = {}) {
  selectedMaterialId = null;
  materialListColorMode = false;
  setMaterialRoomNameMode(false, { persist: false });
  materialListAnalysisColumnsOpen = false;

  const projectId = String(getCurrentProject()?.projectId || '');
  scrollStateByProject.set(projectId, { top:0, left:0 });

  if (renderNow) refreshMaterialList();
}

/**
 * 現在選択中のmaterialIdを外部module向けに返す。
 */
export function getSelectedMaterialId() {
  return selectedMaterialId;
}

/**
 * 外部画面からmaterialIdを指定して建材リスト選択状態へ反映し、必要なら該当行を表示範囲へ移動する。
 */
export function selectMaterialInList(materialId) {
  selectedMaterialId = materialId || null;
  applySelectedRowState();
}

/** Excel転記から建材リストへの修正移動時だけ、記入漏れを一時表示する。 */
export function activateExcelTransferWarnings(projectId, warnings = null) {
  excelWarningProjectId = String(projectId || '');
  excelWarningOverride = warnings instanceof Map ? warnings : null;
  refreshMaterialList();
}

/** 既存の選択・スクロール領域を用いて、最初の未入力セルへ一度だけ移動する。 */
export function focusExcelTransferMissing(materialId, field) {
  if (!rootElement) return;
  selectMaterialInList(materialId);
  const row = [...rootElement.querySelectorAll('[data-material-row]')]
    .find((node) => String(node.dataset.materialId) === String(materialId));
  if (!row) return;
  const target = field === 'name'
    ? row.querySelector('.col-name')
    : field === 'analysisResult'
      ? row.querySelector('.col-analysis-result')
    : field === 'analysisRequired'
      ? row.querySelector('.col-analysis')
    : field === 'level'
      ? row.querySelector('.col-level')
    : field === 'samplePart'
      ? row.querySelector('.col-sample-part')
      : row.querySelector(`[data-field="${field}"]`)?.closest('td');
  (target || row).scrollIntoView({ block:'center', inline:'nearest', behavior:'auto' });
}
