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
for (const name of ['zoteroVim.js', 'zoteroVimReader.js', 'zoteroVimReflow.js', 'zoteroVimFlash.js', 'zoteroVimLinks.js', 'zoteroVimFocus.js']) {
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
z._isEditableElement = () => false;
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
const asyncChecks = [];
function check(label, fn) {
  if (fn.constructor.name === 'AsyncFunction') {
    asyncChecks.push({ label, fn });
    return;
  }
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

check('Repeated Reading Mode toggles release old overlays and keep the base forwarder', () => {
  const f = fixture({ readingMode: false });
  const original = f.baseView._onKeyDown;
  z._syncReaderPdfViewListeners(f.reader, f.state);
  const baseForwarder = f.baseView._onKeyDown;
  assert.notEqual(baseForwarder, original);

  for (let cycle = 0; cycle < 10; cycle++) {
    const win = fakeWindow('overlay-' + cycle);
    const onKeyDown = () => {};
    const view = { _iframeWindow: win, _options: { onKeyDown } };
    f.ir._primarySDTView = view;
    f.ir._state.primaryReadingModeEnabled = true;
    z._syncReaderPdfViewListeners(f.reader, f.state);
    assert.equal(f.state.zvKeyPatches.size, 2);
    assert.notEqual(view._options.onKeyDown, onKeyDown);
    assert.equal(f.baseView._onKeyDown, baseForwarder);
    assert.equal(win.document.count('scroll'), 1);
    f.state._reflowCaptionsCache = { pdfWin: win };
    f.state._reflowCaptionJump = { pdfWin: win };
    f.state._reflowHeadingJump = { pdfWin: win };

    f.ir._primarySDTView = null;
    f.ir._state.primaryReadingModeEnabled = false;
    win.closed = true;
    z._syncReaderPdfViewListeners(f.reader, f.state);
    assert.equal(f.state.zvKeyPatches.size, 1);
    assert.equal(view._options.onKeyDown, onKeyDown);
    assert.equal(f.baseView._onKeyDown, baseForwarder);
    assert.equal(win.count('keydown'), 0);
    assert.equal(win.document.count('scroll'), 0);
    assert.equal(f.state._reflowCaptionsCache, undefined);
    assert.equal(f.state._reflowCaptionJump, undefined);
    assert.equal(f.state._reflowHeadingJump, undefined);
  }
  z._clearReaderPdfViewListeners(f.state);
  z._restoreReaderKeyForwarding(f.state);
  assert.equal(f.baseWin.document.count('scroll'), 0);
  assert.equal(f.baseView._onKeyDown, original);
  assert.equal(f.state.zvKeyPatches.size, 0);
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

check('Reading Mode keeps Space chords valid', () => {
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
});


function reflowFixture() {
  const doc = {};
  const win = {
    document: doc, innerWidth: 800, innerHeight: 600, closed: false, focusCount: 0,
    focus() { this.focusCount++; },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
  };
  const allText = [];
  const elementsById = new Map();
  const body = { nodeType: 1, tagName: 'BODY', children: [], style: {}, dataset: {},
    parentElement: null, ownerDocument: doc, attrs: new Map(),
    appendChild(child) {
      child.parentElement = body;
      this.children.push(child);
      return child;
    },
    querySelectorAll() { return []; },
  };
  let seq = 0;
  const containsNode = (root, node) => {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === root) return true;
    return false;
  };
  const closestFor = (node, selector) => {
    const parts = selector.split(',').map(part => part.trim().toLowerCase());
    for (let cur = node; cur && cur.nodeType === 1; cur = cur.parentElement) {
      for (const part of parts) {
        if (part === '[data-text-index]' && cur.dataset?.textIndex !== undefined) return cur;
        if (part === '[hidden]' && cur.hidden) return cur;
        if (part === '[data-ref-path]' && cur.dataset?.refPath !== undefined) return cur;
        if (/^[a-z0-9]+$/.test(part) && cur.tagName?.toLowerCase() === part) return cur;
      }
    }
    return null;
  };
  const finishElement = el => {
    el.attrs = new Map();
    el.listeners = new Map();
    el.isConnected = true;
    el.className = '';
    el.value = '';
    el.textContent = '';
    el.addEventListener = (type, fn) => {
      const list = el.listeners.get(type) || [];
      list.push(fn);
      el.listeners.set(type, list);
    };
    el.removeEventListener = (type, fn) => {
      el.listeners.set(type, (el.listeners.get(type) || []).filter(x => x !== fn));
    };
    el.focus = () => { el.focused = true; };
    el.setAttribute = (name, value) => el.attrs.set(name, String(value));
    el.getAttribute = name => el.attrs.get(name) ?? null;
    el.removeAttribute = name => el.attrs.delete(name);
    el.contains = node => containsNode(el, node);
    el.closest = selector => closestFor(el, selector);
    el.remove = () => {
      el.isConnected = false;
      const parent = el.parentElement;
      if (!parent?.children) return;
      const index = parent.children.indexOf(el);
      if (index >= 0) parent.children.splice(index, 1);
    };
    el.appendChild = child => {
      child.parentElement = el;
      el.children.push(child);
      return child;
    };
    Object.defineProperty(el, 'firstChild', { get: () => el.children[0] || null });
    return el;
  };
  const makeElement = (tag, parent, opts = {}) => {
    const el = finishElement({
      nodeType: 1, tagName: tag.toUpperCase(), id: opts.id || '',
      dataset: opts.dataset || {}, parentElement: parent || null,
      ownerDocument: doc, children: [], style: {}, hidden: !!opts.hidden,
      getBoundingClientRect() {
        if (opts.rect) return opts.rect;
        const find = node => {
          if (!node) return null;
          if (node._rect) return node._rect;
          for (const child of node.children || []) {
            const rect = find(child);
            if (rect) return rect;
          }
          return null;
        };
        return find(this.children[0])
          || { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
      },
    });
    if (opts.id) elementsById.set(opts.id, el);
    return el;
  };
  const root = makeElement('div', null, { id: 'sdt-content',
    rect: { left: 0, right: 800, top: 0, bottom: 600, width: 800, height: 600 } });
  const scrollEl = finishElement({
    nodeType: 1, tagName: 'HTML', id: '', dataset: {}, parentElement: null,
    ownerDocument: doc, children: [], style: {}, scrollTop: 0, scrollLeft: 0,
    clientHeight: 600, clientWidth: 800, scrollHeight: 1200,
    getBoundingClientRect() {
      return { left: 0, right: 800, top: -this.scrollTop, bottom: this.scrollHeight - this.scrollTop,
        width: 800, height: this.scrollHeight };
    },
    scrollBy(...args) { this.scrollTop += args.length === 1 ? args[0].top || 0 : args[1] || 0; },
    scrollTo(...args) { this.scrollTop = args.length === 1 ? args[0].top || 0 : args[1] || 0; },
  });
  const p1 = makeElement('p', root, { id: 'sdt-1', dataset: { refPath: '1' } });
  const s1 = makeElement('span', p1, { dataset: { textIndex: '0' } });
  const s2 = makeElement('span', p1, { dataset: { textIndex: '1' } });
  const p2 = makeElement('p', root, { id: 'sdt-2', dataset: { refPath: '2' } });
  const s3 = makeElement('span', p2, { dataset: { textIndex: '0' } });
  const p3 = makeElement('p', root, { id: 'sdt-3', dataset: { refPath: '3' } });
  const s4 = makeElement('span', p3, { dataset: { textIndex: '0' } });
  const p4 = makeElement('p', root, { id: 'sdt-4', dataset: { refPath: '4' } });
  const s5 = makeElement('span', p4, { dataset: { textIndex: '0' } });
  root.children.push(p1, p2, p3, p4);
  p1.children.push(s1, s2);
  p2.children.push(s3);
  p3.children.push(s4);
  p4.children.push(s5);
  const rect = (left, top, right, bottom) => ({
    left, right, top, bottom, width: right - left, height: bottom - top,
  });
  const addText = (parent, data, r) => {
    const node = {
      nodeType: 3, data, ownerDocument: doc, parentElement: parent, isConnected: true,
      _order: seq++, _rect: r,
      get length() { return this.data.length; },
      compareDocumentPosition(other) {
        if (!other || other.ownerDocument !== doc) return 1;
        if (this._order === other._order) return 0;
        return this._order < other._order ? 4 : 2;
      },
    };
    parent.children.push(node);
    allText.push(node);
    return node;
  };
  const nodeA = addText(s1, 'alpha beta ', rect(40, 40, 140, 52));
  const nodeB = addText(s2, 'gamma delta', rect(40, 56, 140, 68));
  const nodeC = addText(s3, 'One. Two.', rect(40, 96, 140, 108));
  const nodeD = addText(s4, 'Figure 1. Demo caption.', rect(40, 300, 240, 312));
  const nodeE = addText(s5, 'Table 1. Demo table.', rect(40, 360, 240, 372));
  const caretRect = (node, offset) => {
    const r = node._rect;
    const length = Math.max(1, node.length);
    const ratio = Math.max(0, Math.min(1, offset / length));
    const x = offset >= node.length ? r.right : r.left + r.width * ratio;
    return { left: x, right: x, top: r.top, bottom: r.bottom, width: 0, height: r.height };
  };
  const glyphRect = (node, offset) => {
    const r = node._rect;
    const width = r.width / Math.max(1, node.length);
    const x = r.left + width * offset;
    return { left: x, right: x + width, top: r.top, bottom: r.bottom, width, height: r.height };
  };
  const makeRange = () => {
    const range = {
      startContainer: null, startOffset: 0, endContainer: null, endOffset: 0,
      setStart(node, offset) {
        this.startContainer = node; this.startOffset = offset;
        this.endContainer = node; this.endOffset = offset;
      },
      setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; },
      collapse(toStart = true) {
        if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
        else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; }
      },
      selectNodeContents(node) {
        if (node.nodeType === 3) {
          this.startContainer = node; this.startOffset = 0;
          this.endContainer = node; this.endOffset = node.length;
          return;
        }
        const texts = allText.filter(text => containsNode(node, text));
        if (texts.length) {
          this.startContainer = texts[0]; this.startOffset = 0;
          this.endContainer = texts[texts.length - 1]; this.endOffset = texts[texts.length - 1].length;
        } else {
          this.startContainer = node; this.startOffset = 0;
          this.endContainer = node; this.endOffset = 0;
        }
      },
      getBoundingClientRect() {
        if (this.startContainer?.nodeType !== 3) return rect(0, 0, 0, 0);
        if (this.startContainer !== this.endContainer) return this.startContainer._rect;
        if (this.startOffset === this.endOffset) return caretRect(this.startContainer, this.startOffset);
        if (this.endOffset === this.startOffset + 1) return glyphRect(this.startContainer, this.startOffset);
        if (this.startOffset === 0 && this.endOffset === this.startContainer.length) {
          return this.startContainer._rect;
        }
        const first = caretRect(this.startContainer, this.startOffset);
        const last = caretRect(this.startContainer, this.endOffset);
        return rect(first.left, first.top, Math.max(last.left, first.left), first.bottom);
      },
      getClientRects() {
        if (this.startContainer?.nodeType !== 3) return [];
        if (this.startContainer === this.endContainer) {
          if (this.startOffset === 0 && this.endOffset === this.startContainer.length) {
            return [this.startContainer._rect];
          }
          if (this.endOffset === this.startOffset + 1) {
            return [glyphRect(this.startContainer, this.startOffset)];
          }
        }
        return [this.getBoundingClientRect()];
      },
      get collapsed() {
        return this.startContainer === this.endContainer && this.startOffset === this.endOffset;
      },
      comparePoint(node, offset) {
        if (node === this.startContainer) return offset - this.startOffset;
        return (node._order ?? 0) > (this.startContainer?._order ?? 0) ? 1 : -1;
      },
      intersectsNode(node) { return node === this.startContainer || node === this.endContainer; },
      toString() {
        const start = allText.indexOf(this.startContainer);
        const end = allText.indexOf(this.endContainer);
        if (start < 0 || end < start) return '';
        return allText.slice(start, end + 1).map(node => node.data.slice(
          node === this.startContainer ? this.startOffset : 0,
          node === this.endContainer ? this.endOffset : node.length)).join('');
      },
    };
    return range;
  };
  const selection = {
    anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0,
    get rangeCount() { return this.anchorNode ? 1 : 0; },
    get isCollapsed() {
      return this.anchorNode === this.focusNode && this.anchorOffset === this.focusOffset;
    },
    setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
      this.anchorNode = anchorNode; this.anchorOffset = anchorOffset;
      this.focusNode = focusNode; this.focusOffset = focusOffset;
    },
    removeAllRanges() {
      this.anchorNode = null; this.focusNode = null;
      this.anchorOffset = 0; this.focusOffset = 0;
    },
    addRange(range) {
      this.setBaseAndExtent(range.startContainer, range.startOffset,
        range.endContainer, range.endOffset);
    },
    getRangeAt() {
      const anchor = this.anchorNode;
      const focus = this.focusNode;
      if (!anchor || !focus) return makeRange();
      const forward = anchor === focus
        ? this.anchorOffset <= this.focusOffset
        : (anchor._order ?? 0) <= (focus._order ?? 0);
      const range = makeRange();
      range.startContainer = forward ? anchor : focus;
      range.startOffset = forward ? this.anchorOffset : this.focusOffset;
      range.endContainer = forward ? focus : anchor;
      range.endOffset = forward ? this.focusOffset : this.anchorOffset;
      return range;
    },
    toString() {
      if (!this.anchorNode) return '';
      return this.getRangeAt(0).toString();
    },
  };
  Object.assign(doc, {
    defaultView: win,
    body,
    listeners: new Map(),
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn); this.listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter(x => x !== fn));
    },
    documentElement: scrollEl,
    scrollingElement: scrollEl,
    getElementById: id => id === 'sdt-content' ? root : elementsById.get(id) || null,
    querySelector: () => null,
    querySelectorAll: selector => {
      const match = /^\[([a-z0-9-]+)\]$/.exec(selector);
      return match ? body.children.filter(child => child.attrs?.has(match[1])) : [];
    },
    createElement: tag => makeElement(tag, null),
    createRange: makeRange,
    createTreeWalker(container) {
      const nodes = allText.filter(node => containsNode(container, node));
      let index = 0;
      return { nextNode: () => nodes[index++] || null };
    },
    caretPositionFromPoint(x, y) {
      for (const node of allText) {
        const r = node._rect;
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          return { offsetNode: node, offset: Math.floor(node.length / 2) };
        }
      }
      return null;
    },
  });
  win.getSelection = () => selection;
  win.addEventListener = () => {};
  win.removeEventListener = () => {};
  return { win, doc, root, p1, p2, p3, p4, nodeA, nodeB, nodeC, nodeD, nodeE,
    selection, scrollEl,
    setCaret(node, offset) { selection.setBaseAndExtent(node, offset, node, offset); } };
}

