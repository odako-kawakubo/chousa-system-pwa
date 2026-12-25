/**
 * トップ画面と案件画面のページ境界を管理する。
 * 案件選択は sessionStorage に projectId だけを渡し、案件データ本体は project-store / Firestore が正本。
 * ページを移ると画面のメモリは消えるため、端末への保存完了を待ってから移動する。
 */
import { flushLocalData } from '../local-data/local-persistence.js';

const OPEN_PROJECT_KEY = 'shirabe-open-project-id';

export function setOpenProjectId(projectId) {
  const id = String(projectId || '').trim();
  if (!id) return false;
  try {
    sessionStorage.setItem(OPEN_PROJECT_KEY, id);
    return true;
  } catch {
    return false;
  }
}

export function getOpenProjectId() {
  try {
    return String(sessionStorage.getItem(OPEN_PROJECT_KEY) || '');
  } catch {
    return '';
  }
}

export function clearOpenProjectId() {
  try {
    sessionStorage.removeItem(OPEN_PROJECT_KEY);
  } catch {
    // 保存領域が利用できなくても画面遷移は行う。
  }
}

async function leavePage(navigate) {
  try {
    await flushLocalData();
  } catch (error) {
    console.error('ページ移動前の端末保存に失敗しました', error);
    window.alert(`端末へ保存できていない変更があるため、画面を移動しませんでした。\n${error?.message || ''}`);
    return false;
  }
  navigate();
  return true;
}

export async function openProjectPage(projectId) {
  return leavePage(() => {
    if (setOpenProjectId(projectId)) window.location.assign('./app.html');
  });
}

export async function openHomePage({ replace = false } = {}) {
  return leavePage(() => {
    clearOpenProjectId();
    if (replace) window.location.replace('./');
    else window.location.assign('./');
  });
}
