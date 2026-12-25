/**
 * src/js/photos/sampling-location-change.js
 *
 * 採取場所変更時のmaterialRecord / photoRecord整合を1か所で扱う。
 *
 * 既存写真がある枝番を変更する場合:
 * - 反映させる: material採取場所を更新し、同枝番の写真samplingPlaceも更新。
 *   元画像から完成画像の看板を再生成する。
 * - 撮り直す: material採取場所を更新し、既存写真は削除せず同建材の未整理写真へ移す。
 * - 確認する: 施工前/施工中/施工後/断面の代表写真を確認Viewerで表示し、閉じたら判断UIへ戻す。
 *
 * UI呼び出し元はこのmoduleへ変更予定値を渡すだけとし、写真タブ/建材リスト/看板編集で
 * 同じ判断・保存処理を共有する。
 */

import * as materialRecordStore from '../store/material-record-store.js';
import { resolveRoomLocation, resolveSamplingBoardPlace } from '../finish-table/room-location.js';
import { getMaterialRoomNameMode } from '../materials/material-room-display-state.js';
import * as photoRecordStore from '../store/photo-record-store.js';
import * as boardSettingsStore from '../settings/board-settings-store.js';
import { PHOTO_TYPES, SHOOTING_TYPES } from '../records/photo-record.js';
import { getDeviceCode } from '../device-code.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { setAndPersistMaterialRecord, changedMaterialBusinessFields, appendMaterialSystemMemo } from '../materials/material-list-persistence.js';
import { prepareCompletedPhotoUpdate } from './photo-completed-update.js';
import { savePhotoOperationLocally, getPhotoBlob, notifyEditedPhotoSaved } from './photo-local-store.js';
import { setLocalPhotoPreview } from './photo-preview-manager.js';
import { samplingLocationReviewPhotos } from './photo-viewer-data.js';
import { openSamplingLocationReview } from './photo-viewer.js';

const MATERIAL_LOCATION_FIELDS = Object.freeze({
  1:'sampleLocation1',
  2:'sampleLocation2',
  3:'sampleLocation3'
});

const PHOTO_REFLECT_FIELDS = Object.freeze([
  'samplingPlace', 'isEdited', 'lastEditedDevice', 'lastEditedAt', 'systemMemo'
]);

const PHOTO_RETAKE_FIELDS = Object.freeze([
  'samplingPlace', 'samplingBranch', 'sampleNo', 'part', 'shootingType',
  'isRepresentative', 'isEdited', 'lastEditedDevice', 'lastEditedAt', 'systemMemo'
]);

let decisionRoot = null;
let decisionResolver = null;

function text(value) {
  return String(value ?? '').trim();
}

