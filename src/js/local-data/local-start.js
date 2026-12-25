/**
 * トップと案件画面の起動時に、端末の保存データを読み込む共通入口。
 * 読み込めない場合は画面を始めず、データを消していないことと次の操作を示す。
 */
import { startLocalData, subscribeLocalDataStatus } from './local-persistence.js';
import { releaseProjectsExcept } from './project-claim.js';

let conflictShown = false;

function showStartFailure(error) {
  const panel = document.createElement('div');
  panel.setAttribute('role', 'alert');
  panel.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;background:#fff;color:#222';
  const box = document.createElement('div');
  box.style.cssText = 'max-width:480px;line-height:1.7';
  const title = document.createElement('b');
  title.textContent = '端末の保存データを読み込めませんでした';
  const text = document.createElement('p');
  text.textContent = 'データは消していません。アプリの削除やブラウザのデータ消去はせず、もう一度読み込んでください。';
  const detail = document.createElement('p');
  detail.style.cssText = 'font-size:12px;color:#666;overflow-wrap:anywhere';
  detail.textContent = error?.message || String(error);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn primary';
  button.textContent = 'もう一度読み込む';
  button.addEventListener('click', () => location.reload());
  box.append(title, text, detail, button);
  panel.append(box);
  document.body.append(panel);
}

export async function startLocalDataOrExplain() {
  subscribeLocalDataStatus((error) => {
    if (!error?.conflict || conflictShown) return;
    conflictShown = true;
    if (window.confirm('この案件は別の画面で更新されています。\nこの画面の内容は古いため、編集を保存できません。\n\n最新の内容に読み込み直しますか？')) location.reload();
  });
  // 戻る操作で古い画面が復元されると、メモリの内容が端末の保存内容より古い。
  window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
  window.addEventListener('pagehide', () => releaseProjectsExcept(''));
  try {
    await startLocalData();
    return true;
  } catch (error) {
    console.error('端末の保存データを読み込めませんでした', error);
    showStartFailure(error);
    return false;
  }
}
