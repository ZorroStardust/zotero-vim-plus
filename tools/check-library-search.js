/* global require, __dirname, console, process */
// Exercise real main-window dispatch against native-style shadow inputs and async views.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  const preferences = new Map([['search.quicksearch-mode', 'fields']]);
  const searches = [], filters = [], statuses = [], timers = new Map();
  let serial = 0;
  const context = vm.createContext({
    Zotero: { locale: 'zh-CN', debug() {}, Reader: {},
      Prefs: { get: key => preferences.get(key), set: (key, value) => preferences.set(key, value) },
      Libraries: { getAll: () => [{ libraryID: 1, name: 'My library' }] },
      Collections: { getByLibrary: (_id, recursive) => {
        assert.equal(recursive, true, 'include descendants of collapsed collections');
        return [{ id: 1, name: 'Parent' }, { id: 2, parentID: 1, name: 'Collapsed child' }];
      } }, Searches: { getAll: async () => [{ id: 3, name: 'Saved query' }] },
    },
    Services: { focus: {} }, Components: {},
    setTimeout(fn) { timers.set(++serial, fn); return serial; },
    clearTimeout(id) { timers.delete(id); },
  });
  for (const name of ['keymapLabels.js', 'zoteroVim.js', 'zoteroVimReader.js', 'zoteroVimMain.js',
    'zoteroVimSearch.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../content', name), 'utf8'), context);
  }
  const z = context.ZoteroVim;
  z.getPref = (_key, fallback) => fallback;
  z._isStandaloneNoteTabSelected = () => false;
  z._isMainNoteTextEditing = () => false;
  z._mainShowStatus = (_win, message) => statuses.push(message);
  const ids = new Map(), listeners = new Map();
  const doc = { getElementById: id => ids.get(id), querySelector: () => null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
  };
  function element(tag, id = '') {
    const events = new Map(), attrs = new Map(), classes = new Set();
    const node = { id, tagName: tag.toUpperCase(), localName: tag, ownerDocument: doc,
      style: {}, children: [], dataset: {}, parentNode: null, value: '', isConnected: true,
      get firstChild() { return this.children[0]; },
      appendChild(child) {
        if (child.fragment) { child.children.forEach(entry => this.appendChild(entry)); return; }
        child.parentNode = this; this.children.push(child);
      },
      removeChild(child) {
        this.children.splice(this.children.indexOf(child), 1); child.parentNode = null;
      },
      remove() { this.parentNode?.removeChild(this); this.isConnected = false; },
      contains(other) {
        for (; other; other = other.parentNode) if (other === this) return true;
        return false;
      },
      focus() {
        doc.activeElement = this.parentNode?.host || this;
        if (this.parentNode?.host) this.parentNode.activeElement = this;
        for (const fn of listeners.get('focusin') || []) fn({ target: this });
      },
      select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
      getAttribute: key => attrs.get(key), setAttribute: (key, value) => attrs.set(key, value),
      removeAttribute: key => attrs.delete(key), hasAttribute: key => attrs.has(key),
      classList: { add: key => classes.add(key), remove: key => classes.delete(key),
        contains: key => classes.has(key) },
      querySelector: () => null, scrollIntoView() {},
      addEventListener(type, fn) { events.set(type, fn); },
      removeEventListener(type) { events.delete(type); },
      emit(type) { events.get(type)?.({ target: this }); },
    };
    if (id) ids.set(id, node);
    return node;
  }
  doc.createElementNS = (_ns, tag) => element(tag);
  doc.createDocumentFragment = () => Object.assign(element('div'), { fragment: true });
  doc.body = element('body'); doc.documentElement = doc.body;
  const collectionTree = element('div', 'collection-tree');
  const itemTree = element('div', 'item-tree-main-default');
  const host = element('quick-search-textbox', 'zotero-tb-search');
  function field(id) {
    const control = element('search-textbox', id);
    const input = element('input');
    control.shadowRoot = { host: control, activeElement: null,
      querySelector: () => input };
    input.parentNode = control.shadowRoot;
    control.inputField = input;
    Object.defineProperty(control, 'value', {
      get: () => input.value, set: value => { input.value = value; },
    });
    return control;
  }
  const itemSearch = field('zotero-tb-search-textbox');
  const collectionSearch = field('zotero-collections-search');
  const button = element('button', 'zotero-tb-collections-search');
  collectionSearch.setAttribute('disabled', true);
  button.click = () => { throw new Error('native delayed animation must not run'); };
  host.searchTextbox = itemSearch; host.appendChild(itemSearch);
  host.focus = () => { throw new Error('host focus opens mode button, not the text input'); };
  host._searchModes = { titleCreatorYear: '标题、创建者、年份', fields: '所有字段和标签',
    everything: '所有内容' };
  host.updateMode = () => {
    host.radioValue = preferences.get('search.quicksearch-mode');
    itemSearch.inputField.placeholder = host._searchModes[host.radioValue];
  };
  host.updateMode();
  for (const node of [collectionTree, itemTree, host, collectionSearch, button]) {
    doc.body.appendChild(node);
  }
  const selection = () => ({ count: 1, focused: 0, select(row) { this.focused = row; } });
  const matches = [2, 4, 6];
  const cv = { tree: collectionTree, selection: selection(), rowCount: 7, _filter: '',
    getRow: index => ({ id: 'C' + index, ref: { id: index }, type: 'collection' }),
    _matchesFilter: ref => ({ matchesFilter: matches.includes(ref.id) }),
    _isFilterEmpty() { return !this._filter; },
    async setFilter(query) { filters.push(query); this._filter = query; },
    focusedRowMatchesFilter() { return matches.includes(this.selection.focused); },
    async focusFirstMatchingRow() { this.selection.select(2); this.tree.focus(); },
    async focusLastMatchingRow() { this.selection.select(6); },
    async focusNextMatchingRow(start, reverse) {
      const list = reverse ? [...matches].reverse() : matches;
      const next = list.find(row => reverse ? row < start : row > start);
      if (next === undefined) return false;
      this.selection.select(next); this.tree.focus(); return true;
    },
    async selectByID(id) {
      this.selectedID = id; this.selection.select(Number(id.slice(1))); return true;
    }, ensureRowIsVisible() {},
  };
  const iv = { tree: itemTree, selection: selection(), rowCount: 7,
    getRow: index => ({ id: index + 100, isObjectRow: true }), ensureRowIsVisible() {} };
  const win = { document: doc, closed: false, Zotero_Tabs: { selectedID: 'library' },
    addEventListener() {}, removeEventListener() {},
    ZoteroPane: { collectionsView: cv, itemsView: iv,
      async search(advanced) {
        searches.push({ query: itemSearch.value,
          mode: preferences.get('search.quicksearch-mode'), advanced });
      },
      hideCollectionSearch() {
        if (!collectionSearch.value) collectionSearch.classList.remove('visible');
      },
    } };
  doc.defaultView = win;
  const state = { win, mode: 'main', keyBuffer: '', countBuffer: '', activePanelFocus: 'items' };
  state.executeAction = (action, count) => z._executeMainAction(action, win, state, count);
  z._mainWindowState.set(win, state);
  function key(value, extra = {}) {
    const event = { key: value, target: doc.activeElement, ctrlKey: false, altKey: false,
      metaKey: false, shiftKey: false, ...extra,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
    };
    z._onMainKeyDown(event, win, state);
    return event;
  }
  const type = text => {
    for (const char of text) {
      const event = key(char);
      if (!event.defaultPrevented) doc.activeElement.inputField.value += char;
    }
  };
  function mountLibraryRows(view, count, top, bottom) {
    const viewport = element('div');
    view.tree.appendChild(viewport);
    view.tree.querySelector = selector =>
      selector === '.virtualized-table-body' ? viewport : null;
    const bounds = (top, bottom) => ({ left: 10, top, bottom, width: 200, height: bottom - top });
    viewport.getBoundingClientRect = () => bounds(top, bottom);
    for (let i = 0; i < count; i++) {
      const row = element('div', view.tree.id + '-row-' + i);
      row.getBoundingClientRect = () => bounds(i * 20, (i + 1) * 20);
      viewport.appendChild(row);
    }
    viewport.querySelectorAll = () => viewport.children;
    view.rowCount = count;
    return viewport;
  }
  return { z, context, win, state, doc, ids, preferences, statuses, searches, filters, cv, iv,
    host, itemSearch, collectionSearch, collectionTree, itemTree, key, type, timers, element,
    listeners, mountLibraryRows };
}

