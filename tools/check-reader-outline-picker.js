/* global require, __dirname, console, process, setImmediate */
// Issue #7: tree-local search, full-depth fuzzy matching, focus restoration,
// native input isolation, split-pane destinations and async popup ownership.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const clones = [];
const notices = [];
const clipboard = [];
const context = vm.createContext({
  Zotero: { debug() {}, locale: 'en-US' },
  Services: { focus: {}, prefs: { getPrefType: () => 0 } },
  Components: { classes: { '@mozilla.org/widget/clipboardhelper;1': {
    getService: () => ({ copyString: text => clipboard.push(text) }),
  } }, interfaces: {}, utils: {
    unwrap: value => value, exportFunction: fn => fn,
    waiveXrays: value => value.content,
    cloneInto(value, target) {
      const copy = JSON.parse(JSON.stringify(value));
      clones.push({ value: copy, target });
      return copy;
    },
  } },
  setTimeout: () => 1, clearTimeout() {},
});
for (const file of ['zoteroVim.js', 'zoteroVimReader.js', 'zoteroVimMain.js',
  'zoteroVimFlash.js', 'zoteroVimLinks.js', 'zoteroVimPageGrid.js',
  'zoteroVimNavigation.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../content', file), 'utf8'), context);
}
const z = context.ZoteroVim;
z._getActiveMainNoteEditorWindow = () => null;
z.getPref = (_name, fallback) => fallback;
z._showStatus = (_state, text) => notices.push(text);
z._stopSmoothHoldScroll = () => {};
z._smoothHoldSpecForEvent = () => null;
const settle = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function document() {
  const doc = { querySelector: () => null, querySelectorAll: () => [],
    getElementById: () => null, listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] || []).filter(listener => listener !== fn);
    },
    emit(type, event) { for (const fn of this.listeners[type] || []) fn(event); },
  };
  doc.createElementNS = (_ns, tag) => ({
    tagName: tag.toUpperCase(), ownerDocument: doc, children: [], parentNode: null,
    style: {}, listeners: {}, attributes: {}, value: '', scrollTop: 0, scrollCount: 0,
    get firstChild() { return this.children[0] || null; },
    get isConnected() { return this === doc.body || !!this.parentNode?.isConnected; },
    appendChild(child) {
      if (child.fragment) {
        for (const node of [...child.children]) this.appendChild(node);
      } else {
        if (child.parentNode) child.parentNode.removeChild(child);
        this.children.push(child);
        child.parentNode = this;
      }
      return child;
    },
    removeChild(child) {
      if (child.contains(doc.activeElement)) doc.activeElement = doc.body;
      this.children.splice(this.children.indexOf(child), 1);
      child.parentNode = null;
    },
    remove() { this.parentNode?.removeChild(this); },
    contains(other) {
      for (let node = other; node; node = node.parentNode) {
        if (node === this) return true;
      }
      return false;
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    emit(type, event = {}) {
      const value = { type, target: this, button: 0,
        preventDefault() { this.prevented = true; }, ...event };
      doc.emit(type, value);
      this.listeners[type]?.(value);
      return value;
    },
    focus() {
      doc.activeElement = this;
      context.Services.focus.focusedWindow = doc.defaultView;
      doc.emit('focusin', { target: this });
    },
    blur() { if (doc.activeElement === this) doc.body.focus(); },
    scrollIntoView() { this.scrollCount++; },
    querySelector: () => null,
  });
  doc.createDocumentFragment = () => Object.assign(doc.createElementNS('', 'fragment'),
    { fragment: true });
  doc.body = doc.createElementNS('', 'body');
  doc.activeElement = doc.body;
  return doc;
}

function outline() {
  return [
    { title: 'Chapter One', dest: [0, { name: 'XYZ' }, 0, 100, null], items: [
      { title: 'Methods', dest: [2, { name: 'Fit' }], items: [
        { title: 'Deep 中文 heading', dest: [4, { name: 'Fit' }], items: [] },
      ] },
    ] },
    { title: 'Chapter Two', dest: 'chapter-two', items: [
      { title: 'Methods', dest: [8, { name: 'Fit' }], items: [] },
    ] },
  ];
}

function pane(getOutline = async () => outline()) {
  const doc = document();
  const calls = [];
  const forwarded = [];
  let history = 0;
  const app = {
    pdfDocument: { numPages: 20, getOutline, getDestination: async () => [6, { name: 'Fit' }] },
    pdfViewer: { currentPageNumber: 1, pagesCount: 20 },
    pdfLinkService: {
      getDestinationHash(dest) {
        if (typeof dest === 'object') assert.ok(clones.some(entry => entry.value === dest));
        return typeof dest === 'string' ? '#nameddest=' + dest : '#page=' + (dest[0] + 1);
      },
      setHash(hash) { calls.push(hash); },
    },
  };
  const win = { document: doc, PDFViewerApplication: app, focusCount: 0,
    focus() { this.focusCount++; context.Services.focus.focusedWindow = win; },
    addEventListener() {}, removeEventListener() {} };
  doc.defaultView = win;
  const view = { _iframeWindow: win, navigateToNextPage() {},
    _onKeyDown: event => forwarded.push(event.key),
    _textAnnotationFocused: () => false, _pushHistoryPoint: () => { history++; } };
  return { win, doc, app, calls, forwarded, view, get history() { return history; } };
}

function fixture(getOutline) {
  const primary = pane(getOutline);
  const secondary = pane();
  const reader = { _iframeWindow: { document: document() }, _internalReader: {
    _primaryView: primary.view, _secondaryView: secondary.view, _lastView: primary.view,
    splitType: 'vertical',
  } };
  const state = { mode: 'normal', keyBuffer: '', countBuffer: '', pdfWin: primary.win,
    reader, activePdfWin: primary.win, _outlinePicker: null, outlineExplorerOpen: false,
    outlineExplorerSelected: 0, outlineExplorerTree: null, _pdfViewHandlers: new Map() };
  state.executeAction = (action, count) => z._executeAction(action, reader, state,
    state.activePdfWin, count);
  primary.doc.body.focus();
  return { primary, secondary, reader, state };
}

function key(f, value, modifiers = {}, pane = f.primary) {
  const event = { key: value, target: pane.doc.activeElement, ...modifiers,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; } };
  z._onKeyDown(event, f.reader, f.state, pane.win);
  return event;
}

function input(popup, value) {
  popup.input.value = value;
  popup.input.emit('input');
}

function prepareLinkPane(pane) {
  const { doc, win, app } = pane;
  doc.createElement = tag => doc.createElementNS('', tag);
  const div = doc.createElement('div');
  div.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 800 });
  doc.body.appendChild(div);
  win.innerWidth = 600;
  win.innerHeight = 480;
  app.pdfViewer._getVisiblePages = () => ({ views: [{ id: 1 }] });
  app.pdfViewer.getPageView = () => ({
    div, viewport: { width: 600, height: 800, convertToViewportPoint: (x, y) => [x, 800 - y] },
  });
  return pane;
}

let passed = 0;
async function check(label, fn) {
  await fn();
  passed++;
  console.log('  ok  ' + label);
}

