/**
 * ヘッダーのFirestore通信表示と、手動オフライン切替確認を同期状態Storeへ接続する。
 * 実際の手動オフライン切替処理はproject-controller.jsの既存経路へ委譲する。
 *
 * v0.1.6.3C:
 *   未送信が残っている場合は「まとめて同期」を表示し、50件単位で明示同期する。
 *   バッチ失敗時は自動継続せず、再送するか閉じるかをユーザーへ返す。
 */
import { getSyncStatus, subscribeSyncStatus } from '../sync/sync-status.js';
import { getCurrentProject, getLocalSnapshotWriteError, subscribe as subscribeProjects } from '../projects/project-store.js';
import { measureDeviceStorage, measureLocalStorage } from '../projects/device-storage-usage.js';
import { compareSnapshotMirror } from '../projects/snapshot-mirror-comparison.js';
import { measureSnapshotDeltaExperiment } from '../projects/snapshot-delta-benchmark.js';
import { runAStageDeviceTest, verifyAStageDeviceTest } from '../projects/record-persistence-device-check.js';
import { compareParallelRecordStorage, getParallelRecordMirrorStatus } from '../projects/record-persistence-parallel.js';
import { runBDeltaDeviceTest } from '../projects/parallel-delta-device-check.js';
import { assessSnapshotTransition } from '../projects/project-snapshot-transition.js';
import { createDefaultProjectStorageTransitionGate } from '../projects/project-storage-transition-gate.js';
import { listCleanupCandidates, inspectCleanupCandidate, cleanLocalProject } from '../projects/project-storage-cleanup.js';
import {
  retryUnsentForProject,
  PROJECT_BULK_SYNC_BATCH_SIZE
} from '../sync/project-record-persistence.js';
import { openModal, closeModal } from './modal.js';

const OFFLINE_MODAL_ID = 'manualOfflineModal';
const BULK_RETRY_MODAL_ID = 'bulkSyncRetryModal';
const STORAGE_MODAL_ID = 'deviceStorageUsageModal';
let unsubscribe = null;
let unsubscribeProject = null;
let pendingManualOffline = null;
let bulkSyncRunning = false;
let storageCleanupRunning = false;
let storageWarningCheckAt = 0;
const storageWarningShown = new Set();
const storageErrorWarningShown = new Set();
const STORAGE_LOCAL_WARNING_BYTES = 3 * 1024 * 1024;
const STORAGE_ORIGIN_WARNING_RATIO = 0.8;

function communicationLabel(status) {
  if (status.networkOnline === false) return 'エラー';
  if (status.phase === 'error') return 'エラー';
  if (status.phase === 'reconnecting' || status.phase === 'connecting') return '不安定';
  return '良好';
}

function ensureCommunicationCaption() {
  const group = document.querySelector('.header-sync-group');
  const dot = document.getElementById('onlinePill');
  if (!group || !dot || group.querySelector('[data-sync-caption]')) return;

  const caption = document.createElement('span');
  caption.className = 'header-sync-caption';
  caption.dataset.syncCaption = '1';
  caption.textContent = '通信状態';
  group.insertBefore(caption, dot);
}

function ensureBulkSyncButton() {
  const group = document.querySelector('.header-sync-group');
  if (!group) return null;
  let button = document.getElementById('headerBulkSyncButton');
  if (button) return button;
  button = document.createElement('button');
  button.id = 'headerBulkSyncButton';
  button.type = 'button';
  button.className = 'header-offline-toggle header-bulk-sync';
  button.hidden = true;
  button.textContent = 'まとめて同期';
  group.appendChild(button);
  return button;
}

