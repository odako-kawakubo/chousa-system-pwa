/**
 * src/js/pwa/pwa-controller.js
 *
 * Service Workerの登録・更新・切替だけを担当する。
 * キャッシュ内容の管理はservice-worker.js、更新UIはapp-update.jsが担当する。
 */

import { flushLocalData } from '../local-data/local-persistence.js';

const FIRST_CONTROL_RELOAD_KEY = 'chousaPwaFirstControlReloaded';
let registrationPromise = null;

function supported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

function bindFirstControlReload() {
  if (navigator.serviceWorker.controller) {
    sessionStorage.removeItem(FIRST_CONTROL_RELOAD_KEY);
    return;
  }

  const onControllerChange = () => {
    navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    if (sessionStorage.getItem(FIRST_CONTROL_RELOAD_KEY) === '1') return;
    sessionStorage.setItem(FIRST_CONTROL_RELOAD_KEY, '1');
    void flushLocalData().then(() => location.reload(), (error) => {
      console.warn('未保存の変更があるため、自動の再読み込みを見送りました。', error);
    });
  };

  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
}

export function initializePwa() {
  if (!supported()) return Promise.resolve(null);
  if (registrationPromise) return registrationPromise;

  bindFirstControlReload();

  registrationPromise = navigator.serviceWorker
    .register('./service-worker.js', { scope: './', updateViaCache: 'none' })
    .then((registration) => {
      if (navigator.serviceWorker.controller) {
        sessionStorage.removeItem(FIRST_CONTROL_RELOAD_KEY);
      }
      return registration;
    })
    .catch((error) => {
      console.warn('Service Workerを登録できませんでした', error);
      return null;
    });

  return registrationPromise;
}

export async function getPwaRegistration() {
  if (!supported()) return null;
  return initializePwa();
}

function waitForWaitingWorker(registration, timeoutMs = 12000) {
  if (registration.waiting) return Promise.resolve(registration.waiting);

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const finish = (worker = null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(worker);
    };

    const watchInstalling = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') {
          finish(registration.waiting || worker);
        }
      });
    };

    watchInstalling(registration.installing);
    registration.addEventListener('updatefound', () => {
      watchInstalling(registration.installing);
    }, { once: true });

    timer = window.setTimeout(() => finish(registration.waiting), timeoutMs);
  });
}

/**
 * サーバー上のservice-worker.jsを再確認し、新版があればwaiting状態まで待つ。
 */
export async function preparePwaUpdate() {
  const registration = await getPwaRegistration();
  if (!registration) return null;

  await registration.update();
  return waitForWaitingWorker(registration);
}

/**
 * waiting中のService Workerへ切替を要求し、controllerchangeを待つ。
 * Service Worker側のSKIP_WAITINGメッセージ処理と対になる。
 */
export async function activatePreparedPwaUpdate(worker) {
  if (!worker) return false;

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      resolve(value);
    };
    const onControllerChange = () => finish(true);

    timer = window.setTimeout(() => finish(false), 12000);
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    worker.postMessage({ type: 'SKIP_WAITING' });
  });
}