check('Reading Mode transition guards the hidden base PDF view', () => {
  const f = fixture();
  f.ir._state = { primaryReadingModeEnabled: true };
  f.ir._primarySDTView = null;
  assert.equal(z._readerSplitView(f.reader, true), null);
  assert.deepEqual(Array.from(z._readerActiveWindows(f.reader)), []);
  assert.equal(z._readerSplitForWindow(f.reader, f.baseWin), null);
  f.ir._state.primaryReadingModeEnabled = false;
  assert.equal(z._readerSplitView(f.reader, true), f.baseView);
});

check('Reading Mode toggle binding is registered', () => {
  assert.equal(z.DEFAULT_BINDINGS['normal: rr'], 'toggleReadingMode');
});

check('Reflow motions move by line, char, word, sentence, paragraph and boundary', () => {
  const r = reflowFixture();
  const reader = {
    _instanceID: 'reflow',
    _internalReader: { _primaryView: { _iframeWindow: r.win }, _primarySDTView: { _iframeWindow: r.win },
      _getActiveView: () => ({ _iframeWindow: r.win }), _state: {} },
    _iframeWindow: { document: {} },
  };
  const state = { reader, mode: 'visual', activePdfWin: r.win, pdfWin: r.win,
    keyBuffer: '', countBuffer: '', indicatorEl: null };
  state.executeAction = (action, count) => z._executeAction(action, reader, state, r.win, count);
  r.setCaret(r.nodeA, 0);
  assert.equal(z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeA, offset: 0 }, { node: r.nodeA, offset: 0 }), true);
  z._extendByChar(state, r.win, 1, 2);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 2);
  z._extendByLine(state, r.win, 1, 1);
  assert.equal(r.selection.focusNode, r.nodeB);
  assert.ok(r.selection.focusOffset >= 0 && r.selection.focusOffset <= r.nodeB.length);
  z._extendByLine(state, r.win, -1, 1);
  assert.equal(r.selection.focusNode, r.nodeA);

  r.setCaret(r.nodeA, 0);
  z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeA, offset: 0 }, { node: r.nodeA, offset: 0 });
  z._extendByWord(state, r.win, 'forward', 1);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 5);
  assert.equal(r.selection.toString(), 'alpha');
  z._extendByWord(state, r.win, 'forward', 1);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 10);
  z._extendByWord(state, r.win, 'backward', 1);
  assert.equal(r.selection.focusOffset, 5);

  r.setCaret(r.nodeC, 0);
  z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeC, offset: 0 }, { node: r.nodeC, offset: 0 });
  z._extendBySentence(state, r.win, 1, 1);
  assert.equal(r.selection.focusNode, r.nodeC);
  assert.equal(r.selection.focusOffset, 5);
  z._extendBySentence(state, r.win, -1, 1);
  assert.equal(r.selection.focusOffset, 0);

  r.setCaret(r.nodeA, 0);
  z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeA, offset: 0 }, { node: r.nodeA, offset: 0 });
  z._extendByParagraph(state, r.win, 1, 1);
  assert.equal(r.selection.focusNode, r.nodeB);
  assert.equal(r.selection.focusOffset, r.nodeB.length);

  r.setCaret(r.nodeA, 3);
  z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeA, offset: 3 }, { node: r.nodeA, offset: 3 });
  z._extendToLineBoundary(state, r.win, false);
  assert.equal(r.selection.focusOffset, 0);
  z._extendToLineBoundary(state, r.win, true);
  assert.equal(r.selection.focusOffset, r.nodeA.length);

  r.setCaret(r.nodeA, 0);
  state.mode = 'visual';
  z._reflowApplyReaderVisualSelection(state, r.win,
    { node: r.nodeA, offset: 0 }, { node: r.nodeA, offset: 0 });
  z._selectVisualTextObject(state, r.win, 'word');
  assert.equal(r.selection.toString(), 'alpha');
});

