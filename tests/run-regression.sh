#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Check JavaScript syntax
printf '%s\n' "Check JavaScript syntax"
while IFS= read -r -d '' file; do
  node --check "$file"
done < <(find src/js src/config -type f -name '*.js' -print0)
node --check src/service-worker.js

# Verify PWA installation labels without altering application UI text
node <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const manifest = JSON.parse(fs.readFileSync('src/manifest.json', 'utf8'));
assert.equal(manifest.name, 'SHIRABE');
assert.equal(manifest.short_name, 'SHIRABE');
for (const path of ['src/index.html', 'src/app.html']) {
  const html = fs.readFileSync(path, 'utf8');
  assert.match(html, /<meta\s+name="apple-mobile-web-app-title"\s+content="SHIRABE"\s*\/?\s*>/);
  assert.match(html, /<link\s+rel="manifest"\s+href="\.\/manifest\.json"\s*\/?\s*>/);
}
console.log('PWA install name: SHIRABE (manifest and iOS metadata) PASS');
NODE
node --check tests/multi-building-11A.mjs
node --check tests/multi-building-11G.mjs
node --check tests/multi-building-11G-service.mjs
node --check tests/output-11H.mjs
node --check tests/output-11I.mjs
node --check tests/output-11J.mjs
node --check tests/output-sampling-number-hotfix.mjs
node --check tests/device-storage-photo-resume-v0221.mjs
node --check tests/snapshot-mirror-v0224.mjs
node --check tests/snapshot-delta-v0225.mjs
node --check tests/record-persistence-idb-v0227.mjs
node --check tests/record-persistence-device-check-v0227.mjs
node --check tests/device-storage-dialog-scroll-v0227.mjs
node --check tests/record-persistence-parallel-v0228.mjs
node --check tests/parallel-delta-device-check-v0229.mjs
node --check tests/project-snapshot-transition-v02210.mjs
node --check tests/storage-cleanup-v0221.mjs
node --check tests/storage-failure-matrix-v0221.mjs
node --check tests/photo-upload-failure-matrix-v0221.mjs
node --check tests/multi-building-11K.mjs
node --check tests/output-11L.mjs
node --check tests/integration-shared.mjs
node --check tests/photo-safety-v0203.mjs
node --check tests/history-safety-v0204.mjs
node --check tests/finish-structure-v0205.mjs
node --check tests/material-r-number-v0206.mjs
node --check tests/g1-save-consistency-v0208.mjs
node --check tests/g2-finish-performance-v0209.mjs
node --check tests/g3-view-pdf-performance-v02010.mjs
node --check tests/g4-record-store-notifier-v02011.mjs
node --check tests/home-startup-sample-v02012.mjs
node --check tests/material-save-v0207.mjs
node --check tests/project-c7-targeted-mirror-v02218.mjs
node --check tests/project-c8-readiness-v02219.mjs
node --check tests/project-c8-cutover-preflight-v02220.mjs
node --check tests/project-c8-queue-durability-v02220.mjs
node --check tests/project-c8-durable-store-v02220.mjs
node --check tests/project-c8-legacy-transition-v02220.mjs
node --check tests/project-c8-opening-v02220.mjs
node --check tests/project-c8-receive-plan-v02220.mjs
node --check tests/project-c8-send-ack-v02220.mjs
node --check tests/project-c8-app-session-v02225.mjs
node --check tests/ordered-realtime-changes-v02220.mjs

# Check module and offline app shell references
printf '%s\n' "Check module and offline app shell references"
node <<'NODE'
const fs = require('fs');
const path = require('path');
const files = [];
for (const root of ['src/js', 'src/config']) {
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    }
  }
  walk(root);
}
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)) {
    const resolved = path.resolve(path.dirname(file), match[1]);
    if (![resolved, resolved + '.js', path.join(resolved, 'index.js')].some(fs.existsSync)) {
      throw new Error('Missing JS module: ' + file + ' -> ' + match[1]);
    }
  }
}
const sw = fs.readFileSync('src/service-worker.js', 'utf8');
const shell = [...sw.matchAll(/['"]\.\/([^'"]+)['"]/g)].map(m => m[1]);
for (const rel of shell) {
  if (rel && !fs.existsSync(path.join('src', rel))) {
    throw new Error('Missing app shell: ' + rel);
  }
}
const shellSet = new Set(shell);
for (const file of files.filter(x => x.startsWith('src/js/'))) {
  const rel = file.slice(4);
  if (!shellSet.has(rel)) throw new Error('Uncached JS module: ' + rel);
}
NODE

