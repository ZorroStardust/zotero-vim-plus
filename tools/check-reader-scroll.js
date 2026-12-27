/* global require, __dirname, console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../content/zoteroVim.js'), 'utf8'),
  context);
const vim = context.ZoteroVim;
vim.isSmoothScrollEnabled = () => true;

for (const dpr of [1, 1.25, 2]) {
  const state = { smoothHold: {} };
  let frame;
  const win = {
    devicePixelRatio: dpr,
    requestAnimationFrame(callback) { frame = callback; return 1; },
    cancelAnimationFrame() { frame = null; },
  };
  let reads = 0;
  let lookups = 0;
  let container = { isConnected: true };
  const moves = [];
  vim.getSmoothScrollConfig = () => {
    reads++;
    return { mode: 'follow', followSpeed: 100 };
  };
  vim._getScrollContainer = () => { lookups++; return container; };
  vim._scrollContainerBy = (target, x, y) => {
    assert.equal(target, container);
    moves.push([x, y]);
  };
  const down = (key, axis, direction) =>
    vim._startSmoothHoldScroll(state, win, { key, axis, direction });
  const up = key => vim._onKeyUp({ key }, state, win);

  down('j', 'y', 1);
  up('j');
  assert.equal(frame, null);
  assert.deepEqual(moves.pop(), [0, 100 / 120]);

  reads = lookups = 0;
  down('k', 'y', -1);
  moves.pop();
  for (let i = 0; i <= 144; i++) frame(100 + i * 1000 / 144);
  assert.equal(reads, 1);
  assert.equal(lookups, 1);
  const distance = moves.reduce((sum, [, y]) => sum + y, 0);
  // First tick uses the 1 ms minimum, followed by one second of scrolling.
  assert.ok(Math.abs(distance + state.smoothHold.carry + 100.1) < 1e-8);
  assert.ok(Math.abs(state.smoothHold.carry) < 1 / dpr);

  down('L', 'x', 1);
  assert.equal(state.smoothHold.carry, 0);
  assert.deepEqual(moves.pop(), [100 / 120, 0]);
  container.isConnected = false;
  container = { isConnected: true };
  frame(1200);
  frame(1220);
  assert.equal(lookups, 3);
  assert.ok(moves.at(-1)[0] > 0);
  up('L');
  assert.equal(state.smoothHold.container, null);
  assert.equal(state.smoothHold.carry, 0);
}
console.log('Reader smooth scrolling checks passed.');