check('Reflow Cursor mode moves lines, words, chars, boundaries and finds characters', () => {
  const r = reflowFixture();
  const state = { mode: 'cursor', visualCursor: null, cursorPreferredX: null, visualPreferredX: null };
  r.setCaret(r.nodeA, 0);
  z._cursorMoveByGranularity(state, r.win, 'forward', 'word', 1);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 6);
  z._cursorMoveByGranularity(state, r.win, 'forward', 'word', 1);
  assert.equal(r.selection.focusNode, r.nodeB);
  assert.equal(r.selection.focusOffset, 0);
  z._cursorMoveByGranularity(state, r.win, 'backward', 'word', 1);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 6);
  z._cursorMoveLine(state, r.win, 1);
  assert.equal(r.selection.focusNode, r.nodeB);
  z._cursorMoveToLineBoundary(state, r.win, true);
  assert.equal(r.selection.focusNode, r.nodeB);
  assert.equal(r.selection.focusOffset, r.nodeB.length);
  r.setCaret(r.nodeA, 0);
  z._cursorMoveByGranularity(state, r.win, 'forward', 'character', 2);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.selection.focusOffset, 2);
  z._cursorMoveToLineBoundary(state, r.win, false);
  assert.equal(r.selection.focusOffset, 0);
  z._cursorFindChar(state, r.win, 'f', 'l', 1);
  assert.equal(r.selection.focusOffset, 1);
});