# Run multi-building regression suite
printf '%s\n' "Run multi-building regression suite"
node tests/multi-building-11A.mjs

# Run 11G offline building and report regression suite
printf '%s\n' "Run 11G offline building and report regression suite"
node tests/multi-building-11G.mjs

# Run actual 11G building service offline integration tests
printf '%s\n' "Run actual 11G building service offline integration tests"
node tests/multi-building-11G-service.mjs

# Run 11H output grouping regression suite
printf '%s\n' "Run 11H output grouping regression suite"
node tests/output-11H.mjs

# Run 11I output layout regression suite
printf '%s\n' "Run 11I output layout regression suite"
node tests/output-11I.mjs

# Run 11J output finishing regression suite
printf '%s\n' "Run 11J output finishing regression suite"
node tests/output-11J.mjs
node tests/output-sampling-number-hotfix.mjs
node tests/device-storage-photo-resume-v0221.mjs
node tests/snapshot-mirror-v0224.mjs
node tests/snapshot-delta-v0225.mjs
node tests/record-persistence-idb-v0227.mjs
node tests/record-persistence-device-check-v0227.mjs
node tests/record-persistence-parallel-v0228.mjs
node tests/parallel-delta-device-check-v0229.mjs
node tests/project-snapshot-transition-v02210.mjs
node tests/project-snapshot-async-gateway-v02211.mjs
node tests/project-snapshot-mirror-audit-v02212.mjs
node tests/project-store-mirror-integration-v02212.mjs
node tests/project-storage-transition-gate-v02213.mjs
node tests/project-store-verified-save-v02214.mjs
node tests/record-persistence-atomic-v02215.mjs
node tests/project-c6-shadow-bridge-v02216.mjs
node tests/finish-register-touch-v02217.mjs
node tests/project-c7-targeted-mirror-v02218.mjs
node tests/project-c8-readiness-v02219.mjs
node tests/project-c8-cutover-preflight-v02220.mjs
node tests/project-c8-queue-durability-v02220.mjs
node tests/project-c8-durable-store-v02220.mjs
node tests/project-c8-legacy-transition-v02220.mjs
node tests/project-c8-opening-v02220.mjs
node tests/project-c8-receive-plan-v02220.mjs
node tests/project-c8-send-ack-v02220.mjs
node tests/project-c8-app-session-v02225.mjs
node tests/ordered-realtime-changes-v02220.mjs
node tests/device-storage-dialog-scroll-v0227.mjs
node tests/storage-cleanup-v0221.mjs
node tests/storage-failure-matrix-v0221.mjs
node tests/photo-upload-failure-matrix-v0221.mjs

# Run 11K building-aware room and record regression suite
printf '%s\n' "Run 11K building-aware room and record regression suite"
node tests/multi-building-11K.mjs

# Run named custom parts regression suite
printf '%s\n' "Run named custom parts regression suite"
node tests/output-11L.mjs

# Verify shared integration contract
printf '%s\n' "Verify shared integration contract"
node tests/integration-shared.mjs
node tests/photo-safety-v0203.mjs
node tests/history-safety-v0204.mjs
node tests/finish-structure-v0205.mjs
node tests/material-r-number-v0206.mjs
node tests/material-save-v0207.mjs
node tests/g1-save-consistency-v0208.mjs
node tests/g2-finish-performance-v0209.mjs
node tests/g3-view-pdf-performance-v02010.mjs
node tests/g4-record-store-notifier-v02011.mjs
node tests/home-startup-sample-v02012.mjs

# Historical multi-building behavior regressions still present on develop
node --check tests/sample-11C.mjs
# 11A imports and executes sample-11C, so it is not executed twice.
node --check tests/multi-building-11D.mjs
node tests/multi-building-11D.mjs
node --check tests/multi-building-11E.mjs
node tests/multi-building-11E.mjs
node --check tests/multi-building-11F-photo.mjs
node tests/multi-building-11F-photo.mjs

# Preserve existing production regression coverage
bash -n tests/run-legacy-regression.sh
bash tests/run-legacy-regression.sh

# Workflow and offline environment-boundary contracts
node tests/workflow-contract.mjs
node tests/environment-boundaries.mjs