async function main() {
  await check('Space+fh is remappable and opens a focused picker in the event pane', async () => {
    for (const remap of [false, true]) {
      z.getPref = (name, fallback) => name === 'bindings' && remap
        ? JSON.stringify({ 'normal: fh': null, 'normal: ft': 'readerOutlinePick' }) : fallback;
      const f = fixture();
      for (const value of remap ? ' ft' : ' fh') {
        assert.equal(key(f, value, {}, f.secondary).prevented, true);
      }
      await settle();
      const popup = f.state._outlinePicker;
      assert.equal(popup.pdfWin, f.secondary.win);
      assert.equal(f.secondary.doc.activeElement, popup.input);
      assert.equal(popup.loading, false);
      assert.equal(f.state.mode, 'normal');
      assert.equal(z._readerConsumesKey(f.state, 'r', f.secondary.win), true);
      z._closeReaderOutlinePicker(f.state);
    }
    z.getPref = (_name, fallback) => fallback;
  });

  await check('both entry points start at the reading chapter in their own pane, including collapsed children', async () => {
    for (const fromOutline of [false, true]) {
      for (const origin of ['primary', 'secondary']) {
        const f = fixture();
        f.primary.app.pdfViewer.currentPageNumber = 5;
        f.secondary.app.pdfViewer.currentPageNumber = 8;
        const pane = f[origin];
        let tree;
        if (fromOutline) {
          await z._openReaderOutlineExplorer(f.state, f.reader, pane.win);
          tree = f.state._outlineExplorerOverlay;
          f.state.outlineExplorerTree[0].expanded = false;
          z._refreshReaderOutlineExplorer(f.state);
          f.state.outlineExplorerSelected = 0; // Deliberately different from the reading chapter.
          f.state._outlineExplorerList.scrollTop = 93;
        }
        // The other pane and Zotero's last-view state must not decide the location.
        f.reader._internalReader._lastView = f.primary.view;
        context.Services.focus.focusedWindow = f.primary.win;
        await z._openReaderOutlinePicker(f.state, f.reader, pane.win, fromOutline);
        const popup = f.state._outlinePicker;
        assert.equal(popup.filtered[popup.selected].entry.title,
          origin === 'primary' ? 'Deep 中文 heading' : 'Chapter Two');
        assert.ok(popup.rows[popup.selected].scrollCount > 0);
        assert.equal(pane.doc.activeElement, popup.input);
        assert.deepEqual(f.primary.calls, []);
        assert.deepEqual(f.secondary.calls, []);
        assert.equal(f.primary.app.pdfViewer.currentPageNumber, 5);
        assert.equal(f.secondary.app.pdfViewer.currentPageNumber, 8);
        z._closeReaderOutlinePicker(f.state);
        if (tree) {
          assert.equal(f.state._outlineExplorerOverlay, tree);
          assert.equal(f.state.outlineExplorerSelected, 0);
          assert.equal(f.state.outlineExplorerTree[0].expanded, false);
          assert.equal(f.state._outlineExplorerList.scrollTop, 93);
        }
      }
    }
  });

  await check('opening the tree reveals a deep current chapter by expanding only its parent path', async () => {
    const f = fixture();
    f.state.outlineExplorerTree = await z._fetchReaderOutlineTree(f.reader, f.primary.win);
    const tree = f.state.outlineExplorerTree;
    tree[0].expanded = false;
    tree[0].children[0].expanded = false;
    tree[1].expanded = false;
    f.primary.app.pdfViewer.currentPageNumber = 5;
    for (const value of ' e') key(f, value);
    await settle();
    const selected = f.state.outlineExplorerVisible[f.state.outlineExplorerSelected];
    assert.equal(selected.title, 'Deep 中文 heading');
    assert.equal(tree[0].expanded, true);
    assert.equal(tree[0].children[0].expanded, true);
    assert.equal(tree[1].expanded, false);
    assert.ok(f.state._outlineExplorerList.children[f.state.outlineExplorerSelected].scrollCount > 0);
    assert.equal(f.primary.doc.activeElement, f.state._outlineExplorerOverlay);
    assert.equal(f.primary.app.pdfViewer.currentPageNumber, 5);
    assert.deepEqual(f.primary.calls, []);

    z._closeReaderOutlineExplorer(f.state);
    f.secondary.app.pdfViewer.currentPageNumber = 9;
    context.Services.focus.focusedWindow = f.primary.win;
    for (const value of ' e') key(f, value, {}, f.secondary);
    await settle();
    const current = f.state.outlineExplorerVisible[f.state.outlineExplorerSelected];
    assert.equal(current, tree[1].children[0]);
    assert.equal(tree[1].expanded, true);
    assert.equal(tree[0].children[0].expanded, true); // Other branches retain their state.
    assert.equal(f.state._outlineExplorerPdfWin, f.secondary.win);
    assert.equal(f.secondary.doc.activeElement, f.state._outlineExplorerOverlay);
    assert.deepEqual(f.secondary.calls, []);
  });

  await check('the tree insets its own PDF until closed, including during heading search', async () => {
    const f = fixture();
    const resizeInsets = [];
    const attachViewport = (pane, left = '', priority = '') => {
      const container = pane.doc.createElementNS('', 'div');
      pane.doc.body.appendChild(container);
      Object.assign(container.style, {
        getPropertyValue: () => left,
        getPropertyPriority: () => priority,
        setProperty(_property, value, importance) { left = value; priority = importance; },
        removeProperty() { left = ''; priority = ''; },
      });
      pane.app.pdfViewer.container = container;
      pane.win.Event = class { constructor(type) { this.type = type; } };
      pane.win.dispatchEvent = event => {
        assert.equal(event.type, 'resize');
        resizeInsets.push({ pane, left });
      };
      return container.style;
    };
    const primaryStyle = attachViewport(f.primary);
    const secondaryStyle = attachViewport(f.secondary, '2px', 'important');
    for (const value of ' e') key(f, value, {}, f.secondary);
    await settle();
    const inset = secondaryStyle.getPropertyValue('left');
    assert.equal(inset, 'min(320px, 40vw)');
    assert.ok(f.state._outlineExplorerOverlay.style.cssText.includes('width:' + inset + ';'));
    assert.equal(primaryStyle.getPropertyValue('left'), '');
    key(f, '/', {}, f.secondary);
    await settle();
    assert.ok(f.state._outlinePicker);
    assert.equal(secondaryStyle.getPropertyValue('left'), inset);
    key(f, 'Escape', {}, f.secondary);
    assert.equal(secondaryStyle.getPropertyValue('left'), inset);
    key(f, 'Escape', {}, f.secondary);
    assert.equal(secondaryStyle.getPropertyValue('left'), '2px');
    assert.equal(secondaryStyle.getPropertyPriority('left'), 'important');
    assert.deepEqual(resizeInsets, [{ pane: f.secondary, left: inset },
      { pane: f.secondary, left: '2px' }]);
  });

  await check('PDF zoom bindings target the event pane and leave native modifiers alone', () => {
    const f = fixture();
    const pane = f.secondary;
    const calls = [];
    for (const method of ['zoomIn', 'zoomOut', 'zoomPageHeight', 'zoomPageWidth', 'zoomReset']) {
      pane.view[method] = () => calls.push(method);
    }
    z._patchReaderKeyForwarding(f.reader, f.state);
    for (const sequence of ['+', '=', '-', ' zp', ' zw', ' z0']) {
      for (const value of sequence) {
        pane.view._onKeyDown({ key: value });
        assert.equal(key(f, value, {}, pane).prevented, true);
      }
    }
    assert.deepEqual(calls, ['zoomIn', 'zoomIn', 'zoomOut', 'zoomPageHeight', 'zoomPageWidth',
      'zoomReset']);
    assert.deepEqual(pane.forwarded, []);
    assert.equal(key(f, '-', { ctrlKey: true }, pane).prevented, undefined);
    for (const value of ' zp') key(f, value);
    assert.equal(f.primary.app.pdfViewer.currentScaleValue, 'page-fit');
    for (const value of ' z0') key(f, value);
    assert.equal(f.primary.app.pdfViewer.currentScaleValue, 'page-width');
    const original = z.getPref;
    try {
      z.getPref = (name, fallback) => name === 'bindings'
        ? JSON.stringify({ 'normal:+': null, 'normal: zt': 'zoomIn' }) : fallback;
      assert.equal(key(f, '+', {}, pane).prevented, undefined);
      for (const value of ' zt') key(f, value, {}, pane);
      assert.equal(calls.length, 7);
      assert.equal(calls.at(-1), 'zoomIn');
    } finally {
      z.getPref = original;
    }
  });

  await check('native zoom keys work once in the outline pane with tree or PDF focus', async () => {
    const f = fixture();
    const { primary, secondary, state } = f;
    const viewer = secondary.app.pdfViewer;
    const zoomCalls = [];
    secondary.app.zoomIn = () => zoomCalls.push('in');
    secondary.app.zoomOut = () => zoomCalls.push('out');
    primary.app.pdfViewer.currentScaleValue = 'auto';
    for (const value of ' e') key(f, value, {}, secondary);
    await settle();
    const tree = state._outlineExplorerOverlay;
    assert.equal(secondary.doc.activeElement, tree);
    z._patchReaderKeyForwarding(f.reader, state);
    const zoomKeys = [
      ['0', 'Digit0', false, 'fit'],
      ['０', 'Digit0', false, 'fit'],
      ['-', 'Minus', false, 'out'],
      ['-', 'NumpadSubtract', false, 'out'],
      ['=', 'Equal', false, 'in'],
      ['＝', 'Equal', false, 'in'],
      ['+', 'Equal', true, 'in'],
      ['=', 'Equal', true, 'in'],
      ['+', 'NumpadAdd', false, 'in'],
    ];
    for (const focused of [true, false]) {
      if (!focused) key(f, 'l', { ctrlKey: true }, secondary);
      assert.equal(z._readerOutlineExplorerFocused(state, secondary.win), focused);
      for (const [value, code, shiftKey, action] of zoomKeys) {
        const options = { ctrlKey: true, code, shiftKey };
        viewer.currentScaleValue = 'auto';
        zoomCalls.length = 0;
        secondary.view._onKeyDown({ key: value, ...options });
        assert.equal(key(f, value, options, secondary).prevented, true);
        assert.equal(viewer.currentScaleValue, action === 'fit' ? 'page-width' : 'auto');
        assert.deepEqual(zoomCalls, action === 'fit' ? [] : [action]);
      }
    }
    assert.deepEqual(secondary.forwarded, []);
    assert.equal(state._outlineExplorerOverlay, tree);
    const modifier = { ctrlKey: true, code: 'Equal' };
    assert.equal(key(f, '=', modifier, primary).prevented, undefined);
    assert.equal(primary.app.pdfViewer.currentScaleValue, 'auto');
    z._closeReaderOutlineExplorer(state);
    secondary.view._onKeyDown({ key: '=', ...modifier });
    assert.deepEqual(secondary.forwarded, ['=']);
    assert.equal(key(f, '=', modifier, secondary).prevented, undefined);
  });

  await check('tree and picker agree on same-page chapters and newly opened trees use the new reading position', async () => {
    const f = fixture(async () => [{ title: 'Root', dest: [0, { name: 'Fit' }], items: [
      { title: 'Earlier', dest: [2, { name: 'XYZ' }, 0, 700, null], items: [
        { title: 'Current', dest: [2, { name: 'XYZ' }, 0, 450, null], items: [
          { title: 'Later', dest: [2, { name: 'XYZ' }, 0, 200, null] },
        ] },
      ] },
    ] }]);
    Object.assign(f.primary.app.pdfViewer, { currentPageNumber: 3,
      _location: { pageNumber: 3, left: 0, top: 400 } });
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    let selected = f.state.outlineExplorerVisible[f.state.outlineExplorerSelected];
    assert.equal(selected.title, 'Current');
    assert.equal(selected.expanded, false); // Reveal the chapter, not all of its children.
    z._closeReaderOutlineExplorer(f.state);
    await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    assert.equal(popup.filtered[popup.selected].entry.title, selected.title);
    z._closeReaderOutlinePicker(f.state);
    f.primary.app.pdfViewer._location.top = 100;
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    selected = f.state.outlineExplorerVisible[f.state.outlineExplorerSelected];
    assert.equal(selected.title, 'Later');
    assert.equal(f.primary.app.pdfViewer.currentPageNumber, 3);
    assert.deepEqual(f.primary.calls, []);
  });

  await check('late outline loading cannot overwrite a tree reopened in another pane', async () => {
    const oldOutline = deferred();
    const newOutline = deferred();
    const f = fixture(() => oldOutline.promise);
    f.secondary.app.pdfDocument.getOutline = () => newOutline.promise;
    f.primary.app.pdfViewer.currentPageNumber = 5;
    const first = z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    const oldOverlay = f.state._outlineExplorerOverlay;
    z._closeReaderOutlineExplorer(f.state);
    f.secondary.app.pdfViewer.currentPageNumber = 9;
    const second = z._openReaderOutlineExplorer(f.state, f.reader, f.secondary.win);
    const newOverlay = f.state._outlineExplorerOverlay;
    newOutline.resolve(outline()); await second;
    oldOutline.resolve([{ title: 'Stale chapter', dest: [0, { name: 'Fit' }] }]); await first;
    assert.equal(f.state._outlineExplorerOverlay, newOverlay);
    assert.equal(oldOverlay.isConnected, false);
    assert.equal(f.state.outlineExplorerVisible[f.state.outlineExplorerSelected].title, 'Methods');
    assert.equal(f.state.outlineExplorerVisible.some(item => item.title === 'Stale chapter'), false);
    assert.equal(f.state.outlineExplorerLoading, false);
    assert.equal(f.secondary.doc.activeElement, newOverlay);
  });

  await check('late heading positions cannot reposition a newer tree or steal PDF focus', async () => {
    const oldDestination = deferred();
    const newDestination = deferred();
    const f = fixture(async () => [
      { title: 'Introduction', dest: [0, { name: 'Fit' }] },
      { title: 'Current chapter', dest: 'late' },
    ]);
    let calls = 0;
    f.primary.app.pdfDocument.getDestination = () =>
      (++calls === 1 ? oldDestination.promise : newDestination.promise);
    f.primary.app.pdfViewer.currentPageNumber = 10;
    const first = z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    await settle();
    z._closeReaderOutlineExplorer(f.state);
    f.primary.app.pdfViewer.currentPageNumber = 1;
    const second = z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    await settle();
    newDestination.resolve([8, { name: 'Fit' }]); await second;
    f.primary.doc.body.emit('pointerdown'); f.primary.doc.body.focus();
    oldDestination.resolve([8, { name: 'Fit' }]); await first;
    assert.equal(f.state.outlineExplorerVisible[f.state.outlineExplorerSelected].title, 'Introduction');
    assert.equal(f.primary.doc.activeElement, f.primary.doc.body);
    assert.equal(z._readerOutlineExplorerFocused(f.state), false);
  });

  await check('collapsing all while positions load takes priority over automatic ancestor expansion', async () => {
    const destination = deferred();
    const f = fixture();
    f.state.outlineExplorerTree = await z._fetchReaderOutlineTree(f.reader, f.primary.win);
    f.primary.app.pdfDocument.getDestination = () => destination.promise;
    f.primary.app.pdfViewer.currentPageNumber = 5;
    const opening = z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    await settle();
    key(f, 'M');
    destination.resolve([6, { name: 'Fit' }]); await opening;
    assert.equal(f.state.outlineExplorerTree[0].expanded, false);
    assert.equal(f.state.outlineExplorerTree[0].children[0].expanded, false);
    assert.equal(f.state.outlineExplorerVisible.length, 2);
    assert.equal(f.state.outlineExplorerSelected, 0);
  });

  await check('same-page headings use PDF destination heights instead of the next unread section', async () => {
    const data = [
      { title: 'Previous chapter', dest: [0, { name: 'Fit' }] },
      { title: 'XYZ section', dest: [2, { name: 'XYZ' }, 0, 700, null] },
      { title: 'Named section', dest: 'named-section' },
      { title: 'Bounding section', dest: [2, { name: 'FitBH' }, 350] },
      { title: 'Rectangle section', dest: [2, { name: 'FitR' }, 0, 100, 600, 200] },
    ];
    for (const [top, expected] of [[750, 'Previous chapter'], [650, 'XYZ section'],
      [400, 'Named section'], [300, 'Bounding section'], [100, 'Rectangle section']]) {
      const f = fixture(async () => data);
      f.primary.app.pdfDocument.getDestination = async () => [{ num: 10, gen: 0 },
        { name: 'FitH' }, 500];
      f.primary.app.pdfDocument.getPageIndex = async ref => {
        assert.equal(ref.num, 10); return 2;
      };
      Object.assign(f.primary.app.pdfViewer, { currentPageNumber: 3,
        _location: { pageNumber: 3, left: 0, top } });
      await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
      const popup = f.state._outlinePicker;
      assert.equal(popup.filtered[popup.selected].entry.title, expected);
      assert.deepEqual(f.primary.calls, []);
    }
  });

  await check('rotated page coordinates and older viewers without a saved location locate the reading section', async () => {
    const rotated = fixture(async () => [
      { title: 'Earlier', dest: [0, { name: 'XYZ' }, 100, 500, null] },
      { title: 'Current', dest: [0, { name: 'XYZ' }, 400, 500, null] },
      { title: 'Later', dest: [0, { name: 'XYZ' }, 800, 500, null] },
    ]);
    Object.assign(rotated.primary.app.pdfViewer, {
      _location: { pageNumber: 1, left: 500, top: 300 },
      getPageView: () => ({ viewport: { convertToViewportPoint: (x, y) => [y, x] } }),
    });
    await z._openReaderOutlinePicker(rotated.state, rotated.reader, rotated.primary.win);
    let popup = rotated.state._outlinePicker;
    assert.equal(popup.filtered[popup.selected].entry.title, 'Current');

    const older = fixture(async () => [
      { title: 'Current', dest: [0, { name: 'XYZ' }, 0, 700, null] },
      { title: 'Later', dest: [0, { name: 'XYZ' }, 0, 450, null] },
    ]);
    Object.assign(older.primary.app.pdfViewer, {
      container: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
      getPageView: () => ({
        div: { getBoundingClientRect: () => ({ left: 0, top: -300 }) },
        getPagePoint: (x, y) => [x, 800 - y],
        viewport: { convertToViewportPoint: (x, y) => [x, 800 - y] },
      }),
    });
    await z._openReaderOutlinePicker(older.state, older.reader, older.primary.win);
    popup = older.state._outlinePicker;
    assert.equal(popup.filtered[popup.selected].entry.title, 'Current');
  });

  await check('page-only and broken metadata fall back without treating native sidebar selection as current', async () => {
    const f = fixture(async () => [
      { title: 'Unknown', dest: 'broken' },
      { title: 'Chapter two', pageIndex: 4 },
      { title: 'Future', dest: [8, { name: 'Fit' }] },
    ]);
    f.primary.app.pdfDocument.getDestination = async () => { throw Error('Missing destination'); };
    f.primary.app.pdfViewer.currentPageNumber = 6;
    const doc = f.reader._iframeWindow.document;
    const nativeOutline = doc.createElementNS('', 'div');
    const nativeSelected = doc.createElementNS('', 'a');
    nativeSelected.textContent = 'Future';
    nativeSelected.getAttribute = () => '#page=9';
    nativeOutline.querySelector = () => nativeSelected;
    nativeOutline.querySelectorAll = () => [];
    doc.querySelector = selector => selector.includes('#outlineView') ? nativeOutline : null;
    await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    assert.equal(popup.filtered[popup.selected].entry.title, 'Chapter two');
    assert.equal(popup.error, '');
    const before = fixture(async () => [{ title: 'First chapter', dest: [3, { name: 'Fit' }] }]);
    await z._openReaderOutlinePicker(before.state, before.reader, before.primary.win);
    assert.equal(before.state._outlinePicker.selected, 0);
  });

  await check('slow destination resolution preserves typing and opening-time position', async () => {
    for (const typed of [false, true]) {
      const destination = deferred();
      const f = fixture(async () => [
        { title: 'Introduction', dest: [0, { name: 'Fit' }] },
        { title: 'Current chapter', dest: 'late' },
      ]);
      f.primary.app.pdfViewer.currentPageNumber = 10;
      f.primary.app.pdfDocument.getDestination = () => destination.promise;
      const opening = z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
      await settle();
      const popup = f.state._outlinePicker;
      if (typed) input(popup, 'intro');
      f.primary.app.pdfViewer.currentPageNumber = 1;
      destination.resolve([8, { name: 'Fit' }]);
      await opening;
      assert.equal(popup.filtered[popup.selected].entry.title,
        typed ? 'Introduction' : 'Current chapter');
      assert.equal(popup.input.value, typed ? 'intro' : '');
      assert.equal(f.primary.doc.activeElement, popup.input);
      assert.deepEqual(f.primary.calls, []);
    }
  });

  await check('closing during destination resolution cannot move a newer picker or restore old focus', async () => {
    const firstDestination = deferred();
    const secondDestination = deferred();
    const f = fixture(async () => [
      { title: 'Introduction', dest: [0, { name: 'Fit' }] },
      { title: 'Current chapter', dest: 'late' },
    ]);
    let calls = 0;
    f.primary.app.pdfDocument.getDestination = () =>
      (++calls === 1 ? firstDestination.promise : secondDestination.promise);
    f.primary.app.pdfViewer.currentPageNumber = 10;
    const first = z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    await settle();
    const old = f.state._outlinePicker;
    key(f, 'Escape');
    f.primary.app.pdfViewer.currentPageNumber = 1;
    const second = z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    await settle();
    const current = f.state._outlinePicker;
    secondDestination.resolve([8, { name: 'Fit' }]);
    await second;
    firstDestination.resolve([8, { name: 'Fit' }]);
    await first;
    assert.equal(f.state._outlinePicker, current);
    assert.equal(current.filtered[current.selected].entry.title, 'Introduction');
    assert.equal(f.primary.doc.activeElement, current.input);
    assert.equal(old.overlay.isConnected, false);
  });

  await check('search includes deep collapsed headings, parent paths, pages and duplicate titles', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    const tree = f.state.outlineExplorerTree;
    tree[0].expanded = false;
    z._refreshReaderOutlineExplorer(f.state);
    z._renderReaderOutlineExplorer(f.state);
    assert.equal(f.state.outlineExplorerVisible.length, 3);
    key(f, '/');
    await settle();
    const popup = f.state._outlinePicker;
    assert.equal(popup.items.length, 5);
    input(popup, 'd中h');
    assert.equal(popup.filtered.length, 1);
    assert.equal(popup.filtered[0].entry.title, 'Deep 中文 heading');
    assert.equal(popup.filtered[0].breadcrumb, 'Chapter One › Methods');
    assert.match(popup.rows[0].children[1].textContent, /p\. 5/);
    input(popup, 'METHODS');
    assert.equal(popup.filtered.filter(item => item.entry.title === 'Methods').length, 2);
    assert.notEqual(popup.filtered[0].breadcrumb, popup.filtered.at(-1).breadcrumb);
    z._closeReaderOutlinePicker(f.state);
  });

  await check('heading search ranks exact titles above fuzzy and parent-path matches', async () => {
    const headings = [
      'Practical Analysis of Networked Electrical Lines', 'Subpanel maintenance',
      'Panelized walls', 'Choosing a Panel', 'Panel', 'Panel', 'Panel systems',
    ].map((title, pageIndex) => ({ title, dest: [pageIndex, { name: 'Fit' }], items: [] }));
    headings.at(-1).items.push({ title: 'Installation', dest: [7, { name: 'Fit' }], items: [] });
    const f = fixture(async () => headings);
    f.primary.app.pdfViewer.currentPageNumber = 2;
    await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    const pages = () => Array.from(popup.filtered, row => row.entry.pageIndex);
    assert.deepEqual(pages(), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.equal(popup.selected, 1);

    input(popup, '  PANEL  ');
    assert.deepEqual(pages(), [4, 5, 3, 6, 2, 1, 0, 7]);
    assert.equal(popup.selected, 0);
    input(popup, 'panel systems installation');
    assert.deepEqual(pages(), [7]);
    input(popup, '');
    assert.deepEqual(pages(), [0, 1, 2, 3, 4, 5, 6, 7]);
    input(popup, 'panel');
    assert.equal(key(f, 'Enter').prevented, true);
    await settle();
    assert.deepEqual(f.primary.calls, ['page=5']);
  });

  await check('tree slash consumes the key; Escape restores exact tree nodes, expansion and scroll', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    f.state.outlineExplorerSelected = 1;
    f.state._outlineExplorerList.scrollTop = 173;
    const tree = f.state._outlineExplorerOverlay;
    const rows = [...f.state._outlineExplorerList.children];
    const expanded = f.state.outlineExplorerTree[0].expanded;
    assert.equal(key(f, '/').prevented, true);
    assert.equal(tree.style.visibility, 'hidden');
    input(f.state._outlinePicker, 'not found');
    assert.equal(key(f, 'Escape').prevented, true);
    assert.equal(f.state._outlinePicker, null);
    assert.equal(f.primary.doc.activeElement, tree);
    assert.equal(tree.style.visibility, '');
    assert.equal(f.state._outlineExplorerList.scrollTop, 173);
    assert.equal(f.state.outlineExplorerSelected, 1);
    assert.equal(f.state.outlineExplorerTree[0].expanded, expanded);
    assert.deepEqual(f.state._outlineExplorerList.children, rows);
  });

  await check('a visible unfocused tree leaves PDF search and motions active in either pane', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    let bodySearches = 0;
    const openSearch = z._openSearch;
    z._openSearch = () => bodySearches++;
    f.primary.doc.body.emit('pointerdown');
    f.primary.doc.body.focus();
    key(f, '/');
    f.secondary.doc.body.focus();
    key(f, '/', {}, f.secondary);
    assert.equal(bodySearches, 2);
    assert.equal(f.state._outlinePicker, null);
    assert.equal(z._handleReaderSidebarAction(f.state, f.reader, f.secondary.win, 'scrollDown'), false);
    f.state._outlineExplorerOverlay.emit('mousedown');
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.secondary.win), false);
    z._openSearch = openSearch;
  });

  await check('tree slash survives parent-window focus reports and a DOM focus that does nothing', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    context.Services.focus.focusedWindow = f.reader._iframeWindow;
    f.primary.doc.body.focus(); // A late frame-body focus is not a user handoff.
    assert.equal(key(f, '/').prevented, true);
    assert.ok(f.state._outlinePicker?.outlineOverlay);
    key(f, 'Escape');
    key(f, 'l', { ctrlKey: true });
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), false);
    f.state._outlineExplorerOverlay.focus = () => {};
    key(f, 'h', { ctrlKey: true });
    assert.equal(f.primary.doc.activeElement, f.primary.doc.body);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    key(f, '/');
    assert.ok(f.state._outlinePicker?.outlineOverlay);
    key(f, 'Escape');
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
  });

  await check('Ctrl+h/l switch tree and PDF focus while keeping normal split navigation', async () => {
    const f = fixture();
    for (const value of ' e') key(f, value);
    await settle();
    const tree = f.state._outlineExplorerOverlay;
    f.state.outlineExplorerSelected = 1;
    f.state._outlineExplorerList.scrollTop = 97;
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    assert.equal(key(f, 'l', { ctrlKey: true }).prevented, true);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), false);
    assert.equal(f.state.outlineExplorerOpen, true);
    assert.equal(f.state._outlineExplorerHeader.textContent, 'Outline');
    key(f, 'l', { ctrlKey: true });
    assert.equal(f.state.activePdfWin, f.secondary.win);
    key(f, 'h', { ctrlKey: true }, f.secondary);
    assert.equal(f.state.activePdfWin, f.primary.win);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), false);
    key(f, 'h', { ctrlKey: true });
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    assert.equal(f.state._outlineExplorerOverlay, tree);
    assert.equal(f.state.outlineExplorerSelected, 1);
    assert.equal(f.state._outlineExplorerList.scrollTop, 97);
    assert.equal(f.state._outlineExplorerHeader.textContent, 'Outline');
    key(f, '/');
    assert.ok(f.state._outlinePicker?.outlineOverlay);
    key(f, 'Escape');
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
  });

  await check('focus-direction remaps reach the same tree/PDF actions', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    z.getPref = (name, fallback) => name === 'bindings'
      ? JSON.stringify({ 'normal:ctrl+h': null, 'normal:ctrl+l': null,
        'normal:ctrl+arrowleft': 'focusReaderSplitLeft',
        'normal:ctrl+arrowright': 'focusReaderSplitRight' }) : fallback;
    key(f, 'ArrowRight', { ctrlKey: true });
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), false);
    key(f, 'ArrowLeft', { ctrlKey: true });
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    z.getPref = (_name, fallback) => fallback;
  });

  await check('Ctrl+h leaves a right-pane tree for the left PDF without closing or resetting it', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.secondary.win);
    const tree = f.state._outlineExplorerOverlay;
    const rows = [...f.state._outlineExplorerList.children];
    const expanded = f.state.outlineExplorerTree[0].expanded;
    f.state.outlineExplorerSelected = 1;
    f.state._outlineExplorerList.scrollTop = 137;
    // Gecko can still report the outer reader while the logical tree owns input.
    context.Services.focus.focusedWindow = f.reader._iframeWindow;
    assert.equal(key(f, 'h', { ctrlKey: true }, f.secondary).prevented, true);
    assert.equal(f.state.activePdfWin, f.primary.win);
    assert.equal(z._readerOutlineExplorerFocused(f.state), false);
    assert.equal(f.state.outlineExplorerOpen, true);
    assert.equal(tree.isConnected, true);
    assert.equal(f.state._outlineExplorerOverlay, tree);
    assert.equal(f.state.outlineExplorerSelected, 1);
    assert.equal(f.state._outlineExplorerList.scrollTop, 137);
    assert.equal(f.state.outlineExplorerTree[0].expanded, expanded);
    assert.deepEqual(f.state._outlineExplorerList.children, rows);

    key(f, 'l', { ctrlKey: true });
    assert.equal(f.state.activePdfWin, f.secondary.win);
    assert.equal(z._readerOutlineExplorerFocused(f.state), false);
    key(f, 'h', { ctrlKey: true }, f.secondary);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.secondary.win), true);
    assert.equal(f.state._outlineExplorerList.scrollTop, 137);
    key(f, 'l', { ctrlKey: true }, f.secondary);
    assert.equal(f.state.activePdfWin, f.secondary.win);
    assert.equal(z._readerOutlineExplorerFocused(f.state), false);
  });

  await check('Ctrl+h stays in a tree without a PDF pane to its left', async () => {
    for (const [splitType, origin] of [['vertical', 'primary'], ['horizontal', 'secondary'], ['', 'primary']]) {
      const f = fixture();
      f.reader._internalReader.splitType = splitType;
      const pane = f[origin];
      await z._openReaderOutlineExplorer(f.state, f.reader, pane.win);
      key(f, 'h', { ctrlKey: true }, pane);
      assert.equal(z._readerOutlineExplorerFocused(f.state, pane.win), true);
      assert.equal(f.state.activePdfWin, pane.win);
    }
  });

  await check('real pointer focus changes select the command region and listeners are removed on close', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    const tree = f.state._outlineExplorerOverlay;
    // The outside click must hand control to the PDF even before default
    // browser focus has moved activeElement away from the tree.
    f.primary.doc.body.emit('pointerdown');
    assert.equal(f.primary.doc.activeElement, tree);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), false);
    const event = f.state._outlineExplorerList.children[0].emit('mousedown');
    assert.equal(event.prevented, true);
    assert.equal(z._readerOutlineExplorerFocused(f.state, f.primary.win), true);
    z._closeReaderOutlineExplorer(f.state);
    for (const type of ['pointerdown', 'mousedown', 'focusin']) {
      assert.equal(f.primary.doc.listeners[type].length, 0);
    }
    assert.equal(f.state._outlineExplorerFocused, false);
    assert.equal(f.state._outlineExplorerPdfWin, null);
  });

  await check('chrome forwarding preserves tree ownership before routing slash', async () => {
    const f = fixture();
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    f.reader._instanceID = 'outline-forwarding';
    z._readerState.set(f.reader._instanceID, f.state);
    const ensure = z._ensureReaderInjected;
    z._ensureReaderInjected = () => {};
    context.Zotero.Reader = { getByTabID: () => f.reader };
    // This reproduces a PDF-window focus call dropping DOM focus to its body.
    f.primary.win.focus = () => { throw new Error('must not refocus PDF for a tree key'); };
    const event = { key: '/', target: {},
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
    z._forwardReaderKey(event, { Zotero_Tabs: { selectedID: 'reader-tab' } });
    assert.equal(event.prevented, true);
    assert.ok(f.state._outlinePicker?.outlineOverlay);
    z._ensureReaderInjected = ensure;
    z._readerState.delete(f.reader._instanceID);
  });

  await check('letters, slash, Backspace, paste and composing Enter/Escape remain native input', async () => {
    const f = fixture();
    await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    for (const value of ['h', 'j', 'k', 'l', 'r', 's', 'g', 'y', '/', 'Backspace', '中']) {
      const event = key(f, value);
      assert.equal(event.prevented, undefined);
      assert.equal(event.stopped, true);
    }
    assert.equal(key(f, 'v', { ctrlKey: true }).prevented, undefined);
    popup.input.emit('compositionstart');
    assert.equal(key(f, 'Enter').prevented, undefined);
    assert.equal(key(f, 'Escape').prevented, undefined);
    popup.input.emit('compositionend');
    assert.equal(key(f, 'Enter', { isComposing: true }).prevented, undefined);
    assert.equal(key(f, 'Escape', { keyCode: 229 }).prevented, undefined);
    assert.equal(f.state._outlinePicker, popup);
    key(f, 'Escape');
    assert.equal(f.state._outlinePicker, null);
    assert.equal(f.primary.doc.activeElement, f.primary.doc.body);
  });

  await check('navigation updates highlights in place, handles bounds and Tab retains input focus', async () => {
    const f = fixture();
    await z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    const rows = [...popup.rows];
    for (const [value, mods, expected] of [
      ['j', { ctrlKey: true }, 1], ['n', { ctrlKey: true }, 2], ['ArrowDown', {}, 3],
      ['k', { ctrlKey: true }, 2], ['p', { ctrlKey: true }, 1], ['ArrowUp', {}, 0],
      ['ArrowUp', {}, 0],
    ]) {
      assert.equal(key(f, value, mods).prevented, true);
      assert.equal(popup.selected, expected);
      assert.deepEqual([...popup.rows], rows);
      assert.equal(rows.filter(row => row.style.backgroundColor === 'var(--zv-theme-control, #313244)').length, 1);
    }
    assert.equal(key(f, 'Tab').prevented, true);
    assert.equal(f.primary.doc.activeElement, popup.input);
  });

  await check('Zotero forwarding and annotation Enter are suppressed only in the picker pane', async () => {
    const f = fixture();
    z._patchReaderKeyForwarding(f.reader, f.state);
    z._patchReaderTextAnnotationFocus(f.reader, f.state);
    await z._openReaderOutlinePicker(f.state, f.reader, f.secondary.win);
    f.secondary.view._onKeyDown({ key: 'r' });
    f.secondary.view._onKeyDown({ key: 'F8' });
    f.primary.view._onKeyDown({ key: 'F8' });
    assert.deepEqual(f.secondary.forwarded, []);
    assert.deepEqual(f.primary.forwarded, ['F8']);
    assert.equal(f.secondary.view._textAnnotationFocused(), true);
    assert.equal(f.primary.view._textAnnotationFocused(), false);
    z._closeReaderOutlinePicker(f.state);
    assert.equal(f.secondary.view._textAnnotationFocused(), false);
    f.secondary.view._onKeyDown({ key: 'F8' });
    assert.deepEqual(f.secondary.forwarded, ['F8']);
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    assert.equal(f.primary.view._textAnnotationFocused(), true);
    f.primary.doc.body.emit('pointerdown');
    f.primary.doc.body.focus();
    assert.equal(f.primary.view._textAnnotationFocused(), false);
  });

  await check('Enter jumps with cloned destinations in the originating split and records its history', async () => {
    const f = fixture();
    await z._openReaderOutlinePicker(f.state, f.reader, f.secondary.win);
    input(f.state._outlinePicker, 'deep');
    assert.equal(key(f, 'Enter', {}, f.secondary).prevented, true);
    await settle();
    assert.deepEqual(f.primary.calls, []);
    assert.deepEqual(f.secondary.calls, ['page=5']);
    assert.equal(f.primary.history, 0);
    assert.equal(f.secondary.history, 1);
    assert.equal(clones.at(-1).target, f.secondary.win);
    assert.equal(f.state._outlinePicker, null);
    assert.equal(f.state.mode, 'normal');
    assert.equal(context.Services.focus.focusedWindow, f.secondary.win);
    await z._openReaderOutlineExplorer(f.state, f.reader, f.primary.win);
    key(f, '/');
    await settle();
    f.state._outlinePicker.rows[1].emit('click');
    await settle();
    assert.equal(f.state.outlineExplorerOpen, false);
    assert.equal(f.state._outlinePicker, null);
  });

  await check('page-only fallback navigates the requested pane and failed jumps stay dismissible', async () => {
    const f = fixture();
    await z._openReaderOutlinePicker(f.state, f.reader, f.secondary.win);
    const popup = f.state._outlinePicker;
    popup.filtered[0].entry = { title: 'Page-only', pageIndex: 3 };
    await z._activateReaderOutlinePicker(f.state);
    assert.deepEqual(f.secondary.calls, ['page=4']);
    await z._openReaderOutlinePicker(f.state, f.reader, f.secondary.win);
    f.state._outlinePicker.filtered[0].entry = { title: 'Unknown' };
    await z._activateReaderOutlinePicker(f.state);
    assert.match(f.state._outlinePicker.status.textContent, /Jump failed/);
    z._closeReaderOutlinePicker(f.state);
    let navigation;
    delete f.secondary.app.pdfLinkService.setHash;
    f.secondary.view.navigate = payload => { navigation = payload; };
    await z._openReaderOutlinePicker(f.state, f.reader, f.secondary.win);
    f.state._outlinePicker.filtered[0].entry = { title: 'Native fallback', pageIndex: 7 };
    await z._activateReaderOutlinePicker(f.state);
    assert.deepEqual(navigation, { pageIndex: 7 });
    assert.equal(clones.at(-1).target, f.reader._iframeWindow);
  });

  await check('empty, unmatched, loading, non-PDF and load errors have truthful states', async () => {
    const empty = fixture(async () => []);
    await z._openReaderOutlinePicker(empty.state, empty.reader, empty.primary.win);
    assert.match(empty.state._outlinePicker.list.children[0].textContent, /No outline/);
    key(empty, 'ArrowDown'); key(empty, 'Enter');
    assert.ok(empty.state._outlinePicker);
    input(empty.state._outlinePicker, 'unknown');
    const normal = fixture();
    await z._openReaderOutlinePicker(normal.state, normal.reader, normal.primary.win);
    input(normal.state._outlinePicker, 'not a heading');
    assert.match(normal.state._outlinePicker.list.children[0].textContent, /No matching/);
    const error = fixture(async () => { throw new Error('Loading failed'); });
    await z._openReaderOutlinePicker(error.state, error.reader, error.primary.win);
    assert.match(error.state._outlinePicker.list.children[0].textContent, /Error loading/);
    const absent = fixture();
    delete absent.primary.app.pdfDocument;
    await z._openReaderOutlinePicker(absent.state, absent.reader, absent.primary.win);
    assert.match(notices.at(-1), /still loading/);
    delete absent.primary.win.PDFViewerApplication;
    await z._openReaderOutlinePicker(absent.state, absent.reader, absent.primary.win);
    assert.match(notices.at(-1), /only available in PDF/);
    assert.equal(absent.state._outlinePicker, null);
  });

  await check('closing/reopening while loading ignores stale results and retains the current query', async () => {
    const old = deferred();
    const current = deferred();
    let count = 0;
    const f = fixture(() => (++count === 1 ? old.promise : current.promise));
    const first = z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const stale = f.state._outlinePicker;
    key(f, 'Escape');
    const second = z._openReaderOutlinePicker(f.state, f.reader, f.primary.win);
    const popup = f.state._outlinePicker;
    input(popup, 'deep');
    current.resolve(outline());
    await second;
    old.resolve([{ title: 'Old title', dest: [0], items: [] }]);
    await first;
    assert.equal(f.state._outlinePicker, popup);
    assert.equal(popup.filtered.length, 1);
    assert.equal(popup.filtered[0].entry.title, 'Deep 中文 heading');
    assert.equal(stale.overlay.isConnected, false);
  });

  await check('independent readers, removed split panes and mode changes clean up without stealing focus', async () => {
    const first = fixture();
    const second = fixture();
    await z._openReaderOutlinePicker(first.state, first.reader, first.secondary.win);
    await z._openReaderOutlinePicker(second.state, second.reader, second.primary.win);
    const pending = second.state._outlinePicker;
    first.state._pdfViewHandlers.set(first.secondary.win, {});
    delete first.reader._internalReader._secondaryView;
    const before = first.secondary.win.focusCount;
    z._injectSelectionCSS = () => {};
    z._syncReaderPdfViewListeners(first.reader, first.state);
    assert.equal(first.state._outlinePicker, null);
    assert.equal(first.secondary.win.focusCount, before);
    assert.equal(second.state._outlinePicker, pending);
    z._setMode(second.state, 'insert');
    assert.equal(second.state._outlinePicker, null);
    assert.equal(pending.overlay.isConnected, false);
    const late = fixture();
    await z._openReaderOutlinePicker(late.state, late.reader, late.secondary.win);
    const jump = deferred();
    delete late.secondary.app.pdfLinkService.getDestinationHash;
    delete late.secondary.app.pdfLinkService.setHash;
    late.secondary.app.pdfLinkService.goToDestination = () => jump.promise;
    const navigation = z._activateReaderOutlinePicker(late.state);
    const focusCount = late.secondary.win.focusCount;
    delete late.reader._internalReader._secondaryView;
    jump.resolve();
    await navigation;
    assert.equal(late.state._outlinePicker, null);
    assert.equal(late.secondary.win.focusCount, focusCount);
  });

  await check('bracket prefixes expose effective categories and Escape cancels the chord', async () => {
    const f = fixture();
    assert.equal(key(f, ']').prevented, true);
    assert.equal(f.state.keyBuffer, ']');
    assert.deepEqual(Array.from(f.state._spacekeys.rows, row => row.key), ['a', 'f', 'm', 'r', 's', 't']);
    assert.equal(z._readerConsumesKey(f.state, 's', f.primary.win), true);
    assert.equal(key(f, 'Escape').prevented, true);
    assert.equal(f.state.keyBuffer, '');
    assert.equal(f.state._spacekeys, null);
    assert.deepEqual(f.primary.calls, []);
  });

  const run = (str, x, y, width = 42) =>
    ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y] });

  const pos = (pageIndex, top) => ({ pageIndex, rects: [[25, top - 10, 36, top]] });
  const smith = { position: pos(15, 640), index: 15, text: 'Smith J. River flows. 2020.' };
  const wang = { position: pos(15, 500), index: 2, text: 'Wang W. Numerical analysis. 2015.' };
  const cite = (page, top, ...references) => ({
    type: 'citation', position: pos(page, top), references,
  });

  await check('Space fr searches a sparse shared scan and jumps to the closest body citation', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.secondary);
    const scan = deferred();
    f.reader._internalReader._pdfLinkScan = scan;
    const viewer = pane.app.pdfViewer;
    viewer.currentPageNumber = 6;
    viewer._location = { pageNumber: 6, top: 420, left: 0 };
    pane.view.navigate = (location, options) => pane.calls.push({ location, options });
    pane.view._pdfPages = {};
    for (const value of ' fr') assert.equal(key(f, value, {}, pane).prevented, true);
    const popup = f.state._outlinePicker;
    assert.equal(popup.loading, true);
    input(popup, 'smith 2020');
    let scans = 0;
    scan.resolve({
      1: { get overlays() { scans++; return [cite(1, 560, smith)]; } },
      5: { overlays: [cite(5, 700, smith), cite(5, 400, smith, wang, smith),
        cite(5, 400, smith), cite(35, 610, wang)] },
      15: { overlays: [{ type: 'reference', position: smith.position, references: [smith] }] },
    });
    await settle();
    assert.equal(popup.items.length, 2);
    assert.equal(popup.filtered.length, 1);
    assert.match(popup.filtered[0].breadcrumb, /3 detected.*2, 6/);
    input(popup, 'numerical');
    assert.match(popup.filtered[0].entry.title, /Wang/);
    input(popup, '15');
    assert.match(popup.filtered[0].entry.title, /Smith/);
    key(f, 'Enter', {}, pane);
    await settle();
    assert.deepEqual(pane.calls[0].location.position, pos(5, 400));
    assert.equal(clones.at(-1).target, f.reader._iframeWindow);
    assert.equal(pane.history, 1);
    assert.equal(f.primary.history, 0);
    assert.equal(f.state._outlinePicker, null);
    viewer.currentPageNumber = 1;
    for (const value of ' fr') key(f, value, {}, pane);
    await settle();
    assert.equal(scans, 1);
    assert.equal(f.state._outlinePicker.items[0].entry.source.pageIndex, 1);
    key(f, 'Escape', {}, pane);
  });

  await check('reference actions copy, search, prefer DOI, and jump to bibliography in the split', async () => {
    const f = fixture();
    const pane = f.secondary;
    const reference = { ...smith, text: 'Smith & Jones. River flows. 2020. doi:10.1234/AbC.',
      url: 'https://example.org/article' };
    pane.view._documentData = { _links: {
      1: { overlays: [cite(1, 600, reference, wang)] },
      8: { overlays: [cite(8, 100, reference)] },
    } };
    pane.view.navigate = location => pane.calls.push(location.position);
    const urls = [];
    const original = context.Zotero.launchURL;
    context.Zotero.launchURL = url => urls.push(url);
    try {
      for (const value of ' fr') key(f, value, {}, pane);
      await settle();
      const popup = f.state._outlinePicker;
      assert.deepEqual(urls, []);
      const ctrl = value => key(f, value, { ctrlKey: true }, pane);
      assert.equal(ctrl('y').prevented, true);
      assert.equal(clipboard.at(-1), '[15] ' + reference.text);
      ctrl('o');
      ctrl('s');
      key(f, 's', { ctrlKey: true, repeat: true }, pane);
      assert.deepEqual(urls, ['https://doi.org/10.1234/AbC',
        'https://scholar.google.com/scholar?q=' + encodeURIComponent(reference.text)]);
      ctrl('j');
      ctrl('o');
      assert.match(popup.status.textContent, /No DOI/);
      assert.equal(urls.length, 2);
      ctrl('k');
      ctrl('b');
      await settle();
      assert.deepEqual(pane.calls, [smith.position]);
      assert.equal(f.state._outlinePicker, null);
      assert.equal(pane.history, 1);
      for (const value of '[r') key(f, value, {}, pane);
      await settle();
      assert.deepEqual(pane.calls.at(-1), pos(8, 100));
      assert.equal(f.primary.history, 0);
      assert.equal(z._readerReferenceURL('No identifier', {
        chars: [{ url: 'javascript:alert(1)' }, { url: 'https://example.org/linked' }],
      }), 'https://example.org/linked');
      assert.equal(z._readerReferenceURL('None', { url: 'file:///tmp/a' }), undefined);
    } finally {
      context.Zotero.launchURL = original;
      clipboard.length = 0;
    }
  });

  await check('citation cycles wrap from the chosen occurrence, respect counts and stay pane-local', async () => {
    const f = fixture();
    const pane = f.secondary;
    pane.app.pdfViewer.currentPageNumber = 3;
    pane.view._pdfPages = {
      1: { overlays: [cite(1, 600, smith)] },
      2: { overlays: [cite(2, 200, smith)] },
      5: { overlays: [cite(5, 100, smith)] },
    };
    pane.view.navigate = location => pane.calls.push(location.position.pageIndex);
    const type = async (sequence, target = pane) => {
      for (const value of sequence) key(f, value, {}, target);
      await settle();
    };
    await type(' fr');
    key(f, 'Enter', {}, pane);
    await settle();
    await type(']r');
    await type(']r');
    await type('[r');
    await type('2[r');
    assert.deepEqual(pane.calls, [2, 5, 1, 5, 1]);
    assert.equal(pane.history, 5);
    await type(']r', f.primary);
    assert.match(notices.at(-1), /Choose a work/);
    pane.app.pdfDocument = { numPages: 7 };
    await type(']r');
    assert.equal(pane.calls.length, 5);
    assert.equal(f.primary.history, 0);
  });

  function gridPane(pane, count, render) {
    const { pdfDocument, pdfViewer } = pane.app;
    pdfDocument.numPages = count;
    pdfViewer.pagesCount = count;
    pdfViewer.currentScaleValue = '1.5';
    pdfViewer.scrollPageIntoView = options => pane.calls.push(options.pageNumber);
    const create = pane.doc.createElementNS;
    pane.doc.createElementNS = (ns, tag) => {
      const node = create(ns, tag);
      if (tag === 'canvas') node.getContext = () => ({ canvas: node, drawImage() {} });
      return node;
    };
    pdfDocument.getPage = async page => ({
      getTextContent() {}, rotate: 0,
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
      render: options => render(page, options),
    });
  }

  await check('Space j previews native history, filters, and commits only the chosen offset', async () => {
    const f = fixture();
    const { primary: pane, state } = f;
    const renders = [];
    gridPane(pane, 20, page => {
      renders.push(page);
      return { promise: Promise.resolve() };
    });
    const at = page => ({ dest: [page - 1, { name: 'XYZ' }, 0, 660, null] });
    pane.view._history = { _backStack: [at(1), at(3)], _forwardStack: [at(18), at(9)] };
    pane.app.pdfViewer.currentPageNumber = 6;
    pane.view.navigateBack = () => pane.calls.push('back');
    pane.view.navigateForward = () => pane.calls.push('forward');
    key(f, ' '); key(f, 'j');
    await settle();
    const popup = state._outlinePicker;
    assert.equal(popup.rows.length, 5);
    assert.equal(popup.selected, 2);
    assert.deepEqual(renders, [6]);
    assert(z._readerConsumesKey(state, 'j', pane.win));
    key(f, 'j');
    await settle();
    assert.deepEqual(renders, [6, 3]);
    key(f, 'g'); key(f, 'g');
    await settle();
    assert.equal(renders.at(-1), 18);
    key(f, 'G');
    assert.equal(popup.selected, 4);
    key(f, 'Escape');
    assert.equal(state._outlinePicker, null);
    assert.deepEqual(pane.calls, []);
    key(f, ' '); key(f, 'j'); key(f, '/');
    const search = state._outlinePicker;
    assert.equal(pane.doc.activeElement, search.input);
    assert(!key(f, 'j').prevented);
    input(search, 'p.18');
    assert.equal(search.filtered.length, 1);
    key(f, 'Escape');
    assert.equal(pane.doc.activeElement, search.panel);
    key(f, 'Enter');
    assert.deepEqual(pane.calls, ['forward', 'forward']);
    assert.equal(state._outlinePicker, null);
    assert.equal(pane.history, 0);
  });

  await check('jump previews keep other tabs inactive and direct jumps preserve forward history', async () => {
    const a = fixture(), b = fixture();
    const tabs = { selectedID: 'A', _tabs: [{ id: 'A', title: 'One' }, { id: 'B', title: 'Two' }],
      select(id) { this.selectedID = id; } };
    const win = { Zotero_Tabs: tabs };
    const renders = [];
    z.getPref = (name, fallback) => name === 'reader.jumplist' ? true : fallback;
    for (const [id, f] of [['A', a], ['B', b]]) {
      Object.assign(f.reader, { tabID: id, _instanceID: id, _window: win });
      z._readerState.set(id, f.state);
      const pane = f.primary;
      gridPane(pane, 20, page => {
        renders.push([id, page]);
        return { promise: Promise.resolve() };
      });
      pane.view.navigate = ({ pageIndex }, options) => {
        assert(options.skipHistory);
        pane.calls.push(pageIndex);
        pane.app.pdfViewer.currentPageNumber = pageIndex + 1;
      };
      tabs.select(id);
      z._trackReaderJump(f.reader, f.state, pane.win);
    }
    b.primary.app.pdfViewer.currentPageNumber = 8;
    const trail = z._trackReaderJump(b.reader, b.state, b.primary.win, true);
    key(b, ' '); key(b, 'j'); key(b, '/');
    input(b.state._outlinePicker, 'one');
    await settle();
    assert.deepEqual(renders.at(-1), ['A', 1]);
    assert(b.state._outlinePicker.canvas);
    assert.equal(tabs.selectedID, 'B');
    assert.deepEqual(a.primary.calls, []);
    key(b, 'Enter');
    await settle();
    assert.equal(tabs.selectedID, 'A');
    assert.deepEqual(a.primary.calls, [0]);
    assert.equal(trail.index, 0);
    assert.equal(trail.entries.length, 3);
    key(a, ' '); key(a, 'j'); key(a, 'g'); key(a, 'g');
    z._readerState.delete('B');
    key(a, 'Enter');
    assert.equal(tabs.selectedID, 'A');
    assert.equal(a.state._outlinePicker, null);
    assert.deepEqual(b.primary.calls, []);
    z._readerState.delete('A');
    z.getPref = (_name, fallback) => fallback;
  });

  await check('pin focus, zoom, scroll, tab recall, single and confirmed bulk removal', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const render = [];
    gridPane(pane, 20, (page, opts) => {
      render.push([page, opts]);
      return { promise: Promise.resolve() };
    });
    const type = sequence => { for (const c of sequence) key(f, c); };
    type(' zglp');
    await settle();
    const pin = f.state._readerPin;
    assert.equal(pin.index, 1);
    assert(pin.panel.isConnected);
    assert.equal(pin.canvas.height, 1600);
    assert.equal(f.state._outlinePicker, null);
    assert.deepEqual(pane.calls, []);
    type(' i+');
    assert.equal(pin.zoom, 1.5);
    assert(pin.focused);
    assert(z._readerConsumesKey(f.state, 'j', pane.win));
    key(f, '+', { repeat: true });
    assert.equal(pin.zoom, 2);
    type('ggjj');
    assert.equal(pin.scroll.scrollTop, 84);
    key(f, 'Escape');
    assert(!pin.focused);
    type(' it');
    assert.equal(pin.panel.style.display, 'none');
    type(' it');
    assert.equal(pin.panel.style.display, 'flex');
    const old = pin.canvas;
    type(' ip');
    await settle();
    assert.equal(old.width, 0);
    assert.equal(pin.group.items.length, 2);
    assert.equal(pin.index, 0);
    type(' ifgt');
    assert.equal(pin.index, 1);
    assert.equal(pin.zoom, 2);
    assert.equal(pin.scroll.scrollTop, 84);
    key(f, 'Tab', { shiftKey: true });
    assert.equal(pin.index, 0);
    type('1');
    assert.equal(pin.index, 1);
    key(f, 'x', { repeat: true });
    assert.equal(pin.group.items.length, 2);
    type('x');
    assert.equal(pin.group.items.length, 1);
    type('X');
    key(f, 'X', { repeat: true });
    assert.equal(pin.group.items.length, 1);
    type('X');
    assert(!pin.panel.isConnected);
    assert.equal(f.state._readerPin, null);
    const page = await pane.app.pdfDocument.getPage(1);
    page.getViewport = ({ scale }) => ({ width: 800 * scale, height: 600 * scale,
      convertToViewportRectangle: rect => [rect[3], rect[2], rect[1], rect[0]] });
    pane.app.pdfDocument.getPage = async () => page;
    await z._pinReaderTarget(f.state, pane.win, 0, [10, 20, 110, 220]);
    assert.equal(f.state._readerPin.canvas.width, 1000);
    assert.equal(f.state._readerPin.canvas.height, 500);
    assert.deepEqual(render.at(-1)[1].transform, [1, 0, 0, 1, -100, -50]);
    pane.app.pdfDocument = {};
    z._syncReaderPin(f.state);
    assert.equal(f.state._readerPin, null);
    assert.equal(pane.history, 0);
  });

  await check('Pin picker filters cached crops, renames by identity and deletes only matching pins', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    gridPane(pane, 20, () => ({ promise: Promise.resolve() }));
    const type = seq => { for (const c of seq) key(f, c); };
    const popup = () => f.state._outlinePicker;
    f.reader._title = 'Paper A';
    await z._pinReaderTarget(f.state, pane.win, 2);
    await z._pinReaderTarget(f.state, pane.win, 7);
    const pin = f.state._readerPin;
    const [first, second] = pin.group.items;
    type(' iR');
    input(popup(), '  图表 X  ');
    key(f, 'Enter', { isComposing: true });
    assert(!second.name);
    key(f, 'Enter');
    assert.equal(second.name, '图表 X');
    type(' il/');
    input(popup(), '图表 paper p.8');
    assert.equal(popup().rows.length, 1);
    assert.equal(popup().filtered[0].item, second);
    assert(popup().canvas.width > 0);
    key(f, 'x');
    assert.equal(pin.group.items.length, 2);
    key(f, 'Escape');
    type('r');
    input(popup(), 'cancel');
    key(f, 'Escape');
    assert.equal(second.name, '图表 X');
    assert.equal(popup().input.value, '图表 paper p.8');
    type('x');
    assert.deepEqual([...pin.group.items], [first]);
    assert.equal(popup().rows.length, 0);
    type('/');
    input(popup(), 'p.3');
    key(f, 'Enter');
    assert(pin.focused);
    type('r');
    input(popup(), 'Chart');
    key(f, 'Enter');
    assert.equal(first.name, 'Chart');
    assert(pin.focused);
    type('/');
    assert(popup().searching);
    key(f, 'Escape');
    type('r');
    input(popup(), ' ');
    key(f, 'Enter');
    assert.equal(first.name, '');
    type('X');
    key(f, 'X', { repeat: true });
    assert.equal(pin.group.items.length, 1);
    type('X');
    assert.equal(f.state._readerPin, null);
    assert.equal(popup(), null);
    assert.deepEqual(pane.calls, []);
  });

  await check('completed pins survive source cleanup and stay in their own window', async () => {
    const a = fixture(), b = fixture(), c = fixture();
    const win = { Zotero_Tabs: { selectedID: 'a' }, document: a.primary.doc };
    for (const [id, f] of Object.entries({ a, b, c })) {
      f.reader._window = f === c ? {} : win;
      f.reader.tabID = id;
      gridPane(prepareLinkPane(f.primary), 20, () => ({ promise: Promise.resolve() }));
      const create = f.primary.doc.createElementNS;
      f.primary.doc.createElementNS = (ns, tag) => {
        const node = create(ns, tag);
        if (tag === 'canvas') node.getContext = () => ({
          drawImage() {}, getImageData: () => ({ data: [123] }),
          createImageData: () => ({ data: { set(data) { node.pixels = data; } } }),
          putImageData() {},
        });
        return node;
      };
    }
    await z._pinReaderTarget(a.state, a.primary.win, 4);
    const group = a.state._readerPin.group;
    assert.equal(z._readerPins(c.state), undefined);
    a.state._disposed = true;
    z._clearReaderPin(a.state);
    win.Zotero_Tabs.selectedID = 'b';
    z._syncReaderPin(b.state);
    const pin = b.state._readerPin;
    assert.equal(pin.index, 4);
    assert.deepEqual(pin.canvas.pixels, [123]);
    for (let i = 0; i < 12; i++) await z._pinReaderTarget(b.state, b.primary.win, i);
    assert.equal(group.items.length, 12);
    assert.equal(group.items[0].index, 4);
    assert.equal(pin.index, 10);
    const inactive = group.items[0];
    pin.tabs.children.at(-12).children[1].emit('click');
    assert.equal(group.items.length, 11);
    assert.equal(inactive.canvas, null);
    assert.equal(pin.index, 10);
    const type = sequence => { for (const k of sequence) key(b, k); };
    type(' ib');
    assert.equal(pin.index, 9);
    type(' in');
    assert.equal(pin.index, 10);
    type(' iC');
    assert.equal(group.items.length, 11);
    type(' iC');
    assert.equal(z._readerPins(b.state), undefined);
    assert.equal(b.state._readerPin, null);
  });

  await check('dismissed pins cancel pending PDF renders and reject late completion', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    let cancelled = false;
    const job = deferred();
    gridPane(pane, 20, () => ({ promise: job.promise, cancel() { cancelled = true; } }));
    const pending = z._pinReaderTarget(f.state, pane.win, 0);
    await settle();
    const pin = f.state._readerPin;
    z._clearReaderPin(f.state);
    assert(cancelled);
    job.resolve();
    await pending;
    assert.equal(pin.canvas, null);
    assert(!pin.panel.isConnected);
  });

  await check('page grid previews nine pages, caches, preserves zoom and records only the final jump', async () => {
    const f = fixture();
    const pane = f.secondary;
    const renders = [];
    gridPane(pane, 40, (page, options) => {
      renders.push([page, options.canvasContext.canvas.height]);
      return { promise: Promise.resolve() };
    });
    pane.app.pdfViewer.currentPageNumber = 8;
    const type = async sequence => {
      for (const value of sequence) key(f, value, {}, pane);
      await settle();
    };
    await type(' zg');
    const popup = f.state._outlinePicker;
    assert.equal(popup.cells.size, 9);
    assert.equal(popup.selected, 7);
    assert.equal(popup.start, 3);
    assert.deepEqual(renders[0], [8, 420]);
    assert.equal(renders.length, 9);
    assert.equal(z._readerConsumesKey(f.state, 'l', pane.win), true);
    assert.equal(pane.doc.activeElement, popup.input);
    await type('jl');
    assert.equal(popup.selected, 11);
    await type('hk');
    assert.equal(popup.selected, 7);
    key(f, 'd', { ctrlKey: true }, pane);
    await settle();
    assert.equal(popup.selected, 16);
    assert.equal(renders.length, 18);
    key(f, 'u', { ctrlKey: true }, pane);
    await settle();
    assert.equal(renders.length, 18);
    await type('G');
    assert.equal(popup.selected, 39);
    assert.equal(popup.cache.size, 18);
    await type('gg');
    assert.equal(popup.selected, 0);
    await type('j');
    assert.deepEqual(pane.calls, []);
    assert.equal(pane.app.pdfViewer.currentPageNumber, 8);
    const canvases = [...popup.cache.values()];
    key(f, 'Enter', {}, pane);
    await settle();
    assert.equal(f.state._outlinePicker, null);
    assert.deepEqual(pane.calls, [4]);
    assert.equal(pane.history, 1);
    assert.equal(f.primary.history, 0);
    assert.equal(pane.app.pdfViewer.currentScaleValue, '1.5');
    assert.ok(canvases.length && canvases.every(canvas => canvas.width === 0));
  });

  await check('grid cancels superseded renders and ignores late results after Escape', async () => {
    const f = fixture();
    const jobs = [];
    gridPane(f.primary, 30, page => {
      const job = { ...deferred(), page, cancel() { this.cancelled = true; } };
      jobs.push(job);
      return job;
    });
    for (const value of ' zg') key(f, value);
    await settle();
    const popup = f.state._outlinePicker;
    key(f, 'G');
    await settle();
    assert.equal(jobs[0].cancelled, true);
    assert.equal(jobs[1].page, 30);
    jobs[0].resolve();
    await settle();
    assert.equal(popup.cache.size, 0);
    key(f, 'Escape');
    assert.equal(jobs[1].cancelled, true);
    jobs[1].reject(new Error('cancelled'));
    await settle();
    assert.equal(jobs.length, 2);
    assert.equal(popup.overlay.isConnected, false);
    assert.equal(f.primary.history, 0);
    assert.deepEqual(f.primary.calls, []);
  });

  await check('short PDF and failed previews still allow a click, stale tabs cannot navigate', async () => {
    const f = fixture();
    f.reader._window = { Zotero_Tabs: { selectedID: 'A' } };
    gridPane(f.primary, 2, () => { throw new Error('no canvas'); });
    for (const value of ' zg') key(f, value);
    await settle();
    const popup = f.state._outlinePicker;
    assert.equal(popup.cells.size, 2);
    assert.equal(popup.cells.get(0).failed, true);
    key(f, 'j');
    assert.equal(popup.selected, 1);
    popup.cells.get(1).cell.emit('click');
    await settle();
    assert.deepEqual(f.primary.calls, [2]);
    for (const value of ' zg') key(f, value);
    await settle();
    f.reader._window.Zotero_Tabs.selectedID = 'B';
    key(f, 'Enter');
    assert.equal(f.state._outlinePicker, null);
    assert.deepEqual(f.primary.calls, [2]);
  });

  await check('cancelled citation scan cannot replace a new picker or move its focus', async () => {
    const f = fixture();
    const scan = deferred();
    f.reader._internalReader._pdfLinkScan = scan;
    for (const value of ' fr') key(f, value);
    key(f, 'Escape');
    for (const value of ' fh') key(f, value, {}, f.secondary);
    const next = f.state._outlinePicker;
    scan.resolve({ 1: { overlays: [cite(1, 520, smith)] } });
    await settle();
    assert.equal(f.state._outlinePicker, next);
    assert.equal(f.secondary.doc.activeElement, next.input);
    assert.equal(next.items[0].entry.title, 'Chapter One');
    assert.deepEqual(f.primary.calls, []);
  });

  await check('partial citation overlays refresh after more pages become available', async () => {
    const f = fixture();
    const pages = f.primary.view._pdfPages = { 0: { overlays: [cite(0, 300, smith)] } };
    for (const value of ' fr') key(f, value);
    await settle();
    assert.match(f.state._outlinePicker.status.textContent, /incomplete/);
    assert.equal(f.state._outlinePicker.items.length, 1);
    key(f, 'Escape');
    pages[1] = { overlays: [cite(1, 440, wang)] };
    for (const value of ' fr') key(f, value);
    await settle();
    assert.equal(f.state._outlinePicker.items.length, 2);
  });

  await check('a long PDF without named citations skips page loads and reports no results', async () => {
    const f = fixture();
    const doc = f.primary.app.pdfDocument;
    doc.numPages = 350;
    doc.getLegacyLinks = async () => ({});
    doc.getDestinations = async () => ({ 'section.intro': [0, { name: 'Fit' }] });
    let reads = 0;
    doc.getPage = () => { reads++; };
    for (const value of ' fr') key(f, value);
    await settle();
    const popup = f.state._outlinePicker;
    assert.equal(reads, 0);
    assert.equal(popup.loading, false);
    assert.match(popup.list.firstChild.textContent, /No citations detected/);
    assert.match(popup.status.textContent, /incomplete/);
    key(f, 'Escape');
    assert.equal(f.state._outlinePicker, null);
  });

  await check('closing the picker stops page reads and never caches a partial link scan', async () => {
    const f = fixture();
    const doc = f.primary.app.pdfDocument;
    const pending = deferred();
    let reads = 0;
    doc.numPages = 3;
    doc.getPage = async () => {
      reads++;
      return { getTextContent() {}, getAnnotations: () => pending.promise };
    };
    for (const value of ' fr') key(f, value);
    await settle();
    key(f, 'Escape');
    pending.resolve([]);
    await settle();
    assert.equal(reads, 1);
    for (const value of ' fr') key(f, value);
    await settle();
    assert.equal(reads, 4);
  });

  await check('named PDF citation links index once without treating figures as references', async () => {
    const f = fixture();
    const { pdfDocument, pdfViewer } = f.primary.app;
    pdfDocument.numPages = 4;
    pdfDocument.getDestination = async () => [3, { name: 'XYZ' }, 32, 710, null];
    let reads = 0;
    pdfDocument.getPage = async page => ({
      getAnnotations() {
        reads++;
        return page === 4 ? [] : ['cite.river', 'fig.setup'].map(dest =>
          ({ subtype: 'Link', dest, rect: [31, 600, 70, 610] }));
      },
      getTextContent: () => ({ items: [run('[15] Smith J. River flows. 2020.', 32, 700)] }),
    });
    pdfViewer.scrollPageIntoView = dest => f.primary.calls.push(dest);
    for (let i = 0; i < 2; i++) {
      for (const value of ' fr') key(f, value);
      await settle();
      const popup = f.state._outlinePicker;
      assert.equal(popup.items.length, 1);
      assert.match(popup.items[0].entry.title, /River flows/);
      assert.match(popup.items[0].breadcrumb, /3 detected/);
      key(f, i ? 'Enter' : 'Escape');
      await settle();
    }
    assert.equal(f.primary.calls[0].pageNumber, 1);
    assert.equal(reads, 4);
    assert.equal(f.primary.history, 1);
  });

  await check('caption picker searches label aliases and jumps to unrendered pages in its split', async () => {
    const f = fixture();
    const { pdfDocument, pdfViewer } = f.secondary.app;
    pdfDocument.numPages = 4;
    let reads = 0;
    pdfDocument.getPage = async page => {
      reads++;
      return { content: { getTextContent: async () => ({ items: page === 3 ? [
        run('Figure', 30, 720, 31), run('2. Setup', 64, 720),
        run('Figure 2 shows the equipment', 280, 720, 160),
        run('See Table 1 for the baseline.', 30, 680, 130),
        run('TABLE IV', 280, 680),
        run('Outcome metrics', 273, 665, 56),
      ] : [] }) } };
    };
    pdfViewer.scrollPageIntoView = dest => f.secondary.calls.push(dest);
    key(f, ' ', {}, f.secondary); key(f, 'f', {}, f.secondary); key(f, 'g', {}, f.secondary);
    await settle();
    const popup = f.state._outlinePicker;
    assert.equal(popup.items.length, 2);
    input(popup, '图 2');
    assert.equal(popup.filtered.length, 1);
    assert.equal(popup.filtered[0].entry.title, 'Figure 2. Setup');
    input(popup, 'p. 3');
    assert.equal(popup.filtered.length, 2);
    input(popup, 'outcome metrics');
    assert.equal(popup.filtered[0].entry.title, 'TABLE IV Outcome metrics');
    key(f, 'Enter', {}, f.secondary);
    await settle();
    assert.deepEqual(f.secondary.calls[0], {
      pageNumber: 3, destArray: [null, { name: 'XYZ' }, 273, 690, null],
    });
    assert.equal(clones.at(-1).target, f.secondary.win);
    assert.equal(f.secondary.history, 1);
    assert.equal(f.primary.calls.length, 0);
    assert.equal(reads, 4);
    await z._readerCaptionTargets(f.state, f.reader, f.secondary.win);
    assert.equal(reads, 4);
  });

  await check('typed captions use SDT and supplement the missing category with PDF text', async () => {
    const f = fixture(async () => [
      { title: 'Fig. A1. Duplicate outline', dest: [0, { name: 'XYZ' }, 60, 600, null] },
    ]);
    const pdf = f.primary.app.pdfDocument;
    pdf.numPages = 1;
    pdf.getPage = async () => ({ getTextContent: async () => ({ items: [
      run('Table S1. Trials', 54, 480), run('Fig. A1', 60, 590),
    ] }) });
    f.reader.itemID = 13;
    context.Zotero.SDT = { getReader: async id => {
      assert.equal(id, 13);
      return { getTopLevelBlockCount: () => 3, getBlocks: (start, end) => {
        assert.deepEqual([start, end], [0, 2]);
        return [
          { type: 'caption', content: [{ text: 'Fig. A1. Native' }, { text: ' caption' }],
            anchor: { pageRects: [[0, 60, 579, 210, 602]] } },
          { type: 'paragraph', text: 'Table S2. Reference',
            anchor: { pageRects: [[0, 25, 500, 90, 600]] } },
          { type: 'caption', text: 'Table S3', anchor: { pageRects: [[0, 65, 510, 10, 620]] } },
        ];
      } };
    } };
    try {
      const entries = await z._readerCaptionTargets(f.state, f.reader, f.primary.win);
      assert.deepEqual(Array.from(entries, entry => [entry.title, entry.left, entry.top]), [
        ['Fig. A1. Native caption', 60, 602], ['Table S1. Trials', 54, 490],
      ]);
    } finally {
      delete context.Zotero.SDT;
    }
  });

  await check('figure jumps wrap, skip same target and do not complete after a pane switch', async () => {
    const f = fixture();
    const { pdfDocument, pdfViewer } = f.primary.app;
    pdfDocument.numPages = 3;
    pdfDocument.getPage = async number => ({ getTextContent: async () => ({ items: number === 1
      ? [run('Fig. 1. Setup', 40, 700), run('Fig. 2. Results', 40, 480)] : [] }) });
    pdfViewer._location = { pageNumber: 1, top: 760, left: 0 };
    pdfViewer.scrollPageIntoView = ({ destArray }) => f.primary.calls.push(destArray[3]);
    for (const prefix of [']', ']', ']', '[']) {
      key(f, prefix); key(f, 'f');
      await settle();
    }
    assert.deepEqual(f.primary.calls, [710, 490, 710, 490]);
    const g = fixture();
    const pending = deferred();
    g.primary.app.pdfDocument.getPage = () => pending.promise;
    key(g, ']'); key(g, 't');
    await settle();
    g.state.activePdfWin = g.secondary.win;
    pending.resolve({ getTextContent: async () => ({ items: [run('Table 1. Trials', 40, 100)] }) });
    await settle();
    assert.deepEqual(g.primary.calls, []);
  });

  await check('figure navigation frames the translated vector group and caption in a narrow pane', async () => {
    const f = fixture(async () => []);
    const { pdfDocument, pdfViewer } = f.primary.app;
    pdfDocument.numPages = 1;
    const ops = {
      save: 1, transform: 2, beginGroup: 3, constructPath: 4, fill: 5, endGroup: 6, restore: 7,
    };
    f.primary.win.pdfjsLib = { OPS: ops };
    let drawingReads = 0;
    pdfDocument.getPage = async () => ({
      view: [0, 0, 612, 792],
      getTextContent: async () => ({ items: [run('Fig. 1. Setup', 40, 660, 125)] }),
      getOperatorList: async options => {
        assert.equal(options.annotationMode, 0);
        drawingReads++;
        return {
          fnArray: [1, 2, 3, 4, 6, 7],
          argsArray: [[], [0.5, 0, 0, 0.5, 40, 680], [{ bbox: new Float32Array([0, 0, 400, 180]) }],
            [5, null, new Float32Array([20, 30, 220, 130])], [], []],
        };
      },
    });
    const zoom = 2;
    const properties = new Map(), attributes = new Map();
    const div = { style: {
      setProperty: (key, value) => properties.set(key, value),
      removeProperty: key => properties.delete(key),
    }, setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: key => attributes.delete(key) };
    const viewport = {
      width: 612 * zoom, height: 792 * zoom,
      convertToViewportPoint: (x, y) => [x * zoom, (792 - y) * zoom],
      convertToPdfPoint: (x, y) => [x / zoom, 792 - y / zoom],
    };
    pdfViewer.getPageView = () => ({ viewport, div });
    pdfViewer.container = { clientWidth: 280, clientHeight: 160 };
    pdfViewer.currentScale = zoom;
    pdfViewer.scrollPageIntoView = dest => f.primary.calls.push(dest);
    for (const prefix of [']', '[']) {
      key(f, prefix); key(f, 'f');
      await settle();
      assert.equal(f.state._readerJumpCues.get(f.primary.win).node, div);
      assert.equal(attributes.get('data-zv-jump-cue'), '');
    }
    assert.equal(drawingReads, 1);
    assert.deepEqual(f.secondary.calls, []);
    const { destArray } = f.primary.calls.at(-1);
    const [, , x, y, scale] = destArray;
    assert.ok(scale > 0 && scale < zoom);
    assert.ok((40 - x) * scale > 0 && (240 - x) * scale < 280);
    assert.ok((y - 770) * scale > 0 && (y - 657.8) * scale < 160);
    const [top, , bottom, left] = properties.get('--zv-jump-cue-inset')
      .split(' ').map(Number.parseFloat);
    assert.ok(Math.abs(top - (792 - 770) / 792 * 100) < 0.001);
    assert.ok(Math.abs(bottom - 657.8 / 792 * 100) < 0.001);
    assert.ok(Math.abs(left - 40 / 612 * 100) < 0.001);
    z._clearReaderJumpCue(f.state, f.primary.win);
    assert.equal(attributes.size, 0);
    assert.equal(properties.size, 0);
  });

  await check('figure panels pair across a small gap while other columns and intervening prose stay out', () => {
    const caption = { kind: 'figure', rect: [40, 610, 300, 640] };
    const image = rect => ({ rect, type: 'image' });
    const painted = [
      image([40, 658, 160, 735]), image([171, 658, 300, 735]),
      image([313, 652, 560, 739]),
    ];
    const labels = [{ x: 54, right: 135, y: 646, height: 7, text: '(a) First panel' }];
    const paired = z._readerCaptionRegion(caption, [caption], { painted, lines: labels }, []);
    assert.deepEqual(Array.from(paired), [40, 610, 300, 735]);
    const prose = [{ x: 40, right: 300, y: 647, height: 8,
      text: 'An unrelated line of body text fills the column.' }];
    assert.equal(z._readerCaptionRegion(caption, [caption], { painted, lines: prose }, []),
      caption.rect);
  });

  await check('table rules and distinct cell columns pair the body below its title', () => {
    const caption = { kind: 'table', rect: [135, 665, 235, 689] };
    const path = y => ({ rect: [40, y, 290, y + 0.4], type: 'path' });
    const painted = [path(656), path(635), path(582)];
    const lines = [{ x: 50, right: 91, y: 608, height: 8, text: 'Baseline' },
      { x: 128, right: 149, y: 608, height: 8, text: '4.8' }];
    const region = z._readerCaptionRegion(caption, [caption], { painted, lines }, []);
    assert.deepEqual(Array.from(region), [40, 582, 290, 689]);
  });

  await check('graphic navigation still uses the caption anchor when viewport projection fails', async () => {
    const f = fixture(async () => []);
    const { pdfViewer } = f.primary.app;
    pdfViewer.container = { clientWidth: 300, clientHeight: 400 };
    pdfViewer.getPageView = () => ({ viewport: {
      convertToViewportPoint: () => { throw new Error('Unavailable viewport transform'); },
    } });
    pdfViewer.scrollPageIntoView = dest => f.primary.calls.push(dest);
    const moved = await z._goToReaderCaption(f.state, f.reader, f.primary.win,
      { pageIndex: 1, kind: 'table', left: 60, top: 630, rect: [60, 610, 220, 630] });
    assert.equal(moved, true);
    assert.deepEqual(f.primary.calls, [
      { pageNumber: 2, destArray: [null, { name: 'XYZ' }, 60, 630, null] },
    ]);
  });

  await check('heading jumps cue printed text in the originating pane without delaying navigation', async () => {
    const f = fixture(async () => []);
    const { pdfDocument, pdfViewer } = f.secondary.app;
    pdfDocument.getOutline = async () => [
      { title: 'Model Setup and Evaluation', dest: [1, { name: 'XYZ' }, 40, 700, null] },
    ];
    const text = deferred();
    pdfDocument.getPage = async () => ({ getTextContent: () => text.promise });
    const properties = new Map(), attributes = new Map();
    const div = { style: {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: name => properties.delete(name),
    }, setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name) };
    pdfViewer.getPageView = () => ({
      div, viewport: { width: 600, height: 800, viewBox: [0, 0, 600, 800],
        convertToViewportPoint: (x, y) => [x, 800 - y] },
    });
    key(f, ']', {}, f.secondary); key(f, 's', {}, f.secondary);
    await settle();
    assert.deepEqual(f.secondary.calls, ['page=2']);
    assert.equal(attributes.size, 0);
    text.resolve({ items: [
      run('III. Model Setup', 45, 685, 100), run('and Evaluation', 45, 672, 93),
      run('and Evaluation', 335, 672, 95),
    ] });
    await settle();
    assert.equal(attributes.get('data-zv-jump-cue'), '');
    const [top, right, bottom, left] = properties.get('--zv-jump-cue-inset')
      .split(' ').map(Number.parseFloat);
    assert.ok(Math.abs(top - (800 - 695) / 8) < 0.001);
    assert.ok(Math.abs(right - (600 - 145) / 6) < 0.001);
    assert.ok(Math.abs(bottom - 669.8 / 8) < 0.001);
    assert.equal(left, 7.5);
    assert.deepEqual(f.primary.calls, []);
  });

  await check('heading, bookmark and annotation jumps route to the requested pane', async () => {
    const f = fixture();
    f.secondary.app.pdfViewer.currentPageNumber = 4;
    f.secondary.app.pdfViewer.container = {};
    const ir = f.reader._internalReader;
    ir.focusView = primary => { ir._lastView = primary ? f.primary.view : f.secondary.view; };
    const selected = [];
    ir.setSelectedAnnotations = keys => selected.push([keys[0], ir._lastView]);
    context.Zotero.Items = { get: () => ({ getAnnotations: () => [
      { key: 'ONE', annotationSortIndex: '00000', annotationType: 'highlight' },
      { key: 'FOUR', annotationSortIndex: '00003', annotationType: 'underline' },
    ] }) };
    f.state.marks = { z: { pageIndex: 2, ratio: 0.5 }, a: { pageIndex: 7, ratio: 0.5 } };
    for (const suffix of ['a', 's', 'm']) {
      key(f, ']', {}, f.secondary); key(f, suffix, {}, f.secondary);
      await settle();
    }
    assert.deepEqual(selected, [['FOUR', f.secondary.view]]);
    assert.deepEqual(f.secondary.calls, ['page=5']);
    assert.equal(f.secondary.app.pdfViewer.currentPageNumber, 8);
    assert.match(notices.at(-1), /mark a/);
    assert.equal(f.secondary.history, 2);
    assert.deepEqual(f.primary.calls, []);
  });

  await check('link previews open, copy and select references in the active split', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.secondary);
    const source = rect => ({ pageIndex: 0, rects: [rect] });
    const firstRef = { pageIndex: 4, rects: [[30, 30, 90, 55]] };
    const secondRef = { pageIndex: 4, rects: [[30, 62, 95, 85]] };
    const thirdRef = { pageIndex: 4, rects: [[30, 90, 95, 110]] };
    const longRef = '[18] Third reference ' + 'Long title '.repeat(29).trim();
    const citation = { type: 'citation', position: source([30, 650, 100, 661]),
      references: [
        { index: 16, text: '[16] First reference', position: firstRef },
        { index: 17, text: '[17] Second reference', position: secondRef },
        { index: 18, text: longRef, position: thirdRef },
        { index: 17, position: secondRef }, { index: 99, position: { pageIndex: 99 } },
      ] };
    const external = { type: 'external-link', position: source([50, 705, 90, 720]),
      url: 'https://example.org/Case?foo=Bar#Here' };
    pane.view._pdfPages = { 0: { overlays: [
      { type: 'internal-link', position: citation.position, destinationPosition: firstRef },
      citation, external, external,
      { ...external, position: source([120, 680, 140, 698]) },
      { ...external, position: source([20, 15, 40, 35]) },
      { ...external, position: source([20, 620, 40, 640]), url: 'javascript:ignored' },
    ] } };
    const externalCalls = [], jumps = [];
    pane.view._onOpenLink = url => externalCalls.push(url);
    pane.view.navigate = position => jumps.push(position);

    assert.equal(key(f, 'f', {}, pane).prevented, true);
    let ui = f.state._readerLinkHints;
    assert.equal(ui.pdfWin, pane.win);
    assert.equal(ui.badges.length, 3);
    assert.equal(f.primary.doc.body.children.length, 0);
    assert.equal(z._readerConsumesKey(f.state, 'a', pane.win), true);
    assert.equal(z._readerConsumesKey(f.state, 'a', f.primary.win), false);
    const label = ui.badges[0].label.toLowerCase();
    key(f, 'Enter', {}, pane);
    key(f, label, { repeat: true }, pane);
    assert.deepEqual(externalCalls, []);
    key(f, label, {}, pane);
    assert.deepEqual(externalCalls, []);
    assert.equal(ui.linkPreview.choices[0].text, external.url);
    key(f, 'y', {}, pane);
    assert.equal(clipboard.at(-1), external.url);
    key(f, 'Enter', {}, pane);
    assert.deepEqual(externalCalls, [external.url]);
    assert.equal(f.state._readerLinkHints, null);
    key(f, 'f', {}, pane);
    ui = f.state._readerLinkHints;
    const group = ui.badges.find(b => b.target.references);
    key(f, group.label, {}, pane);
    const preview = ui.linkPreview;
    assert.equal(preview.choices.length, 3);
    assert.equal(preview.choices[1].el.children[1].textContent, '[17] Second reference');
    assert.ok(ui.badges.every(badge => badge.el.hidden));
    key(f, 'Enter', {}, pane);
    assert.deepEqual(jumps, []);
    key(f, 'Backspace', {}, pane);
    assert.equal(ui.linkPreview, null);
    assert.ok(ui.badges.every(badge => !badge.el.hidden));
    key(f, group.label, {}, pane);
    assert.equal(z._readerConsumesKey(f.state, 'arrowdown', pane.win), true);
    assert.ok(z._readerLinkHintOwnsKey(f.state, 'ctrl+j', pane.win));
    assert.ok(z._readerLinkHintOwnsKey(f.state, 'ctrl+k', pane.win));
    assert.match(ui.linkPreview.footer.textContent, /Ctrl\+j\/k/);
    key(f, 'y', {}, pane);
    key(f, 'y', { repeat: true }, pane);
    assert.equal(clipboard.at(-1), external.url);
    key(f, ui.linkPreview.choices[2].label, {}, pane);
    assert.equal(clipboard.at(-1), longRef);
    key(f, 'y', {}, pane);
    key(f, 'y', {}, pane);
    assert.equal(clipboard.at(-1), '[16] First reference\n[17] Second reference\n' + longRef);
    key(f, 'j', { ctrlKey: true }, pane);
    assert.equal(ui.linkPreview.selected, ui.linkPreview.choices[0]);
    key(f, ' ', {}, pane);
    key(f, 'j', { ctrlKey: true, repeat: true }, pane);
    key(f, '\n', { ctrlKey: true }, pane);
    assert.equal(ui.linkPreview.selected, ui.linkPreview.choices[2]);
    key(f, ' ', {}, pane);
    assert.match(ui.linkPreview.footer.textContent, /y copy marked \(2\).*Esc clear marks/);
    const copyCount = clipboard.length;
    key(f, 'y', {}, pane);
    assert.equal(clipboard.length, copyCount + 1);
    assert.equal(clipboard.at(-1), '[16] First reference\n' + longRef);
    assert.equal(ui.linkPreview.marked.size, 2);
    assert.deepEqual(jumps, []);
    const markedPreview = ui.linkPreview;
    key(f, 'Escape', {}, pane);
    assert.equal(ui.linkPreview, markedPreview);
    assert.equal(ui.linkPreview.marked.size, 0);
    assert.ok(ui.linkPreview.choices.every(choice => !choice.el.style.boxShadow));
    assert.match(ui.linkPreview.footer.textContent, /Esc close/);
    key(f, 'Escape', { repeat: true }, pane);
    assert.equal(ui.linkPreview, markedPreview);
    key(f, 'k', { ctrlKey: true }, pane);
    assert.equal(ui.linkPreview.selected, ui.linkPreview.choices[1]);
    key(f, 'Enter', {}, pane);
    await settle();
    assert.deepEqual(jumps, [{ position: secondRef }]);
    assert.equal(f.state._readerLinkHints, null);
    assert.equal(clones.at(-1).target, f.reader._iframeWindow);
    assert.equal(pane.history, 0, 'Zotero owns the history for native links');
    assert.equal(f.primary.history, 0);
    key(f, 'f', {}, pane);
    ui = f.state._readerLinkHints;
    key(f, ui.badges.find(badge => badge.target.references).label, {}, pane);
    const closePreview = ui.linkPreview;
    key(f, ' ', {}, pane);
    key(f, 'Escape', {}, pane);
    assert.equal(ui.linkPreview, closePreview);
    key(f, 'Escape', {}, pane);
    assert.equal(f.state._readerLinkHints, null);
    assert.equal(closePreview.el.isConnected, false);
  });

  await check('single references are previewed and figure links still jump directly', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const first = { pageIndex: 3, rects: [[30, 45, 90, 60]] };
    const second = { pageIndex: 3, rects: [[30, 80, 90, 97]] };
    const figure = { pageIndex: 5, rects: [[30, 100, 90, 140]] };
    pane.view._pdfPages = { 0: { chars: [
      { c: 'Fig. ', rect: [100, 680, 128, 694] }, { c: '2', rect: [130, 680, 160, 694] },
    ], overlays: [
      { type: 'citation', position: { pageIndex: 0, rects: [[20, 620, 90, 635]] },
        references: [{ position: first }, { position: second }] },
      { type: 'internal-link', position: { pageIndex: 0, rects: [[22, 620, 37, 635]] },
        destinationPosition: first },
      { type: 'citation', position: { pageIndex: 0, rects: [[30, 680, 60, 694]] },
        references: [{ position: second, index: 7, chars: [
          { c: 'Smith', spaceAfter: true }, { c: '2024.', lineBreakAfter: true },
          { c: 'x', ignorable: true }, { c: 'Paper.' },
        ] }] },
      { type: 'internal-link', position: { pageIndex: 0, rects: [[130, 680, 160, 694]] },
        destinationPosition: figure },
    ] } };
    const jumps = [];
    pane.view.navigate = payload => jumps.push(payload.position);
    key(f, 'f');
    let ui = f.state._readerLinkHints;
    assert.equal(ui.badges.length, 4);
    key(f, ui.badges[0].label);
    assert.deepEqual(jumps, []);
    key(f, 'y');
    assert.equal(clipboard.at(-1), '[7] Smith 2024. Paper.');
    key(f, 'Enter');
    await settle();
    assert.deepEqual(jumps, [second]);
    key(f, 'f');
    ui = f.state._readerLinkHints;
    key(f, ui.badges.find(badge => badge.target.position?.rects[0][1] === 45).label);
    assert.equal(ui.linkPreview.choices.length, 1);
    key(f, 'Enter');
    await settle();
    assert.deepEqual(jumps, [second, first]);
    key(f, 'f');
    ui = f.state._readerLinkHints;
    key(f, ui.badges.find(badge => badge.target.position?.pageIndex === 5).label);
    await settle();
    assert.equal(ui.linkPreview, undefined);
    assert.deepEqual(jumps, [second, first, figure]);
  });

  await check('dense citation hints scan source glyphs once and defer destination text', () => {
    const pane = prepareLinkPane(fixture().primary);
    let reads = 0;
    const chars = Array.from({ length: 5000 }, () => ({
      get rect() { reads++; return [20, 400, 25, 410]; }, c: '1',
    }));
    const overlays = Array.from({ length: 100 }, (_, i) => ({
      type: 'internal-link',
      position: { pageIndex: 0, rects: [[20, 500 + i, 30, 510 + i]] },
      destinationPosition: { pageIndex: 3, rects: [[20, 100, 30, 110]] },
    }));
    pane.view._pdfPages = { 0: { chars, overlays } };
    const ui = { view: pane.view, pdfDoc: pane.app.pdfDocument, citationRows: new WeakMap() };
    const targets = z._readerNativeLinkTargets(ui, 0);
    assert.equal(targets.length, 100);
    assert.ok(targets.every(target => z._readerLinkHasPreview(target)));
    assert.equal(reads, chars.length);
    z._readerNativeLinkTargets(ui, 0);
    assert.equal(reads, chars.length);
    pane.view._pdfPages[0].chars = chars.slice();
    z._readerNativeLinkTargets(ui, 0);
    assert.equal(reads, 2 * chars.length);
  });

  await check('unparsed citation numbers preview destination text before Enter', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const destination = { pageIndex: 3, rects: [[40, 740, 40, 740]] };
    const source = { pageIndex: 0, rects: [[30, 680, 60, 694]] };
    pane.view._pdfPages = { 0: {
      chars: [{ c: '[12]', rect: source.rects[0] }],
      overlays: [{ type: 'internal-link', position: source, destinationPosition: destination }],
    } };
    pane.app.pdfDocument.getPage = async () => ({ getTextContent: async () => ({ items:
      ['[12] Smith.', 'Paper title.', '[13] Jones.'].map((str, i) => ({
        str, width: 100, height: 10, transform: [10, 0, 0, 10, 40, 730 - i * 12],
      })) }) });
    const jumps = [];
    pane.view.navigate = payload => jumps.push(payload.position);
    key(f, 'f');
    const ui = f.state._readerLinkHints;
    const [badge] = ui.badges;
    assert.match(badge.restEl.textContent, /›$/);
    key(f, badge.label);
    await settle();
    assert.deepEqual(jumps, []);
    assert.equal(ui.linkPreview.choices[0].text, '[12] Smith. Paper title.');
    key(f, 'Enter');
    assert.deepEqual(jumps, [destination]);
  });

  await check('authored numeric citations preview even without Zotero overlays', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const dest = [3, { name: 'XYZ' }, 40, 740, null];
    pane.app.pdfDocument.getPage = async () => ({
      getAnnotations: () => [{ subtype: 'Link', rect: [30, 680, 60, 694], dest }],
      getTextContent: () => ({ items: [{ str: '12', width: 20, height: 10,
        transform: [10, 0, 0, 10, 35, 681] }] }),
    });
    pane.app.pdfLinkService.goToDestination = value => pane.calls.push(value);
    key(f, 'f');
    await settle();
    const ui = f.state._readerLinkHints;
    const [badge] = ui.badges;
    assert.match(badge.restEl.textContent, /›$/);
    key(f, badge.label);
    assert.ok(ui.linkPreview);
    key(f, 'Escape');
    await settle();
    assert.deepEqual(pane.calls, []);
  });

  await check('blue annotation hints coexist with links and select in the originating split', () => {
    const f = fixture();
    const pane = prepareLinkPane(f.secondary);
    f.reader.itemID = 42;
    const annotation = (key, annotationType, rects, pageIndex = 0) => ({ key, annotationType,
      annotationPosition: JSON.stringify({ pageIndex, rects }), annotationText: 'Marked text',
      annotationComment: 'My comment' });
    const items = [
      annotation('HIGHLIGHT', 'highlight', [[30, 700, 100, 720], [30, 670, 80, 690]]),
      annotation('UNDERLINE', 'underline', [[30, 640, 90, 650]]),
      annotation('NOTE', 'note', [[120, 650, 140, 670]]),
      annotation('TEXT', 'text', [[140, 610, 240, 640]]),
      annotation('AREA', 'image', [[30, 450, 110, 510]]),
      annotation('BELOW', 'highlight', [[30, 100, 110, 110]]),
      annotation('OTHERPAGE', 'highlight', [[30, 700, 100, 720]], 1),
      annotation('INVALID', 'highlight', [[30, null, 100, 720]]),
      { key: 'MALFORMED', annotationPosition: '{' },
      { ...annotation('DELETED', 'highlight', [[30, 700, 100, 720]]), deleted: true },
    ];
    context.Zotero.Items = { get: id => {
      assert.equal(id, 42);
      return { getAnnotations: () => items };
    } };
    const nativeURL = 'https://example.org/Link';
    pane.view._pdfPages = { 0: { overlays: [{ type: 'external-link', url: nativeURL,
      position: { pageIndex: 0, rects: [[30, 700, 100, 720]] } }] } };
    const selected = [];
    const ir = f.reader._internalReader;
    ir.focusView = primary => { ir._lastView = primary ? f.primary.view : pane.view; };
    ir.setSelectedAnnotations = ids => {
      selected.push([ids[0], ir._lastView]);
      assert.equal(clones.at(-1).target, f.reader._iframeWindow);
    };
    key(f, 'f', {}, pane);
    const ui = f.state._readerLinkHints;
    assert.equal(ui.pdfWin, pane.win);
    assert.equal(ui.badges.length, 6);
    const annotations = ui.badges.filter(badge => badge.target.annotationKey);
    assert.deepEqual(Array.from(annotations, badge => badge.target.annotationKey),
      ['HIGHLIGHT', 'NOTE', 'UNDERLINE', 'TEXT', 'AREA']);
    assert.ok(annotations.every(badge => badge.el.style.background === '#b6cdef'
      && 'data-zv-annotation-hint' in badge.el.attributes));
    const link = ui.badges.find(badge => badge.target.url === nativeURL);
    assert.equal(link.el.style.background, '#f3ce8b');
    assert.notEqual(link.label, annotations[0].label);
    assert.notEqual(link.el.style.left, annotations[0].el.style.left,
      'overlapping link and annotation should have separate badge positions');
    assert.equal(f.primary.doc.body.children.length, 0);
    key(f, annotations[0].label.toLowerCase(), {}, pane);
    assert.deepEqual(selected, [['HIGHLIGHT', pane.view]]);
    assert.equal(f.state._readerLinkHints, null);
    assert.equal(ui.linkPreview, undefined);
    assert.ok(ui.badges.every(badge => !badge.el.isConnected));
    assert.equal(f.state.lastAnnotationKey, 'HIGHLIGHT');
    assert.equal(f.state._readerAnnotationJumpWin, pane.win);
    // The fixture does not run the single-y chord timeout.
    z._executeAction('yankAnnotation', f.reader, f.state, pane.win);
    assert.equal(clipboard.at(-1), 'Marked text');
    key(f, 'y', {}, pane); key(f, 'y', {}, pane);
    assert.equal(clipboard.at(-1), 'My comment');
  });

  await check('annotation-only hints include a visible continuation and reject stale items', () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    f.reader.itemID = 43;
    const item = { key: 'CROSSPAGE', annotationType: 'highlight',
      annotationPosition: JSON.stringify({ pageIndex: 0, rects: [[20, 20, 100, 30]],
        nextPageRects: [[20, 700, 100, 720]] }) };
    let items = [item];
    context.Zotero.Items = { get: () => ({ getAnnotations: () => items }) };
    const selected = [];
    f.reader._internalReader.setSelectedAnnotations = ids => selected.push(ids[0]);
    pane.app.pdfViewer._getVisiblePages = () => ({ views: [{ id: 2 }] });
    key(f, 'f');
    let ui = f.state._readerLinkHints;
    assert.equal(ui.badges.length, 1);
    assert.equal(ui.badges[0].target.annotationKey, item.key);
    key(f, 'Escape');
    assert.equal(f.state._readerLinkHints, null);
    assert.deepEqual(selected, []);
    key(f, 'f');
    ui = f.state._readerLinkHints;
    items = [];
    key(f, ui.badges[0].label);
    assert.deepEqual(selected, []);
    assert.equal(f.state._readerLinkHints, null);
    items = [item];
    key(f, 'f');
    ui = f.state._readerLinkHints;
    pane.win.innerHeight = 50;
    key(f, ui.badges[0].label);
    assert.deepEqual(selected, []);
    pane.win.innerHeight = 480;
    key(f, 'f');
    ui = f.state._readerLinkHints;
    key(f, ui.badges[0].label);
    assert.deepEqual(selected, ['CROSSPAGE']);
  });

  await check('hint placement uses target geometry and avoids text, neighbours and view edges', () => {
    const { doc } = prepareLinkPane(fixture().primary);
    const rect = (left, top, width = 25, height = 12) => ({ left, top, width, height });
    const anchors = [rect(40, 50), rect(47, 50), rect(594, 0, 5)];
    const boxes = anchors.map((anchor, i) => {
      const badge = z._createHintBadge(doc, 'AB'[i % 2], null, 0, anchor);
      badge.el.getBoundingClientRect = () => ({ width: 22, height: 14 });
      return badge;
    });
    z._layoutHintBadges(doc, boxes, false);
    const slots = boxes.map(badge => rect(parseFloat(badge.el.style.left),
      parseFloat(badge.el.style.top), 22, 14));
    const overlap = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width
      && a.top < b.top + b.height && b.top < a.top + a.height;
    assert.equal(slots[0].top, 34);
    assert.equal(slots[1].top, slots[0].top, 'nearby links should keep the same line');
    assert.ok(Math.abs(slots[1].left - anchors[1].left) < slots[1].width);
    for (const [i, slot] of slots.entries()) {
      assert.ok(slot.left >= 0 && slot.left + slot.width <= 600);
      assert.ok(slot.top >= 0 && slot.top + slot.height <= 480);
      assert.ok(!anchors.some(anchor => overlap(anchor, slot)));
      assert.ok(!slots.slice(0, i).some(earlier => overlap(earlier, slot)));
    }
  });

  await check('text hints use the first glyph rather than the whole match box', () => {
    const { doc } = prepareLinkPane(fixture().primary);
    let glyphTop = 200;
    const node = { length: 9 };
    doc.createRange = () => ({
      setStart(textNode, offset) {
        assert.equal(textNode, node);
        assert.equal(offset, 2);
      },
      setEnd(_node, offset) { assert.equal(offset, 3); },
      getBoundingClientRect: () => ({ left: 88, top: glyphTop, width: 8, height: 32 }),
    });
    const badge = z._createHintBadge(doc, 'A', node, 2,
      { left: 70, top: 180, width: 90, height: 65 });
    badge.el.getBoundingClientRect = () => ({ width: 15, height: 16 });
    z._layoutHintBadges(doc, [badge], false);
    assert.equal(badge.el.style.left, '88px');
    assert.equal(badge.el.style.top, '200px');
    glyphTop -= 40;
    z._layoutHintBadges(doc, [badge]);
    assert.equal(badge.el.style.top, '160px');
  });

  await check('authored links keep their destinations and late discovery cannot restore closed hints', async () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const pending = deferred();
    const dest = [3, { name: 'XYZ' }, 40, 740, null];
    pane.app.pdfDocument.getPage = async () => ({ getTextContent() {},
      getAnnotations: options => {
        assert.equal(options.intent, 'display');
        return pending.promise;
      } });
    pane.app.pdfLinkService.goToDestination = value => pane.calls.push(value);
    key(f, 'f');
    key(f, 'Escape');
    pending.resolve([
      { subtype: 'Link', rect: [80, 705, 110, 720], dest },
      { subtype: 'Link', rect: [80, 650, 120, 661], unsafeUrl: 'file:///tmp/test' },
      { subtype: 'Link', rect: [140, 705, 180, 720], url: 'https://example.org/hidden', hidden: true },
    ]);
    await settle();
    assert.equal(f.state._readerLinkHints, null);
    assert.deepEqual(pane.calls, []);
    key(f, 'f');
    await settle();
    const [badge] = f.state._readerLinkHints.badges;
    assert.equal(f.state._readerLinkHints.badges.length, 1);
    key(f, badge.label.toLowerCase());
    assert.deepEqual(pane.calls, []);
    assert.ok(f.state._readerLinkHints.linkPreview);
    key(f, 'Enter');
    await settle();
    assert.deepEqual(pane.calls, [dest]);
    assert.equal(clones.at(-1).target, pane.win);
    assert.equal(pane.history, 1);
  });

  await check('crowded corner labels stay in the pane and guide lines leave with them', () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    pane.win.innerWidth = 90;
    pane.view._pdfPages = { 0: { overlays: Array.from({ length: 26 }, (_, i) => ({
      type: 'external-link', url: 'https://example.org/' + i,
      position: { pageIndex: 0, rects: [[i, 782, i + 2, 796]] },
    })) } };
    key(f, 'f');
    const { badges } = f.state._readerLinkHints;
    assert.equal(badges.length, 26);
    assert.ok(badges.some(b => b.parts.length === 3));
    const slots = [];
    for (const badge of badges) {
      const x = parseFloat(badge.el.style.left), y = parseFloat(badge.el.style.top);
      assert.ok(x >= 0 && x + 26 <= 90 && y >= 0 && y + 16 <= 480);
      assert.ok(slots.every(s => Math.abs(s.x - x) >= 26 || Math.abs(s.y - y) >= 16));
      slots.push({ x, y });
    }
    key(f, 'Escape');
    assert.equal(pane.doc.body.children.length, 1);
  });

  await check('f budgets geometry reads, expands dense groups lazily and cleans up', () => {
    const { performance } = require('node:perf_hooks');
    for (const count of [80, 520]) {
      const f = fixture();
      const pane = prepareLinkPane(f.primary);
      const dense = count > 100;
      const div = pane.app.pdfViewer.getPageView(0).div;
      const bounds = div.getBoundingClientRect;
      let reads = 0;
      div.getBoundingClientRect = () => { reads++; return bounds(); };
      pane.view._pdfPages = { 0: { overlays: Array.from({ length: count }, (_, i) => {
        const x = 20 + (i % 20) * (dense ? 10 : 27);
        const y = 700 - Math.floor(i / 20) * (dense ? 10 : 60);
        return { type: 'external-link', url: 'https://example.org/' + i,
          position: { pageIndex: 0, rects: [[x, y, x + 9, y + 10]] } };
      }) } };
      const open = [], prefix = [];
      for (let run = 0; run < 11; run++) {
        reads = 0;
        const start = performance.now();
        key(f, 'f');
        open.push(performance.now() - start);
        const ui = f.state._readerLinkHints;
        assert.equal(reads, 1);
        assert.equal(!!ui.regions, dense);
        const first = ui.badges[0];
        const original = [first.el.style.left, first.el.style.top];
        if (dense) {
          assert.ok(ui.badges.length <= 26);
          assert.equal(new Set(ui.regions.flatMap(b => b.group.map(i => i.target.url))).size, count);
          assert.ok(pane.doc.body.children.length <= 53);
        } else {
          assert.equal(ui.badges.length, count);
          for (const b of ui.badges) {
            b.el.getBoundingClientRect = () => assert.fail('filter forced layout');
          }
        }
        const before = performance.now();
        key(f, first.label[0]);
        prefix.push(performance.now() - before);
        assert.equal(reads, 1);
        if (dense) {
          assert.ok(first.parts.every(part => part.hidden));
          assert.ok(ui.badges.every(b => b.label.startsWith(first.label) && b.label.length === 2));
          const detail = ui.badges[0];
          key(f, detail.label[1]);
          assert.equal(ui.linkPreview.target, detail.target);
          assert.ok(detail.parts.every(part => part.hidden));
          key(f, 'Backspace');
          assert.equal(ui.prefix, first.label);
          assert.ok(detail.parts.every(part => !part.hidden));
        } else {
          assert.ok(ui.badges.at(-1).parts.every(part => part.hidden));
          assert.ok(first.parts.every(part => !part.hidden));
        }
        key(f, 'Backspace');
        assert.equal(ui.badges[0], first);
        assert.deepEqual([first.el.style.left, first.el.style.top], original);
        key(f, 'Escape');
        assert.equal(pane.doc.body.children.length, 1);
      }
      const median = samples => samples.sort((a, b) => a - b)[5];
      console.log('  PDF mock ' + count + ' targets, median f ' + median(open).toFixed(2)
        + ' ms, first key ' + median(prefix).toFixed(2) + ' ms');
      assert.ok(median(open) < (dense ? 100 : 50));
      assert.ok(median(prefix) < 16);
    }
  });

  await check('multi-letter link labels support Backspace and stale sources cannot open', () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    pane.view._pdfPages = { 0: { overlays: Array.from({ length: 31 }, (_, i) => ({
      type: 'external-link', url: 'https://example.org/' + i,
      position: { pageIndex: 0, rects: [[20 + i * 17, 690, 30 + i * 17, 703]] },
    })) } };
    const urls = [];
    pane.view._onOpenLink = url => urls.push(url);
    key(f, 'f');
    const ui = f.state._readerLinkHints;
    const last = ui.badges.at(-1);
    assert.equal(ui.badges.length, 31);
    assert.equal(last.label.length, 2);
    key(f, last.label[0]);
    assert.equal(ui.prefix, last.label[0]);
    assert.ok(ui.badges[0].el.hidden);
    key(f, 'Backspace');
    assert.equal(ui.prefix, '');
    assert.equal(ui.badges[0].el.hidden, false);
    pane.win.innerHeight = 50; // The viewport moved before a scroll event retired the hints.
    for (const letter of last.label) key(f, letter);
    assert.deepEqual(urls, []);
    assert.equal(f.state._readerLinkHints, null);
  });

  await check('text link recognition keeps source offsets, original URLs and identifier versions', () => {
    const text = '😀 doi:10.1000/Part%3CInside%3E (10.1234/Case(A)). 10/AbCd '
      + '2501.01234v2 hep-th/9901001v3 math.GT/0309136v1 '
      + '(HTTPS://Example.org/Case(x)?Token=AbC#Part). '
      + 'https://doi.org/10.1000/Alpha%28X%29?from=Reader#Section '
      + 'https://arxiv.org/pdf/2412.01234v2.pdf?download=1 '
      + 'ftp://example.org/10.1234/Hidden 10/20 CID:AB-12 2024.12345 2501.012345 '
      + '2501.01234v2X hep-th/99010012';
    const matches = Array.from(z._readerTextIdentifiers(text));
    assert.deepEqual(matches.map(({ start, end, url }) => [text.slice(start, end), url]), [
      ['10.1000/Part%3CInside%3E', 'https://doi.org/10.1000/Part%3CInside%3E'],
      ['10.1234/Case(A)', 'https://doi.org/10.1234/Case(A)'],
      ['10/AbCd', 'https://doi.org/10/AbCd'],
      ['2501.01234v2', 'https://arxiv.org/abs/2501.01234v2'],
      ['hep-th/9901001v3', 'https://arxiv.org/abs/hep-th/9901001v3'],
      ['math.GT/0309136v1', 'https://arxiv.org/abs/math.GT/0309136v1'],
      ['HTTPS://Example.org/Case(x)?Token=AbC#Part', 'HTTPS://Example.org/Case(x)?Token=AbC#Part'],
      ['https://doi.org/10.1000/Alpha%28X%29?from=Reader#Section',
        'https://doi.org/10.1000/Alpha%28X%29?from=Reader#Section'],
      ['https://arxiv.org/pdf/2412.01234v2.pdf?download=1',
        'https://arxiv.org/pdf/2412.01234v2.pdf?download=1'],
    ]);
    assert.equal(matches[0].start, text.indexOf('10.1000'));
  });

  await check('visible text joins styled spans and native links win only at the same location', () => {
    const f = fixture();
    const pane = prepareLinkPane(f.primary);
    const { doc } = pane;
    const page = pane.app.pdfViewer.getPageView(0).div;
    const layer = doc.createElement('div');
    page.appendChild(layer);
    page.querySelector = selector => selector === '.textLayer' ? layer : null;
    const box = (x, y, width, height) =>
      ({ left: x, top: y, right: x + width, bottom: y + height, width, height });
    layer.getBoundingClientRect = () => box(0, 0, 600, 800);
    const span = (text, x, y) => {
      const el = doc.createElement('span');
      el.firstChildNode = { nodeType: 3, data: text, ownerDocument: doc, parentElement: el,
        get isConnected() { return el.isConnected; } };
      Object.defineProperty(el, 'firstChild', { value: el.firstChildNode });
      el.getBoundingClientRect = () => box(x, y, text.length * 6, 14);
      layer.appendChild(el);
      return el;
    };
    const authoredText = 'https://example.org/Printed';
    span(authoredText, 30, 30);
    span(authoredText, 30, 60);
    const prefix = 'Split https://Example.org/';
    span(prefix, 30, 90);
    span('https://Example.org/', 30 + 'Split '.length * 6, 90);
    const splitTail = span('Case?Q=X#Part.', 30 + prefix.length * 6, 90);
    span('https://', 30, 120);
    span('other.example/column', 330, 120);
    span('Score 10/20', 30, 140);
    span('2501.01234v2', 30, 560);
    layer.querySelectorAll = () => layer.children;
    doc.createRange = () => {
      let node, start, end;
      return {
        setStart(value, offset) { node = value; start = offset; },
        setEnd(_value, offset) { end = offset; },
        getClientRects() {
          const rect = node.parentElement.getBoundingClientRect();
          return [box(rect.left + start * 6, rect.top, (end - start) * 6, rect.height)];
        },
      };
    };
    const nativeURL = 'https://example.org/Native';
    pane.view._pdfPages = { 0: { overlays: [
      {
        type: 'external-link', source: 'annotation', url: nativeURL,
        position: { pageIndex: 0, rects: [[30, 756, 30 + authoredText.length * 6, 770]] },
      },
      {
        type: 'external-link', source: 'parsed', url: 'https://Example.org/',
        position: { pageIndex: 0, rects: [[66, 696, 30 + prefix.length * 6, 710]] },
      },
      {
        type: 'external-link', source: 'parsed', url: 'https://doi.org/10%2F20',
        position: { pageIndex: 0, rects: [[66, 646, 96, 660]] },
      },
    ] } };
    const launched = [];
    pane.view._onOpenLink = url => launched.push(url);
    f.state._readerBodyText = true;
    key(f, 'f');
    const ui = f.state._readerLinkHints;
    assert.deepEqual(Array.from(ui.badges, badge => badge.target.url),
      [nativeURL, authoredText, 'https://Example.org/Case?Q=X#Part']);
    const last = ui.badges.at(-1);
    assert.equal(last.target.parts.length, 2);
    assert.equal(last.target.parts[0].value.slice(last.target.parts[0].start), 'https://Example.org/');
    splitTail.firstChild.data = 'Different text';
    key(f, last.label);
    assert.deepEqual(launched, []);
    assert.equal(f.state._readerLinkHints, null);
  });

  console.log('Reader outline, caption and link checks passed (' + passed + ' cases).');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
