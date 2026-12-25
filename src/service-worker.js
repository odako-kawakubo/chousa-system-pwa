/*
 * v0.2.2.20 Service Worker
 * 最新版優先 + 圏外時は直近キャッシュから起動する。
 */
const APP_CACHE = 'chousa-app-v0.2.2.20';
const FIREBASE_SDK_CACHE = 'chousa-firebase-v12.1.0';
const OUTPUT_LIB_CACHE = 'chousa-output-libs-v0199';
const APP_CACHE_PREFIX = 'chousa-app-';
const FIREBASE_SDK_PREFIX = 'https://www.gstatic.com/firebasejs/12.1.0/';
const OUTPUT_LIB_URLS = new Set([
  'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs',
  'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js'
]);

const APP_SHELL = [
  './','./index.html','./app.html','./manifest.json','./version.json',
  './css/common.css','./css/layout.css','./css/home.css','./css/finish-table.css','./css/record-view.css','./css/material-list.css','./css/material-operations.css','./css/photos.css','./css/camera.css','./css/settings.css','./css/pwa-offline.css','./css/guide.css','./css/output.css','./css/room-note.css','./css/analysis-import.css','./css/excel-transfer.css',
  './assets/microsoft-symbol.svg','./assets/audio/camera1.mp3.gz','./assets/audio/camera2.mp3.gz','./assets/audio/click.mp3.gz','./assets/audio/chime.mp3.gz',
  './js/home/home-init.js','./js/home/home-controller.js','./js/home/home-return-control.js',
  './js/app-init.js','./js/app-update.js','./js/app-version.js','./js/device-code.js',
  './js/projects/project-buildings.js','./js/projects/project-building-service.js',
  './js/pwa/pwa-controller.js',
  './js/auth/microsoft-auth.js','./js/auth/graph-session.js',
  './js/ui/auth-ui.js','./js/ui/header-edit-ui.js','./js/ui/header-visibility.js','./js/ui/sync-ui.js','./js/ui/loading-ui.js','./js/ui/modal.js','./js/ui/tabs.js','./js/ui/drawer.js','./js/ui/project-panel.js','./js/ui/theme.js','./js/ui/device-ui.js',
  './js/firestore/firestore-repository.js','./js/firestore/firestore-project-list.js','./js/firestore/record-serializer.js',
  './js/sync/sync-status.js','./js/sync/field-edit-meta.js','./js/sync/record-field-merge.js','./js/sync/change-log-retention.js','./js/sync/photo-visual-metadata.js','./js/sync/project-record-persistence.js','./js/sync/ordered-realtime-changes.js','./js/sync/unsent-queue.js','./js/sync/finish-sparse-structure.js',
  './js/projects/project-controller.js','./js/projects/project-store.js','./js/projects/device-storage-usage.js','./js/projects/snapshot-mirror-comparison.js','./js/projects/snapshot-delta-experiment.js','./js/projects/record-persistence-idb.js','./js/projects/record-persistence-atomic.js','./js/projects/project-atomic-reconciliation.js','./js/projects/project-c6-shadow-bridge.js','./js/projects/project-c8-readiness.js','./js/projects/project-c8-durable-store.js','./js/projects/project-c8-session-runtime.js','./js/projects/project-c8-app-session.js','./js/projects/project-c8-opening.js','./js/projects/project-c8-receive-plan.js','./js/projects/project-c8-legacy-transition.js','./js/projects/project-c8-cutover-preflight.js','./js/projects/record-persistence-device-check.js','./js/projects/record-persistence-parallel.js','./js/projects/parallel-delta-device-check.js','./js/projects/project-snapshot-transition.js','./js/projects/project-snapshot-async-gateway.js','./js/projects/project-snapshot-mirror-audit.js','./js/projects/project-storage-transition-gate.js','./js/projects/snapshot-delta-benchmark.js','./js/projects/project-storage-cleanup.js','./js/projects/project-session.js','./js/projects/project-sync-meta.js','./js/projects/project-creation.js','./js/projects/project-factory.js','./js/projects/project-navigation.js','./js/projects/project-record-apply.js','./js/projects/project-side-panel-controller.js','./js/projects/project-entry-ui.js','./js/projects/firestore-project-browser.js','./js/projects/onedrive-project-browser.js','./js/projects/project-transfer.js','./js/projects/project-view-impact.js',
  './js/records/finish-record.js','./js/records/material-record.js','./js/records/photo-record.js','./js/records/room-id.js',
  './js/store/record-store-notifier.js','./js/store/finish-record-store.js','./js/store/material-record-store.js','./js/store/photo-record-store.js','./js/store/survey-candidate-store.js',
  './js/finish-table/finish-table-controller.js','./js/finish-table/finish-table-history-persistence.js','./js/finish-table/finish-table-candidate-input.js','./js/finish-table/finish-table-edit-session.js','./js/finish-table/finish-table-interactions.js','./js/finish-table/finish-table-sample-seed.js','./js/finish-table/finish-table-room-copy.js','./js/finish-table/finish-table-room-actions.js','./js/finish-table/finish-table-record-transaction.js','./js/finish-table/finish-table-cell-actions.js','./js/finish-table/material-usage-derived.js','./js/finish-table/room-location.js','./js/finish-table/finish-table-persistence.js','./js/finish-table/finish-table-structure-actions.js','./js/finish-table/finish-table-constants.js','./js/finish-table/finish-table-history.js','./js/finish-table/finish-table-renderer.js','./js/finish-table/finish-table-state.js','./js/finish-table/finish-table-view-model.js','./js/finish-table/finish-table-refresh-guard.js','./js/finish-table/finish-table-scroll-state.js','./js/finish-table/room-note-editor.js',
  './js/record-view/record-view-controller.js','./js/record-view/record-view-renderer.js','./js/record-view/record-view-view-model.js',
  './js/materials/material-list-controller.js','./js/materials/material-room-display-state.js','./js/materials/material-list-edit-actions.js','./js/materials/material-list-interactions.js','./js/materials/material-list-persistence.js','./js/materials/material-list-renderer.js','./js/materials/material-list-view-model.js','./js/materials/material-operations-controller.js','./js/materials/material-operations-renderer.js','./js/materials/material-operations.js','./js/materials/material-sample-name.js','./js/materials/material-sampling-autofill.js','./js/materials/simple-list.js',
  './js/photos/photo-local-store.js','./js/photos/photo-completed-image.js','./js/photos/photo-completed-composer.js','./js/photos/sampling-location-change.js','./js/photos/room-photo-regeneration.js','./js/photos/photo-completed-update.js','./js/photos/photo-filename.js','./js/photos/photo-onedrive-sync.js','./js/photos/photo-remote-reader.js','./js/photos/photo-original-source.js','./js/photos/photo-board-editor.js','./js/photos/photo-board-editor-form.js','./js/photos/photo-board-editor-interactions.js','./js/photos/photo-board-editor-persistence.js','./js/photos/photo-board-editor-session.js','./js/photos/photo-compare-data.js','./js/photos/photo-controller.js','./js/photos/photo-interactions.js','./js/photos/photo-record-actions.js','./js/photos/photo-preview-manager.js','./js/photos/photo-refresh-policy.js','./js/photos/photo-renderer.js','./js/photos/photo-view-model.js','./js/photos/photo-orphan-classifier.js','./js/photos/photo-viewer-data.js','./js/photos/photo-viewer-gesture.js','./js/photos/photo-viewer-source.js','./js/photos/photo-viewer.js',
  './js/output/output-controller.js','./js/output/output-table-layout.js','./js/output/output-column-editor.js','./js/output/output-view-model.js','./js/output/output-building-groups.js','./js/output/output-state.js','./js/output/output-settings-store.js','./js/output/output-settings-ui.js','./js/output/output-side-panels.js','./js/output/output-photo-selection.js','./js/output/output-photo-source.js','./js/output/output-pdf-renderer.js','./js/output/output-pdf-preview.js','./js/output/output-pdf-preview-controller.js','./js/output/output-export-controller.js','./js/output/output-targets.js','./js/output/output-format.js',
  './js/settings/settings-controller.js','./js/settings/settings-renderer.js','./js/settings/board-settings-store.js','./js/settings/output-settings-section.js',
  './js/analysis/analysis-import-controller.js',
  './js/excel/excel-integration-controller.js','./js/excel/excel-transfer-controller.js','./js/excel/excel-transfer-data.js','./js/excel/excel-transfer-shared.js','./js/excel/material-excel-transfer-controller.js','./js/excel/material-excel-transfer-data.js',
  './js/onedrive/onedrive-client.js','./js/onedrive/onedrive-root.js','./js/onedrive/onedrive-connection.js','./js/onedrive/onedrive-project.js','./js/onedrive/onedrive-project-file.js','./js/onedrive/openxml-workbook-reader.js','./js/onedrive/system-data-backup.js',
  './js/camera/camera-board.js','./js/camera/camera-preferences.js','./js/camera/camera-state.js','./js/camera/camera-session.js','./js/camera/camera-capture.js','./js/camera/camera-photo-id.js','./js/camera/camera-orientation.js','./js/camera/camera-shutter-sound.js','./js/camera/camera-controller.js',
  './js/debug/sync-diagnostic-log.js',
  './js/guide/guide-controller.js','./js/guide/guide-overlay.js','./js/guide/tutorial-project.js','./js/guide/tutorial-snapshot.js','./js/guide/tutorial-state.js','./js/guide/tutorial-action.js','./js/guide/tutorial-steps.js','./js/guide/tutorial-steps-finish.js','./js/guide/tutorial-steps-materials.js','./js/guide/tutorial-steps-photos.js','./js/guide/tutorial-steps-output.js','./js/guide/operation-guide-data.js',
  './js/demo/sample-session.js','./js/demo/sample-project.js','./js/demo/sample-finish-data.js','./js/demo/sample-materials.js','./js/demo/sample-photos.js',
  './js/default/default-finish-data.js',
  './config/app-config.js','./config/firebase-config.js','./config/microsoft-config.js'
];

