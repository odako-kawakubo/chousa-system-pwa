import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openModal, closeModal } from '../src/js/ui/modal.js';

function fakeModal(id, lock) {
  const classes = new Set();
  return {
    id, dataset: lock ? { lockBackgroundScroll: '1' } : {},
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    }
  };
}
const storage = fakeModal('deviceStorageUsageModal', true);
const project = fakeModal('sharedProjectModal', false);
const plain = fakeModal('otherModal', false);
const modals = { [storage.id]: storage, [project.id]: project, [plain.id]: plain };
const body = { style: { position: 'relative', top: '2px', width: '90%', overflow: 'auto' } };
const root = { style: { overflow: 'scroll' } };
let restoredScroll = null;
globalThis.document = { body, documentElement: root, getElementById: id => modals[id] || null };
globalThis.window = { scrollY: 245, scrollTo: (x, y) => { restoredScroll = [x, y]; } };

openModal('deviceStorageUsageModal');
assert.equal(storage.classList.contains('open'), true);
assert.equal(body.style.position, 'fixed');
assert.equal(body.style.top, '-245px');
assert.equal(body.style.overflow, 'hidden');
assert.equal(root.style.overflow, 'hidden');
openModal('deviceStorageUsageModal'); // repeated open must not overwrite original scroll state
closeModal('deviceStorageUsageModal');
assert.equal(storage.classList.contains('open'), false);
assert.deepEqual(body.style, { position: 'relative', top: '2px', width: '90%', overflow: 'auto' });
assert.equal(root.style.overflow, 'scroll');
assert.deepEqual(restoredScroll, [0, 245]);

openModal('otherModal');
assert.equal(plain.classList.contains('open'), true);
assert.equal(body.style.position, 'relative');
closeModal('otherModal');
assert.equal(body.style.position, 'relative');

// Existing project dialog behavior is preserved.
window.scrollY = 38;
openModal('sharedProjectModal');
assert.equal(body.style.position, 'fixed');
closeModal('sharedProjectModal');
assert.equal(body.style.position, 'relative');
assert.deepEqual(restoredScroll, [0, 38]);

const ui = readFileSync(new URL('../src/js/ui/sync-ui.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/css/layout.css', import.meta.url), 'utf8');
assert.match(ui, /modal\.dataset\.lockBackgroundScroll\s*=\s*'1'/);
assert.match(ui, /id="runRecordPersistenceDeviceTestButton"/);
assert.match(css, /#deviceStorageUsageModal\s*>\s*\.shared-project-card\s*>\s*\.manual-offline-message\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;[^}]*-webkit-overflow-scrolling:\s*touch;/s);
console.log('device storage dialog scroll: background lock, restore and scoped scroll area PASS');