// The real document keeps the first tab's unsuffixed IDs. Move the fixture's
// working controls to a second tab and leave unrelated controls in the first.
function activateSecondTab(f) {
  const elements = new Map(f.ids);
  f.win.Zotero_Tabs.selectedID = 'tab-B';
  f.win.Zotero_Tabs.selectedIsLibrary = true;
  f.win.ZoteroPane.libraryView = { getElement: id => elements.get(id) || null };
  for (const [id, node] of elements) {
    node.id = id + '-tab-B';
    f.element(node.localName, id);
  }
  return elements;
}

async function settle() { for (let i = 0; i < 15; i++) await Promise.resolve(); }
let cases = 0;
async function test(name, run) {
  await run(fixture()); cases++; console.log('  ✓ ' + name);
}

(async () => {
  await test('item search and focus stay in the second library tab', async f => {
    activateSecondTab(f);
    f.itemTree.focus(); f.key('/'); f.type('robot');
    assert.equal(f.doc.activeElement, f.itemSearch);
    assert.equal(f.ids.get('zotero-tb-search-textbox').value, '');
    f.key('Enter'); await settle();
    assert.equal(f.searches.at(-1).query, 'robot');
    assert.equal(f.doc.activeElement, f.itemTree);
  });
  await test('collection search leaves the first tab button and filter alone', async f => {
    const elements = activateSecondTab(f);
    f.collectionTree.focus(); f.key('/'); f.type('child');
    assert.equal(f.doc.activeElement, f.collectionSearch);
    assert.equal(elements.get('zotero-tb-collections-search').style.display, 'none');
    assert.equal(f.ids.get('zotero-tb-collections-search').style.display, undefined);
    assert.equal(f.ids.get('zotero-collections-search').value, '');
    f.key('Escape'); await settle();
    assert.equal(f.doc.activeElement, f.collectionTree);
  });
  await test('a missing or unloaded library never borrows a background input', f => {
    const elements = activateSecondTab(f);
    elements.delete('zotero-tb-search');
    elements.delete('zotero-tb-search-textbox');
    assert.ok(!f.z._librarySearchControls(f.win).items);
    f.win.ZoteroPane.libraryView = null;
    assert.ok(!f.z._librarySearchControls(f.win).collections);
    f.win.Zotero_Tabs.selectedIsLibrary = false;
    f.itemSearch.inputField.focus();
    assert.ok(!f.key('l', { ctrlKey: true }).defaultPrevented);
    assert.equal(f.searches.length, 0);
  });
  await test('hints use visible rows from the second library tab', f => {
    activateSecondTab(f);
    f.mountLibraryRows(f.iv, 5, 0, 100);
    f.itemTree.focus(); f.key('f');
    assert.equal(f.state._mainLibraryHints.tree, f.itemTree);
    f.key('s');
    assert.equal(f.iv.selection.focused, 1);
  });
  await test('Ctrl+h/l cycle only the originating window search mode', f => {
    const key = 'search.quicksearch-mode';
    const other = {};
    const modes = new Map([[other, 'fields'], [f.win, 'titleCreatorYear']]);
    const prefs = f.context.Zotero.Prefs;
    prefs.getForWindow = (win, name) => {
      assert.equal(name, key);
      return modes.get(win);
    };
    prefs.setForWindow = (win, name, mode) => {
      assert.equal(name, key);
      modes.set(win, mode);
    };
    f.host.updateMode = () => { f.host.radioValue = modes.get(f.win); };
    f.itemSearch.inputField.focus();
    f.key('h', { ctrlKey: true });
    assert.equal(f.host.radioValue, 'everything');
    f.key('l', { ctrlKey: true });
    assert.equal(modes.get(f.win), 'titleCreatorYear');
    assert.equal(modes.get(other), 'fields');
    assert.equal(f.preferences.get(key), 'fields');
  });
  await test('reader commands follow their window after a tab move', f => {
    const second = {};
    f.z._mainWindowState.set(second, { win: second });
    const calls = [];
    f.z._executeMainAction = (action, win, state) => calls.push([action, win, state.win]);
    const reader = { _window: f.win, _iframe: { ownerDocument: { defaultView: second } } };
    f.z._executeAction('mainFuzzyAll', reader, { mode: 'normal' }, {});
    assert.deepEqual(calls, [['mainFuzzyAll', second, second]]);
  });
  await test('delayed collection focus cannot jump back to a background tab', f => {
    f.z._mainRefocusCollectionsTree(f.win, f.cv);
    f.win.Zotero_Tabs.selectedID = 'tab-B';
    f.itemTree.focus();
    for (const fn of f.timers.values()) fn();
    assert.equal(f.doc.activeElement, f.itemTree);
  });
  await test('delayed tab recovery leaves an explicit slash search focused', async f => {
    f.z._focusReaderContent = async () => false;
    f.itemTree.focus(); f.key('/');
    f.itemSearch.closest = () => f.host;
    f.itemSearch.blur = () => f.itemTree.focus();
    f.z._recoverMainTabFocusAfterSwitch(f.win);
    await settle();
    assert.equal(f.doc.activeElement, f.itemSearch);
  });
  await test('collection / enables native input immediately without a delayed click', f => {
    f.collectionTree.focus();
    assert.equal(f.key('/').defaultPrevented, true);
    assert.equal(f.doc.activeElement, f.collectionSearch);
    assert.equal(f.collectionSearch.hasAttribute('disabled'), false);
    assert.equal(f.collectionSearch.classList.contains('visible'), true);
    f.type('robot/中文');
    assert.equal(f.collectionSearch.value, 'robot/中文');
    assert.equal(f.itemSearch.value, '');
  });
  await test('items / enters the shadow input despite an active collection selection', f => {
    f.itemTree.focus(); f.key('/'); f.type('j/k');
    assert.equal(f.doc.activeElement, f.itemSearch);
    assert.equal(f.itemSearch.value, 'j/k');
    assert.equal(f.state.activePanelFocus, 'items');
  });
  await test('body/toolbar focus does not become collection focus because of selection', f => {
    f.doc.body.focus();
    assert.equal(f.z._mainDetectFocusedPanel(f.win, f.state, { strict: true }), null);
    f.key('/'); assert.equal(f.doc.activeElement, f.doc.body);
  });
  await test('collection f labels visible selectable rows and jumps in the native tree', f => {
    const viewport = f.mountLibraryRows(f.cv, 7, 20, 100);
    viewport.children[2].classList.add('context-row');
    f.cv.isSelectable = index => index !== 3;
    const shown = [];
    f.cv.ensureRowIsVisible = index => shown.push(index);
    f.collectionTree.focus();
    assert.equal(f.key('f').defaultPrevented, true);
    const { targets } = f.state._mainLibraryHints;
    assert.deepEqual(Array.from(targets, target => [target.id, target.label]), [
      ['C1', 'A'], ['C4', 'S'],
    ]);
    assert.ok(targets.every(({ badge }) => badge.style.left === '4px'));
    const layer = targets[0].badge.parentNode;
    assert.equal(f.key('S').defaultPrevented, true);
    assert.deepEqual(shown, [4]);
    assert.equal(f.cv.selection.focused, 4);
    assert.equal(f.doc.activeElement, f.collectionTree);
    assert.equal(layer.isConnected, false);
    assert.equal(f.state._mainLibraryHints, null);
  });
  await test('collection hints support two-letter labels and ignore held activation keys', f => {
    f.mountLibraryRows(f.cv, 30, 0, 600);
    f.collectionTree.focus();
    f.key('f');
    const { targets } = f.state._mainLibraryHints;
    assert.equal(new Set(Array.from(targets, target => target.label)).size, 30);
    assert.ok(targets.every(target => /^[A-Z]{2}$/.test(target.label)));
    f.key('f', { repeat: true });
    const { label, index } = targets[27];
    f.key(label[0]);
    assert.equal(f.cv.selection.focused, 0);
    assert.ok(targets[0].badge.hidden);
    f.key('Backspace');
    assert.equal(targets[0].badge.hidden, false);
    f.key(label[0]); f.key(label[1]);
    assert.equal(f.cv.selection.focused, index);
  });
  await test('collection hints close on Escape, scrolling, focus change and stale row identity', f => {
    const viewport = f.mountLibraryRows(f.cv, 6, 0, 120);
    f.collectionTree.focus();
    f.key('f'); f.key('Escape');
    assert.equal(f.state._mainLibraryHints, null);
    f.key('f'); viewport.emit('scroll');
    assert.equal(f.state._mainLibraryHints, null);
    f.key('f'); f.itemTree.focus();
    assert.equal(f.state._mainLibraryHints, null);
    f.collectionTree.focus(); f.key('f');
    const getRow = f.cv.getRow;
    f.cv.getRow = i => i === 1 ? { id: 'C39' } : getRow(i);
    f.key('s');
    assert.equal(f.cv.selection.focused, 0);
    assert.equal(f.state._mainLibraryHints, null);
    f.key('f');
    f.win.Zotero_Tabs.selectedID = 'pdf';
    f.key('a');
    assert.equal(f.state._mainLibraryHints, null);
  });
  await test('item-list f places leading hints and selects the item without opening it', f => {
    f.iv.id = f.itemTree.id = 'item-tree-main-custom';
    f.ids.set(f.iv.id, f.itemTree);
    // The view ID also identifies the focused table when the DOM wrapper is different.
    const nativeTree = f.itemTree;
    f.mountLibraryRows(f.iv, 6, 20, 100);
    f.iv.tree = {};
    const getRow = f.iv.getRow;
    f.iv.getRow = index => index === 2 ? { id: 'library-header', isObjectRow: false } : getRow(index);
    const shown = [], opened = [];
    f.iv.ensureRowIsVisible = index => shown.push(index);
    f.z._mainOpenPDF = () => opened.push(f.iv.selection.focused);
    nativeTree.focus();
    assert.equal(f.key('f').defaultPrevented, true);
    const { targets } = f.state._mainLibraryHints;
    assert.deepEqual(Array.from(targets, ({ id, label }) => [id, label]), [
      [101, 'A'], [103, 'S'], [104, 'D'],
    ]);
    assert.ok(targets.every(({ badge }) => badge.style.left === '4px'));
    f.key('s');
    assert.deepEqual(shown, [3]);
    assert.deepEqual(opened, []);
    assert.equal(f.iv.selection.focused, 3);
    assert.equal(f.cv.selection.focused, 0);
    assert.equal(f.doc.activeElement, nativeTree);
    f.key('Enter');
    assert.deepEqual(opened, [3]);
  });
  await test('item hints cannot select a different item after native rows are reused', f => {
    f.mountLibraryRows(f.iv, 6, 0, 120);
    f.itemTree.focus();
    f.key('f');
    const getRow = f.iv.getRow;
    f.iv.getRow = index => index === 1 ? { id: 999 } : getRow(index);
    f.key('s');
    assert.equal(f.iv.selection.focused, 0);
    assert.equal(f.state._mainLibraryHints, null);
    f.key('f');
    f.win.ZoteroPane.itemsView = { ...f.iv };
    f.key('a');
    assert.equal(f.state._mainLibraryHints, null);
    assert.equal(f.iv.selection.focused, 0);
  });
  await test('bare f stays native outside the library lists and Space f f remains a chord', f => {
    f.mountLibraryRows(f.cv, 6, 0, 120);
    f.doc.body.focus();
    assert.equal(f.key('f').defaultPrevented, undefined);
    f.collectionSearch.inputField.focus();
    f.type('f');
    assert.equal(f.collectionSearch.value, 'f');
    f.collectionTree.focus();
    assert.equal(f.key('f', { isComposing: true }).defaultPrevented, undefined);
    const scopes = [];
    f.z._openFuzzyPicker = (_win, _state, scope) => scopes.push(scope);
    f.key(' '); f.key('f'); f.key('f');
    assert.deepEqual(scopes, ['all']);
    assert.ok(!f.state._mainLibraryHints);
  });
  await test('native item input works when opened with the mouse, including mode cycling', f => {
    f.itemSearch.inputField.focus(); f.type('robot');
    f.itemSearch.inputField.selectionStart = 2; f.itemSearch.inputField.selectionEnd = 4;
    f.key('l', { ctrlKey: true });
    assert.equal(f.preferences.get('search.quicksearch-mode'), 'everything');
    assert.equal(f.host.radioValue, 'everything');
    assert.equal(f.itemSearch.value, 'robot');
    assert.equal(f.itemSearch.inputField.selectionStart, 2);
    assert.equal(f.itemSearch.inputField.selectionEnd, 4);
    assert.equal(f.searches.at(-1).query, 'robot');
    assert.equal(f.searches.at(-1).mode, 'everything');
    f.key('l', { ctrlKey: true });
    assert.equal(f.host.radioValue, 'titleCreatorYear');
    f.key('h', { ctrlKey: true });
    assert.equal(f.host.radioValue, 'everything');
    f.key('h', { ctrlKey: true });
    assert.equal(f.host.radioValue, 'fields');
  });
  await test('English overrides Chinese in plugin search labels and the collection picker', async f => {
    f.z.getPref = (key, fallback) => key === 'language' ? 'en' : fallback;
    f.itemSearch.inputField.focus();
    f.key('l', { ctrlKey: true });
    assert.equal(f.statuses.at(-1), 'Everything · Ctrl+h/l');
    assert.equal(f.itemSearch.inputField.placeholder, '所有内容');

    f.context.Zotero.Libraries.userLibraryID = 1;
    f.context.Zotero.Libraries.getAll = () => [{ libraryID: 1, name: '我的文库' }];
    const rows = await f.z._buildCollectionPickerItems();
    assert.equal(rows[0].title, 'My Library');
    assert.equal(rows[0].kind, 'Library');
    assert.equal(rows.find(row => row.id === 'C2').path, 'My Library / Parent');
    assert.equal(rows.find(row => row.id === 'S3').kind, 'Saved search');
  });
  await test('item Enter applies quoted query and returns focus to items', async f => {
    f.itemTree.focus(); f.key('/'); f.type('"robot"'); f.key('Enter'); await settle();
    assert.equal(f.searches.at(-1).query, '"robot"');
    assert.equal(f.searches.at(-1).advanced, true);
    assert.equal(f.itemSearch.value, '"robot"');
    assert.equal(f.doc.activeElement, f.itemTree);
  });
  await test('item Escape clears query, keeps selected mode, and focuses items', async f => {
    f.itemTree.focus(); f.key('/'); f.type('robot'); f.key('h', { ctrlKey: true });
    f.key('Escape'); await settle();
    assert.equal(f.itemSearch.value, '');
    assert.equal(f.host.radioValue, 'titleCreatorYear');
    assert.equal(f.searches.at(-1).query, '');
    assert.equal(f.doc.activeElement, f.itemTree);
  });
  await test('collection Enter flushes debounce and selects a matching row', async f => {
    f.collectionTree.focus(); f.key('/'); f.type('child'); f.key('Enter'); await settle();
    assert.equal(f.filters.at(-1), 'child');
    assert.equal(f.cv.selection.focused, 2);
    assert.equal(f.doc.activeElement, f.collectionTree);
    assert.equal(f.collectionSearch.value, 'child');
  });
  await test('collection Escape clears filter and returns focus in one press', async f => {
    f.collectionTree.focus(); f.key('/'); f.type('child'); f.key('Escape'); await settle();
    assert.equal(f.filters.at(-1), '');
    assert.equal(f.collectionSearch.value, '');
    assert.equal(f.doc.activeElement, f.collectionTree);
    assert.equal(f.collectionSearch.classList.contains('visible'), false);
  });
  await test('filtered counted j/k and gg/G skip contextual rows', async f => {
    f.collectionTree.focus(); f.cv._filter = 'child'; f.cv.selection.focused = 2;
    f.key('2'); f.key('j'); await settle(); assert.equal(f.cv.selection.focused, 6);
    f.key('k'); await settle(); assert.equal(f.cv.selection.focused, 4);
    f.key('g'); f.key('g'); await settle(); assert.equal(f.cv.selection.focused, 2);
    f.key('G'); await settle(); assert.equal(f.cv.selection.focused, 6);
  });
  await test('unfiltered navigation retains regular item and collection movement', f => {
    f.collectionTree.focus(); f.key('j'); assert.equal(f.cv.selection.focused, 1);
    f.itemTree.focus(); f.key('j'); assert.equal(f.iv.selection.focused, 1);
  });
  await test('native mode menu retains Enter, Escape and J/K', f => {
    f.itemSearch.inputField.focus();
    f.host._searchModePopup = { state: 'open' };
    for (const key of ['Enter', 'Escape', 'J', 'K']) {
      assert.equal(!!f.key(key).defaultPrevented, false);
    }
    assert.equal(f.searches.length, 0);
  });
  await test('IME confirmation and modified keys stay native', f => {
    f.itemTree.focus(); f.key('/'); f.type('中文');
    assert.equal(!!f.key('Enter', { isComposing: true }).defaultPrevented, false);
    assert.equal(!!f.key('Escape', { keyCode: 229 }).defaultPrevented, false);
    assert.equal(!!f.key('l', { ctrlKey: true, altKey: true }).defaultPrevented, false);
    assert.equal(f.host.radioValue, 'fields'); assert.equal(f.searches.length, 0);
  });
  await test('non-search inputs keep slash typing and original Escape behavior', f => {
    const input = f.element('input'); input.blur = () => f.doc.body.focus();
    f.doc.body.appendChild(input); input.focus();
    assert.equal(!!f.key('/').defaultPrevented, false);
    f.key('Escape'); assert.equal(f.doc.activeElement, f.doc.body);
  });
  await test('Escape supersedes pending Enter without restoring stale focus', async f => {
    let resolve;
    f.win.ZoteroPane.search = () => new Promise(done => { resolve = done; });
    f.itemTree.focus(); f.key('/'); f.type('old'); f.key('Enter');
    const old = resolve;
    f.key('Escape'); resolve(); await settle();
    assert.equal(f.doc.activeElement, f.itemTree);
    f.collectionTree.focus(); old(); await settle();
    assert.equal(f.doc.activeElement, f.collectionTree);
  });
  await test('collection selection completion does not refocus after a tab change', async f => {
    let resolve;
    f.cv.selectByID = () => new Promise(done => { resolve = done; });
    f.collectionTree.focus(); f.key('/'); f.type('child'); f.key('Enter'); await settle();
    f.win.Zotero_Tabs.selectedID = 'reader';
    f.itemTree.focus(); resolve(true); await settle();
    assert.equal(f.doc.activeElement, f.itemTree);
  });
  for (const change of ['focus', 'tab', 'view', 'shutdown']) {
    await test('pending search does not steal focus after ' + change, async f => {
      let resolve;
      f.win.ZoteroPane.search = () => new Promise(done => { resolve = done; });
      f.itemTree.focus(); f.key('/'); f.key('Enter');
      if (change === 'focus') f.collectionTree.focus();
      if (change === 'tab') f.win.Zotero_Tabs.selectedID = 'reader';
      if (change === 'view') f.win.ZoteroPane.itemsView = {};
      if (change === 'shutdown') f.z._cancelLibrarySearch(f.state);
      const active = f.doc.activeElement; resolve(); await settle();
      assert.equal(f.doc.activeElement, active);
    });
  }
  await test('older collection UI falls back to searchable collapsed descendants', async f => {
    f.ids.delete('zotero-collections-search');
    f.collectionTree.focus(); f.key('/'); await settle();
    for (const fn of f.timers.values()) fn(); f.timers.clear();
    assert.equal(f.state._pickerScope, 'collections');
    assert.equal(f.state._pickerItems.length, 4);
    const child = f.state._pickerItems.find(item => item.id === 'C2');
    assert.equal(child.path, 'My library / Parent');
    f.state._pickerInput.value = 'collapsed'; f.state._pickerInput.emit('input');
    assert.equal(f.state._pickerFiltered.length, 1);
    await f.z._pickerSelectItem(f.win, f.state);
    assert.equal(f.cv.selectedID, 'C2');
    assert.equal(f.doc.activeElement, f.collectionTree);
  });
  await test('Space / and reader / retain separate bindings', f => {
    assert.equal(f.z.getBindings()['main: /'], 'showShortcutHelp');
    assert.equal(f.z.getBindings()['normal:/'], 'openSearch');
    assert.equal(f.z.getBindings()['main:/'], 'mainSearch');
  });
  console.log('Library search: ' + cases + ' checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
