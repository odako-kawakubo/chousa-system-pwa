import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/js/finish-table/finish-table-interactions.js', import.meta.url), 'utf8');
const from = source.indexOf("  // 候補／登録ボタンを押した瞬間");
const to = source.indexOf("  root.addEventListener('focusin'", from);
assert(from >= 0 && to > from, 'production pointer handlers must be available');
// Execute the actual event wiring (not a rewritten imitation). Inject only the UI activation callback.
const pointerHandlers = source.slice(from, to);
let clock = 1000;
const events = new Map();
const activations = [];
const root = {
  addEventListener(type, handler) {
    if (!events.has(type)) events.set(type, []);
    events.get(type).push(handler);
  }
};
const setup = new Function('root', 'handleFinishActivation', 'performance',
  'const PEN_DRAG_THRESHOLD_PX=12, PEN_CLICK_SUPPRESS_MS=500;' +
  'let activationPointer=null, ignoreNextPointerClick=false, ignorePointerClickUntil=0, ignoredPointerTarget=null;\n' +
  pointerHandlers
);
setup(root, (target) => activations.push(target.label), { now: () => clock });

function target(label, action='register') {
  const selectors = {
    register: '[data-action="register-material"]',
    candidate: '[data-candidate-index]',
    other: '[data-action="add-row"]'
  };
  const el = {
    label,
    closest(selector) {
      if (selector === '.finish-table-scroll') return null;
      return selector.includes(selectors[action]) ? el : null;
    },
    contains(other) { return other === el; }
  };
  return el;
}
function send(type, el, options={}) {
  let prevented = false;
  const event = {
    target: el, pointerType: options.pointerType ?? 'touch', pointerId: options.pointerId ?? 1,
    clientX: options.clientX ?? 0, clientY: options.clientY ?? 0,
    preventDefault() { prevented=true; }
  };
  for (const fn of events.get(type)||[]) fn(event);
  return prevented;
}
function gesture(pointerType, el, {click=true,drag=false}={}) {
  send('pointerdown', el, {pointerType});
  if (drag) send('pointermove', el, {pointerType,clientX:50});
  send('pointerup', el, {pointerType,clientX:drag?50:0});
  if (click) send('click', el, {pointerType});
}
const register=target('register');
const candidate=target('candidate','candidate');
const ordinary=target('ordinary','other');

// iPad/iPhone Safari finger tap can suppress synthetic click after pointerdown.preventDefault.
assert.equal(send('pointerdown',register),true,'register retains editing focus');
send('pointerup',register);
assert.deepEqual(activations,['register'],'finger must register without click');
send('click',register);
assert.deepEqual(activations,['register'],'later synthetic click must not register twice');

// Finger-selected candidate has the same focus-preservation and one-commit guarantee.
gesture('touch',candidate);
assert.deepEqual(activations,['register','candidate']);

// No synthetic click at all: the following separate finger tap still executes.
gesture('touch',register,{click:false});
gesture('touch',register,{click:false});
assert.deepEqual(activations.slice(-2),['register','register']);

// The missing synthetic click must not suppress another control's click.
send('click',ordinary);
assert.equal(activations.at(-1),'ordinary');

// Drag/cancel must not commit or subsequently double commit.
const countBeforeDrag=activations.length;
gesture('touch',register,{drag:true});
assert.equal(activations.length,countBeforeDrag);
send('pointerdown',register);
send('pointercancel',register);
send('click',register); // Cancelled gesture on iOS normally has no click; do not trust this as a registration test.

// Pencil remains direct pointerup, and mouse remains normal click.
const pencil=target('pencil');
gesture('pen',pencil);
assert.equal(activations.filter(x=>x==='pencil').length,1);
const mouse=target('mouse');
gesture('mouse',mouse);
assert.equal(activations.filter(x=>x==='mouse').length,1);

// Unrelated finger UI must not be changed to a pointerup action.
const otherTouch=target('other-touch','other');
send('pointerdown',otherTouch);
send('pointerup',otherTouch);
assert.equal(activations.filter(x=>x==='other-touch').length,0);
send('click',otherTouch);
assert.equal(activations.filter(x=>x==='other-touch').length,1);
assert.match(source,/registerMaterialForCell\(roomKeyValue, partIndex, row, pendingName, runRecordTransaction\)/);
console.log('v0.2.2.17 iOS finger register/candidate pointerup, duplicate click, Pencil/mouse, drag and unrelated control PASS');