function ensureBulkRetryModal() {
  if (document.getElementById(BULK_RETRY_MODAL_ID)) return;
  const modal = document.createElement('div');
  modal.className = 'shared-project-modal';
  modal.id = BULK_RETRY_MODAL_ID;
  modal.dataset.modalClose = '';
  modal.dataset.modalTarget = BULK_RETRY_MODAL_ID;
  modal.innerHTML = `
    <div class="shared-project-card" data-modal-stop>
      <div class="shared-project-head">
        <b>未送信データがあります</b>
      </div>
      <div class="manual-offline-message" style="padding:16px">
        通信状態が不安定です。<br>
        未送信データが残っています。<br>
        通信状況の良い場所で、後ほど再送してください。
        <div id="bulkSyncRemaining" class="hint" style="margin-top:10px"></div>
      </div>
      <div class="new-project-actions">
        <button class="btn" id="closeBulkSyncRetryButton" type="button">閉じる</button>
        <button class="btn primary" id="retryBulkSyncButton" type="button">再送する</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
}

function ensureStorageUsageControls() {
  if (document.getElementById(STORAGE_MODAL_ID)) return;
  const modal = document.createElement('div');
  modal.id = STORAGE_MODAL_ID;
  modal.className = 'shared-project-modal';
  modal.dataset.modalClose = '';
  modal.dataset.modalTarget = STORAGE_MODAL_ID;
  modal.dataset.lockBackgroundScroll = '1';
  modal.innerHTML = `
    <div class="shared-project-card" data-modal-stop>
      <div class="shared-project-head"><b>端末の保存容量・過去案件の整理</b></div>
      <div class="manual-offline-message" style="padding:16px">
        <div id="deviceStorageWriteWarning" role="alert" hidden style="margin-bottom:10px;font-weight:600"></div>
        <pre id="deviceStorageUsageResult" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:24vh;overflow-y:auto">計測前</pre>
        <div class="hint">容量は推定値です。候補は最終変更日が古い順です。未送信のデータがある案件は削除できません。</div>
        <div style="margin-top:12px"><button class="btn" id="compareSnapshotMirrorButton" type="button">IndexedDBへ比較用に複製</button><div class="hint">既存Snapshotは変更しません。複製は復元・同期には使用しません。</div><div id="snapshotMirrorFeedback" role="status" style="margin-top:6px"></div></div>
        <div style="margin-top:12px"><button class="btn" id="compareSnapshotDeltaButton" type="button">IndexedDB差分保存を比較</button><div class="hint">現在の端末Snapshotを読み取って、検証専用DBで1件・最大10件の人工変更を比較します。元データ・同期には反映しません。</div><div id="snapshotDeltaFeedback" role="status" style="margin-top:6px;white-space:pre-wrap"></div></div>
        <section style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:8px">
          <b>IndexedDB保存基盤 A段階 実機テスト</b>
          <div class="hint">専用の固定テスト案件だけを使用。通常の案件・localStorage・Firestore・OneDriveは変更しません。テスト結果はIndexedDB内に残り、再起動後も確認できます。</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
            <button class="btn" id="runRecordPersistenceDeviceTestButton" type="button">保存・更新・削除をテスト</button>
            <button class="btn" id="verifyRecordPersistenceDeviceTestButton" type="button">再起動後の復元を確認</button>
            <button class="btn" id="copyRecordPersistenceDeviceTestButton" type="button">結果をコピー</button>
          </div>
          <div class="hint" style="margin-top:6px">圏外確認は、オンラインで最初のテストを実施した後、端末の通信を切り、レビューアプリを再起動して「再起動後の復元を確認」を押してください。画面を再起動できない場合はオフライン起動未確認として扱います。</div>
          <div id="recordPersistenceDeviceTestFeedback" role="status" style="margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere"></div>
        </section>
        <section style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:8px">
          <b>IndexedDB並行保存 B段階 実機比較</b>
          <div class="hint">通常保存の正本は従来のlocalStorageのままです。保存成功後だけIndexedDBへRecord単位の差分を非同期反映します。失敗しても通常保存・同期には影響しません。</div>
          <div style="margin-top:8px"><button class="btn" id="compareParallelRecordStorageButton" type="button">並行保存・復元一致を確認</button>
          <button class="btn" id="runBDeltaDeviceTestButton" type="button">1件・10件の差分書込をテスト</button>
          <button class="btn" id="copyParallelRecordStorageButton" type="button">比較結果をコピー</button></div>
          <div class="hint">実際の案件は編集せず、現在の端末Snapshotを読み取り、IndexedDBへ反映して両方の内容を比較します。アプリ再起動後、および通信を切った状態でアプリを再起動した後にも同じ比較を実行し、データ一致を確認してください。圏外起動そのものは実機操作で判定します。 1件・10件の差分テストは外部接続せず人工Record12件だけを専用IndexedDBで検証し、終了時に削除します。</div>
          <div id="parallelRecordStorageFeedback" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere;margin-top:8px"></div>
        </section>
        <section style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:8px">
          <b>C1 移行前の復元安全確認</b>
          <div class="hint">従来の端末SnapshotとIndexedDBの保存済みRecordを読み取り専用で照合します。不一致・欠損・読込失敗なら切替保留を表示し、修復・自動切替は行いません。Firestore／OneDrive／未送信キューも変更しません。</div>
          <div style="margin-top:8px"><button class="btn" id="assessSnapshotTransitionButton" type="button">復元・移行準備を確認</button>
          <button class="btn" id="copySnapshotTransitionButton" type="button">確認結果をコピー</button></div>
          <div id="snapshotTransitionFeedback" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere;margin-top:8px"></div>
        </section>
        <section style="margin-top:16px;padding:12px;border:1px solid var(--border,#ddd);border-radius:8px">
          <b>C3 IndexedDB優先復元の安全確認</b>
          <div class="hint">保存済み案件・未送信キューが変わらないことを確認し、IndexedDBから安全に読み戻せるか試験します。実際の起動先は切り替えず、保存・同期・未送信データも変更しません。</div>
          <div style="margin-top:8px"><button class="btn" id="checkPreferredProjectRestoreButton" type="button">優先復元経路を確認（読取のみ）</button>
          <button class="btn" id="copyPreferredProjectRestoreButton" type="button">確認結果をコピー</button></div>
          <div id="preferredProjectRestoreFeedback" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere;margin-top:8px"></div>
        </section>
        <div id="deviceStorageCleanupCandidates" style="margin-top:12px;max-height:38vh;overflow-y:auto"></div>
        <div id="deviceStorageCleanupFeedback" role="status" style="margin-top:8px"></div>
        <button class="btn" id="deleteStorageCandidatesButton" type="button" disabled style="margin-top:10px">選択した案件を端末から削除</button>
      </div>
      <div class="new-project-actions">
        <button class="btn" id="closeStorageUsageButton" type="button">閉じる</button>
        <button class="btn primary" id="refreshStorageUsageButton" type="button">再計測</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
}

