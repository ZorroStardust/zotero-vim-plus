/* global require, __dirname, console */
// Zotero 10 Reading Mode renders PDFs through an SDT overlay view above the
// hidden base PDF view. Keys, scroll sync and view actions must target that
// active overlay window instead of the hidden PDF iframe.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const context = vm.createContext({
  Zotero: { debug() {}, locale: 'en' },
  Components: { utils: { cloneInto: value => value, unwrap: value => value,
    exportFunction: fn => fn }, interfaces: {} },
  Services: { focus: {}, prefs: { getPrefType: () => 0 } },
  setTimeout() { return 1; },
  clearTimeout() {},
});
for (const name of ['zoteroVim.js', 'zoteroVimReader.js', 'zoteroVimFocus.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'content', name), 'utf8'), context);
}
const z = context.ZoteroVim;

function eventTarget() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).filter(x => x !== fn));
    },
    count(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

function fakeWindow(name) {
  const win = eventTarget();
  const doc = eventTarget();
  const scrollEl = {
    clientHeight: 600, scrollTop: 0, scrollHeight: 2400, scrollLeft: 0,
    calls: [],
    scrollBy(...args) { this.calls.push(['by', ...args]); },
    scrollTo(...args) { this.calls.push(['to', ...args]); },
  };
  Object.assign(win, {
    name, closed: false, innerWidth: 800, innerHeight: 600, document: doc,
  });
  Object.assign(doc, {
    defaultView: win,
    documentElement: { clientWidth: 800, clientHeight: 600 },
    scrollingElement: scrollEl,
    body: { tagName: 'BODY' },
    head: { appendChild() {} },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  win.scrollEl = scrollEl;
  return win;
}

function fixture({ readingMode = true } = {}) {
  const baseWin = fakeWindow('base');
  const sdtWin = fakeWindow('sdt');
  const pageCalls = [];
  const forwarded = [];
  const originalForward = event => forwarded.push(event);
  const sdtView = {
    _iframeWindow: sdtWin,
    _iframe: { id: 'sdt-frame' },
    _options: { onKeyDown: originalForward },
    _history: { canNavigateBack: true, canNavigateForward: false },
    navigateToNextPage() { pageCalls.push('next'); },
    navigateToPreviousPage() { pageCalls.push('prev'); },
    navigateToFirstPage() { pageCalls.push('first'); },
    navigateToLastPage() { pageCalls.push('last'); },
    findNext() { pageCalls.push('findNext'); },
    findPrevious() { pageCalls.push('findPrevious'); },
    _pushHistoryPoint: async () => {},
  };
  const baseForward = [];
  const baseView = {
    _iframeWindow: baseWin,
    _iframe: { id: 'base-frame' },
    _onKeyDown(event) { baseForward.push(event); },
    navigateToNextPage() { pageCalls.push('base-next'); },
    navigateToPreviousPage() { pageCalls.push('base-prev'); },
  };
  const ir = {
    _primaryView: baseView,
    _secondaryView: null,
    _primarySDTView: readingMode ? sdtView : null,
    _secondarySDTView: null,
    _state: {},
    _lastView: readingMode ? sdtView : baseView,
    _getActiveView(primary) {
      return primary ? (this._primarySDTView || this._primaryView)
        : (this._secondarySDTView || this._secondaryView);
    },
    toggleFindPopup(options) { pageCalls.push(['find-popup', options.open]); },
  };
  ir.navigateToNextPage = () => ir._getActiveView(true).navigateToNextPage();
  ir.navigateToPreviousPage = () => ir._getActiveView(true).navigateToPreviousPage();
  ir.navigateToFirstPage = () => ir._getActiveView(true).navigateToFirstPage();
  ir.navigateToLastPage = () => ir._getActiveView(true).navigateToLastPage();
  ir.findNext = () => ir._getActiveView(true).findNext();
  ir.navigate = location => pageCalls.push(['navigate', location.pageIndex]);
  const reader = {
    _instanceID: 'r1',
    _internalReader: ir,
    _iframeWindow: { document: {} },
    _window: { Zotero_Tabs: { selectedID: 'tab' } },
    itemID: 1,
  };
  const state = {
    reader,
    mode: 'normal',
    keyBuffer: '',
    countBuffer: '',
    _pdfViewHandlers: new Map(),
    activePdfWin: readingMode ? sdtWin : baseWin,
    pdfWin: baseWin,
    _lastStatus: '',
  };
  state.executeAction = (action, count) =>
    z._executeAction(action, reader, state, state.activePdfWin || sdtWin, count);
  return { baseWin, sdtWin, baseView, sdtView, ir, reader, state, pageCalls,
    forwarded, originalForward, baseForward };
}

z._showStatus = (state, message) => { state._lastStatus = message; };
z._updateIndicator = () => {};
z._nativeEditableFocused = () => false;
z.isSmoothScrollEnabled = () => false;
z.getScrollStep = () => 40;
z.getReaderProgressMode = () => 'off';
z._injectSelectionCSS = () => {};
z._handleReaderSidebarAction = () => false;
z._isZhLocale = () => false;

function fire(win, key, options = {}) {
  const event = {
    key, target: win.document.body, ...options,
    preventDefault() { this.prevented = true; },
    stopImmediatePropagation() { this.stopped = true; },
  };
  for (const handler of (win.listeners.get('keydown') || []).slice()) handler(event);
  return event;
}

let pass = 0;
function check(label, fn) {
  fn();
  pass++;
  console.log('  ok  ' + label);
}

check('Reading Mode resolves the SDT overlay as the active view and window', () => {
  const f = fixture();
  assert.deepEqual(Array.from(z._readerActiveWindows(f.reader)), [f.sdtWin]);
  assert.equal(z._activeReaderPdfWin(f.reader), f.sdtWin);
  assert.equal(z._isReaderSdtWindow(f.reader, f.sdtWin), true);
  assert.equal(z._isReaderSdtWindow(f.reader, f.baseWin), false);
  for (const win of [f.sdtWin, f.baseWin]) {
    const split = z._readerSplitForWindow(f.reader, win);
    assert.equal(split.primary, true);
    assert.equal(split.view, f.sdtView);
  }
  assert.equal(z._readerHistoryView(f.reader, f.sdtWin), f.sdtView);
  assert.equal(z._readerAllViews(f.reader).includes(f.sdtView), true);
  assert.equal(z._readerAllViews(f.reader).includes(f.baseView), true);
  assert.equal(z._readerFocusCuePdfFrameWindow({ reader: f.reader }, f.sdtView._iframe),
    f.sdtWin);
});

check('Reading Mode listener sync targets the SDT window and patches its forwarder', () => {
  const f = fixture();
  z._syncReaderPdfViewListeners(f.reader, f.state);
  assert.equal(f.state.activePdfWin, f.sdtWin);
  assert.equal(f.sdtWin.count('keydown'), 1);
  assert.equal(f.sdtWin.count('keyup'), 1);
  assert.equal(f.baseWin.count('keydown'), 0, 'hidden PDF iframe is not a key target');
  assert.equal(f.sdtWin.document.count('scroll'), 1);
  assert.equal(f.state._pdfViewHandlers.has(f.sdtWin), true);
  assert.equal(f.state._pdfViewHandlers.has(f.baseWin), false);

  const patched = f.sdtView._options.onKeyDown;
  assert.notEqual(patched, f.originalForward);
  const swallowed = { key: 'j' };
  patched(swallowed);
  assert.equal(f.forwarded.length, 0, 'consumed vim keys never reach KeyboardManager');
  const forwardedEvent = { key: 'F8' };
  patched(forwardedEvent);
  assert.deepEqual(f.forwarded, [forwardedEvent],
    'unconsumed keys still reach Zotero shortcuts');

  // Reading Mode off: listeners return to the base PDF iframe and the active
  // window migrates back without losing the current split.
  f.ir._primarySDTView = null;
  f.ir._lastView = f.baseView;
  z._syncReaderPdfViewListeners(f.reader, f.state);
  assert.equal(f.state.activePdfWin, f.baseWin);
  assert.equal(f.sdtWin.count('keydown'), 0);
  assert.equal(f.baseWin.count('keydown'), 1);
  assert.equal(f.state._pdfViewHandlers.has(f.sdtWin), false);
  assert.equal(f.state._pdfViewHandlers.has(f.baseWin), true);
});

check('Split Reading Mode toggle keeps the active split when its SDT view is removed', () => {
  const primaryWin = fakeWindow('primary');
  const secondaryBaseWin = fakeWindow('secondary-base');
  const secondarySdtWin = fakeWindow('secondary-sdt');
  const primaryView = {
    _iframeWindow: primaryWin,
    _onKeyDown() {},
    navigateToNextPage() {},
  };
  const secondaryBaseView = {
    _iframeWindow: secondaryBaseWin,
    _onKeyDown() {},
    navigateToNextPage() {},
  };
  const secondarySdtView = {
    _iframeWindow: secondarySdtWin,
    _options: { onKeyDown() {} },
    navigateToNextPage() {},
  };
  const ir = {
    _primaryView: primaryView,
    _secondaryView: secondaryBaseView,
    _primarySDTView: null,
    _secondarySDTView: secondarySdtView,
    _getActiveView(primary) {
      return primary ? (this._primarySDTView || this._primaryView)
        : (this._secondarySDTView || this._secondaryView);
    },
  };
  const reader = {
    _instanceID: 'r2',
    _internalReader: ir,
    _iframeWindow: { document: {} },
    _window: { Zotero_Tabs: { selectedID: 'tab' } },
  };
  const state = {
    reader, mode: 'normal', keyBuffer: '', countBuffer: '',
    _pdfViewHandlers: new Map(), activePdfWin: secondaryBaseWin,
    pdfWin: primaryWin, _lastStatus: '',
  };
  z._syncReaderPdfViewListeners(reader, state);
  assert.equal(state.activePdfWin, secondarySdtWin);
  assert.equal(primaryWin.count('keydown'), 1);
  assert.equal(secondarySdtWin.count('keydown'), 1);

  ir._secondarySDTView = null;
  z._syncReaderPdfViewListeners(reader, state);
  assert.equal(state.activePdfWin, secondaryBaseWin);
  assert.equal(secondarySdtWin.count('keydown'), 0);
  assert.equal(secondaryBaseWin.count('keydown'), 1);
});

check('Reading Mode motions scroll, page-navigate, search and marks', () => {
  const f = fixture();
  z._syncReaderPdfViewListeners(f.reader, f.state);
  fire(f.sdtWin, 'j');
  assert.deepEqual(f.sdtWin.scrollEl.calls, [['by', 0, 40]]);
  fire(f.sdtWin, 'k');
  assert.deepEqual(f.sdtWin.scrollEl.calls.at(-1), ['by', 0, -40]);

  fire(f.sdtWin, 'l');
  fire(f.sdtWin, 'h');
  assert.deepEqual(f.pageCalls, ['next', 'prev']);
  fire(f.sdtWin, '2');
  fire(f.sdtWin, 'l');
  assert.deepEqual(f.pageCalls.slice(-2), ['next', 'next']);

  fire(f.sdtWin, 'g');
  fire(f.sdtWin, 'g');
  fire(f.sdtWin, 'G');
  assert.deepEqual(f.pageCalls.slice(-2), ['first', 'last']);

  fire(f.sdtWin, '/');
  assert.deepEqual(f.pageCalls.at(-1), ['find-popup', true]);
  f.ir._state = { primaryViewFindState: { active: true } };
  fire(f.sdtWin, 'n');
  assert.equal(f.pageCalls.at(-1), 'findNext');

  f.sdtWin.scrollEl.scrollTop = 600;
  const markPosition = z._markPosition(f.sdtWin);
  assert.equal(markPosition.pageIndex, null);
  assert.equal(markPosition.ratio, 1 / 3);
});

check('Reading Mode keeps Space chords and guards PDF-only modes', () => {
  const f = fixture();
  const cancelled = [];
  z.getPref = () => true;
  z._cancelSpacekeys = state => cancelled.push(state);
  f.state._spacekeys = {
    sourceWin: f.sdtWin,
    win: f.reader._window,
    tabID: 'tab',
    source: 'keys',
  };
  z._syncSpacekeysContext(f.state);
  assert.equal(cancelled.length, 0);
  f.state._spacekeys.sourceWin = {};
  z._syncSpacekeysContext(f.state);
  assert.equal(cancelled.length, 1);

  z.isModeEnabled = () => true;
  z._executeAction('enterVisual', f.reader, f.state, f.sdtWin);
  assert.equal(f.state.mode, 'normal');
  assert.match(f.state._lastStatus, /PDF/);
  z._executeAction('enterCursor', f.reader, f.state, f.sdtWin);
  assert.equal(f.state.mode, 'normal');
  assert.match(f.state._lastStatus, /PDF/);
});

console.log('Reader Reading Mode checks passed (' + pass + ' cases).');