function appCacheKey(request) {
  const url=new URL(request.url);url.search='';return new Request(url.toString(),{method:'GET'});
}
async function networkFirstAppRequest(request) {
  const cache=await caches.open(APP_CACHE);const cacheKey=appCacheKey(request);
  try{const response=await fetch(request);if(response&&response.ok)await cache.put(cacheKey,response.clone());return response;}
  catch(error){const cached=await cache.match(cacheKey);if(cached)return cached;throw error;}
}
async function cacheFirst(request,cacheName) {
  const cache=await caches.open(cacheName);const cached=await cache.match(request);if(cached)return cached;
  const response=await fetch(request);if(response&&response.ok)await cache.put(request,response.clone());return response;
}

self.addEventListener('install',(event)=>{event.waitUntil(caches.open(APP_CACHE).then((cache)=>cache.addAll(APP_SHELL)));});
self.addEventListener('message',(event)=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('activate',(event)=>{
  event.waitUntil(caches.keys().then((keys)=>Promise.all(keys.filter((key)=>(key.startsWith(APP_CACHE_PREFIX)&&key!==APP_CACHE)||(key.startsWith('chousa-firebase-')&&key!==FIREBASE_SDK_CACHE)||(key.startsWith('chousa-output-libs-')&&key!==OUTPUT_LIB_CACHE)).map((key)=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',(event)=>{
  const request=event.request;if(request.method!=='GET')return;const url=new URL(request.url);
  if(url.origin===self.location.origin){event.respondWith(networkFirstAppRequest(request));return;}
  if(request.url.startsWith(FIREBASE_SDK_PREFIX)){event.respondWith(cacheFirst(request,FIREBASE_SDK_CACHE));return;}
  if(OUTPUT_LIB_URLS.has(request.url)){event.respondWith(cacheFirst(request,OUTPUT_LIB_CACHE));}
});
