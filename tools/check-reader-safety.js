/* global require, __dirname, console, process */
// Simulate reader ownership, ordered writes, PDF history and destructive note edits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const items = new Map();
const Zotero = {
  debug() {}, Items: { get: id => items.get(id) }, Users: { getCurrentUserID: () => 1 },
  Libraries: { userLibraryID: 1 },
  DB: { executeTransaction: async fn => fn() },
};
const context = vm.createContext({
  Zotero, Components: { utils: { cloneInto: value => JSON.parse(JSON.stringify(value)) } },
  setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
});
for (const script of ['zoteroVim', 'zoteroVimReader', 'zoteroVimMain']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../content', script + '.js'), 'utf8'), context);
}
const z = context.ZoteroVim;
z._showStatus = z._mainShowStatus = z._updateIndicator = () => {};
z._nativeEditableFocused = () => false;
const prefs = {};
z.getPref = (key, fallback) => prefs[key] ?? fallback;
const item = { id: 2, parentID: 1, key: 'B', isEditable: () => true, annotationComment: '' };
items.set(1, { getAnnotations: () => [item] });
items.set(2, item);

async function deletion() {
  const native = { id: 'B' };
  const data = { selectedAnnotationIDs: ['B'], annotations: [native] };
  const calls = [];
  const ir = { _state: data, deleteAnnotations(ids) { calls.push(ids); return 1; }, canUndo: true };
  const reader = { itemID: 1, _internalReader: ir, _iframeWindow: {} };
  const state = { mode: 'normal', keyBuffer: '', lastAnnotationKey: 'A', reader };
  const win = {};
  state.executeAction = action => z._executeAction(action, reader, state, win);
  const d = () => z._onKeyDown({ key: 'd', preventDefault() {}, stopImmediatePropagation() {} },
    reader, state, win);
  d(); native.comment = 'new comment'; d();
  assert.equal(calls.length, 0);
  d(); d();
  assert.deepEqual(calls, [['B']]);
  assert(!z._readerConsumesKey(state, 'ctrl+z', win), 'undo must reach the native manager');
  for (const ids of [[], ['B', 'A'], ['A']]) {
    data.selectedAnnotationIDs = ids;
    await z._deleteAnnotation(state, reader);
  }
  data.selectedAnnotationIDs = ['B'];
  for (const [target, prop] of [[native, 'readOnly'], [native, 'isExternal'],
    [data, 'readOnly'], [item, 'deleted'], [item, 'annotationIsExternal'],
    [item, 'createdByUserID']]) {
    target[prop] = 2;
    await z._deleteAnnotation(state, reader);
    delete target[prop];
  }
  assert.equal(calls.length, 1);
}

async function comments() {
  let release;
  const writes = [];
  item.save = async () => {
    writes.push(item.annotationComment);
    if (writes.length === 1) await new Promise(resolve => { release = resolve; });
  };
  const session = { id: 2, parentID: 1, key: 'B', base: '', text: 'auto' };
  const state = { _commentSession: session, lastAnnotationKey: 'OTHER',
    _commentOverlayInput: { get value() { throw Error('dead wrapper'); } } };
  const pending = z._queueCommentWrite(session);
  await Promise.resolve();
  session.text = 'final input';
  const closed = z._saveAndCloseAnnotationCommentOverlay(state);
  release();
  await pending;
  assert(await closed);
  assert.deepEqual(writes, ['auto', 'final input']);
  assert.equal(z._commentWrites.size, 0);
  item.annotationComment = 'saved elsewhere';
  state._commentSession = session;
  state._commentOverlayInput = { value: 'new draft' };
  assert.equal(await z._saveAndCloseAnnotationCommentOverlay(state, true), false);
  assert.equal(state._commentOverlayInput.value, 'new draft');
  assert.equal(item.annotationComment, 'saved elsewhere');
  assert.equal(writes.length, 2);
  assert.equal(await z._saveAndCloseAnnotationCommentOverlay(state), false);
  assert.equal(state._commentSession, null);
  assert(!z._startCommentSession({ ...item, key: 'other' }, {}, 'other').recovered);
  const draft = z._startCommentSession(item, {}, item.annotationComment);
  assert(draft.recovered);
  assert.equal(draft.text, 'new draft');
  assert.equal(await z._queueCommentWrite(draft), false, 'preserve the original conflict');
  assert.equal(item.annotationComment, 'saved elsewhere');
  assert.equal(z._commentDrafts.size, 0);
}

