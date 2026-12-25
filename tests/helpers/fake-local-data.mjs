/**
 * local-data/local-persistence.js の代わりに使う、テスト用の端末保存。
 * 保存先はメモリだけ。failWrite で受付拒否、failFlush で保存完了の失敗を再現する。
 */
import { readFileSync } from 'node:fs';

const clone = value => JSON.parse(JSON.stringify(value));

export function createFakeLocalData(previousDisk = null) {
  const disk = previousDisk || { ready:true, failWrite:false, failFlush:false, writes:0, snapshot:{}, unsent:{}, sparse:{} };
  const sources = new Map();
  const saved = {
    snapshot: () => Object.values(disk.snapshot),
    unsent: () => Object.values(disk.unsent).flat(),
    sparse: () => disk.sparse
  };
  const api = {
    registerLocalDataSource(name, source) { sources.set(name, source); source.hydrate(clone(saved[name]())); },
    isLocalDataReady: () => disk.ready,
    markLocalDataDirty(projectId, part) {
      if (!disk.ready || disk.failWrite) throw Error('simulated quota');
      const value = sources.get(part).read(projectId);
      if (value) disk[part][projectId] = clone(value);
      else delete disk[part][projectId];
      disk.writes += 1;
    },
    flushLocalData: async () => { if (disk.failFlush) throw Error('simulated flush failure'); },
    getLocalDataError: () => null,
    subscribeLocalDataStatus: () => () => {}
  };
  return { disk, api };
}

/** src配下の1ファイルを、importを差し替えて実行する。 */
export function compileSource(path, exports, deps) {
  const source = readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')
    .replace(/^export /gm, '');
  return new Function(...Object.keys(deps), `${source}\nreturn {${exports.join(',')}};`)(...Object.values(deps));
}

export const compileUnsentQueue = (exports, fake) => compileSource('src/js/sync/unsent-queue.js', exports, fake.api);

export const compileProjectStore = (exports, fake) => compileSource('src/js/projects/project-store.js', exports, {
  ...fake.api,
  sampleProject: { projectId:'SAMPLE', isSample:true },
  formatSampleProjectName: () => 'sample',
  syncDiagnosticLog: () => {}
});