function formatDate(value) {
  const source = text(value);
  const date = source ? new Date(source) : new Date();
  if (Number.isNaN(date.getTime())) return source;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function samplingStatusCode(shootingType) {
  if (shootingType === SHOOTING_TYPES.SECTION) return '4';
  return ({
    [SHOOTING_TYPES.BEFORE]:'1',
    [SHOOTING_TYPES.DURING]:'2',
    [SHOOTING_TYPES.AFTER]:'3'
  })[shootingType] || '';
}

function appendPhotoMemo(currentMemo, message) {
  const current = text(currentMemo);
  const stamp = new Date().toLocaleString('ja-JP');
  const line = `${stamp} ${message}`;
  return current ? `${current}\n${line}` : line;
}

function sampleLocationField(branch) {
  return MATERIAL_LOCATION_FIELDS[Number(branch)] || '';
}

function branchPhotos(materialId, branch) {
  return photoRecordStore.findSampling({
    materialId:String(materialId || ''),
    samplingBranch:Number(branch || 0)
  });
}

function boardDataForPhoto(photo, samplingPlace, roomKey = '') {
  const boardPlace = resolveSamplingBoardPlace(samplingPlace, roomKey);
  const settings = boardSettingsStore.get();
  return {
    photoType:PHOTO_TYPES.SAMPLING,
    projectName:settings.subjectText || settings.projectName,
    address:settings.addressText || settings.address,
    subjectFontSize:settings.subjectFontSize,
    addressFontSize:settings.addressFontSize,
    samplingPlace:boardPlace.display,
    areaCode:boardPlace.areaCode,
    sampleNo:photo.sampleNo || '',
    statusCode:samplingStatusCode(photo.shootingType),
    date:formatDate(photo.boardDate || photo.capturedAt)
  };
}

function ensureDecisionRoot() {
  if (decisionRoot) return decisionRoot;

  decisionRoot = document.createElement('div');
  decisionRoot.className = 'sampling-location-decision';
  decisionRoot.hidden = true;
  decisionRoot.innerHTML = `
    <div class="sampling-location-decision-backdrop" data-sampling-location-cancel></div>
    <div class="sampling-location-decision-card" role="dialog" aria-modal="true" aria-labelledby="samplingLocationDecisionTitle">
      <div class="sampling-location-decision-head">
        <b id="samplingLocationDecisionTitle">採取場所の変更</b>
      </div>
      <div class="sampling-location-decision-body">
        <div data-sampling-location-summary></div>
        <p>この採取場所には撮影済みの写真があります。写真の扱いを選択してください。</p>
      </div>
      <div class="sampling-location-decision-actions">
        <button class="btn primary" type="button" data-sampling-location-decision="reflect">反映させる</button>
        <button class="btn" type="button" data-sampling-location-decision="retake">撮り直す</button>
        <button class="btn" type="button" data-sampling-location-decision="review">確認する</button>
        <button class="btn small" type="button" data-sampling-location-cancel>キャンセル</button>
      </div>
    </div>`;

  decisionRoot.addEventListener('click', (event) => {
    const decision = event.target.closest('[data-sampling-location-decision]');
    if (decision) {
      const resolve = decisionResolver;
      decisionResolver = null;
      decisionRoot.hidden = true;
      resolve?.(decision.dataset.samplingLocationDecision || '');
      return;
    }

    if (event.target.closest('[data-sampling-location-cancel]')) {
      const resolve = decisionResolver;
      decisionResolver = null;
      decisionRoot.hidden = true;
      resolve?.('cancel');
    }
  });

  document.body.appendChild(decisionRoot);
  return decisionRoot;
}

function askDecision({ material, branch, currentLocation, nextLocation }) {
  const root = ensureDecisionRoot();
  const summary = root.querySelector('[data-sampling-location-summary]');
  if (summary) {
    const sampleNo = text(material?.sampleName || material?.inputId || material?.materialNo || material?.materialId);
    summary.textContent = `検体 ${sampleNo}　箇所${branch}　${currentLocation || '未設定'} → ${nextLocation || '未設定'}`;
  }

  if (decisionResolver) decisionResolver('cancel');
  root.hidden = false;
  return new Promise((resolve) => {
    decisionResolver = resolve;
  });
}

function updatedMaterialForLocation(material, branch, nextLocation, nextRoomKey = '') {
  const field = sampleLocationField(branch);
  if (!field) throw new Error('採取箇所を確認できません。');

  return {
    ...material,
    [field]:nextLocation,
    [`sampleRoomKey${branch}`]:nextRoomKey,
    updatedAt:new Date().toISOString(),
    updatedDevice:getDeviceCode(),
    systemMemo:appendMaterialSystemMemo(
      material.systemMemo,
      `採取場所${branch}変更：${text(material[field]) || '-'} → ${nextLocation || '-'}`
    )
  };
}

async function prepareReflectedPhotos(photos, nextLocation, roomKey = '') {
  const prepared = [];

  for (const photo of photos) {
    prepared.push(await prepareCompletedPhotoUpdate(
      photo, boardDataForPhoto(photo, nextLocation, roomKey)
    ));
  }

  return prepared;
}

function materialWithEditedFields(previous, candidate) {
  const fields = changedMaterialBusinessFields(previous, candidate);
  if (!fields.length) return previous;
  return {
    ...candidate,
    fieldEditedAt: touchFieldEditedAt(previous?.fieldEditedAt, fields)
  };
}

function changedPhotoRecords(beforeRecords = []) {
  const before = new Map(beforeRecords.map((record) => [String(record.photoId || ''), record]));
  return photoRecordStore.exportSnapshot().filter((record) => {
    const previous = before.get(String(record.photoId || ''));
    return !previous || JSON.stringify(previous) !== JSON.stringify(record);
  });
}

function photoEntries(records = []) {
  return records.map((record) => ({
    recordType:'photo',
    recordId:record.photoId,
    operation:'set',
    record
  }));
}

async function restoreSamplingLocalState({
  projectId,
  beforeMaterial,
  beforePhotos,
  previousCompleted = []
}) {
  materialRecordStore.set(beforeMaterial);
  photoRecordStore.replaceAll(beforePhotos);

  const affectedIds = new Set(previousCompleted.map((item) => item.photoId));
  const rollbackRecords = beforePhotos.filter((record) => affectedIds.has(record.photoId));
  const blobUpdates = previousCompleted
    .filter((item) => item.blob instanceof Blob)
    .map((item) => ({
      photoId:item.photoId,
      completedBlob:item.blob,
      fileName:item.fileName,
      capturedAt:item.capturedAt,
      editedAt:item.editedAt
    }));

  if (rollbackRecords.length || blobUpdates.length) {
    await savePhotoOperationLocally({
      projectId,
      blobUpdates,
      records:rollbackRecords
    });
    blobUpdates.forEach((item) => setLocalPhotoPreview(item.photoId, item.completedBlob));
    notifyEditedPhotoSaved();
  }
}

async function commitReflectedChange({
  material,
  materialCandidate,
  prepared,
  nextLocation,
  source
}) {
  const project = getCurrentProject();
  const projectId = String(project?.projectId || '');
  const beforeMaterial = { ...material };
  const beforePhotos = photoRecordStore.exportSnapshot();
  const previousCompleted = [];

  for (const item of prepared) {
    previousCompleted.push({
      photoId:item.photo.photoId,
      blob:await getPhotoBlob(item.photo.photoId, 'completed'),
      fileName:item.photo.fileName,
      capturedAt:item.photo.capturedAt,
      editedAt:item.photo.lastEditedAt || item.photo.capturedAt
    });
  }

  const nextMaterial = materialWithEditedFields(beforeMaterial, materialCandidate);
  const now = new Date().toISOString();
  const device = getDeviceCode();

  materialRecordStore.set(nextMaterial);
  photoRecordStore.batch(() => {
    prepared.forEach((item) => {
      const previous = photoRecordStore.get(item.photo.photoId) || item.photo;
      photoRecordStore.set({
        ...previous,
        samplingPlace:nextLocation,
        systemMemo:appendPhotoMemo(
          previous.systemMemo,
          `採取場所変更を反映：${text(previous.samplingPlace) || '-'} → ${nextLocation || '-'}`
        ),
        isEdited:true,
        lastEditedDevice:device,
        lastEditedAt:now,
        syncStatus:'pending',
        fieldEditedAt:touchFieldEditedAt(previous.fieldEditedAt, PHOTO_REFLECT_FIELDS)
      });
    });
  });

  const changedPhotos = changedPhotoRecords(beforePhotos);
  const blobUpdates = prepared.map((item) => {
    const record = photoRecordStore.get(item.photo.photoId) || item.photo;
    return {
      photoId:item.photo.photoId,
      completedBlob:item.completedBlob,
      fileName:record.fileName,
      capturedAt:record.capturedAt,
      editedAt:now
    };
  });

  try {
    await savePhotoOperationLocally({
      projectId,
      blobUpdates,
      records:changedPhotos
    });
    await queueRelatedRecordsForProject(
      project,
      [
        {recordType:'material',recordId:nextMaterial.materialId,operation:'set',record:nextMaterial},
        ...photoEntries(changedPhotos)
      ],
      source
    );
  } catch (error) {
    try {
      await restoreSamplingLocalState({
        projectId,
        beforeMaterial,
        beforePhotos,
        previousCompleted
      });
    } catch (rollbackError) {
      console.error('採取場所変更のローカル状態を復元できませんでした。', rollbackError);
    }
    throw error;
  }

  blobUpdates.forEach((item) => setLocalPhotoPreview(item.photoId, item.completedBlob));
  notifyEditedPhotoSaved();
  return { material:nextMaterial, photos:changedPhotos };
}

async function commitRetakeChange({
  material,
  materialCandidate,
  photos,
  currentLocation,
  nextLocation,
  source
}) {
  const project = getCurrentProject();
  const projectId = String(project?.projectId || '');
  const beforeMaterial = { ...material };
  const beforePhotos = photoRecordStore.exportSnapshot();
  const nextMaterial = materialWithEditedFields(beforeMaterial, materialCandidate);
  const now = new Date().toISOString();
  const device = getDeviceCode();

  materialRecordStore.set(nextMaterial);
  photoRecordStore.batch(() => {
    photos.forEach((previous) => {
      const current = photoRecordStore.get(previous.photoId) || previous;
      photoRecordStore.set({
        ...current,
        samplingPlace:'',
        samplingBranch:0,
        sampleNo:'',
        part:'',
        shootingType:'',
        isRepresentative:false,
        systemMemo:appendPhotoMemo(
          current.systemMemo,
          `採取場所変更により撮り直し：${currentLocation || '-'} → ${nextLocation || '-'}、未整理写真へ移動`
        ),
        isEdited:true,
        lastEditedDevice:device,
        lastEditedAt:now,
        syncStatus:'pending',
        fieldEditedAt:touchFieldEditedAt(current.fieldEditedAt, PHOTO_RETAKE_FIELDS)
      });
    });
  });

  const changedPhotos = changedPhotoRecords(beforePhotos);
  const affectedIds = new Set(changedPhotos.map((record) => record.photoId));

  try {
    await savePhotoOperationLocally({
      projectId,
      records:changedPhotos
    });
    await queueRelatedRecordsForProject(
      project,
      [
        {recordType:'material',recordId:nextMaterial.materialId,operation:'set',record:nextMaterial},
        ...photoEntries(changedPhotos)
      ],
      source
    );
  } catch (error) {
    materialRecordStore.set(beforeMaterial);
    photoRecordStore.replaceAll(beforePhotos);
    try {
      await savePhotoOperationLocally({
        projectId,
        records:beforePhotos.filter((record) => affectedIds.has(record.photoId))
      });
      notifyEditedPhotoSaved();
    } catch (rollbackError) {
      console.error('採取場所変更の写真Recordを復元できませんでした。', rollbackError);
    }
    throw error;
  }

  notifyEditedPhotoSaved();
  return { material:nextMaterial, photos:changedPhotos };
}

async function commitDecision({ material, branch, nextLocation, nextRoomKey, photos, decision }) {
  const field = sampleLocationField(branch);
  const currentLocation = text(material[field]);
  const materialCandidate = updatedMaterialForLocation(
    material,
    branch,
    nextLocation,
    nextRoomKey
  );

  if (decision === 'reflect') {
    // 画像再生成可能性を先に確認し、生成失敗時はStoreを変更しない。
    const prepared = await prepareReflectedPhotos(photos, nextLocation, nextRoomKey);
    const saved = await commitReflectedChange({
      material,
      materialCandidate,
      prepared,
      nextLocation,
      source:'sampling-location-reflect'
    });
    return { changed:true, decision, ...saved };
  }

  if (decision === 'retake') {
    const saved = await commitRetakeChange({
      material,
      materialCandidate,
      photos,
      currentLocation,
      nextLocation,
      source:'sampling-location-retake'
    });
    return { changed:true, decision, ...saved };
  }

  return { changed:false, decision:'cancel', material, photos:[] };
}

/**
 * 採取場所変更の共通入口。
 * 既存写真なしは即materialRecordだけ更新する。
 * 既存写真ありは「反映させる / 撮り直す / 確認する」の判断UIを出す。
 */
export async function requestSamplingLocationChange({
  materialId,
  samplingBranch,
  nextLocation,
  nextRoomKey = ''
} = {}) {
  const material = materialRecordStore.get(String(materialId || ''));
  const branch = Number(samplingBranch || 0);
  const field = sampleLocationField(branch);
  if (!material || !field) {
    return { changed:false, decision:'cancel', reason:'invalid-target' };
  }

  const resolved = nextRoomKey ? resolveRoomLocation(nextRoomKey, {
    preferRoomName:getMaterialRoomNameMode(), context:'photo'
  }) : null;
  const next = resolved ? resolved.display : text(nextLocation);
  const stableKey = resolved?.key || '';
  const current = text(material[field]);
  if (next === current && stableKey === String(material[`sampleRoomKey${branch}`] || '')) {
    return { changed:false, decision:'unchanged', material, photos:[] };
  }

  const photos = branchPhotos(material.materialId, branch);
  if (!photos.length) {
    const savedMaterial = await setAndPersistMaterialRecord(
      material,
      updatedMaterialForLocation(material, branch, next, stableKey),
      'sampling-location-no-photo'
    );
    return { changed:savedMaterial !== material, decision:'no-photo', material:savedMaterial, photos:[] };
  }

  while (true) {
    const decision = await askDecision({
      material,
      branch,
      currentLocation:current,
      nextLocation:next
    });

    if (decision === 'review') {
      const reviewPhotos = samplingLocationReviewPhotos({
        materialId:material.materialId,
        samplingBranch:branch
      });
      if (reviewPhotos.length) {
        await new Promise((resolve) => {
          const opened = openSamplingLocationReview(reviewPhotos, { onClosed:resolve });
          if (!opened) resolve();
        });
      }
      continue;
    }

    if (decision === 'reflect' || decision === 'retake') {
      return commitDecision({
        material,
        branch,
        nextLocation:next,
        nextRoomKey:stableKey,
        photos,
        decision
      });
    }

    return { changed:false, decision:'cancel', material, photos:[] };
  }
}

/**
 * 部屋名の変更で参照先の名称が変わったときだけ、採取場所の表示キャッシュを同期する。
 * 同名の別室や手入力場所は触らない。写真がある場合は画像生成に成功した後に
 * レコードを保存する。失敗した写真は既存画像のまま残し、エラーを通知する。
 */
export async function refreshSamplingLocationsForRoom(roomKey) {
  const room = resolveRoomLocation(roomKey, {
    preferRoomName:getMaterialRoomNameMode(), context:'photo'
  });
  if (!room) return { changed:0, errors:[] };
  const changes = [];
  materialRecordStore.getAll().forEach((material) => {
    if (material.status !== 'active') return;
    for (let branch = 1; branch <= 3; branch += 1) {
      if (String(material[`sampleRoomKey${branch}`] || '') !== room.key) continue;
      if (text(material[`sampleLocation${branch}`]) === room.display) continue;
      changes.push({ material, branch });
    }
  });
  const errors = [];
  for (const { material, branch } of changes) {
    try {
      const photos = branchPhotos(material.materialId, branch);
      const prepared = await prepareReflectedPhotos(photos, room.display, room.key);
      const current = materialRecordStore.get(material.materialId) || material;
      await commitReflectedChange({
        material:current,
        materialCandidate:{
          ...current,
          [`sampleLocation${branch}`]:room.display
        },
        prepared,
        nextLocation:room.display,
        source:'room-name-sampling-location-refresh'
      });
    } catch (error) {
      errors.push({ materialId:material.materialId, branch, error:String(error?.message || error) });
      console.error('採取場所の部屋名連動に失敗しました', material.materialId, branch, error);
    }
  }
  if (errors.length && typeof window !== 'undefined') {
    window.alert(`部屋名変更に伴う採取写真の看板更新に失敗した箇所が${errors.length}件あります。元の写真は保持されています。`);
  }
  return { changed:changes.length - errors.length, errors };
}