function richLines() {
  const block = (start, child, type = 'paragraph') => ({
    start, end: start + 2, from: start, to: start + 3, ancestors: [],
    node: { type: { name: type }, childCount: 1, child: () => child },
  });
  const plain = { isText: true };
  const snapshot = { text: 'ab\ncd\nef', ctx: {}, blocks: [block(0, plain), null, block(6, plain)] };
  const register = { _contextNoteLastYank: 'keep' };
  for (const rich of [block(3, { type: { name: 'citation' } }),
    block(3, { type: { name: 'image' } }), block(3, plain, 'heading'),
    block(3, { isText: true, marks: ['link'] }), block(3, { isText: true, marks: ['strong'] })]) {
    snapshot.blocks[1] = rich;
    assert.equal(z._noteOperateRange(snapshot, 'd', 0, 8, {}, register, true), false);
    assert.equal(register._contextNoteLastYank, 'keep');
    assert(z._noteLineEditSafe(snapshot, 0, 2), 'exclude next paragraph');
  }
  snapshot.blocks[1] = block(3, plain);
  assert(z._noteLineEditSafe(snapshot, 0, 8));
  snapshot.blocks[1].from++;
  assert(!z._noteLineEditSafe(snapshot, 0, 8), 'do not delete an intervening atom');
}

function staleRange() {
  const pdf = { document: {}, getSelection: () => ({ removeAllRanges() {} }) };
  const point = { node: { isConnected: false } };
  const old = { anchor: point, focus: point, pdfWin: pdf, doc: pdf.document };
  const state = { mode: 'visual', _orderedVisual: old, activePdfWin: pdf };
  assert(!z._annotationSelectionCurrent(state, pdf, old));
  assert.equal(state.mode, 'normal');
  const live = { node: { isConnected: true } };
  state._orderedVisual = { ...old, anchor: live, focus: live, runs: [] };
  state.mode = 'visual';
  assert(!z._annotationSelectionCurrent(state, pdf, old));
  assert.equal(state.mode, 'visual');
  assert.equal(state._orderedVisual.anchor, live);
  state._orderedVisual = { ...old, anchor: live, focus: live, runs: [], doc: {} };
  assert(!z._annotationSelectionCurrent(state, pdf, state._orderedVisual));
  assert.equal(state.mode, 'normal');
  const reader = { tabID: 'A', _window: { Zotero_Tabs: { selectedID: 'A' } } };
  const epoch = state._modeEpoch;
  assert(z._annotationContextCurrent(state, reader, pdf, epoch));
  reader._window.Zotero_Tabs.selectedID = 'B';
  assert(!z._annotationContextCurrent(state, reader, pdf, epoch));
  reader._window.Zotero_Tabs.selectedID = 'A';
  z._setMode(state, 'cursor');
  assert(!z._annotationContextCurrent(state, reader, pdf, epoch));
}

function selectionOwnership() {
  const a = { mode: 'visual', reader: { _instanceID: 'A', itemID: 1 } };
  const b = { mode: 'visual', reader: { _instanceID: 'B', itemID: 1 } };
  const local = Object.create(z);
  local._readerState = new Map([['A', a], ['B', b]]);
  const params = { annotation: { text: 'A only' }, onAddAnnotation() {} };
  local._onTextSelectionPopup({ reader: a.reader, params });
  assert.equal(a.selectionParams, params);
  assert(!local._readerChangeTargetAvailable('highlightRed', b.reader, b, {}));
  local._onTextSelectionPopup({ reader: { itemID: 1 }, params });
  assert(!b.selectionParams);
  local._readerState.delete('A');
  local._onTextSelectionPopup({ reader: a.reader, params });
  assert(!b.selectionParams);
}

