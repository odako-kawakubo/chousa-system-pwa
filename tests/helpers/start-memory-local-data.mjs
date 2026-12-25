/** 実際の local-persistence.js を、メモリ上のIndexedDBで起動する。 */
import { startLocalData } from '../../src/js/local-data/local-persistence.js';
import { createLocalDatabase } from '../../src/js/local-data/local-database.js';
import { createMiniIndexedDB, MiniKeyRange } from './mini-indexeddb.mjs';

export async function startMemoryLocalData({ legacy = {}, mini = createMiniIndexedDB() } = {}) {
  globalThis.IDBKeyRange = MiniKeyRange;
  const database = createLocalDatabase({ factory:mini.factory });
  await startLocalData({ database, storage:{ getItem:key => legacy[key] ?? null } });
  return { mini, database };
}
