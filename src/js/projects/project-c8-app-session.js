/**
 * C8 adapter for the normal project lifecycle.
 * The legacy snapshot is reconciled once when a project opens; subsequent
 * edits use the C8 session's atomic Snapshot + unsent commit before returning.
 */
import { createC8DurableProjectStore } from './project-c8-durable-store.js';
import { createC8LegacyTransition } from './project-c8-legacy-transition.js';
import { createC8ProjectSession } from './project-c8-session-runtime.js';
import { mergeRecordByFieldEditedAt } from '../sync/record-field-merge.js';
import { copy } from './project-atomic-reconciliation.js';

let durable = null;
let transition = null;
function getC8Stores() {
  if (!durable) durable = createC8DurableProjectStore();
  if (!transition) transition = createC8LegacyTransition({durable});
  return {durable,transition};
}
let active = null;
let pendingEdits = Promise.resolve();

export function mergeC8UnsentIntoSnapshot(snapshot, unsent = []) {
  const next = copy(snapshot);
  const projectEntry = unsent.find(item => item.recordType === 'project' && item.operation === 'set');
  if (projectEntry?.record) {
    const patch = projectEntry.record;
    next.project = {...next.project,...patch,
      ...(patch.boardSettings ? {boardSettings:{...(next.project.boardSettings||{}),...patch.boardSettings}} : {}),
      buildings:{...(next.project.buildings||{}),...(patch.buildings||{})},
      projectId:next.project.projectId,
      environment:next.project.environment||patch.environment||'production'};
  }
  const fields = {
    finish:['finishRecords','finishId'],
    material:['materialRecords','materialId'],
    photo:['photoRecords','photoId']
  };
  for (const item of unsent) {
    const definition = fields[item.recordType];
    if (!definition || !item.recordId) continue;
    const [collection,idField] = definition;
    const index = next[collection].findIndex(row => row?.[idField] === item.recordId);
    if (item.operation === 'delete') {
      if (index >= 0) next[collection].splice(index,1);
      continue;
    }
    if (!item.record) continue;
    const merged = index < 0 ? item.record
      : mergeRecordByFieldEditedAt(item.recordType,next[collection][index],item.record,{prefer:'incoming'}).record;
    if (index < 0) next[collection].push(merged);
    else next[collection][index] = merged;
  }
  return next;
}

async function exposeEffectiveState(session, state) {
  const snapshot = mergeC8UnsentIntoSnapshot(state.snapshot,state.unsent);
  if (JSON.stringify(snapshot) !== JSON.stringify(state.snapshot)) {
    return session.edit(state.revision, () => ({snapshot,queuePuts:[]}));
  }
  return state;
}

export async function openC8AppProjectSession(projectId) {
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  if (active?.projectId === id) {
    await active.session.close();
    active = null;
  }
  if (active) {
    await active.session.close();
    active = null;
  }
  const stores = getC8Stores();
  const staged = await stores.transition.stageProject(id);
  if (staged.status !== 'staged') {
    throw new Error(staged.reason || 'C8案件を旧保存と照合できません。');
  }
  const session = createC8ProjectSession(id, {durable:stores.durable});
  const state = await exposeEffectiveState(session,await session.open());
  active = {projectId:id, session};
  return state;
}

export function getC8AppProjectSession(projectId) {
  return active?.projectId === String(projectId || '') ? active.session : null;
}

function commitC8AppRecordEditsNow(project, entries) {
  const id = String(project?.projectId || '');
  if (!id || project?.isSample || !entries.length) return Promise.resolve({skipped:true});
  return pendingEdits.catch(() => {}).then(async () => {
    if (active?.projectId === id && active.session.isBlocked()) {
      throw new Error('C8保存状態を再確認するまで編集できません。');
    }
    if (active?.projectId !== id || !active.session.state()) await openC8AppProjectSession(id);
    if (active?.projectId !== id || active.session.isBlocked() || !active.session.state()) {
      throw new Error('C8案件セッションが開いていません。案件を開き直してください。');
    }
    const before = active.session.state();
    return active.session.editRecords(before.revision, entries);
  });
}

export function commitC8AppRecordEdits(project, entries = []) {
  const task = commitC8AppRecordEditsNow(project,entries);
  pendingEdits = task.catch(() => {});
  return task;
}

export async function closeC8AppProjectSession(projectId) {
  await pendingEdits;
  const id = String(projectId || '');
  if (!active || active.projectId !== id) return true;
  await active.session.close();
  active = null;
  return true;
}

/** Refresh C8 from the durable legacy ACK/cursor boundary, then reopen its runtime. */
export async function reconcileC8AppProjectSession(projectId) {
  await pendingEdits;
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  if (active?.projectId === id) {
    await active.session.close();
    active = null;
  }
  const stores = getC8Stores();
  const staged = await stores.transition.stageProject(id);
  if (staged.status !== 'staged') throw new Error(staged.reason || 'C8案件を再照合できません。');
  const session = createC8ProjectSession(id, {durable:stores.durable});
  const state = await exposeEffectiveState(session,await session.open());
  active = {projectId:id, session};
  return state;
}