function readableDetailBytes(bytes) {
  if (bytes == null || !Number.isFinite(Number(bytes))) return '計測不可';
  if (bytes >= 1024 * 1024) return readableBytes(bytes);
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function readableBytes(bytes) {
  if (bytes == null || !Number.isFinite(Number(bytes))) return '計測不可';
  return `${(Number(bytes) / (1024 * 1024)).toFixed(2)} MB`;
}

async function refreshStorageUsage() {
  const result = document.getElementById('deviceStorageUsageResult');
  if (!result) return;
  result.textContent = '端末の保存容量を調べています…';
  const warning = document.getElementById('deviceStorageWriteWarning');
  const storageError = getLocalSnapshotWriteError();
  if (warning) {
    warning.hidden = !storageError;
    warning.textContent = storageError
      ? '端末への保存に失敗しました。未送信写真が残っている可能性があります。アプリの削除・データ消去をせず、送信状況を確認した上で不要な過去案件を整理してください。'
      : '';
  }
  const report = await measureDeviceStorage();
  const lines = [
    `localStorage全体: ${readableBytes(report.local.totalBytes)}`,
    ...report.local.entries.slice(0, 12).map((entry) => `  ${entry.key}: ${readableBytes(entry.bytes)}`),
    `案件Snapshotの内訳 (${report.local.projects.length}件):`,
    ...report.local.projects.slice(0, 20).flatMap((entry) => [
      `  ${entry.projectId}: ${readableBytes(entry.bytes)} (仕上${entry.finishCount}・建材${entry.materialCount}・写真${entry.photoCount})`,
      `    案件情報: ${readableBytes(entry.parts.project)} / 仕上表: ${readableBytes(entry.parts.finish)} / 建材: ${readableBytes(entry.parts.material)}`,
      `    写真Record: ${readableBytes(entry.parts.photo)} / 同期情報: ${readableBytes(entry.parts.sync)} / その他・JSON構造: ${readableBytes(entry.parts.other)}`,
      entry.sparse
        ? `    仕上表の疎保存試算: ${entry.finishCount}件 → ${entry.sparse.recordCount}件、${readableBytes(entry.parts.finish)} → ${readableBytes(entry.sparse.bytes)}（削減見込み ${readableBytes(entry.sparse.potentialSavings)}）`
        : '    仕上表の疎保存試算: 計算不可',
      '    ※試算は既存のFirestore疎保存ルールを使用。端末Snapshotの復元安全性は未検証。',
      `    写真Record項目別分析 (${entry.photoDetail.recordCount}件):`,
      ...entry.photoDetail.categories.map((part) => `      ${part.name}: ${readableDetailBytes(part.bytes)}`),
      `      JSON構造: ${readableDetailBytes(entry.photoDetail.structuralBytes)}`,
      `      容量上位の項目 (値は表示しません):`,
      ...entry.photoDetail.fields.slice(0, 10).map((part) => `        ${part.name}: ${readableDetailBytes(part.bytes)}`),
      `      空欄・空配列等: ${entry.photoDetail.emptyFieldCount}項目 / ${readableDetailBytes(entry.photoDetail.emptyFieldBytes)}`,
      '      ※空欄項目の省略可能性・復元の安全性は未検証。'

    ]),
    `IndexedDB写真Blob: ${readableBytes(report.photos.blobBytes)} / ${report.photos.count}件`,
    ...((report.photos.projects || []).slice(0, 20).map((entry) =>
      `  ${entry.projectId}: ${readableBytes(entry.bytes)} / ${entry.count}件`)),
    report.browser ? `ブラウザのオリジン全体: ${readableBytes(report.browser.usage)} / 上限目安 ${readableBytes(report.browser.quota)}` : 'ブラウザ全体の見積値: 利用不可'
  ];
  if (report.local.error) lines.push(`localStorage計測エラー: ${report.local.error}`);
  if (report.photos.reason) lines.push(`写真計測: ${report.photos.reason}`);
  result.textContent = lines.join('\n');
  try {
    const candidates = await listCleanupCandidates(report);
    renderCleanupCandidates(candidates);
  } catch (error) {
    renderCleanupCandidates([]);
    showCleanupFeedback('削除候補を確認できませんでした。' + (error?.message || ''));
  }
}


let snapshotMirrorRunning = false;
async function runSnapshotMirrorComparison() {
  if (snapshotMirrorRunning) return;
  const button = document.getElementById('compareSnapshotMirrorButton');
  const result = document.getElementById('snapshotMirrorFeedback');
  if (!button || !result) return;
  snapshotMirrorRunning = true;
  button.disabled = true;
  result.textContent = '比較用IndexedDBへ複製・読戻し中…';
  try {
    const report = await compareSnapshotMirror();
    result.textContent = report.equal
      ? `比較一致：案件${report.projectCount}件／Record${report.recordCount}件／元JSON ${readableBytes(report.originalBytes)}／所要${report.elapsedMs}ms。元データはそのままです。`
      : '不一致：複製したデータが元Snapshotと一致しません。移行は行わないでください。';
  } catch (error) {
    // 個別Record値・OneDrive参照・認証情報は結果欄に出さない。
    result.textContent = '複製または比較に失敗しました。元のSnapshotは変更していません。';
    console.warn('Snapshot比較用複製失敗', error?.name || 'UnknownError');
  } finally {
    snapshotMirrorRunning = false;
    button.disabled = false;
  }
}

let snapshotDeltaRunning = false;
async function runSnapshotDeltaComparison() {
  if (snapshotDeltaRunning) return;
  const button = document.getElementById('compareSnapshotDeltaButton');
  const result = document.getElementById('snapshotDeltaFeedback');
  if (!button || !result) return;
  snapshotDeltaRunning = true;
  button.disabled = true;
  result.textContent = '差分保存と復元を検証しています…';
  try {
    const report = await measureSnapshotDeltaExperiment();
    const details = report.reports.map(row =>
      row.edited + '件変更：差分書込・読戻し・比較 ' + row.deltaMs +
      'ms／書込Record ' + row.recordWrites + '件（検証DB初期化 ' + row.initMs + 'ms）');
    result.textContent = [
      '差分保存・復元一致：案件' + report.projectCount + '件／Record' + report.recordCount + '件',
      '元JSON ' + readableBytes(report.originalBytes),
      ...details,
      '元データは変更していません。検証専用DBは計測後に空にしています。'
    ].join('\n');
  } catch (error) {
    result.textContent = '差分保存の比較に失敗しました。検証結果は採用しないでください。元Snapshotへの書込は行っていません。';
    console.warn('差分保存比較失敗', error?.name || 'UnknownError');
  } finally {
    snapshotDeltaRunning = false;
    button.disabled = false;
  }
}

let recordPersistenceDeviceTestRunning = false;
let recordPersistenceDeviceTestResult = '';
function showRecordPersistenceDeviceTestResult(message) {
  recordPersistenceDeviceTestResult = message;
  const target = document.getElementById('recordPersistenceDeviceTestFeedback');
  if (target) target.textContent = message;
}
async function runRecordPersistenceDeviceTest(verifyOnly = false) {
  if (recordPersistenceDeviceTestRunning) return;
  const buttons = [
    document.getElementById('runRecordPersistenceDeviceTestButton'),
    document.getElementById('verifyRecordPersistenceDeviceTestButton')
  ];
  recordPersistenceDeviceTestRunning = true;
  buttons.forEach(button => { if (button) button.disabled = true; });
  showRecordPersistenceDeviceTestResult('IndexedDBの専用データを確認しています…');
  try {
    const result = verifyOnly ? await verifyAStageDeviceTest() : await runAStageDeviceTest();
    const label = result.state === 'already-completed' ? '既存テストデータ一致' :
      verifyOnly ? '再読込データ一致' : '初期保存・変更・削除・復元一致';
    showRecordPersistenceDeviceTestResult([
      'A段階検証：合格（' + label + '）',
      '専用案件 ' + result.projectCount + '件／Record ' + result.recordCount + '件',
      'revision ' + result.revision + '／差分書込 ' + result.writeCount + '件',
      '所要 ' + result.elapsedMs + 'ms',
      '通信状態 ' + (result.networkOnline ? 'オンライン' : 'オフライン申告状態'),
      '通常案件の保存・同期には一切反映していません。',
      verifyOnly ? '※再起動・圏外での検証は端末操作の実施状況と合わせて判定してください。' :
        '次にアプリを再起動して「再起動後の復元を確認」を押してください。'
    ].join('\n'));
  } catch (error) {
    showRecordPersistenceDeviceTestResult(
      'A段階検証：失敗（' + (error?.message || '不明なエラー') + '）\n' +
      '通常案件の保存方式は変更していません。'
    );
  } finally {
    recordPersistenceDeviceTestRunning = false;
    buttons.forEach(button => { if (button) button.disabled = false; });
  }
}

let parallelRecordComparisonRunning = false;
let parallelRecordComparisonResult = '';
function showParallelRecordStorageResult(message) {
  parallelRecordComparisonResult = message;
  const target = document.getElementById('parallelRecordStorageFeedback');
  if (target) target.textContent = message;
}
function setParallelComparisonBusy(busy) {
  parallelRecordComparisonRunning = busy;
  for (const id of ['compareParallelRecordStorageButton', 'runBDeltaDeviceTestButton']) {
    const button = document.getElementById(id);
    if (button) button.disabled = busy;
  }
}
async function runParallelRecordStorageComparison() {
  if (parallelRecordComparisonRunning) return;
  setParallelComparisonBusy(true);
  showParallelRecordStorageResult('従来の保存データとIndexedDBを比較しています…');
  try {
    const report = await compareParallelRecordStorage();
    showParallelRecordStorageResult([
      'B段階検証：一致',
      '案件 ' + report.projects + '件／Record ' + report.records + '件',
      'IndexedDB書込Record ' + report.writes + '件',
      '並行反映所要 ' + report.elapsedMs + 'ms／不一致案件 ' + report.mismatches + '件',
      '従来のlocalStorageが正本です。通常の保存・同期処理は変更していません。'
    ].join('\n'));
  } catch (error) {
    showParallelRecordStorageResult('B段階検証：不一致・失敗（' +
      (error?.message || 'IndexedDB比較に失敗しました。') + '）\nlocalStorageの正本は変更していません。');
  } finally {
    setParallelComparisonBusy(false);
  }
}
async function runParallelDeltaDeviceTest() {
  if (parallelRecordComparisonRunning) return;
  setParallelComparisonBusy(true);
  showParallelRecordStorageResult('専用データ12件で差分書き込みを検証しています…');
  try {
    const report = await runBDeltaDeviceTest();
    showParallelRecordStorageResult([
      'B段階差分検証：合格（復元一致）',
      '検証専用Record 12件／初期複製 ' + report.initialWrites + '件',
      ...report.reports.map(item =>
        item.edited + '件変更 → ' + item.writes + '件書込／復元一致／' + item.elapsedMs + 'ms'),
      '無変更時の書込 ' + report.unchangedWrites + '件',
      '元のSnapshotは変更していません。検証専用IndexedDBは削除しました。',
      '通常案件の保存・同期には一切反映していません。'
    ].join('\n'));
  } catch (error) {
    showParallelRecordStorageResult('B段階差分検証：失敗（' +
      (error?.message || '検証中にエラーが発生しました。') + '）\n通常案件は変更していません。');
  } finally {
    setParallelComparisonBusy(false);
  }
}
function showParallelRecordStorageStatus() {
  const status = getParallelRecordMirrorStatus();
  const target = document.getElementById('parallelRecordStorageFeedback');
  if (target && !parallelRecordComparisonResult) {
    target.textContent = '自動並行保存の直近状態：' + status.status +
      '／IndexedDB書込Record ' + status.writes + '件';
  }
}

let snapshotTransitionRunning = false;
let snapshotTransitionResult = '';
async function runSnapshotTransitionAssessment() {
  if (snapshotTransitionRunning) return;
  snapshotTransitionRunning = true;
  const button = document.getElementById('assessSnapshotTransitionButton');
  const target = document.getElementById('snapshotTransitionFeedback');
  if (button) button.disabled = true;
  if (target) target.textContent = '保存済みデータを読み取り、復元内容を照合しています…';
  try {
    const report = await assessSnapshotTransition();
    snapshotTransitionResult = [
      'C1復元安全確認：' + (report.status === 'ready' ? '一致（移行準備判定のみ）' : '切替保留'),
      '案件 ' + report.projects + '件／Record ' + report.records + '件',
      '一致案件 ' + report.matched + '件／欠損 ' + report.missing +
        '件／不一致 ' + report.mismatched + '件／読込失敗 ' + report.unreadable + '件',
      report.reason,
      '通常の復元先はlocalStorageのまま。IndexedDB・同期処理は変更していません。'
    ].join('\n');
  } catch (error) {
    snapshotTransitionResult = 'C1復元安全確認：失敗（' +
      (error?.message || '読込時にエラーが発生しました。') +
      '）\n通常の復元先はlocalStorageのままです。';
  } finally {
    if (target) target.textContent = snapshotTransitionResult;
    snapshotTransitionRunning = false;
    if (button) button.disabled = false;
  }
}

let preferredRestoreRunning = false;
let preferredRestoreResult = '';
async function runPreferredProjectRestoreCheck() {
  if (preferredRestoreRunning) return;
  preferredRestoreRunning = true;
  const button = document.getElementById('checkPreferredProjectRestoreButton');
  const target = document.getElementById('preferredProjectRestoreFeedback');
  if (button) button.disabled = true;
  if (target) target.textContent = '旧Snapshot・未送信キューとIndexedDBを照合しています…';
  try {
    const result = await createDefaultProjectStorageTransitionGate().restorePreferred();
    const records = result.snapshots.reduce((sum, entry) =>
      sum + entry.finishRecords.length + entry.materialRecords.length + entry.photoRecords.length, 0);
    preferredRestoreResult = [
      'C3優先復元確認：' + (result.source === 'indexeddb' ? 'IndexedDB復元一致' : '旧保存にフォールバック'),
      '案件 ' + result.snapshots.length + '件／Record ' + records + '件',
      result.reason || '新旧データと未送信キューの変更なし。',
      'これは読取専用の検証です。実際の起動先・通常保存・同期はlocalStorageのままです。'
    ].join('\n');
  } catch (error) {
    preferredRestoreResult = [
      'C3優先復元確認：切替保留',
      error?.message || '保存データを確認できませんでした。',
      '現行の端末データは変更していません。'
    ].join('\n');
  } finally {
    if (target) target.textContent = preferredRestoreResult;
    if (button) button.disabled = false;
    preferredRestoreRunning = false;
  }
}

function showCleanupFeedback(message) {
  const target = document.getElementById('deviceStorageCleanupFeedback');
  if (target) target.textContent = message || '';
}

function renderCleanupCandidates(candidates) {
  const target = document.getElementById('deviceStorageCleanupCandidates');
  const deleteButton = document.getElementById('deleteStorageCandidatesButton');
  if (!target || !deleteButton) return;
  target.replaceChildren();
  const heading = document.createElement('b');
  heading.textContent = '削除候補（最終変更日が古い順）';
  target.appendChild(heading);
  if (!candidates.length) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'この端末に整理できる案件がありません。';
    target.appendChild(hint);
  }
  candidates.forEach((candidate) => {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;gap:10px;align-items:flex-start;border-bottom:1px solid var(--border,#ddd);padding:10px 0';
    const choice = document.createElement('input');
    choice.type = 'checkbox';
    choice.dataset.cleanupProjectId = candidate.projectId;
    choice.disabled = !candidate.canDelete || storageCleanupRunning;
    choice.addEventListener('change', () => {
      deleteButton.disabled = storageCleanupRunning || !target.querySelector('input[data-cleanup-project-id]:checked');
    });
    const detail = document.createElement('span');
    detail.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere';
    const name = document.createElement('strong');
    name.textContent = candidate.label;
    const edited = document.createElement('small');
    edited.textContent = candidate.lastChangedAt
      ? '最終変更: ' + new Date(candidate.lastChangedAt).toLocaleString('ja-JP')
      : '最終変更日: 不明';
    const size = document.createElement('small');
    size.textContent = '端末使用量: ' + readableBytes(candidate.bytes);
    const state = document.createElement('small');
    state.textContent = !candidate.canDelete
      ? candidate.blocked.join('／')
      : candidate.unverifiedPhotoCount
        ? '未送信なし・OneDrive保存先未確認の写真 ' + candidate.unverifiedPhotoCount + '件（削除前に警告）'
        : '未送信なし・端末削除可能';
    if (!candidate.canDelete) state.style.color = 'var(--danger,#b3261e)';
    detail.append(name, edited, size, state);
    row.append(choice, detail);
    target.appendChild(row);
  });
  deleteButton.disabled = true;
}

async function deleteSelectedStorageCandidates() {
  if (storageCleanupRunning) return;
  const target = document.getElementById('deviceStorageCleanupCandidates');
  const ids = [...(target?.querySelectorAll('input[data-cleanup-project-id]:checked') || [])]
    .map(input => input.dataset.cleanupProjectId);
  if (!ids.length) return;
  if (!window.confirm('選択した' + ids.length + '件をこの端末から削除します。Firestore・OneDriveのデータは残ります。端末の元画像・完成画像は削除されます。よろしいですか？')) return;

  storageCleanupRunning = true;
  const deleteButton = document.getElementById('deleteStorageCandidatesButton');
  if (deleteButton) deleteButton.disabled = true;
  showCleanupFeedback('削除前に未送信状態を再確認しています…');
  try {
    const failures = [];
    let deleted = 0;
    for (const id of ids) {
      try {
        // The candidate list can be stale. Recheck the live record/Blob state
        // and ask separately when cloud references remain unverifiable.
        const candidate = await inspectCleanupCandidate(id);
        if (!candidate?.canDelete) {
          throw new Error(candidate?.blocked.join('／') || '削除条件を確認できませんでした。');
        }
        let allowUnverifiedPhotos = false;
        if (candidate.unverifiedPhotoCount) {
          allowUnverifiedPhotos = window.confirm(
            candidate.label + '\\n\\nOneDriveへの保存を確認できない写真が' +
            candidate.unverifiedPhotoCount + '件あります。端末から削除すると復元できなくなる可能性があります。' +
            '\\n\\nそれでもこの案件を端末から削除しますか？'
          );
          if (!allowUnverifiedPhotos) {
            failures.push(id + ': 注意事項の確認で削除を取り消しました');
            continue;
          }
        }
        await cleanLocalProject(id, { allowUnverifiedPhotos });
        deleted += 1;
      } catch (error) {
        failures.push(id + ': ' + (error?.message || '削除できませんでした'));
      }
    }
    storageCleanupRunning = false;
    await refreshStorageUsage();
    showCleanupFeedback('端末から整理: ' + deleted + '件' +
      (failures.length ? '／削除できなかった案件: ' + failures.join('、') : ''));
  } finally {
    storageCleanupRunning = false;
  }
}

async function maybeShowStorageWarning() {
  const current = getCurrentProject();
  if (!current?.projectId || current.isSample) return;
  const id = String(current.projectId);
  const storageError = getLocalSnapshotWriteError();
  const errorKey = storageError ? id + ':' + storageError.at : '';
  if (storageError && !storageErrorWarningShown.has(errorKey)) {
    storageErrorWarningShown.add(errorKey);
    storageWarningShown.add(id);
    openModal(STORAGE_MODAL_ID);
    void refreshStorageUsage();
    return;
  }
  if (storageWarningShown.has(id) || Date.now() - storageWarningCheckAt < 60000) return;
  storageWarningCheckAt = Date.now();
  let warn = false;
  try {
    const local = measureLocalStorage();
    warn ||= local.totalBytes >= STORAGE_LOCAL_WARNING_BYTES;
    if (!warn && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      if (estimate.quota > 0) warn = estimate.usage / estimate.quota >= STORAGE_ORIGIN_WARNING_RATIO;
    }
  } catch {
    // 計測不能なら勝手に安全判定やデータ削除を行わない。
  }
  if (!warn || getCurrentProject()?.projectId !== id) return;
  storageWarningShown.add(id);
  openModal(STORAGE_MODAL_ID);
  void refreshStorageUsage();
}

function render(status) {
  ensureCommunicationCaption();

  const dot = document.getElementById('onlinePill');
  const label = document.getElementById('firebasePill');
  const toggle = document.getElementById('headerOfflineToggle');
  const bulkButton = ensureBulkSyncButton();
  const storageButton = document.querySelector('[data-action="open-device-storage"]');
  if (storageButton) {
    const storageError = getLocalSnapshotWriteError();
    storageButton.textContent = storageError ? '端末保存エラー' : '端末の保存容量';
    storageButton.title = storageError
      ? '端末への保存に失敗しました。アプリの削除・データ消去をしないでください。'
      : '端末の保存容量を確認';
  }

  if (dot) {
    dot.className = `connection-dot ${status.lamp}${status.blinking ? ' blinking' : ''}`;
    dot.title = `Firestore：${status.text}`;
    dot.setAttribute('aria-label', `Firestore ${status.text}`);
  }

  if (label) {
    label.textContent = status.text;
    label.className = `pill header-sync-state sync-${status.lamp}`;
  }

  if (toggle) {
    toggle.textContent = status.manualOffline ? '解除' : 'オフラインモード';
    toggle.classList.toggle('active', status.manualOffline);
    toggle.setAttribute('aria-pressed', status.manualOffline ? 'true' : 'false');
  }

  if (bulkButton) {
    const canBulkSync = status.unsentCount > 0 && !status.manualOffline && status.networkOnline !== false;
    bulkButton.hidden = status.unsentCount <= 0;
    bulkButton.disabled = bulkSyncRunning || !canBulkSync;
    bulkButton.textContent = bulkSyncRunning
      ? '同期中…'
      : `まとめて同期 ${status.unsentCount}件`;
  }
}

function renderOfflineConfirmation(enabled) {
  const title = document.getElementById('manualOfflineModalTitle');
  const message = document.getElementById('manualOfflineModalMessage');
  if (!title || !message) return;

  if (enabled) {
    title.textContent = 'オフラインモードに切り替えますか？';
    message.innerHTML =
      'オフライン中の変更は端末内に保存され、<br>' +
      'Firestoreには送信されません。';
    return;
  }

  title.textContent = 'オフラインモードを解除しますか？';
  message.innerHTML =
    `通信状況：<b>${communicationLabel(getSyncStatus())}</b><br><br>` +
    '解除するとFirestoreとの同期を再開します。';
}

/** ヘッダー・設定タブ共通の確認入口。 */
export function requestManualOfflineModeChange(enabled) {
  pendingManualOffline = Boolean(enabled);
  renderOfflineConfirmation(pendingManualOffline);
  openModal(OFFLINE_MODAL_ID);
}

function showBulkRetryModal(remaining) {
  ensureBulkRetryModal();
  const text = document.getElementById('bulkSyncRemaining');
  if (text) text.textContent = `未送信：${Number(remaining || 0)}件`;
  openModal(BULK_RETRY_MODAL_ID);
}

async function runBulkSync() {
  if (bulkSyncRunning) return;
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) return;
  const projectId = String(project.projectId);

  bulkSyncRunning = true;
  render(getSyncStatus());
  try {
    while (true) {
      if (String(getCurrentProject()?.projectId || '') !== projectId) return;

      const status = getSyncStatus();
      if (status.manualOffline || status.networkOnline === false) {
        showBulkRetryModal(status.unsentCount);
        return;
      }
      if (status.unsentCount <= 0) return;

      const result = await retryUnsentForProject(project, {
        batchSize: PROJECT_BULK_SYNC_BATCH_SIZE
      });

      if (String(getCurrentProject()?.projectId || '') !== projectId) return;

      if (!result.ok) {
        showBulkRetryModal(result.remaining ?? getSyncStatus().unsentCount);
        return;
      }
      if (result.completed || Number(result.remaining || 0) <= 0) return;

      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    bulkSyncRunning = false;
    render(getSyncStatus());
  }
}

function bindManualOfflineControls() {
  const headerToggle = document.getElementById('headerOfflineToggle');
  const confirmButton = document.getElementById('confirmManualOfflineButton');
  const cancelButton = document.getElementById('cancelManualOfflineButton');

  window.addEventListener('chousa:manual-offline-change', (event) => {
    if (event.detail?.confirmed === true) return;
    event.stopImmediatePropagation();
    requestManualOfflineModeChange(Boolean(event.detail?.enabled));
  });

  headerToggle?.addEventListener('click', () => {
    requestManualOfflineModeChange(!getSyncStatus().manualOffline);
  });

  cancelButton?.addEventListener('click', () => {
    pendingManualOffline = null;
    closeModal(OFFLINE_MODAL_ID);
  });

  confirmButton?.addEventListener('click', () => {
    if (pendingManualOffline === null) return;
    const enabled = pendingManualOffline;
    pendingManualOffline = null;
    closeModal(OFFLINE_MODAL_ID);
    window.dispatchEvent(new CustomEvent('chousa:manual-offline-change', {
      detail: { enabled, confirmed: true }
    }));
  });
}

function bindBulkSyncControls() {
  ensureBulkRetryModal();
  ensureBulkSyncButton()?.addEventListener('click', () => {
    void runBulkSync();
  });
  document.getElementById('closeBulkSyncRetryButton')?.addEventListener('click', () => {
    closeModal(BULK_RETRY_MODAL_ID);
  });
  document.getElementById('retryBulkSyncButton')?.addEventListener('click', () => {
    closeModal(BULK_RETRY_MODAL_ID);
    void runBulkSync();
  });
}

export function bindSyncStatusUi() {
  ensureCommunicationCaption();
  ensureBulkSyncButton();
  ensureBulkRetryModal();
  ensureStorageUsageControls();
  if (unsubscribe) unsubscribe();
  if (unsubscribeProject) unsubscribeProject();
  unsubscribe = subscribeSyncStatus(render);
  unsubscribeProject = subscribeProjects(() => {
    render(getSyncStatus());
    void maybeShowStorageWarning();
  });

  if (document.documentElement.dataset.syncOfflineUiBound !== '1') {
    document.documentElement.dataset.syncOfflineUiBound = '1';
    bindManualOfflineControls();
    bindBulkSyncControls();
    document.getElementById('settings')?.addEventListener('click', (event) => {
      if (!event.target.closest('[data-action="open-device-storage"]')) return;
      openModal(STORAGE_MODAL_ID);
      showParallelRecordStorageStatus();
      void refreshStorageUsage();
    });
    document.getElementById('closeStorageUsageButton')?.addEventListener('click', () => closeModal(STORAGE_MODAL_ID));
    document.getElementById('refreshStorageUsageButton')?.addEventListener('click', () => void refreshStorageUsage());
    document.getElementById('compareSnapshotMirrorButton')?.addEventListener('click', () => void runSnapshotMirrorComparison());
    document.getElementById('compareSnapshotDeltaButton')?.addEventListener('click', () => void runSnapshotDeltaComparison());
    document.getElementById('runRecordPersistenceDeviceTestButton')?.addEventListener('click', () => void runRecordPersistenceDeviceTest());
    document.getElementById('verifyRecordPersistenceDeviceTestButton')?.addEventListener('click', () => void runRecordPersistenceDeviceTest(true));
    document.getElementById('compareParallelRecordStorageButton')?.addEventListener('click', () => void runParallelRecordStorageComparison());
    document.getElementById('runBDeltaDeviceTestButton')?.addEventListener('click', () => void runParallelDeltaDeviceTest());
    document.getElementById('assessSnapshotTransitionButton')?.addEventListener('click', () => void runSnapshotTransitionAssessment());
    document.getElementById('checkPreferredProjectRestoreButton')?.addEventListener('click', () => void runPreferredProjectRestoreCheck());
    document.getElementById('copyPreferredProjectRestoreButton')?.addEventListener('click', () => {
      if (preferredRestoreResult) void navigator.clipboard?.writeText(preferredRestoreResult);
    });
    document.getElementById('copySnapshotTransitionButton')?.addEventListener('click', () => {
      if (snapshotTransitionResult) void navigator.clipboard?.writeText(snapshotTransitionResult);
    });
    document.getElementById('copyParallelRecordStorageButton')?.addEventListener('click', () => {
      if (parallelRecordComparisonResult) void navigator.clipboard?.writeText(parallelRecordComparisonResult);
    });
    document.getElementById('copyRecordPersistenceDeviceTestButton')?.addEventListener('click', () => {
      if (!recordPersistenceDeviceTestResult) return;
      void navigator.clipboard?.writeText(recordPersistenceDeviceTestResult);
    });
    document.getElementById('deleteStorageCandidatesButton')?.addEventListener('click', () => void deleteSelectedStorageCandidates());
    void maybeShowStorageWarning();
  }
}