function lifecycle() {
  const saves = [];
  const listeners = new Map();
  const outer = {
    document: { addEventListener() {}, removeEventListener() {} },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const local = Object.assign(Object.create(z), {
    _readerState: new Map(), _readerStateByItemID: new Map(), _injectedReaders: new Set(['life']),
    _attachTheme() {}, _loadPersistedMarks() {}, _injectSelectionCSS() {},
    _createStatusIndicator() { return { remove() {} }; },
    _attachReaderFindShortcuts() { return () => { throw Error('dead wrapper'); }; },
    _syncReaderPdfViewListeners() {},
    _queueCommentWrite(session) { saves.push(session.text); return Promise.resolve(true); },
  });
  local._injectIntoReader({ _instanceID: 'life', itemID: 1, _iframeWindow: outer }, {});
  const state = local._readerState.get('life');
  state._commentSession = { text: 'earlier' };
  state._commentOverlayInput = { value: 'last input' };
  const hide = listeners.get('pagehide');
  hide({ target: {} });
  hide({ target: outer.document, persisted: true });
  assert(!state._disposed);
  hide({ target: outer.document });
  state.cleanup();
  assert(state._disposed);
  assert.deepEqual(saves, ['last input']);
  assert.equal(listeners.size + local._readerState.size + local._readerStateByItemID.size
    + local._injectedReaders.size, 0);
}

async function jumps() {
  const tabs = { selectedID: 'A', select(id) { this.selectedID = id; } };
  const win = { Zotero_Tabs: tabs };
  function pane(pageNumber) {
    const loc = { pageNumber, left: 12, top: 600 };
    return {
      _iframeWindow: { PDFViewerApplication: { pdfViewer: { _location: loc } }, focus() {} },
      async navigate({ dest }, options) {
        assert(options.skipHistory);
        Object.assign(loc, { pageNumber: dest[0] + 1, left: dest[2], top: dest[3] });
      }, loc,
    };
  }
  function tab(id, page, owner = win) {
    const view = pane(page);
    const reader = { _window: owner, _instanceID: id, tabID: id, _iframeWindow: {},
      _internalReader: { _primaryView: view } };
    const state = { reader, activePdfWin: view._iframeWindow };
    z._readerState.set(id, state);
    return { state, view, reader,
      visit(explicit) {
        owner.Zotero_Tabs.selectedID = id;
        return z._trackReaderJump(reader, state, state.activePdfWin, explicit);
      },
      move(forward, count = 1) {
        return z._navigateReaderHistory(reader, state, state.activePdfWin, forward, count);
      } };
  }
  const a = tab('A', 1), b = tab('B', 5), c = tab('C', 8);
  assert.equal(a.visit(), null);
  prefs['reader.jumplist'] = true;
  const list = a.visit();
  a.view.loc.top = 110;
  a.visit();
  assert.equal(list.entries.length, 1);
  a.view.loc.pageNumber = 4;
  a.visit(true);
  b.visit();
  c.visit();
  assert.equal(list.entries.length, 4);
  const extra = tab('D', 8, { Zotero_Tabs: {} });
  assert.notEqual(extra.visit(), list);
  await c.move(false, 3);
  assert.equal(tabs.selectedID, 'A');
  assert.equal(a.view.loc.pageNumber, 1);
  assert.equal(a.view.loc.top, 110);
  await a.move(true);
  assert.equal(a.view.loc.pageNumber, 4);
  z._readerState.delete('B');
  await a.move(true);
  assert.equal(tabs.selectedID, 'C');
  await c.move(false);
  const secondary = a.reader._internalReader._secondaryView = pane(9);
  a.state.activePdfWin = secondary._iframeWindow;
  a.visit();
  assert.equal(list.entries.length, 3, 'branch drops the forward stack');
  await a.move(false);
  assert.equal(a.state.activePdfWin, a.view._iframeWindow);
  await a.move(true);
  assert.equal(a.state.activePdfWin, secondary._iframeWindow);
  prefs['reader.jumplist'] = false;
  assert.equal(a.visit(), null);
  assert(!z._readerJumpLists.has(win));
}

(async () => {
  for (const check of [deletion, comments, richLines, staleRange, selectionOwnership, lifecycle, jumps]) {
    await check();
    console.log('  ok  ' + check.name);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