check('Reading Mode follows the selection past both viewport edges', () => {
  const r = reflowFixture();
  const state = { mode: 'visual', activePdfWin: r.win, pdfWin: r.win, visualPreferredX: null };
  Object.assign(r.nodeA._rect, { top: -80, bottom: -68 });
  Object.assign(r.nodeB._rect, { top: 800, bottom: 812 });
  r.scrollEl.scrollTop = 300;
  r.scrollEl.scrollHeight = 2400;
  r.setCaret(r.nodeA, 0);
  z._extendByLine(state, r.win, 1);
  assert.equal(r.selection.focusNode, r.nodeB);
  assert.equal(r.scrollEl.scrollTop, 540);
  z._extendByLine(state, r.win, -1);
  assert.equal(r.selection.focusNode, r.nodeA);
  assert.equal(r.scrollEl.scrollTop, 432);
});

check('Counted Reading Mode line motions measure the layout once in Visual and Cursor mode', () => {
  const r = reflowFixture();
  const realTextLines = z._reflowTextLines;
  let layouts = 0;
  z._reflowTextLines = function (...args) {
    layouts++;
    return realTextLines.apply(this, args);
  };
  try {
    const state = { mode: 'visual', activePdfWin: r.win, pdfWin: r.win, visualPreferredX: null };
    r.setCaret(r.nodeA, 2);
    z._executeAction('extendDown', {}, state, r.win, 3);
    assert.equal(r.selection.anchorNode, r.nodeA);
    assert.equal(r.selection.anchorOffset, 2);
    assert.equal(r.selection.focusNode, r.nodeD);
    assert.equal(layouts, 1);
    z._executeAction('extendUp', {}, state, r.win, 100000);
    assert.equal(r.selection.focusNode, r.nodeA);
    assert.equal(r.selection.focusOffset, 2);
    assert.equal(layouts, 2);

    state.mode = 'cursor';
    z._executeAction('cursorDown', {}, state, r.win, 3);
    assert.equal(r.selection.isCollapsed, true);
    assert.equal(r.selection.focusNode, r.nodeD);
    assert.equal(layouts, 3);
    z._executeAction('cursorUp', {}, state, r.win, 100000);
    assert.equal(r.selection.focusNode, r.nodeA);
    assert.equal(r.selection.focusOffset, 2);
    assert.equal(layouts, 4);
  } finally {
    z._reflowTextLines = realTextLines;
  }
});

