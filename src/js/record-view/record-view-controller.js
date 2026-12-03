/**
 * src/js/record-view/record-view-controller.js
 *
 * レコード確認タブのイベント配線を担当する。
 * ・建材 / 仕上表 / 写真 のサブタブ切替
 * ・「再表示」ボタン
 * ・上部の「レコード」タブを開いたときの最新Store再読込
 *
 * 確認画面なので、ここからStoreを書き換える操作は行わない。
 */

import { buildRecordView, RECORD_VIEW_TABS } from './record-view-view-model.js';
import { renderRecordView } from './record-view-renderer.js';

let activeRecordViewTab = RECORD_VIEW_TABS.MATERIAL;
let selectedFinishBuilding = 'A';

/** 現在選択中のサブタブをStoreから読み直して再描画する。 */
export function refreshRecordView() {
  const view = buildRecordView(activeRecordViewTab, { selectedBuilding: selectedFinishBuilding });
  if (view.type === RECORD_VIEW_TABS.FINISH) selectedFinishBuilding = view.selectedBuilding;
  renderRecordView(view);
}

function selectRecordViewTab(tabId) {
  activeRecordViewTab = Object.values(RECORD_VIEW_TABS).includes(tabId)
    ? tabId
    : RECORD_VIEW_TABS.MATERIAL;
  refreshRecordView();
}

/** レコード確認UIのイベントを1回だけ配線する。 */
export function initializeRecordView() {
  document.querySelectorAll('[data-record-view-tab]').forEach((button) => {
    button.addEventListener('click', () => selectRecordViewTab(button.dataset.recordViewTab));
  });

  document.querySelector('.record-view-toolbar')?.addEventListener('change', (event) => {
    const select = event.target.closest?.('[data-record-finish-building]');
    if (!select || activeRecordViewTab !== RECORD_VIEW_TABS.FINISH) return;
    selectedFinishBuilding = select.value || 'A';
    refreshRecordView();
  });

  document.getElementById('recordViewRefreshButton')?.addEventListener('click', refreshRecordView);

  // クリックだけでなく案内操作からのタブ切替でも、最新の案件Recordを表示する。
  window.addEventListener('chousa:tab-change', (event) => {
    if (event.detail?.currentTab === 'records') refreshRecordView();
  });

  // 初期DOMを空のままにしない。レコードタブ自体は非表示なので起動時コストは小さい。
  refreshRecordView();
}
