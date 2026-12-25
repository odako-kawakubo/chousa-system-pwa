/**
 * 同じ案件を2つの画面で同時に編集しないための占有。
 * Web Locksが使えない端末では何もしない（保存時の版の照合だけで守る）。
 */
const held = new Map();
const RETRIES = 5;
const RETRY_MS = 200;

function request(projectId) {
  return new Promise((resolve) => {
    navigator.locks.request(`shirabe-project-${projectId}`, { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(false); return undefined; }
      return new Promise((release) => {
        held.set(projectId, release);
        resolve(true);
      });
    }).catch(() => resolve(true));
  });
}

/** 使用中でなければ占有する。直前の画面の片付けを少しだけ待つ。 */
export async function claimProject(projectId) {
  const id = String(projectId || '');
  if (!id || held.has(id) || !globalThis.navigator?.locks?.request) return true;
  for (let i = 0; i < RETRIES; i += 1) {
    if (await request(id)) return true;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  return false;
}

export function releaseProjectsExcept(projectId = '') {
  held.forEach((release, id) => {
    if (id === String(projectId || '')) return;
    held.delete(id);
    release();
  });
}
