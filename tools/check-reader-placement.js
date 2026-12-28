/* global require, console, __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const logs = [];
const clones = new WeakSet();
const context = vm.createContext({
  Zotero: { debug: line => logs.push(line), locale: 'en-US' },
  Services: { focus: {}, prefs: { getPrefType: () => 0 } },
  Components: { utils: { cloneInto(value, win) {
    assert.equal(win.native, true);
    const copy = JSON.parse(JSON.stringify(value));
    clones.add(copy);
    return copy;
  } } },
  setTimeout: () => 1, clearTimeout() {},
});
for (const name of ['zoteroVim', 'zoteroVimReader', 'zoteroVimFlash', 'zoteroVimReflow',
  'zoteroVimMain', 'zoteroVimPlacement']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../content', name + '.js'), 'utf8'), context);
}
const z = context.ZoteroVim;
z.getPref = (name, fallback) => name === 'spacekeys.enabled' ? false : fallback;
z._getActiveMainNoteEditorWindow = () => null;
z._stopSmoothHoldScroll = () => {};
z._smoothHoldSpecForEvent = () => null;
z._showStatus = (state, text) => { state.status = text; };
z._updateIndicator = () => {};
z._setMode = (state, mode) => { state.mode = mode; };

function fixture(visual = false) {
  const stats = { scans: 0, measures: 0, reads: 0 };
  const frames = [], writes = [], canvas = { width: 1200, height: 1600 };
  const doc = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null };
  doc.createElement = tag => ({
    tagName: tag.toUpperCase(), style: {}, children: [], ownerDocument: doc,
    set textContent(value) { this.content = value; this.children = []; },
    get textContent() { return this.content; },
    appendChild(child) { child.parentNode = this; this.children.push(child); },
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); },
    focus() { doc.activeElement = this; }, blur() { doc.activeElement = doc.body; },
    setAttribute() {}, closest() { return null; },
    getContext() {
      return { setTransform() {}, drawImage() {}, getImageData(x, y, w, h) {
        stats.scans++;
        assert.ok(w*h <= 300*400);
        const data = new Uint8ClampedArray(w*h*4).fill(238);
        // A figure with no text occupies the upper right.
        for (let j = 0; j < h/2; j++) data.fill(18, (j*w+245)*4, (j+1)*w*4);
        return { data };
      } };
    },
  });
  doc.body = doc.activeElement = doc.createElement('body');
  const page = { renderingState: 3, div: { isConnected: true, dataset: { pageNumber: '1' },
    getBoundingClientRect: () => ({ left: 10, top: 5 }), querySelector: () => canvas },
    viewport: { viewBox: [20, 10, 620, 810], width: 600, height: 800, rotation: 0,
      convertToPdfPoint: (x, y) => [20+x, 810-y], convertToViewportPoint: (x, y) => [x-20, 810-y] },
  };
  const viewer = { currentPageNumber: 1, getPageView: i => i === 0 ? page : null };
  const node = { nodeType: 3, parentElement: { closest: () => page.div } };
  const range = { startContainer: node, endContainer: node, getClientRects: () =>
    [{ left: 110, top: 485, right: 480, bottom: 501, width: 370, height: 16 }] };
  const selection = { rangeCount: 1, getRangeAt: () => range, removeAllRanges() {} };
  const win = { document: doc, innerWidth: 620, innerHeight: 810, getSelection: () => selection,
    focus() {}, requestAnimationFrame: fn => frames.push(fn),
    PDFViewerApplication: { pdfViewer: viewer, pdfDocument: {} } };
  doc.defaultView = win;
  const chars = Array.from({ length: 5000 }, (_, i) => ({
    get rect() {
      stats.reads++;
      const x = 80 + (i%100)*4.2, y = 130 + Math.floor(i/100)*12;
      return [x, y, x+5, y+11];
    },
  }));
  const native = { selectedAnnotationIDs: [] };
  const view = { _iframeWindow: win, _pdfPages: [{ chars }], _annotations: [],
    _tools: { text: { size: 11, color: '#123456' } },
    _getPageLabel: () => 'ix',
    adjustTextAnnotationPosition(a) {
      assert.ok(clones.has(a));
      stats.measures++;
      const [l,,r,t] = a.position.rects[0];
      const size = a.position.fontSize;
      const lines = Math.ceil(a.comment.length * size / (r-l));
      return { rects: [[l, t - lines*size*1.25, r, t]] };
    },
    _onAddAnnotation(a, select) {
      assert.ok(clones.has(a) && select);
      a.id = 'KEY' + writes.length;
      native.selectedAnnotationIDs = [a.id];
      view._annotations.push(a);
      writes.push(a);
      return a;
    },
    _onUpdateAnnotations(list) {
      assert.ok(clones.has(list));
      assert.equal(list.length, 1);
      writes.push(list[0]);
    },
  };
  const reader = { _iframeWindow: { native: true, document: {} }, _internalReader:
    { _state: native, _primaryView: view, _lastView: view } };
  const state = { reader, pdfWin: win, activePdfWin: win, mode: visual ? 'visual' : 'normal',
    keyBuffer: '', countBuffer: '', _pdfViewHandlers: new Map() };
  state.executeAction = action => z._executeAction(action, reader, state, win);
  const press = (key, opts = {}) => {
    const event = { key, target: doc.activeElement, ...opts,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    z._onKeyDown(event, reader, state, win);
    return event;
  };
  const flush = () => { while (frames.length) frames.shift()(); };
  const open = key => {
    press('z'); press(key);
    flush();
    assert.ok(state._placement, logs.slice(-3).join(' ') + ' ' + state.status);
    return state._placement;
  };
  const input = value => {
    state._placement.input.value = value;
    press('Enter', { ctrlKey: true });
    flush();
  };
  return { open, input, press, flush, doc, view, page, stats, state, native, writes, win, canvas };
}

let passed = 0;
function check(title, run) {
  run();
  passed++;
  console.log('  ok  ' + title);
}

check('Space i r pins PDF coordinates on read-only pages without any annotation writes', () => {
  const targets = [];
  z._pinReaderTarget = (state, win, index, rect) => targets.push({ win, index, rect });
  for (const visual of [false, true]) {
    const f = fixture(visual);
    f.native.readOnly = f.view._readOnly = true;
    delete f.view._onAddAnnotation;
    const open = () => { for (const key of ' ir') f.press(key); };
    open();
    assert(f.state._placement.pin);
    f.press('Escape');
    assert(!f.state._placement);
    open();
    if (!visual) {
      f.press('Enter');
      f.press('l');
    }
    f.press('Enter');
    const target = targets.at(-1);
    assert.equal(target.win, f.win);
    assert.equal(target.index, 0);
    assert.equal(target.rect[2] - target.rect[0], visual ? 376 : 34);
    assert.equal(f.writes.length, 0);
    assert.equal(f.state.mode, 'normal');
  }
  assert.equal(targets.length, 2);
  delete z._pinReaderTarget;
});

check('zX measures the draft, skips text, drawings and annotations, writes once', () => {
  const f = fixture(true);
  const p = f.open('X');
  assert.ok(p.editing);
  assert.equal(f.stats.scans, 0);
  assert.ok(z._readerConsumesKey(f.state, 'j', f.win));
  assert.ok(!f.press('j').prevented);
  assert.ok(!f.press('Enter', { ctrlKey: true, isComposing: true }).prevented);
  f.input('编码器仅在训练阶段使用');
  assert.ok(p.sites.length, logs.slice(-3).join(' '));
  assert.ok(p.rect.x >= 480 && p.rect.y >= 400);
  assert.ok(!p.blocked(p.rect.x, p.rect.y, p.rect.w, p.rect.h));
  assert.equal(f.stats.scans, 1);
  assert.equal(f.stats.reads, 5000);
  assert.ok(f.stats.measures <= 8);
  const first = p.rect;
  f.press('Tab'); f.press('Tab', { shiftKey: true });
  assert.equal(p.rect, first);
  f.press('s'); assert.equal(p.rect, p.sites[1]);
  f.press('a'); assert.equal(p.rect, first);
  assert.equal(f.writes.length, 0);
  f.press('Enter');
  assert.equal(f.writes.length, 1);
  const a = f.writes[0];
  assert.equal(a.type, 'text');
  assert.equal(a.pageLabel, 'ix');
  assert.equal(a.color, '#123456');
  assert.equal(a.position.fontSize, 11);
  assert.equal(a.position.rotation, 0);
  assert.equal(a.comment, '编码器仅在训练阶段使用');
  assert.match(a.sortIndex, /^00000\|\d{6}\|\d{5}$/);
  assert.deepEqual(a.position.rects[0], [20 + first.x, 810 - first.y - first.h,
    20 + first.x + first.w, 810 - first.y]);
  assert.equal(f.doc.body.children.length, 0);
  const next = f.open('X');
  f.input('下一条');
  assert.ok(next.blocked(first.x, first.y, first.w, first.h));
  assert.equal(f.stats.scans, 1);
  f.press('Escape');
  assert.equal(f.writes.length, 1);
});

check('zn and zx support manual grid, counts, editing and native comments', () => {
  for (const key of ['n', 'x']) {
    const f = fixture();
    const p = f.open(key);
    f.press('g'); f.press('a'); f.press('g'); f.press('s');
    const x = p.rect.x;
    f.press('5'); f.press('l'); f.press('ArrowLeft');
    assert.equal(p.rect.x, x+19);
    f.press('Enter');
    f.input('draft');
    assert.equal(f.writes.length, 0);
    f.press('Enter');
    const a = f.writes[0];
    assert.equal(a.type, key === 'n' ? 'note' : 'text');
    assert.equal(a.comment, 'draft');
    if (key === 'n') assert.equal(a.position.rects[0][2] - a.position.rects[0][0], 22);
  }
});

check('zv anchors a visual area or two grid corners, with no pixel scan', () => {
  for (const visual of [false, true]) {
    const f = fixture(visual);
    const p = f.open('v');
    if (!visual) {
      f.press('g'); f.press('q'); f.press('Enter');
      f.press('g'); f.press('c'); f.press('o'); f.press('j');
      assert.ok(p.rect.w > 350 && p.rect.h > 480);
    }
    assert.equal(f.writes.length, 0);
    f.press('Enter');
    assert.equal(f.stats.scans, 0);
    assert.equal(f.writes[0].type, 'image');
    if (visual) assert.deepEqual(f.writes[0].position.rects[0], [117,311,493,333]);
  }
});

check('ze preserves identity, defers updates and rejects stale selection or read-only targets', () => {
  const f = fixture();
  f.open('X'); f.input('one'); f.press('Enter');
  const a = f.writes[0];
  const p = f.open('e');
  const w = p.rect.w;
  f.press('L'); f.press('+'); f.press('i'); f.input('two');
  assert.equal(f.writes.length, 1);
  assert.equal(p.rect.w, w+4);
  f.press('Enter');
  assert.equal(f.writes[1].id, a.id);
  assert.equal(f.writes[1].position.fontSize, 12);
  assert.equal(f.writes[1].comment, 'two');
  f.open('e');
  a.comment = 'external change';
  f.press('Enter');
  assert.equal(f.writes.length, 2);
  f.open('e');
  f.native.readOnly = true;
  f.press('Enter');
  assert.equal(f.writes.length, 2);
  assert.equal(f.state._placement, null);
  f.press('z'); f.press('v');
  assert.ok(!f.state._placement);
});

check('cancelled or replaced views cannot paint or save a pending plan', () => {
  const f = fixture();
  f.open('X');
  f.press('Enter', { ctrlKey: true });
  assert.ok(f.state._placement.editing);
  f.state._placement.input.value = 'text';
  f.press('Enter', { ctrlKey: true });
  f.press('Escape'); f.flush();
  assert.equal(f.stats.reads, 0);
  f.open('v');
  f.page.div.isConnected = false;
  f.press('Enter');
  assert.equal(f.state._placement, null);
  assert.equal(f.writes.length, 0);
  assert.equal(f.doc.body.children.length, 0);
});

check('scanned page without accessible pixels never claims a safe candidate', () => {
  const f = fixture();
  f.view._pdfPages[0].chars = [];
  f.canvas.width = 0;
  const p = f.open('X');
  f.input('short');
  assert.equal(p.sites.length, 0);
  assert.match(p.status.textContent, /Unverified/);
  f.press('Escape');
});

check('zX fits a Chinese note in a cropped right margin and saves the preview size', () => {
  const f = fixture(true);
  f.view._tools.text.size = 14;
  f.win.innerWidth = 500;
  const container = { clientWidth: 500, scrollWidth: 620, scrollLeft: 0 };
  f.win.PDFViewerApplication.pdfViewer.container = container;
  f.page.div.getBoundingClientRect = () => ({ left: 10 - container.scrollLeft, top: 5 });
  // Two columns of text with less than 48 pt free at either side.
  f.view._pdfPages[0].chars = [{ rect: [70, 10, 570, 810] }];
  const p = f.open('X');
  f.input('这里的lowcost其实也并不lowcost，实际上价格依旧昂贵');
  assert.ok(p.sites.length >= 2);
  const first = p.rect;
  assert.ok(first.x >= 550 && first.w < 48);
  assert.ok(p.size >= 8 && p.size < 14);
  assert.ok(!p.blocked(first.x, first.y, first.w, first.h));
  assert.ok(container.scrollLeft > 0);
  z._refreshPlacement(f.state, f.win);
  assert.ok(first.x + first.w <= p.visible.x + p.visible.w);
  f.press('Tab');
  assert.equal(p.size, p.rect.size);
  z._refreshPlacement(f.state, f.win);
  f.press('a');
  assert.equal(p.size, first.size);
  f.press('Enter');
  assert.equal(f.writes[0].position.fontSize, first.size);
  assert.equal(f.view._tools.text.size, 14);
  assert.equal(f.stats.scans, 1);
  assert.ok(f.stats.measures <= 16);
});

check('scaled native textarea wrapping reserves the final line and ze repairs short boxes', () => {
  const f = fixture(true);
  f.page.viewport.scale = 2;
  let probes = 0;
  f.page.div.children = [];
  f.page.div.appendChild = node => {
    assert.equal(node.className, 'textAnnotation');
    assert.match(node.style.cssText, /visibility:hidden/);
    node.parentNode = f.page.div;
    f.page.div.children.push(node);
    node.scrollHeight = 166;
    probes++;
  };
  const p = f.open('X');
  f.input('虽然说是low cost,但是机械臂的价格');
  assert.ok(probes > 0);
  assert.equal(f.page.div.children.length, 0);
  assert.ok(p.rect.h >= 84);
  const before = probes;
  f.press('j'); f.press('k');
  assert.equal(probes, before);
  f.press('Enter');
  const r = f.writes[0].position.rects[0];
  assert.ok(r[3] - r[1] >= 84);
  r[1] = r[3] - 50;
  const edit = f.open('e');
  assert.ok(edit.rect.h >= 84);
  assert.equal(f.writes.length, 1);
  f.press('Enter');
  const corrected = f.writes[1].position.rects[0];
  assert.ok(corrected[3] - corrected[1] >= 84);
});

check('zx and zX automatically fit a delayed native editor only when clipped and unchanged', () => {
  for (const key of ['x', 'X']) {
    for (const mode of ['overflow', 'fits', 'edited', 'missing']) {
      const f = fixture(true);
      const p = f.open(key);
      if (key === 'x') f.press('Enter');
      f.input('low cost 机械臂');
      f.press('Enter');
      const a = f.writes[0];
      let reads = 0;
      f.page.div.querySelectorAll = () => ++reads < 3 || mode === 'missing' ? [] :
        [{ getAttribute: () => a.id, clientHeight: 100, scrollHeight: mode === 'fits' ? 100 : 140 }];
      if (mode === 'edited') a.comment = 'changed';
      f.flush();
      assert.equal(f.state._pendingTextFit, null);
      assert.ok(reads <= 12);
      assert.equal(f.writes.length, mode === 'overflow' ? 2 : 1);
      if (mode === 'overflow') {
        const fixed = f.writes[1];
        assert.equal(fixed.id, a.id);
        const [l,b,r,t] = fixed.position.rects[0];
        assert.equal(r-l, p.rect.w);
        assert.ok(t-b > p.rect.h);
      }
    }
  }
});

check('ze Enter uses live overflow without changing width or growing a fitted box', () => {
  const f = fixture();
  f.open('X'); f.input('虽然说是low cost，但是实际价格'); f.press('Enter');
  const a = f.writes[0];
  const rect = a.position.rects[0];
  rect[1] = rect[3] - 60;
  const editor = { getAttribute: () => a.id, scrollHeight: 160, clientHeight: 120 };
  f.page.div.querySelectorAll = () => [{ ...editor, getAttribute: () => 'OTHER' }, editor];
  const p = f.open('e');
  assert.equal(p.rect.h, 81);
  f.press('Enter');
  const saved = f.writes[1].position;
  assert.deepEqual(saved.rects[0], [rect[0], rect[3]-81, rect[2], rect[3]]);
  a.position = saved;
  editor.clientHeight = editor.scrollHeight = 162;
  assert.equal(f.open('e').rect.h, 81);
  f.press('Escape');
});

check('long text uses a wide margin and concurrent annotations require a fresh confirmation', () => {
  const f = fixture(true);
  const p = f.open('X');
  f.input('长段落'.repeat(60));
  assert.ok(p.rect.w >= 250 && p.sites.length);
  assert.ok(p.rect.y < 80 || p.rect.y >= 680);
  f.native.annotations = [{ id: 'another', position: { pageIndex: 0,
    rects: [[20, 10, 620, 810]] } }];
  f.press('Enter');
  assert.equal(f.writes.length, 0);
  assert.ok(p.blocked(p.rect.x, p.rect.y, p.rect.w, p.rect.h));
  f.press('Escape');
  const crowded = f.open('X');
  f.input('short');
  assert.ok(crowded.noSpace);
  f.press('Enter');
  assert.equal(f.writes.length, 0);
  f.press('Escape');
});

check('hidden ink and rotated text are obstacles, stale page rasters are not reused', () => {
  const f = fixture();
  f.native.annotations = [
    { id: 'ink', _hidden: true, position: { pageIndex: 0, paths: [[530, 70, 565, 90]] } },
    { id: 'text', position: { pageIndex: 0, rotation: 90, rects: [[30, 40, 50, 105]] } },
  ];
  const p = f.open('n');
  assert.ok(p.blocked(525, 730, 4, 4));
  assert.ok(p.blocked(32, 734, 4, 4));
  f.press('Escape');
  f.canvas.width++;
  f.open('n');
  assert.equal(f.stats.scans, 2);
  f.press('Escape');
});

check('warm planning reuses page pixels and character coordinates', () => {
  const f = fixture();
  const samples = [];
  for (let i = 0; i < 10; i++) {
    f.open('X');
    const start = performance.now();
    f.input('warm');
    if (i) samples.push(performance.now() - start);
    f.press('Escape');
  }
  assert.equal(f.stats.scans, 1);
  assert.equal(f.stats.reads, 5000);
  const median = samples.sort((a, b) => a-b)[4];
  console.log('  warm placement mock median ' + median.toFixed(2) + ' ms');
  assert.ok(median < 20);
});

check('5000-glyph planning and movement budgets include simulated pixel analysis', () => {
  const times = [], moves = [];
  for (let i = 0; i < 9; i++) {
    const f = fixture(true);
    const p = f.open('X');
    let start = performance.now();
    f.input('编码器仅在训练阶段使用。'.repeat(5));
    times.push(performance.now() - start);
    assert.ok(p.sites.length);
    const old = { ...f.stats };
    start = performance.now();
    for (let j = 0; j < 100; j++) f.press(j % 2 ? 'l' : 'h');
    moves.push((performance.now() - start) / 100);
    assert.deepEqual(f.stats, old);
    f.press('Escape');
  }
  const median = values => values.sort((a,b) => a-b)[4];
  console.log('  placement mock median ' + median(times).toFixed(2) + ' ms, movement '
    + median(moves).toFixed(3) + ' ms/key');
  assert.ok(median(times) < 100 && median(moves) < 16);
});
console.log('Reader placement checks passed (' + passed + ' cases).');