check('Counted Reading Mode character motions stop at the end of the text', () => {
  const r = reflowFixture();
  const state = { mode: 'visual', activePdfWin: r.win, pdfWin: r.win };
  const advance = z._cursorAdvancePos;
  let steps = 0;
  z._cursorAdvancePos = function (...args) {
    steps++;
    return advance.apply(this, args);
  };
  try {
    r.setCaret(r.nodeE, r.nodeE.length - 1);
    z._executeAction('extendRight', {}, state, r.win, 100000);
    assert.equal(r.selection.focusNode, r.nodeE);
    assert.equal(r.selection.focusOffset, r.nodeE.length);
    assert.equal(steps, 2);
    state.mode = 'cursor';
    r.setCaret(r.nodeE, r.nodeE.length);
    z._executeAction('cursorRight', {}, state, r.win, 100000);
    assert.equal(r.selection.focusOffset, r.nodeE.length);
    assert.equal(steps, 3);
  } finally {
    z._cursorAdvancePos = advance;
  }
});

check('Reading Mode enters Visual and Cursor modes at the viewport text', () => {
  const r = reflowFixture();
  const state = { mode: 'normal', visualCursor: null, visualPreferredX: null,
    cursorPreferredX: null, activePdfWin: r.win, pdfWin: r.win,
    reader: { _internalReader: {} }, _pdfViewHandlers: new Map(), indicatorEl: null };
  z.isModeEnabled = () => true;
  r.selection.removeAllRanges();
  state.reader = { _internalReader: {} };
  z._executeAction('enterVisual', state.reader, state, r.win);
  assert.equal(state.mode, 'visual');
  assert.equal(state.hintMode, true);
  assert(state.hintStarts.length >= 2);
  z._activateHint(state, r.win, state.hintBadges[0]);
  assert.equal(state.hintStage, 'fine');
  assert(state.hintBadges.length >= 4);
  z._activateHint(state, r.win, state.hintBadges[0]);
  assert.equal(state.hintMode, false);
  assert.equal(r.selection.focusNode.nodeType, 3);
  z._setMode(state, 'normal');
  r.selection.removeAllRanges();
  z._executeAction('enterCursor', state.reader, state, r.win);
  assert.equal(state.mode, 'cursor');
  assert.equal(state.hintMode, true);
  z._activateHint(state, r.win, state.hintBadges[0]);
  z._activateHint(state, r.win, state.hintBadges[0]);
  assert.equal(state.hintMode, false);
  assert.equal(r.selection.focusNode.nodeType, 3);
});

check('Reading Mode Flash finds visible text and selects it', () => {
  const r = reflowFixture();
  const sdtView = { _iframeWindow: r.win };
  const ir = {
    _primaryView: { _iframeWindow: {} }, _secondaryView: null,
    _primarySDTView: sdtView, _secondarySDTView: null,
    _getActiveView: primary => primary ? sdtView : null,
    _state: {},
  };
  const reader = { _instanceID: 'flash', _internalReader: ir,
    _window: { Zotero_Tabs: { selectedID: 'tab' },
      addEventListener() {}, removeEventListener() {} },
    _iframeWindow: { document: {} } };
  const state = { reader, mode: 'normal', keyBuffer: '', countBuffer: '',
    activePdfWin: r.win, pdfWin: r.win, indicatorEl: null,
    visualCursor: null, visualPreferredX: null, cursorPreferredX: null };
  z.isModeEnabled = () => true;
  r.selection.removeAllRanges();
  z._openReaderFlash(state, r.win, 'visual');
  const ui = state._readerFlash;
  assert.ok(ui);
  ui.input.value = 'alpha';
  z._renderReaderFlash(state, ui);
  assert.equal(ui.badges.length, 1);
  z._acceptReaderFlash(state, ui, ui.badges[0]);
  assert.equal(state.mode, 'visual');
  assert.equal(r.selection.toString(), 'alpha');
  assert.equal(state._readerFlash, null);
});

check('Reading Mode f clips wrapped links and expands dense regions without rescanning', () => {
  const r = reflowFixture();
  const f = fixture();
  f.sdtView._iframeWindow = r.win;
  f.state.activePdfWin = r.win;
  const press = key => z._onKeyDown({ key, preventDefault() {}, stopImmediatePropagation() {} },
    f.reader, f.state, r.win);
  let reads = 0;
  const anchors = Array.from({ length: 240 }, (_, i) => {
    const el = r.doc.createElement('a');
    el.setAttribute('href', 'https://example.org/' + i);
    const left = 50 + (i % 20) * 10, top = 100 + Math.floor(i / 20) * 10;
    el.getClientRects = () => {
      reads++;
      const rect = { left, top, right: left + 9, bottom: top + 10, width: 9, height: 10 };
      return i ? [rect] : [rect,
        { left: -10, top: 118, right: 18, bottom: 128, width: 28, height: 10 }];
    };
    return el;
  });
  r.root.querySelectorAll = () => anchors.slice(0, 1);
  press('f');
  const wrapped = f.state._readerLinkHints.badges[0];
  assert.equal(wrapped.rects.length, 2);
  assert.equal(wrapped.rects[1].width, 18);
  assert.match(wrapped.parts[2].style.cssText, /width:18px/);
  press('Escape');
  assert.ok(wrapped.parts.every(part => !part.isConnected));
  r.root.querySelectorAll = () => anchors;
  const { performance } = require('node:perf_hooks');
  const times = [];
  for (let i = 0; i < 11; i++) {
    reads = 0;
    const start = performance.now();
    press('f');
    times.push(performance.now() - start);
    const ui = f.state._readerLinkHints;
    assert.ok(ui.regions.length <= 26);
    const region = ui.regions[0];
    press(region.label);
    assert.equal(ui.badges.length, region.group.length);
    assert.ok(ui.badges.every(b => b.label.length === 2 && b.label[0] === region.label));
    assert.equal(reads, anchors.length);
    const detail = ui.badges[0];
    press('Escape');
    assert.equal(f.state._readerLinkHints, null);
    assert.ok([...region.parts, ...detail.parts].every(part => !part.isConnected));
  }
  const median = times.sort((a, b) => a - b)[5];
  console.log('  Reading Mode mock 240 targets, median f ' + median.toFixed(2) + ' ms');
  assert.ok(median < 100);
});

check('Reading Mode f distinguishes citations, URLs and annotations and confirms jumps', async () => {
  const r = reflowFixture();
  const f = fixture();
  f.sdtView._iframeWindow = r.win;
  f.state.activePdfWin = r.win;
  const anchor = (href, top) => {
    const el = r.doc.createElement('a');
    el.setAttribute('href', href);
    el.getClientRects = () => [{ left: 40, right: 70, top, bottom: top + 15, width: 30, height: 15 }];
    return el;
  };
  const link = anchor('#sdt-4', 40);
  const url = anchor('https://example.org', 70);
  const note = anchor('', 100);
  note.setAttribute('data-annotation-id', 'NOTE');
  r.root.querySelectorAll = () => [link, url];
  f.sdtView._annotationShadowRoot = { querySelectorAll: () => [note] };
  r.p4.textContent = 'Smith 2024';
  z._executeAction('followReaderLink', f.reader, f.state, r.win);
  const ui = f.state._readerLinkHints;
  assert.equal(ui.badges.length, 3);
  const [citation, external, annotation] = ui.badges;
  assert.equal(citation.el.style.background, '#afd6c9');
  assert.notEqual(external.el.style.background, citation.el.style.background);
  assert.equal(annotation.target.annotationKey, 'NOTE');
  const press = key => z._onKeyDown({ key, preventDefault() {}, stopImmediatePropagation() {} },
    f.reader, f.state, r.win);
  press(citation.label);
  assert.equal(ui.linkPreview.choices[0].text, 'Smith 2024');
  assert.equal(r.scrollEl.scrollTop, 0);
  press('Enter');
  await Promise.resolve();
  assert.ok(r.scrollEl.scrollTop > 0);
  assert.equal(f.state._readerLinkHints, null);
});

check('Reading Mode detects figure and table captions in reflow text', () => {
  const r = reflowFixture();
  const entries = z._reflowScanCaptions(r.win, []);
  assert.equal(entries.length, 2);
  assert.deepEqual(Array.from(entries.map(entry => entry.kind)).sort(), ['figure', 'table']);
  assert.equal(entries.find(entry => entry.kind === 'figure').element, r.p3);
  assert.equal(entries.find(entry => entry.kind === 'table').element, r.p4);
});

check('Reading Mode jumps to figures, tables, and bookmarks', async () => {
  const r = reflowFixture();
  const sdtView = { _iframeWindow: r.win };
  const ir = {
    _primaryView: { _iframeWindow: {} }, _secondaryView: null,
    _primarySDTView: sdtView, _secondarySDTView: null,
    _getActiveView: primary => primary ? sdtView : null,
    _state: { outline: [{ title: 'Heading', location: { href: '#sdt-1' } }] },
  };
  const reader = { _instanceID: 'jumps', _internalReader: ir,
    _window: { Zotero_Tabs: { selectedID: 'tab' } }, _iframeWindow: { document: {} } };
  const state = { reader, mode: 'normal', keyBuffer: '', countBuffer: '',
    activePdfWin: r.win, pdfWin: r.win, indicatorEl: null, marks: {}, _lastStatus: '' };
  z._showStatus = (s, message) => { s._lastStatus = message; };

  const all = await z._reflowCaptionTargets(state, reader, r.win);
  assert.deepEqual(Array.from(all.map(entry => entry.kind)), ['figure', 'table']);
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'figure', 1), true);
  assert.equal(state._reflowCaptionJump.element, r.p3);
  assert.equal(r.scrollEl.scrollTop, 6);
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'table', 1), true);
  assert.equal(state._reflowCaptionJump.element, r.p4);
  assert.ok(r.scrollEl.scrollTop > 6);
  assert.ok(state._reflowJumpCue?.items.length >= 1);
  const tableEntry = all.find(entry => entry.kind === 'table');
  assert.equal(await z._goToReaderCaption(state, reader, r.win, tableEntry), true);

  r.scrollEl.scrollTop = 0;
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'heading', 1), true);
  assert.equal(state._reflowHeadingJump.element, r.p1);
  assert.ok(state._reflowJumpCue?.items.length >= 1);

  r.scrollEl.scrollTop = 0;
  state.marks = {
    a: { pageIndex: null, ratio: 0.1 },
    b: { pageIndex: null, ratio: 0.8 },
  };
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'bookmark', 1), true);
  assert.equal(r.scrollEl.scrollTop, 60);
  assert.match(state._lastStatus, /mark a/);
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'bookmark', 1), true);
  assert.equal(r.scrollEl.scrollTop, 480);
  assert.match(state._lastStatus, /mark b/);
  assert.equal(await z._traverseReaderTargets(state, reader, r.win, 'bookmark', -1), true);
  assert.equal(r.scrollEl.scrollTop, 60);
  assert.match(state._lastStatus, /mark a/);
});

check('Reading Mode resolves saved PDF marks from the key chord, explorer and traversal', async () => {
  const f = fixture();
  f.sdtWin.document.getElementById = id => id === 'sdt-content' ? { id } : null;
  f.sdtView._pagesCount = 4;
  f.sdtView._getPageStartElement = page => page !== 0 && {
    getBoundingClientRect: () => ({ top: page * 400 - f.sdtWin.scrollEl.scrollTop }),
  };
  f.state.marks = {
    a: { pageIndex: 2, ratio: 0.5 },
    b: { pageIndex: 0, ratio: 0.5 },
  };
  z._syncReaderPdfViewListeners(f.reader, f.state);
  f.sdtWin.scrollEl.scrollTop = 200;
  fire(f.sdtWin, '`');
  fire(f.sdtWin, 'a');
  assert.deepEqual(f.sdtWin.scrollEl.calls, [['to', 0, 1000]]);
  assert.match(f.state._lastStatus, /→ mark a/);

  await z._activateReaderMarksExplorer(f.state, f.reader, f.sdtWin, 'a');
  assert.deepEqual(f.sdtWin.scrollEl.calls.at(-1), ['to', 0, 1000]);
  assert.equal(f.sdtWin.scrollEl.calls.length, 2);
  assert.equal(await z._reflowTraverseBookmarks(f.state, f.reader, f.sdtWin, 1), true);
  assert.deepEqual(f.sdtWin.scrollEl.calls.at(-1), ['to', 0, 1000]);
  assert.equal(f.sdtWin.scrollEl.calls.length, 3);
  assert.deepEqual(f.state.marks.a, { pageIndex: 2, ratio: 0.5 });

  assert.equal(await z._jumpMark(f.state, f.reader, f.sdtWin, 'b'), false);
  assert.equal(f.sdtWin.scrollEl.calls.length, 3);
  assert.match(f.state._lastStatus, /Cannot locate mark b/);
});

check('Reflow annotation mapping creates native annotations from the SDT view', async () => {
  const r = reflowFixture();
  const navigateCalls = [];
  const sdtView = {
    _iframeWindow: r.win,
    getAnnotationFromRange(range, type) {
      assert.equal(type, 'highlight');
      const annotation = {
        position: { pageIndex: 2, rects: [[10, 20, 30, 40]] },
        sortIndex: '00002|000000|00010',
        pageLabel: 'iii',
      };
      if (range.endContainer === r.nodeC) {
        assert.equal(range.toString(), 'gamma deltaOne.');
        annotation.text = 'gamma delta\n\nOne.';
      } else {
        assert.equal(range.toString(), 'alpha');
      }
      return annotation;
    },
    navigate(location) { navigateCalls.push(location); return Promise.resolve(); },
  };
  const ir = {
    _primaryView: { _iframeWindow: {} },
    _secondaryView: null,
    _primarySDTView: sdtView,
    _secondarySDTView: null,
    _getActiveView: primary => primary ? sdtView : null,
    _state: { outline: [{ title: 'One', location: { href: '#sdt-1' },
      items: [{ title: 'Two', location: { href: '#sdt-2' } }] }] },
    _lastView: sdtView,
    _lastViewPrimary: true,
    focusView() { this.focused = true; },
    setSelectedAnnotations(keys) { this.selected = keys; },
  };
  const reader = { _instanceID: 'reflow-ann', _internalReader: ir, _iframeWindow: { document: {} } };
  const state = { reader, mode: 'visual', activePdfWin: r.win, pdfWin: r.win,
    keyBuffer: '', countBuffer: '', indicatorEl: null, marks: {} };
  z._showStatus = (s, message) => { s._lastStatus = message; };
  r.setCaret(r.nodeA, 0);
  r.selection.setBaseAndExtent(r.nodeA, 0, r.nodeA, 5);
  const saved = [];
  const oldItems = context.Zotero.Items;
  const oldItem = context.Zotero.Item;
  context.Zotero.Items = { get: () => ({ id: 1, libraryID: 2, getAnnotations: () => [] }) };
  context.Zotero.Item = function (type) {
    this.itemType = type;
    this.key = 'ANNOTKEY';
    this.saveTx = async () => { saved.push(this); };
  };
  try {
    await z._createAnnotationFromReadingSelection(state, reader, r.win, 'highlight', '#ffd400');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].annotationType, 'highlight');
    assert.equal(saved[0].annotationColor, '#ffd400');
    assert.equal(saved[0].annotationText, 'alpha');
    assert.equal(saved[0].annotationPageLabel, 'iii');
    assert.equal(saved[0].annotationPosition,
      JSON.stringify({ pageIndex: 2, rects: [[10, 20, 30, 40]] }));
    assert.equal(state.lastAnnotationKey, 'ANNOTKEY');

    r.selection.setBaseAndExtent(r.nodeB, 0, r.nodeC, 4);
    await z._createAnnotationFromReadingSelection(state, reader, r.win, 'underline', '#ffd400');
    assert.equal(saved.length, 2);
    assert.equal(saved[1].annotationText, 'gamma delta One.');

    r.selection.setBaseAndExtent(r.nodeA, 0, r.nodeA, 5);
    assert.equal(z._navigateToAnnotationKey(state, reader,
      { key: 'ANNOTKEY', annotationSortIndex: '00002|000000|00010',
        annotationPosition: '{"pageIndex":2}' }, r.win), true);
    assert.equal(ir.focused, true);
    assert.deepEqual(Array.from(ir.selected), ['ANNOTKEY']);

    const tree = await z._fetchReaderOutlineTree(reader, r.win);
    assert.equal(tree.length, 1);
    assert.equal(tree[0].href, '#sdt-1');
    assert.equal(tree[0].children[0].href, '#sdt-2');
    assert.equal(await z._goToReaderOutlineEntry(reader, r.win, tree[0].children[0]), true);
    assert.equal(navigateCalls.length, 0);
    assert.equal(z._reflowOutlinePickerCurrent({
      pdfWin: r.win, reader, readingMode: true, doc: r.doc, pdfDoc: null,
    }), true);
    const popup = { pdfWin: r.win, reader, readingMode: true, doc: r.doc, pdfDoc: null };
    assert.equal(z._reflowOutlinePickerCurrent(popup), true);
  } finally {
    context.Zotero.Items = oldItems;
    context.Zotero.Item = oldItem;
  }
});

(async () => {
  for (const { label, fn } of asyncChecks) {
    await fn();
    pass++;
    console.log('  ok  ' + label);
  }
  const r = reflowFixture();
  const toggleCalls = [];
  let initializedResolve;
  const initialized = new Promise(resolve => { initializedResolve = resolve; });
  const baseView = { _iframeWindow: r.win, focus() { this.focused = (this.focused || 0) + 1; } };
  const sdtView = { _iframeWindow: fakeWindow('toggle-sdt'), initializedPromise: initialized,
    focus() { this.focused = (this.focused || 0) + 1; } };
  const ir = {
    _primaryView: baseView, _secondaryView: null,
    _primarySDTView: null, _secondarySDTView: null,
    _getActiveView(primary) { return primary ? (this._primarySDTView || this._primaryView) : null; },
    _state: {}, _lastViewPrimary: true,
    async _setReadingMode(primary, enabled) {
      toggleCalls.push([primary, enabled]);
      if (enabled) { ir._primarySDTView = sdtView; ir._state.primaryReadingModeEnabled = true; }
      else { ir._primarySDTView = null; ir._state.primaryReadingModeEnabled = false; }
    },
  };
  const reader = { _instanceID: 'toggle', _internalReader: ir,
    _iframeWindow: { document: {} }, _window: { Zotero_Tabs: { selectedID: 'tab' } } };
  const state = { reader, mode: 'normal', keyBuffer: '', countBuffer: '',
    _pdfViewHandlers: new Map(), activePdfWin: r.win, pdfWin: r.win, indicatorEl: null };
  z._injectSelectionCSS = () => {};
  const on = z._toggleReaderReadingMode(state, reader, r.win);
  await Promise.resolve();
  assert.deepEqual(toggleCalls, []);
  initializedResolve();
  await on;
  assert.deepEqual(toggleCalls, [[true, true]]);
  assert.equal(state.activePdfWin, sdtView._iframeWindow);
  assert.equal(sdtView._iframeWindow.count('keydown'), 1);
  assert.equal(sdtView.focused, 1);
  await z._toggleReaderReadingMode(state, reader, sdtView._iframeWindow);
  assert.deepEqual(toggleCalls, [[true, true], [true, false]]);
  assert.equal(state.activePdfWin, r.win);
  console.log('  ok  Reading Mode toggle serializes and waits for initialization');
  pass++;
  console.log('Reader Reading Mode checks passed (' + pass + ' cases).');
})().catch(error => { console.error(error); process.exitCode = 1; });
