/* global ZV_I18N_RESOLVE, ZV_I18N_STR, Zotero, Components, Services, ZV_THEME */
/* eslint-disable no-unused-vars */

/**
 * Zotero Vim Plus — main plugin object.
 *
 * Architecture:
 *   Zotero's PDF reader is a 3-level iframe stack:
 *     1. Zotero chrome window
 *     2. reader.html  (reader._iframeWindow)            — React app
 *     3. PDF.js iframe (reader._internalReader._primaryView._iframeWindow)
 *
 *   We inject a keydown listener (capture) into the inner PDF.js window.
 *   Existing reader tabs restored on startup may need a separate rescan pass,
 *   since they do not always re-fire the toolbar render hook we use below.
 *   For annotation creation we first try Zotero's renderTextSelectionPopup
 *   hook; if that fails we compute PDF-coordinate rects from the DOM
 *   selection and call new Zotero.Item() directly.
 */

var ZoteroVim = {

  // ── Constants ────────────────────────────────────────────────────────────

  // Legacy preference branch, kept intentionally for migration/compatibility
  // with the original zotero-vim add-on.
  PREF_PREFIX: 'extensions.zotero-vim@zotero-vim',

  ITEM_SEARCH_MODES: [
    ['titleCreatorYear', 'Title, Creator, Year', '标题、创建者、年份'],
    ['fields', 'All Fields & Tags', '所有字段和标签'],
    ['everything', 'Everything', '所有内容'],
  ],

  COLORS: {
    yellow: '#ffd400',
    red:    '#ff6666',
    green:  '#5fb236',
    blue:   '#2ea8e5',
    purple: '#a28ae5',
    magenta: '#e56eee',
    orange: '#f19837',
    gray:   '#aaaaaa',
  },

  DEFAULT_BINDINGS: {
    // Normal mode — navigation
    'normal:j':       'scrollDown',
    'normal:k':       'scrollUp',
    'normal:H':       'scrollLeft',
    'normal:L':       'scrollRight',
    'normal:h':       'prevPage',
    'normal:l':       'nextPage',
    'normal:gg':      'firstPage',
    'normal:G':       'lastPage',
    'normal:ctrl+d':  'halfPageDown',
    'normal:ctrl+u':  'halfPageUp',
    'normal:ctrl+f':  'fullPageDown',
    'normal:ctrl+b':  'fullPageUp',
    'normal:+':       'zoomIn',
    'normal:=':       'zoomIn',
    'normal:-':       'zoomOut',
    'normal: zp':     'zoomFitPage',
    'normal: zw':     'zoomFitWidth',
    'normal: z0':     'zoomReset',
    'normal: zg':     'readerPageGrid',
    'normal:gv':      'restoreReaderVisual',
    'normal: j':      'readerJumpPicker',
    'normal: ip':     'pinReaderPage',
    'normal: ir':     'pinReaderRegion',
    'normal: it':     'toggleReaderPin',
    'normal: ic':     'clearReaderPin',
    'normal: i+':     'zoomReaderPinIn',
    'normal: i-':     'zoomReaderPinOut',
    'normal: il':     'readerPinPicker',
    'normal: iR':     'renameReaderPin',
    'pin:/':          'readerPinPicker',
    'pin:r':          'renameReaderPin',
    'normal: if':     'focusReaderPin',
    'normal: in':     'nextReaderPin',
    'normal: ib':     'prevReaderPin',
    'normal: iC':     'clearAllReaderPins',
    'pin:h':          'scrollLeft',
    'pin:j':          'scrollDown',
    'pin:k':          'scrollUp',
    'pin:l':          'scrollRight',
    'pin:ctrl+d':     'halfPageDown',
    'pin:ctrl+u':     'halfPageUp',
    'pin:ctrl+f':     'fullPageDown',
    'pin:ctrl+b':     'fullPageUp',
    'pin:gg':         'pinTop',
    'pin:G':          'pinBottom',
    'pin:0':          'pinLeftEdge',
    'pin:$':          'pinRightEdge',
    'pin:+':          'zoomReaderPinIn',
    'pin:=':          'zoomReaderPinIn',
    'pin:-':          'zoomReaderPinOut',
    'pin:z0':         'zoomReset',
    'pin:zw':         'zoomFitWidth',
    'pin:zp':         'zoomFitPage',
    'pin:H':          'pinNarrow',
    'pin:L':          'pinWiden',
    'pin:K':          'pinShorten',
    'pin:J':          'pinGrow',
    'pin:f':          'pinMaximize',
    'pin:m':          'pinCorner',
    'pin:gt':         'nextReaderPin',
    'pin:gT':         'prevReaderPin',
    'pin:tab':        'nextReaderPin',
    'pin:shift+tab':  'prevReaderPin',
    'pin:x':          'clearReaderPin',
    'pin:X':          'clearAllReaderPins',
    'pin:enter':      'pinSource',
    'pin:q':          'toggleReaderPin',
    'pin:escape':     'exitMode',
    'pin:1':          'pinSlot1',
    'pin:2':          'pinSlot2',
    'pin:3':          'pinSlot3',
    'pin:4':          'pinSlot4',
    'pin:5':          'pinSlot5',
    'pin:6':          'pinSlot6',
    'pin:7':          'pinSlot7',
    'pin:8':          'pinSlot8',
    'pin:9':          'pinSlot9',
    'normal:ctrl+o':  'navigateBack',
    'normal:ctrl+i':  'navigateForward',
    'normal:/':       'openSearch',
    'normal:f':       'followReaderLink',
    'normal::':       'openCommandPalette',
    'normal:*':       'searchWordForward',
    'normal:#':       'searchWordBackward',
    'normal:n':       'findNext',
    'normal:N':       'findPrevious',
    'normal:.':       'repeatLastChange',
    'normal:[a':      'prevAnnotation',
    'normal:]a':      'nextAnnotation',
    'normal:[f':      'prevFigure',
    'normal:]f':      'nextFigure',
    'normal:[r':      'prevCitation',
    'normal:]r':      'nextCitation',
    'normal:[m':      'prevBookmark',
    'normal:]m':      'nextBookmark',
    'normal:[s':      'prevHeading',
    'normal:]s':      'nextHeading',
    'normal:[t':      'prevTable',
    'normal:]t':      'nextTable',
    'normal:enter':   'editAnnotation',
    'normal:return':  'editAnnotation',
    'normal:dd':      'deleteAnnotation',
    'normal:y':       'yankAnnotation',
    'normal:yy':      'yankAnnotationComment',
    'normal:zn':      'placeNote',
    'normal:zx':      'placeText',
    'normal:zX':      'composeText',
    'normal:zv':      'placeArea',
    'normal:ze':      'adjustAnnotation',
    'normal:zk':      'recolorBlack',
    'normal:zy':      'highlightYellow',
    'normal:zY':      'underlineYellow',
    'normal:zr':      'highlightRed',
    'normal:zR':      'underlineRed',
    'normal:zg':      'highlightGreen',
    'normal:zG':      'underlineGreen',
    'normal:zb':      'highlightBlue',
    'normal:zB':      'underlineBlue',
    'normal:zp':      'highlightPurple',
    'normal:zP':      'underlinePurple',
    'normal:zm':      'highlightMagenta',
    'normal:zM':      'underlineMagenta',
    'normal:zo':      'highlightOrange',
    'normal:zO':      'underlineOrange',
    'normal:zs':      'highlightGray',
    'normal:zS':      'underlineGray',
    'normal:zt':      'scrollTop',
    'normal:zz':      'scrollCenter',
    // Normal mode — filter sidebar by annotation colour
    'normal:Zy':      'filterYellow',
    'normal:Zr':      'filterRed',
    'normal:Zg':      'filterGreen',
    'normal:Zb':      'filterBlue',
    'normal:Zp':      'filterPurple',
    'normal:Za':      'filterClear',
    'normal:v':       'enterVisual',
    'normal:c':       'enterCursor',
    'normal:V':       'flashVisual',
    'normal:C':       'flashCursor',
    'normal:i':       'enterInsert',
    'normal:J':       'mainPrevTab',
    'normal:K':       'mainNextTab',
    'normal:ctrl+h':  'focusReaderSplitLeft',
    'normal:ctrl+j':  'focusReaderSplitDown',
    'normal:ctrl+k':  'focusReaderSplitUp',
    'normal:ctrl+l':  'focusReaderSplitRight',
    'normal:escape':  'clearSearch',
    // Normal mode — space-chord bindings (delegate to main window)
    'normal: p':    'openSettings',
    'normal: /':   'showShortcutHelp',
    'normal: e':   'toggleReaderSidebarOutline',
    'normal: -':   'toggleReaderSplitHorizontal',
    'normal: |':   'toggleReaderSplitVertical',
    'normal: s':   'toggleReaderSpread',
    'normal: S':   'toggleReaderSpreadParity',
    'normal: rr':  'toggleReadingMode',
    'normal: rt':  'openReaderThemePicker',
    'normal: rn':  'toggleReaderNotesSidebar',
    'normal: ff':  'mainFuzzyAll',
    'normal: fb':  'mainFuzzyCollection',
    'normal: fh':  'readerOutlinePick',
    'normal: fg':  'readerCaptionPick',
    'normal: fr':  'readerReferencePick',
    'normal: bj':  'mainTabPick',
    'normal: n':   'mainNotesLayout',
    'normal: yy':  'mainYankCitekey',
    'normal: o':   'mainOpenPDF',
    'normal: q':   'mainClosePDF',
    'normal: m':   'toggleMarksExplorer',

    // Visual mode — selection extension
    'visual: ir':     'pinReaderRegion',
    'visual:j':       'extendDown',
    'visual:k':       'extendUp',
    'visual:h':       'extendLeft',
    'visual:l':       'extendRight',
    'visual:)':       'extendSentenceForward',
    'visual:(':       'extendSentenceBackward',
    'visual:}':       'extendParagraphForward',
    'visual:{':       'extendParagraphBackward',
    'visual:w':       'extendWordForward',
    'visual:b':       'extendWordBackward',
    'visual:giw':     'visualInnerWord',
    'visual:gi"':     'visualInnerDoubleQuote',
    'visual:gi(':     'visualInnerParen',
    'visual:gi[':     'visualInnerBracket',
    'visual:gi{':     'visualInnerBrace',
    'visual:0':       'extendLineStart',
    'visual:$':       'extendLineEnd',
    // Visual mode — annotation
    'visual:zy':      'highlightYellow',
    'visual:zY':      'underlineYellow',
    'visual:zr':      'highlightRed',
    'visual:zR':      'underlineRed',
    'visual:zg':      'highlightGreen',
    'visual:zG':      'underlineGreen',
    'visual:zb':      'highlightBlue',
    'visual:zB':      'underlineBlue',
    'visual:zp':      'highlightPurple',
    'visual:zP':      'underlinePurple',
    'visual:zm':      'highlightMagenta',
    'visual:zM':      'underlineMagenta',
    'visual:zo':      'highlightOrange',
    'visual:zO':      'underlineOrange',
    'visual:zs':      'highlightGray',
    'visual:zS':      'underlineGray',
    'visual:zn':      'placeNote',
    'visual:zx':      'placeText',
    'visual:zX':      'composeText',
    'visual:zv':      'placeArea',
    'visual:za':      'addNote',
    'visual:i':       'addNote',
    'visual:y':       'copySelection',
    'visual:yy':      'yankParagraph',
    'visual:t':       'translateSelection',
    // Visual mode — search selection
    'visual:#':       'searchSelection',
    // Visual mode — swap anchor/focus
    'visual:o':       'swapVisualEnds',
    'visual:.':       'repeatLastChange',
    // Visual mode — exit
    'visual:V':       'flashVisual',
    'visual:/':       'flashVisual',
    'visual:v':       'exitMode',
    'visual:escape':  'exitMode',

    // Cursor mode — caret-style navigation without selection
    'cursor:j':       'cursorDown',
    'cursor:k':       'cursorUp',
    'cursor:h':       'cursorLeft',
    'cursor:l':       'cursorRight',
    'cursor:w':       'cursorWordForward',
    'cursor:W':       'cursorBigWordForward',
    'cursor:b':       'cursorWordBackward',
    'cursor:B':       'cursorBigWordBackward',
    'cursor:0':       'cursorLineStart',
    'cursor:$':       'cursorLineEnd',
    'cursor:f':       'cursorFindForward',
    'cursor:F':       'cursorFindBackward',
    'cursor:t':       'cursorTillForward',
    'cursor:T':       'cursorTillBackward',
    'cursor:*':       'searchWordForward',
    'cursor:#':       'searchWordBackward',
    'cursor:C':       'flashCursor',
    'cursor:/':       'flashCursor',
    'cursor:v':       'cursorToVisual',
    'cursor:escape':  'exitMode',

    // Insert / passthrough mode
    'insert:escape':  'exitMode',

    // Main window — <space> chords (LazyVim-inspired)
    // Space key produces ' ' from _keyString, so <space>ff → buffer ' ff' → key 'main: ff'
    'main: ff':   'mainFuzzyAll',         // <space>ff  — fuzzy picker, all items
    'main: fb':   'mainFuzzyCollection',  // <space>fb  — fuzzy picker, current collection
    'main:s': 'mainToggleWorkset',
    'main: ss': 'mainShowWorkset',
    'main: sc': 'mainClearWorkset',
    'main: bc': 'mainCreateReadingGroup',
    'main: ba': 'mainAppendReadingGroup',
    'main: bl': 'mainShowReadingGroups',
    'main: ta': 'mainAddWorksetTag',
    'main: tr': 'mainRemoveWorksetTag',
    'main: ca': 'mainAddWorksetToCollection',
    'main: bj':   'mainTabPick',          // <space>bj  — pick/open tab by hint
    'main: n':    'mainNotesLayout',      // <space>n   — notes layout (current item + all notes)
    'main: rn':   'toggleReaderNotesSidebar', // <space>rn — inherited by note Normal mode
    'main: e':    'mainFocusTree',        // <space>e   — focus collection tree
    'main: yy':   'mainYankCitekey',      // <space>yy  — copy citekey of selected item
    'main: o':    'mainOpenPDF',          // <space>o   — open selected item's PDF
    'main: q':    'mainClosePDF',         // <space>q   — close active PDF tab
    'main: p':    'openSettings',
    'main: /':    'showShortcutHelp',     // <space>/   — all plugin shortcuts
    'main: wh':   'mainFocusLeft',        // <space>wh  — focus collection tree
    'main: wl':   'mainFocusRight',       // <space>wl  — focus detail pane
    'main: ww':   'mainFocusItems',       // <space>ww  — focus items list
    // Main window — Zotero colored-tag shortcuts (issue #3).  t1..t9 toggle
    // the colored tag at position N for the selected items in the items pane;
    // t0 clears every colored tag from the selection.  These rely on the
    // count-digit parser skipping digits while a chord prefix (here `t`) is
    // pending — see the `!winState.keyBuffer` guard in _onMainKeyDown.
    'main:t0':    'mainColoredTagClear',
    'main:t1':    'mainColoredTag1',
    'main:t2':    'mainColoredTag2',
    'main:t3':    'mainColoredTag3',
    'main:t4':    'mainColoredTag4',
    'main:t5':    'mainColoredTag5',
    'main:t6':    'mainColoredTag6',
    'main:t7':    'mainColoredTag7',
    'main:t8':    'mainColoredTag8',
    'main:t9':    'mainColoredTag9',
    // Main window — panel-scoped navigation
    'main:/':     'mainSearch',
    'main:f':     'mainLibraryHints',
    'main::':     'openCommandPalette',
    'main:h':     'mainTreeCollapse',
    'main:l':     'mainTreeExpand',
    'main:j':     'mainNavDown',
    'main:k':     'mainNavUp',
    'main:za':    'mainTreeToggle',
    'main:zo':    'mainTreeOpenOnly',
    'main:zc':    'mainTreeCloseOnly',
    'main:R':     'mainTreeExpandAll',
    'main:M':     'mainTreeCollapseAll',
    'main:backspace': 'mainTreeParent',
    'main:gg':    'mainNavFirst',
    'main:G':     'mainNavLast',
    'main:J':     'mainPrevTab',
    'main:K':     'mainNextTab',
    'main:enter': 'mainActivate',
    'main:return':'mainActivate',         // Enter — open PDF of selected item
  },

  // ── State ─────────────────────────────────────────────────────────────────

  id: null,
  version: null,
  rootURI: null,

  _injectedReaders: new Set(),
  _readerState: new Map(),          // instanceID → state
  _readerStateByItemID: new Map(),  // itemID → state  (fallback lookup)
  _windows: new Set(),
  _readerListenersRegistered: false,
  _mainWindowState: new Map(),   // win → mainWinState

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  init({ id, version, rootURI }) {
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this._migrateShortcutHelpBinding?.();
    this._migrateReaderBindings();
    this._registerPrefsPane();
    this._registerReaderListeners();
    Zotero.debug('[ZoteroVim] Initialized v' + version + ' on Zotero ' + (Zotero.version || '?'));
  },

  async shutdown() {
    this._unregisterOwnReaderListeners();
    for (const [, state] of this._readerState) {
      try { state.cleanup(); } catch (_) {}
    }
    this._readerState.clear();
    this._pinGroups = new WeakMap();
    this._readerJumpLists = new WeakMap();
    this._readerStateByItemID.clear();
    this._injectedReaders.clear();
    for (const win of this._windows) { this._removeFromWindow(win); }
    this._windows.clear();
    await Promise.allSettled(this._commentWrites?.values() || []);
    this._commentDrafts?.clear();
    Zotero.debug('[ZoteroVim] Shut down');
  },

  // ── Window management ─────────────────────────────────────────────────────

  addToWindow(win) {
    if (!win || this._windows.has(win)) return;
    // Inject first, and only mark the window as managed once that succeeds.
    // Otherwise a transient early-startup failure would make the post-init
    // retry skip this window forever.
    try {
      this._injectIntoMainWindow(win);
      this._windows.add(win);
    } catch (e) {
      this._removeFromWindow(win);
      throw e;
    }
  },

  removeFromWindow(win) {
    this._removeFromWindow(win);
    this._windows.delete(win);
    this._readerJumpLists?.delete(win);
  },

  _removeFromWindow(win) {
    const s = this._mainWindowState.get(win);
    if (s) { try { s.cleanup(); } catch (_) {} this._mainWindowState.delete(win); }
  },

  _attachTheme(doc) {
    if (typeof ZV_THEME !== 'undefined') ZV_THEME.attach(doc);
  },

  // ── Preferences ──────────────────────────────────────────────────────────

  _registerPrefsPane() {
    if (this._prefsPaneRegistered) return;
    if (!Zotero.PreferencePanes) return;
    this._prefsPaneRegistered = true;
    Zotero.PreferencePanes.register({
      // A stable id is required: without one Zotero generates a random pane
      // id on every startup, so `lastSelectedPrefPane` points to a stale id
      // after a restart and the first settings open ends up in a degraded
      // window state (unselectable pane, dead controls until reopened).
      id:       'zotero-vim-plus-prefs',
      pluginID: this.id,
      src:      this.rootURI + 'content/preferences.xhtml',
      scripts:  [this.rootURI + 'content/keymapLabels.js',
        this.rootURI + 'content/i18n.js', this.rootURI + 'content/theme.js',
        this.rootURI + 'content/prefs.js'],
      label:    'Zotero Vim Plus',
      image:    this.rootURI + 'icons/icon-64x64.png',
    });
  },

  getPref(key, defaultValue) {
    try {
      const fullKey = this.PREF_PREFIX + '.' + key;
      const ps = Services.prefs;
      const t = ps.getPrefType(fullKey);
      if (t === 0) return defaultValue;
      if (t === 128) return ps.getBoolPref(fullKey);
      if (t === 64)  return ps.getIntPref(fullKey);
      return ps.getStringPref(fullKey);
    } catch (_) { return defaultValue; }
  },

  setPref(key, value) {
    const fullKey = this.PREF_PREFIX + '.' + key;
    const ps = Services.prefs;
    if (typeof value === 'boolean')     ps.setBoolPref(fullKey, value);
    else if (typeof value === 'number') ps.setIntPref(fullKey, value);
    else                                ps.setStringPref(fullKey, String(value));
  },

  /** Use the plugin language when set, even if Zotero uses a different language. */
  _isZhLocale() {
    if (typeof ZV_I18N_RESOLVE === 'function') return this._uiLanguage() === 'zh-CN';
    const language = this.getPref('language', '');
    if (language === 'en' || language === 'zh-CN') return language === 'zh-CN';
    return /^zh/i.test(Zotero.locale || '');
  },

  _uiLanguage() {
    if (typeof ZV_I18N_RESOLVE !== 'function') return this._isZhLocale() ? 'zh-CN' : 'en';
    return ZV_I18N_RESOLVE(this.getPref('language', ''))
      || ZV_I18N_RESOLVE(Zotero.locale) || 'en';
  },

  _uiText(key, fallback) {
    if (typeof ZV_I18N_STR !== 'function') return fallback;
    const text = ZV_I18N_STR(key, this._uiLanguage());
    return text === key ? fallback : text;
  },

  /** Apply navigation preferences before explicit bindings and unbindings. */
  _defaultBindings() {
    const bindings = { ...this.DEFAULT_BINDINGS };
    if (this.getPref('navigation.defaultMethod', 'hints') === 'flash') {
      for (const key of ['v', 'c']) {
        const lower = 'normal:' + key;
        const upper = 'normal:' + key.toUpperCase();
        [bindings[lower], bindings[upper]] = [bindings[upper], bindings[lower]];
      }
    }
    if (!this.getPref('navigation.slashFlash', true)) {
      delete bindings['visual:/'];
      delete bindings['cursor:/'];
    }
    return bindings;
  },

  getBindings() {
    const bindings = this._defaultBindings();
    try {
      const saved = JSON.parse(this.getPref('bindings', '') || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        // Keep an existing custom Space r action immediately executable.
        if (typeof saved['normal: r'] === 'string' && saved['normal: r']) {
          delete bindings['normal: rr'];
          delete bindings['normal: rt'];
          delete bindings['normal: rn'];
        }
        if (typeof saved['main: r'] === 'string' && saved['main: r']) {
          delete bindings['main: rn'];
        }
        // Do not turn an existing custom key into a prefix, or shadow a longer chord.
        for (const added of ['normal:gv', 'normal: j', 'normal: ip', 'normal: ir', 'normal: it',
          'normal: il', 'normal: iR', 'normal: if', 'normal: in', 'normal: ib', 'normal: iC',
          'normal: ic', 'normal: i+', 'normal: i-', 'visual: ir', 'pin:/', 'pin:r']) {
          if (Object.keys(saved).some(key => typeof saved[key] === 'string' && saved[key]
              && (added.startsWith(key) || key.startsWith(added)))) delete bindings[added];
        }
        for (const [key, action] of Object.entries(saved)) {
          // A null override is an explicit unbinding, not a missing default.
          // Legacy flat binding maps continue to work as string overrides.
          if (action === null) delete bindings[key];
          else if (typeof action === 'string' && action) bindings[key] = action;
        }
      }
    } catch (_) {}
    return bindings;
  },

  /** Drop stored overrides that exactly match defaults replaced in newer releases. */
  _migrateReaderBindings() {
    const navigation = {
      'normal:v': 'enterVisual', 'normal:V': 'flashVisual',
      'normal:c': 'enterCursor', 'normal:C': 'flashCursor',
    };
    const migrations = [
      { 'normal:[': 'prevAnnotation', 'normal:]': 'nextAnnotation' },
      { 'normal:zy': 'recolorYellow', 'normal:zr': 'recolorRed',
        'normal:zg': 'recolorGreen', 'normal:zb': 'recolorBlue', 'normal:zp': 'recolorPurple' },
      navigation,
    ];
    const revision = this.getPref('readerBindings.revision', 0);
    if (revision >= migrations.length) return;
    try {
      const saved = JSON.parse(this.getPref('bindings', '') || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        let changed = false;
        for (const defaults of migrations.slice(revision)) {
          // Old panes saved every key, including unchanged defaults. The override
          // editor never writes unchanged non-navigation keys. Use that distinction
          // to avoid removing deliberate remaps made under the Flash preset.
          if (defaults === navigation && !Object.keys(saved).some(key =>
            !(key in navigation) && key !== 'visual:/' && key !== 'cursor:/'
              && saved[key] === this.DEFAULT_BINDINGS[key])) continue;
          for (const [key, action] of Object.entries(defaults)) {
            if (saved[key] !== action) continue;
            delete saved[key];
            changed = true;
          }
        }
        if (changed) this.setPref('bindings', Object.keys(saved).length ? JSON.stringify(saved) : '');
      }
      this.setPref('readerBindings.revision', migrations.length);
    } catch (e) {
      Zotero.debug('[ZoteroVim] reader binding migration: ' + e);
    }
  },

  getScrollStep() { return this.getPref('scrollStep', 60); },

  // 'step' | 'follow' | 'trapezoid'. Defaults to 'follow'; migrates the
  // legacy smoothScroll bool (when explicitly set: true → trapezoid,
  // false → step).
  getScrollMode() {
    const mode = this.getPref('scroll.mode', '');
    if (mode === 'step' || mode === 'follow' || mode === 'trapezoid') return mode;
    let legacySet = false;
    try {
      legacySet = Services.prefs.getPrefType(this.PREF_PREFIX + '.smoothScroll') !== 0;
    } catch (_) {}
    if (legacySet) return this.getPref('smoothScroll', true) ? 'trapezoid' : 'step';
    return 'follow';
  },

  isSmoothScrollEnabled() { return this.getScrollMode() !== 'step'; },

  getSmoothScrollConfig() {
    const initialSpeed = this.getPref('smoothScroll.initialSpeed', 2000);
    const maxSpeed = Math.max(initialSpeed, this.getPref('smoothScroll.maxSpeed', 2000));
    return {
      mode: this.getScrollMode(),
      initialSpeed,
      maxSpeed,
      acceleration: this.getPref('smoothScroll.acceleration', 2600),
      deceleration: this.getPref('smoothScroll.deceleration', 4200),
      stopOnRelease: this.getPref('smoothScroll.stopOnRelease', false),
      followSpeed: this.getPref('smoothScroll.followSpeed', 2000),
    };
  },

  getDefaultHighlightColor() {
    const name = this.getPref('defaultHighlightColor', 'yellow');
    return this.COLORS[name] || this.COLORS.yellow;
  },

  getReaderProgressMode() {
    const mode = this.getPref('reader.progress', 'transient');
    return ['off', 'transient', 'always'].includes(mode) ? mode : 'transient';
  },

  /** Prefixes with hints allow time to read the available chords. */
  getSpacekeysTimeout() {
    const value = Number(this.getPref('spacekeys.timeout', 10000));
    return Number.isFinite(value) ? Math.max(1000, Math.min(30000, value)) : 10000;
  },

  isNoteEditorVimEnabled() {
    return this.getPref('noteEditor.enabled', true);
  },

  isNoteLineNumbersEnabled() {
    return this.isNoteEditorVimEnabled() && this.getPref('noteEditor.lineNumbers', true);
  },

  isModeEnabled(mode) {
    if (mode === 'normal') return true;
    return this.getPref('mode.' + mode + '.enabled', true);
  },

  // ── Picker search ─────────────────────────────────────────────────────────

  _normalizePickerSearchText(value) {
    return String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  },

  _pickerSearchField(value) {
    const text = this._normalizePickerSearchText(value);
    return { text, words: text.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean) };
  },

  /** Rank by the weakest term first so a scattered match cannot outrank complete words. */
  _rankPickerMatch(fields, query, terms) {
    const weight = terms.length * 4 + 1;
    if (fields.some(field => field.text === query)) return 5 * weight;
    let weakest = 4;
    let total = 0;
    for (const term of terms) {
      let best = 0;
      for (const { text, words } of fields) {
        if (text === term || words.includes(term)) { best = 4; break; }
        if (words.some(word => word.startsWith(term))) best = Math.max(best, 3);
        else if (text.includes(term)) best = Math.max(best, 2);
        else if (!best) {
          let offset = 0;
          for (const char of term) {
            const index = text.indexOf(char, offset);
            if (index < 0) { offset = 0; break; }
            offset = index + char.length;
          }
          if (offset) best = 1;
        }
      }
      if (!best) return 0;
      weakest = Math.min(weakest, best);
      total += best;
    }
    return weakest * weight + total;
  },

  // ── Reader event listeners ────────────────────────────────────────────────

  /** Remove only this plugin's reader callbacks, including partial registration. */
  _unregisterOwnReaderListeners() {
    if (!this.id) return;
    try {
      // registerEventListener returns void; unregisterEventListener takes
      // (type, handler), not an ID. Use Zotero's plugin-scoped cleanup instead.
      Zotero.Reader._unregisterEventListenerByPluginID(this.id);
    } catch (e) {
      Zotero.debug('[ZoteroVim] reader listener cleanup failed: ' + e);
    }
    this._readerListenersRegistered = false;
  },

  _registerReaderListeners() {
    if (this._readerListenersRegistered) return;
    try {
      Zotero.Reader.registerEventListener(
        'renderToolbar',
        (event) => this._onRenderToolbar(event),
        this.id
      );
      Zotero.Reader.registerEventListener(
        'renderTextSelectionPopup',
        (event) => this._onTextSelectionPopup(event),
        this.id
      );
      // Flag only after successful registration, so a pre-init failure (e.g.
      // Zotero.Reader not ready yet) can be retried by the post-init init().
      this._readerListenersRegistered = true;
      Zotero.debug('[ZoteroVim] reader listeners registered');
      try { zvLogFile('reader listeners registered'); } catch (_) {}
    } catch (e) {
      // If the first registration succeeded and the second threw, unregister
      // the first one before retrying. Without this a retry leaves a duplicate
      // renderToolbar callback behind.
      this._unregisterOwnReaderListeners();
      Zotero.debug('[ZoteroVim] _registerReaderListeners failed: ' + e);
    }
  },

  _ensureReaderInjected(reader) {
    const id = reader?._instanceID;
    if (!id || reader._isUninitialized) return false;
    if (this._injectedReaders.has(id) || this._readerState.has(id)) return false;
    this._injectedReaders.add(id);
    this._waitAndInject(reader);
    return true;
  },

  _onRenderToolbar(event) {
    const { reader } = event;
    try {
      zvLogFile('renderToolbar reader ' + (reader?._instanceID || '?'));
    } catch (_) {}
    this._ensureReaderInjected(reader);
  },

  /**
   * Periodically ensure every open reader is injected.  Enumerates readers
   * from Zotero.Reader._readers (an array of ReaderTab/ReaderWindow in
   * Zotero 9; a Map in some 7/8 builds), falling back to tab enumeration.
   * Restored readers never fire renderToolbar after the plugin's listeners
   * are registered, so without this sweep they stay dead (no key handling,
   * no persisted marks) until the user switches items.
   */
  _rescanSelectedReader(win) {
    try {
      const readers = [];
      const all = Zotero.Reader._readers;
      if (Array.isArray(all)) {
        for (const r of all) readers.push(r);
      } else if (all && typeof all.values === 'function') {
        for (const r of all.values()) readers.push(r);
      }
      // Tab-based fallback (Zotero 7/8 style; Zotero 9's Zotero_Tabs has no
      // public .tabs property — only _tabs).
      if (readers.length === 0) {
        const tabs = win?.Zotero_Tabs?._tabs || win?.Zotero_Tabs?.tabs;
        if (Array.isArray(tabs)) {
          for (const tab of tabs) {
            if (!tab?.id) continue;
            try {
              const reader = Zotero.Reader.getByTabID?.(tab.id);
              if (reader) readers.push(reader);
            } catch (_) {}
          }
        }
      }
      let injected = 0;
      for (const reader of readers) {
        if (this._ensureReaderInjected(reader)) injected++;
      }
      if (readers.length > 0) {
        // Both logs share the 5 s throttle — the unthrottled zvLogFile call
        // used to write ~1 line per second and bloated zv-startup.log.
        const msg = 'readers=' + readers.length + ' newlyInjected=' + injected;
        this._logRescan(msg);
        const now = Date.now();
        if (!this._lastRescanFileTS || now - this._lastRescanFileTS >= 5000) {
          this._lastRescanFileTS = now;
          try { zvLogFile('rescan ' + msg); } catch (_) {}
        }
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _rescanSelectedReader error: ' + e);
    }
  },

  /** Rate-limited scan logging (at most one line per 5 s). */
  _logRescan(msg) {
    const now = Date.now();
    if (this._lastScanLogTS && now - this._lastScanLogTS < 5000) return;
    this._lastScanLogTS = now;
    Zotero.debug('[ZoteroVim] rescan: ' + msg);
  },

  /** Only the originating reader can reuse Zotero's selection geometry. */
  _onTextSelectionPopup(event) {
    const params = event?.params;
    if (!params?.annotation || !params?.onAddAnnotation) return;
    const reader = event.reader;
    let state;
    if (reader?._instanceID) {
      state = this._readerState.get(reader._instanceID);
    } else if (reader?.itemID) {
      const matches = [...this._readerState.values()].filter(s => s.reader.itemID === reader.itemID);
      if (matches.length === 1) state = matches[0];
    } else if (this._readerState.size === 1) {
      state = this._readerState.values().next().value;
    }
    if (!state || state._disposed || state._readerFlash || state._orderedVisual) return;
    state.selectionParams = params;

    if (this.isModeEnabled('visual') && state.mode === 'normal') {
      this._setMode(state, 'visual');
    }
  },

  // ── Reader injection ──────────────────────────────────────────────────────

  _waitAndInject(reader, attempts = 0) {
    const id = reader?._instanceID;
    if (attempts > 300 || reader._isUninitialized || !this._injectedReaders.has(id)) {
      this._injectedReaders.delete(id);
      return;
    }
    let pdfWin;
    try { pdfWin = reader._internalReader?._primaryView?._iframeWindow; } catch (_) {}
    if (!pdfWin) {
      try { pdfWin = this._readerActiveWindows(reader)[0] || null; } catch (_) {}
    }
    if (!pdfWin) {
      setTimeout(() => this._waitAndInject(reader, attempts + 1), 100);
      return;
    }
    this._injectIntoReader(reader, pdfWin);
  },

  _injectIntoReader(reader, pdfWin) {
    const instanceID = reader._instanceID;
    Zotero.debug('[ZoteroVim] Injecting into reader ' + instanceID);
    try { zvLogFile('inject reader ' + instanceID + ' itemID=' + (reader.itemID || '?')); } catch (_) {}
    let activePdfWin = pdfWin;
    try { activePdfWin = this._readerSplitView(reader, true)?._iframeWindow || pdfWin; } catch (_) {}

    const state = {
      mode: 'normal',
      keyBuffer: '',
      countBuffer: '',      // digit prefix typed before a command (e.g. "10" in "10G")
      keyTimeout: null,
      selectionParams: null,
      annotationRangeEdit: null,
      indicatorEl: null,
      hintMode: false,
      hintStage: null,      // 'coarse' (sentence starts) → 'fine' (word starts)
      hintBuffer: '',       // typed uppercase label prefix
      hintBadges: [],
      hintStarts: [],       // coarse-stage sentence starts (for fine range + Esc back)
      hintSelected: null,
      hintTargetMode: null,
      _hintRepositionRAF: null,
      visualCursor: null,   // { textNode, offset } — restored if selection lost
      visualPreferredX: null,
      cursorPreferredX: null,
      cursorLastKey: '',
      cursorLastKeyTS: 0,
      cursorFindPending: null,
      lastReaderChange: null,
      _progressVisible: false,
      _progressTimer: null,
      _progressPreference: null,
      _statusActive: false,
      filterColor: null,    // active colour filter hex string, or null for all
      marks: {},            // vim-style marks: char → { pageIndex, ratio, key, ts }
      marksExplorerOpen: false,
      marksExplorerSelected: 0,
      _marksExplorerOverlay: null,
      _marksExplorerList: null,
      _marksExplorerStatus: null,
      _translationPopup: null,
      smoothHold: {
        active: false,
        releasing: false,
        key: null,
        axis: null,
        direction: 0,
        speed: 0,
        rafId: null,
        lastTS: 0,
        carry: 0,
        config: null,
        container: null,
      },
      sidebarNavActive: false,
      sidebarOutlineIndex: -1,
      outlineExplorerOpen: false,
      outlineExplorerLoading: false,
      _outlineExplorerLoad: null,
      outlineExplorerTree: null,
      outlineExplorerVisible: [],
      outlineExplorerSelected: 0,
      outlineExplorerHintBuffer: '',
      _outlineExplorerHintTimer: null,
      outlineExplorerCmdBuffer: '',
      _outlineExplorerCmdTimer: null,
      _outlineExplorerOverlay: null,
      _outlineExplorerFocused: false,
      _outlineExplorerPdfWin: null,
      _outlineExplorerHeader: null,
      _outlineExplorerCleanup: null,
      _outlineExplorerList: null,
      _outlineExplorerStatus: null,
      _outlinePicker: null,
      _focusCue: null,
      _readerSplitFocus: null,
      activePdfWin: activePdfWin,
      _pdfViewHandlers: new Map(),
      _pdfViewSyncTimer: null,
      _readerHistoryPending: null,
      _readerPageLayouts: new WeakMap(),
      reader: reader,       // reference for direct annotation creation
      pdfWin: pdfWin,       // stored for _setMode → _clearVisualHints
      cleanup: () => {},
      executeAction: null,  // set below
    };
    this._readerState.set(instanceID, state);
    state.executeAction = (action, count) => {
      const currentReader = state.reader;
      const activePdfWin = state.activePdfWin || this._activeReaderPdfWin(currentReader, pdfWin) || pdfWin;
      this._executeAction(action, currentReader, state, activePdfWin, count);
    };
    if (reader.itemID) {
      this._readerStateByItemID.set(reader.itemID, state);
    }
    this._loadPersistedMarks(state, reader);

    const outerDoc = reader._iframeWindow?.document;
    this._attachTheme(reader._window?.document || reader._iframe?.ownerDocument);
    if (outerDoc) {
      this._attachTheme(outerDoc);
      state.indicatorEl = this._createStatusIndicator(outerDoc, 'zotero-vim-mode-indicator', 9999);
    }

    // Force text-layer spans to be selectable and show selection highlight.
    this._injectSelectionCSS(pdfWin);

    // ── Outer reader.html: hand over to Zotero's native comment editors ──
    // When the user focuses a native editable in reader.html (the annotation
    // popup's comment editor or the sidebar comment field) while the plugin's
    // own overlay is open, save and close the overlay and leave the native
    // editor in control — no focus fight with the insert watchdog.  The
    // overlay lives in the PDF iframe document and focusin does not cross
    // documents, so this listener can only fire for native reader.html
    // editables.  Escape inside native editors is left entirely to Zotero.
    const outerFocusinHandover = (e) => {
      if (state.mode !== 'insert' || !state._commentOverlayInput) return;
      const t = e.target;
      if (!t) return;
      if (t.tagName !== 'TEXTAREA' && t.tagName !== 'INPUT' && !t.isContentEditable) return;
      this._handOverAnnotationInsert(state, reader);
    };
    const outerKeyHandler = (e) => {
      if (this._nativeEditableFocused(reader)) return;
      const keyStr = this._keyString(e);
      if (!keyStr) return;
      // Forward every key that lands on the reader's outer document.  After a
      // Zotero restart the restored reader may have focus here (not in the PDF
      // iframe), so a whitelist would drop hjkl etc.  Unbound keys pass
      // through untouched (no preventDefault in _onKeyDown).
      const activePdfWin = this._activeReaderPdfWin(reader, pdfWin) || pdfWin;
      this._onKeyDown(e, reader, state, activePdfWin);
    };

    // Note: Zotero's reader React app forwards PDF.js iframe keydown events to
    // its KeyboardManager (which starts Read Aloud on 'l'/'r' etc.) via a
    // direct call, `view._onKeyDown(event)` (see reader's pdf-view.js).  That
    // forwarding cannot be stopped by DOM propagation control at this level —
    // and native keydown from the PDF.js iframe never reaches reader.html
    // anyway.  We intercept the forwarding callback instead via
    // _patchReaderKeyForwarding() so that keys consumed by vim are not also
    // handled by Zotero (Read Aloud, hand/pointer tools, find, etc.).

    const detachFindShortcuts = this._attachReaderFindShortcuts(state, pdfWin);

    if (outerDoc) {
      outerDoc.addEventListener('focusin', outerFocusinHandover, true);
      outerDoc.addEventListener('keydown', outerKeyHandler, true);
    }

    const itemID = reader.itemID;
    const outerWin = reader._iframeWindow;
    const onHide = event => {
      if (event.target === outerDoc && !event.persisted) state.cleanup();
    };
    state.cleanup = () => {
      if (state._disposed) return;
      state._disposed = true;
      clearInterval(state._pdfViewSyncTimer);
      clearTimeout(state.keyTimeout);
      clearTimeout(state.insertWatchdog);
      clearTimeout(state._progressTimer);
      clearTimeout(state._statusTimer);
      state._insertSessionID = (state._insertSessionID || 0) + 1;
      state.annotationRangeEdit = null;
      this._saveAndCloseAnnotationCommentOverlay(state);
      this._injectedReaders.delete(instanceID);
      this._readerState.delete(instanceID);
      if (this._readerStateByItemID.get(itemID) === state) {
        this._readerStateByItemID.delete(itemID);
        for (const other of this._readerState.values()) {
          if (other.reader.itemID === itemID) {
            this._readerStateByItemID.set(itemID, other);
            break;
          }
        }
      }
      // A single dead wrapper must not prevent the remaining listeners being retired.
      for (const close of [
        () => outerWin?.removeEventListener('pagehide', onHide),
        () => outerDoc?.removeEventListener('focusin', outerFocusinHandover, true),
        () => outerDoc?.removeEventListener('keydown', outerKeyHandler, true),
        () => detachFindShortcuts?.(),
        () => this._stopSmoothHoldScroll(state, state.activePdfWin || pdfWin),
        () => this._restoreReaderKeyForwarding(state),
        () => this._restoreAnnotationDeletionFlag(state, reader),
        () => this._clearReaderPdfViewListeners(state),
        () => this._clearReflowJumpCue?.(state),
        () => this._clearReaderThemePicker(state),
        () => this._closeShortcutHelp?.(state, false),
        () => this._clearReaderPin?.(state),
        () => this._closePlacement?.(state),
        () => this._closeReaderFlash?.(state, false),
        () => this._closeReaderLinkHints?.(state),
        () => this._clearOrderedReaderVisual?.(state),
        () => this._cancelSpacekeys(state),
        () => this._clearReaderFocusCue?.(state),
        () => this._clearReaderSplitGutters?.(state),
        () => this._closeReaderOutlinePicker(state, false),
        () => this._closeReaderOutlineExplorer(state),
        () => this._closeTranslationPopup(state, false),
        () => state.indicatorEl?.remove(),
        () => pdfWin.document.querySelectorAll('[data-zv-cursor]').forEach(el => el.remove()),
      ]) {
        try { close(); } catch (_) {}
      }
    };
    outerWin?.addEventListener('pagehide', onHide);
    const sync = () => {
      if (state._disposed) return;
      try {
        if (reader._isUninitialized || this._isDeadObject?.(outerWin) || outerWin?.closed
            || (outerDoc && outerWin.document !== outerDoc)) return state.cleanup();
        this._syncReaderPdfViewListeners(reader, state);
      } catch (e) {
        Zotero.debug('[ZoteroVim] reader sync: ' + e);
      }
    };
    state._pdfViewSyncTimer = setInterval(sync, 250);
    sync();
  },

  /**
   * Resolve the active view for one reader split. Zotero 10 Reading Mode
   * creates an SDT overlay above the hidden base PDF view; _getActiveView()
   * reports the overlay, while older Zotero versions only have the base view.
   */
  _readerReadingModeEnabled(reader, primary) {
    if (this._isDeadObject?.(reader?._internalReader)) return false;
    return !!reader?._internalReader?._state?.[
      primary ? 'primaryReadingModeEnabled' : 'secondaryReadingModeEnabled'];
  },

  _readerSplitView(reader, primary) {
    const ir = reader?._internalReader;
    if (!ir || this._isDeadObject?.(ir)) return null;
    const sdt = primary ? ir._primarySDTView : ir._secondarySDTView;
    if (sdt) return this._isDeadObject?.(sdt) ? null : sdt;
    // Do not fall back to the hidden PDF view while Reading Mode is enabled
    // but its overlay has not finished initializing (or is being torn down).
    if (this._readerReadingModeEnabled(reader, primary)) return null;
    try {
      if (typeof ir._getActiveView === 'function') {
        const view = ir._getActiveView(primary);
        if (view && !this._isDeadObject?.(view)) return view;
      }
    } catch (_) {}
    const base = primary ? ir._primaryView : ir._secondaryView;
    return this._isDeadObject?.(base) ? null : base;
  },

  _liveReaderView(view) {
    try {
      if (!view || this._isDeadObject?.(view) || view._destroyed) return false;
      const win = view._iframeWindow;
      return !!win && !this._isDeadObject?.(win) && !win.closed;
    } catch (_) { return false; }
  },

  /** Active view objects and iframe windows for both reader splits. */
  _readerActiveViews(reader) {
    const entries = [];
    for (const primary of [true, false]) {
      const view = this._readerSplitView(reader, primary);
      if (this._liveReaderView(view)) entries.push({ primary, view, win: view._iframeWindow });
    }
    return entries;
  },

  _readerActiveWindows(reader) {
    return this._readerActiveViews(reader).map(entry => entry.win);
  },

  /** All instantiated reader views, including hidden base and SDT overlays. */
  _readerAllViews(reader) {
    const ir = reader?._internalReader;
    if (!ir || this._isDeadObject?.(ir)) return [];
    const views = [];
    const seen = new Set();
    const add = view => {
      if (!view || this._isDeadObject?.(view) || view._destroyed) return;
      const key = view._iframeWindow || view;
      if (this._isDeadObject?.(key) || key.closed) return;
      if (seen.has(key)) return;
      seen.add(key);
      views.push(view);
    };
    for (const primary of [true, false]) {
      add(this._readerSplitView(reader, primary));
      add(primary ? ir._primaryView : ir._secondaryView);
      add(primary ? ir._primarySDTView : ir._secondarySDTView);
    }
    return views;
  },

  /** Split owning a view window, preferring the active view (SDT overlay). */
  _readerSplitForWindow(reader, win) {
    const ir = reader?._internalReader;
    if (!win || this._isDeadObject?.(win) || this._isDeadObject?.(ir)) return null;
    for (const primary of [true, false]) {
      const active = this._readerSplitView(reader, primary);
      const base = primary ? ir?._primaryView : ir?._secondaryView;
      if (active?._iframeWindow === win) return { primary, view: active };
      if (this._liveReaderView(base) && base._iframeWindow === win
          && !this._readerReadingModeEnabled(reader, primary)) {
        return { primary, view: active || base };
      }
    }
    return null;
  },

  _isReaderSdtWindow(reader, win) {
    const ir = reader?._internalReader;
    if (!ir || !win || this._isDeadObject?.(ir)) return false;
    return [ir._primarySDTView, ir._secondarySDTView].some(view =>
      this._liveReaderView(view) && view._iframeWindow === win);
  },

  _activeReaderPdfWin(reader, fallback = null) {
    const focusedWin = Services.focus?.focusedWindow;
    const primaryMode = this._readerReadingModeEnabled(reader, true);
    const secondaryMode = this._readerReadingModeEnabled(reader, false);
    if (this._isDeadObject?.(fallback) || fallback?.closed) fallback = null;
    const primary = this._readerSplitView(reader, true);
    const secondary = this._readerSplitView(reader, false);
    const primaryWin = this._liveReaderView(primary) ? primary._iframeWindow
      : (!primaryMode ? fallback : null);
    const secondaryWin = this._liveReaderView(secondary) ? secondary._iframeWindow : null;
    if (secondaryWin && focusedWin === secondaryWin) return secondaryWin;
    if (primaryWin && focusedWin === primaryWin) return primaryWin;
    return primaryWin || secondaryWin || (!primaryMode && !secondaryMode ? fallback : null);
  },

  /**
   * Whether a native editable or find control in reader.html owns focus.
   * Let the outer document handle keys for these controls in place.
   */
  _nativeEditableFocused(reader) {
    try {
      const active = reader?._iframeWindow?.document?.activeElement;
      if (!active) return false;
      return this._isEditableElement(active) || !!active.closest?.('.find-popup');
    } catch (_) {}
    return false;
  },

  /**
   * Route a main-window keydown into the selected reader.  After a Zotero
   * restart, restored reader tabs keep focus on the main window's <browser>
   * element — the PDF iframe never receives focus, so its own keydown
   * handler is never invoked and only J/K (special-cased in the main window
   * handler) work.  This forwards every other key (hjkl, `x, <space>…)
   * to the reader's _onKeyDown and then focuses the PDF iframe, so the
   * first keypress acts as the "click" and every later key flows straight
   * into the iframe.  Unbound keys pass through untouched (no preventDefault).
   */
  _forwardReaderKey(e, win) {
    try {
      const tabID = win?.Zotero_Tabs?.selectedID;
      if (!tabID) {
        Zotero.debug('[ZoteroVim] _forwardReaderKey: no selected tab');
        return;
      }
      const reader = Zotero.Reader.getByTabID?.(tabID);
      if (!reader) {
        Zotero.debug('[ZoteroVim] _forwardReaderKey: no reader for tab ' + tabID);
        return;
      }
      this._ensureReaderInjected(reader);
      const state = this._readerState.get(reader._instanceID);
      if (!state) {
        Zotero.debug('[ZoteroVim] _forwardReaderKey: no state for ' + reader._instanceID);
        return;
      }
      const help = this._shortcutHelpForWindow?.(win);
      if (help) { this._onShortcutHelpKeyDown(e, help); return; }
      // A Zotero-native editor has focus — leave the keystroke alone; do not
      // steal focus to the PDF iframe.
      if (this._nativeEditableFocused(reader)) return;
      const pdfWin = state.activePdfWin || this._activeReaderPdfWin(reader) || state.pdfWin;
      if (!pdfWin) {
        Zotero.debug('[ZoteroVim] _forwardReaderKey: no pdfWin for ' + reader._instanceID);
        return;
      }
      // A chrome-level forwarded key must not move focus out of our tree or
      // search input before the reader decides which UI owns the command.
      const outlineFocused = state.outlineExplorerOpen
        && this._readerOutlineExplorerFocused(state, pdfWin);
      if (!state._outlinePicker && !outlineFocused) {
        try { pdfWin.focus(); } catch (_) {}
      }
      this._onKeyDown(e, reader, state, pdfWin);
    } catch (err) {
      Zotero.debug('[ZoteroVim] _forwardReaderKey error: ' + err);
    }
  },

  _syncReaderPdfViewListeners(reader, state) {
    if (!state?._pdfViewHandlers) return;
    this._syncShortcutHelp?.(state);
    this._syncReaderThemePicker(state);
    this._syncSpacekeysContext(state);
    const picker = state._outlinePicker;
    this._syncReaderPin?.(state);
    if ((picker?.grid || picker?.trail) && !this._readerPageGridCurrent(picker)) {
      this._closeReaderOutlinePicker(state, false);
    }
    if (state.annotationRangeEdit && !this._annotationRangeCurrent(state, state.annotationRangeEdit)) {
      this._setMode(state, 'normal');
    }
    if (state._placement && !this._placementCurrent(state._placement)) this._closePlacement(state);
    if (state._readerFlash && !this._readerFlashCurrent(state)) {
      this._closeReaderFlash(state, false);
    }
    if (state._readerLinkHints && !this._readerLinkHintsCurrent(state, state._readerLinkHints)) {
      this._closeReaderLinkHints(state);
    }

    let wantedWins = this._readerActiveWindows(reader);
    const readingModeTransition = this._readerReadingModeEnabled(reader, true)
      || this._readerReadingModeEnabled(reader, false);
    if (!wantedWins.length && !readingModeTransition && !this._isDeadObject?.(reader?._internalReader)) {
      const ir = reader?._internalReader;
      wantedWins = [ir?._primaryView, ir?._secondaryView]
        .filter(view => this._liveReaderView(view)).map(view => view._iframeWindow);
    }

    const activeSplit = this._readerSplitForWindow(reader, state.activePdfWin);
    if (activeSplit) state._activePanePrimary = activeSplit.primary;
    if (!state.activePdfWin || !wantedWins.includes(state.activePdfWin)) {
      const preferred = activeSplit || this._readerActiveViews(reader)
        .find(entry => entry.primary === state._activePanePrimary);
      const replacement = preferred?.view?._iframeWindow;
      state.activePdfWin = replacement && wantedWins.includes(replacement)
        ? replacement : (wantedWins[0] || null);
    }

    for (const [viewWin, handlers] of state._pdfViewHandlers.entries()) {
      if (wantedWins.includes(viewWin) && handlers.doc === viewWin.document) continue;
      if (state._commentSession?.pdfWin === viewWin) {
        this._saveAndCloseAnnotationCommentOverlay(state);
        this._restoreAnnotationDeletionFlag(state, reader);
        this._setMode(state, 'normal');
      }
      if (state._orderedVisual?.pdfWin === viewWin && state.mode === 'visual') {
        this._setMode(state, 'normal');
      }
      state.selectionParams = null;
      this._clearOrderedReaderVisual?.(state, viewWin);
      try { this._clearReaderJumpCue?.(state, viewWin); } catch (_) {}
      this._clearReflowJumpCue?.(state, viewWin);
      if (state._reflowCaptionsCache?.pdfWin === viewWin) delete state._reflowCaptionsCache;
      if (state._reflowCaptionJump?.pdfWin === viewWin) delete state._reflowCaptionJump;
      if (state._reflowHeadingJump?.pdfWin === viewWin) delete state._reflowHeadingJump;
      if (state._translationPopup?.pdfWin === viewWin) {
        this._closeTranslationPopup(state, false);
      }
      if (state._outlinePicker?.pdfWin === viewWin) {
        this._closeReaderOutlinePicker(state, false);
      }
      if (state._outlineExplorerPdfWin === viewWin) {
        this._closeReaderOutlineExplorer(state);
      }
      this._removeReaderViewListeners(viewWin, handlers);
      state._pdfViewHandlers.delete(viewWin);
    }

    for (const viewWin of wantedWins) {
      if (state._pdfViewHandlers.has(viewWin)) continue;

      this._injectSelectionCSS(viewWin);
      const handlers = {
        doc: viewWin.document,
        keyDown: (e) => this._onKeyDown(e, reader, state, viewWin),
        keyUp: (e) => this._onKeyUp(e, state, viewWin),
        blur: event => {
          this._stopSmoothHoldScroll(state, viewWin);
          if (event?.target === viewWin) this._closeReaderLinkHints?.(state, viewWin);
          if (event?.target === viewWin && state.activePdfWin === viewWin) {
            state._readerJumpRequest = null;
            if (this._isReaderHintPrefix(state.mode + ':', state.keyBuffer)) {
              this._cancelSpacekeys(state);
            }
          }
          if (state.cursorFindPending) {
            state.cursorFindPending = null;
            this._updateIndicator(state);
          }
        },
        pointerdown: event => {
          const flash = state._readerFlash;
          if (state.annotationRangeEdit && !flash?.panel.contains(event.target)
              && !flash?.badges.some(badge => badge.el.contains(event.target))) {
            this._setMode(state, 'normal');
          }
          if (state._placement && !state._placement.panel.contains(event.target)) {
            this._closePlacement(state);
          }
          this._closeReaderLinkHints?.(state);
          if (event.button === 0) state._readerJumpRequest = null;
          if (event.button === 0 && !state._readerFlash && !state._translationPopup
              && event.target?.closest?.('.page')) this._clearOrderedReaderVisual(state, viewWin);
        },
        copy: event => this._copyOrderedReaderSelection(event, state, viewWin),
        selection: () => {
          try {
            const sel = viewWin.getSelection?.();
            if (state.mode === 'cursor' && sel?.isCollapsed
                && sel.focusNode?.nodeType === 3) {
              state.visualCursor = {
                textNode: sel.focusNode,
                offset: sel.focusOffset,
              };
            }
            if (!sel || sel.isCollapsed) state.selectionParams = null;
            if (state.mode === 'visual' && !state._statusActive
                && viewWin === (state.activePdfWin || state.pdfWin)) this._updateIndicator(state);
          } catch (_) {}
        },
        scroll: () => {
          this._closeReaderLinkHints?.(state, viewWin);
          this._refreshPlacement?.(state, viewWin);
          this._refreshReaderFlash?.(state, viewWin);
          if (state.hintMode) {
            this._repositionHintBadges(state, viewWin);
          }
          if (state.mode === 'visual' || state.mode === 'cursor') {
            this._updateVisualCursor(state, viewWin, { autoPan: false });
          }
          this._showReaderProgress(state, viewWin);
        },
        resize: () => {
          this._closeReaderLinkHints?.(state, viewWin);
          this._refreshPlacement?.(state, viewWin);
          this._refreshReaderFlash?.(state, viewWin);
          if (state.hintMode) {
            this._repositionHintBadges(state, viewWin);
          }
        },
        scrollEl: null,
      };

      try { viewWin.addEventListener('keydown', handlers.keyDown, true); } catch (_) {}
      try { viewWin.addEventListener('keyup', handlers.keyUp, true); } catch (_) {}
      try { viewWin.addEventListener('blur', handlers.blur, true); } catch (_) {}
      try {
        viewWin.document.addEventListener('selectionchange', handlers.selection);
        viewWin.document.addEventListener('pointerdown', handlers.pointerdown, true);
        viewWin.document.addEventListener('copy', handlers.copy, true);
      } catch (_) {}
      try { viewWin.addEventListener('resize', handlers.resize, { passive: true }); } catch (_) {}
      try {
        const scrollEl = viewWin.document.getElementById('viewerContainer')
          || viewWin.document.querySelector('.pdfViewer');
        // PDF.js scrolls #viewerContainer; reflowable views (EPUB, Reading
        // Mode SDT) scroll the iframe document itself.
        const scrollTarget = scrollEl
          || ((viewWin.document.scrollingElement || viewWin.document.documentElement)
            ? viewWin.document : null);
        handlers.scrollEl = scrollEl;
        handlers.scrollTarget = scrollTarget;
        scrollTarget?.addEventListener('scroll', handlers.scroll, { passive: true });
      } catch (_) {}

      state._pdfViewHandlers.set(viewWin, handlers);
    }

    this._trackReaderJump?.(reader, state, state.activePdfWin);
    this._patchReaderKeyForwarding(reader, state);
    this._patchReaderTextAnnotationFocus(reader, state);
    try { this._syncReaderSplitGutters?.(reader, state); } catch (e) {
      Zotero.debug('[ZoteroVim] split gutter sync: ' + e);
    }
    try { this._syncReaderFocusCue?.(reader, state); } catch (e) {
      Zotero.debug('[ZoteroVim] focus cue sync: ' + e);
    }
    const progressMode = this.getReaderProgressMode();
    if (state._progressPreference !== progressMode) {
      state._progressPreference = progressMode;
      state._progressVisible = false;
      clearTimeout(state._progressTimer);
      if (!state._statusActive) this._updateIndicator(state);
    }
    if (progressMode === 'always'
        && !state._statusActive && state.indicatorEl?.style.display === 'none') {
      this._updateIndicator(state);
    }
    try { this._syncReaderSplitFocus?.(reader, state); } catch (e) {
      Zotero.debug('[ZoteroVim] split focus sync: ' + e);
    }
  },

  /**
   * Patch Zotero's reader views (PDF.js PdfView instances) so that keydown
   * events they forward to the reader app's KeyboardManager are dropped when
   * vim consumes the key.  Without this, Zotero's built-in shortcuts (Read
   * Aloud on 'l'/'r', hand tool on 'h', pointer tool on 's', find on Ctrl+F,
   * …) fire even though vim already handled the key — the forwarding is a
   * direct JS call (view._onKeyDown) that DOM stopPropagation cannot stop.
   *
   * Re-applied periodically by _syncReaderPdfViewListeners() so that it
   * survives view recreation (file switches, split-view toggles) and readers
   * restored from a previous session (where Zotero's keydown listener on the
   * PDF.js window is registered before ours).
   */
  _patchReaderKeyForwarding(reader, state) {
    try {
      const views = new Set(this._readerAllViews(reader).map(view => {
        // Work on the raw content object — assignments through an Xray would
        // only touch the Xray shadow, not the view Zotero actually calls.
        try { return Components.utils.unwrap(view); } catch (_) { return view; }
      }));
      // Keep the base views patched while hidden under Reading Mode overlays.
      this._restoreReaderKeyForwarding(state, views);
      for (const view of views) {
        const patches = state.zvKeyPatches = state.zvKeyPatches || new Map();
        // Patch each view only once.  No re-checking: comparing the installed
        // wrapper across the chrome/content boundary can never yield object
        // identity, so re-checking caused an endless re-patch loop that both
        // spammed the log and nested wrappers on every tick.  Zotero never
        // replaces _onKeyDown on a live view, and view recreation is handled
        // by the per-view patch map.
        if (patches.has(view)) continue;
        // PDFView stores the forwarder as its own _onKeyDown method. DOMView
        // views (Reading Mode SDT, EPUB, snapshots) invoke options.onKeyDown
        // directly through _options, so patch that callback instead.
        let target = view;
        let prop = '_onKeyDown';
        if (typeof view._onKeyDown !== 'function') {
          const options = view._options;
          if (!options || typeof options.onKeyDown !== 'function') continue;
          target = options;
          prop = 'onKeyDown';
        }
        const orig = target[prop];
        if (typeof orig !== 'function') continue;
        const zv = this;
        const wrapperFn = function (event) {
          try {
            // A native reader.html editor has DOM focus — keep Zotero's own
            // shortcut handling quiet too (OS focus may still sit in this
            // view window), so the keystroke never reaches the KeyboardManager.
            if (zv._nativeEditableFocused(reader)) return;
            const keyStr = zv._keyString(event);
            const pdfWin = view._iframeWindow;
            if (zv._readerOutlineZoomKey(event, state, pdfWin)
                || zv._readerConsumesKey(state, keyStr, pdfWin)) return;
          } catch (_) {}
          return orig.call(target, event);
        };
        let exported;
        try {
          // Export the wrapper into the content compartment so the reader
          // React app can invoke it without a security error.
          exported = Components.utils.exportFunction(wrapperFn, view);
        } catch (_) {
          exported = wrapperFn;
        }
        try { target[prop] = exported; } catch (_) { continue; }
        patches.set(view, { orig, exported, target, prop });
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _patchReaderKeyForwarding error: ' + e);
    }
  },

  /**
   * Make Zotero treat the plugin's comment-overlay textarea as its own
   * focused text annotation while it has focus.
   *
   * Zotero 9's PdfView._handleKeyDown() is a bound capture listener on the
   * PDF iframe window that runs before anything we can register, and it
   * opens the annotation popup on plain Enter BEFORE calling view._onKeyDown
   * (which our _patchReaderKeyForwarding wraps) — so that wrapper can never
   * see Enter.  _handleKeyDown() early-returns on
   * `this._textAnnotationFocused()`, which is a dynamic method call we CAN
   * intercept: while our textarea is focused the wrapper returns true and
   * Zotero skips all its key/pointer handling — no popup, and its
   * preventDefault() no longer eats the native Enter newline.
   * The same guard protects a translation popup's selection and native buttons.
   *
   * Re-applied periodically by _syncReaderPdfViewListeners() (view
   * recreation, restored sessions); views without the method (EPUB/snapshot)
   * are skipped.
   */
  _patchReaderTextAnnotationFocus(reader, state) {
    try {
      const internal = reader?._internalReader;
      const views = [internal?._primaryView, internal?._secondaryView];
      for (let view of views) {
        if (!this._liveReaderView(view)) continue;
        try { view = Components.utils.unwrap(view); } catch (_) {}
        const patches = state.zvTextFocusPatches = state.zvTextFocusPatches || new Map();
        // Patch once per view — see the note in _patchReaderKeyForwarding on
        // why re-checking the installed wrapper is impossible cross-compartment
        // and caused an endless re-patch loop.
        if (patches.has(view)) continue;
        if (typeof view._textAnnotationFocused !== 'function') continue;
        const zv = this;
        const orig = view._textAnnotationFocused;
        const wrapperFn = function () {
          try {
            if (zv._shortcutHelpForWindow?.(reader._window
                || reader._iframe?.ownerDocument?.defaultView)) return true;
            if (state._translationPopup?.pdfWin === view._iframeWindow
                || state._placement?.pdfWin === view._iframeWindow
                || state._readerFlash?.pdfWin === view._iframeWindow
                || state._readerLinkHints?.pdfWin === view._iframeWindow) return true;
            if (state._outlinePicker?.pdfWin === view._iframeWindow
                || zv._readerOutlineExplorerFocused(state, view._iframeWindow)) return true;
            const input = state._commentOverlayInput;
            if (input?.isConnected
                && view._iframeWindow?.document?.activeElement === input) {
              return true;
            }
          } catch (_) {}
          return orig.call(view);
        };
        let exported;
        try {
          exported = Components.utils.exportFunction(wrapperFn, view);
        } catch (_) {
          exported = wrapperFn;
        }
        view._textAnnotationFocused = exported;
        patches.set(view, { orig, exported });
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _patchReaderTextAnnotationFocus error: ' + e);
    }
  },

  /** Restore and release patches for destroyed views, or all patches on reader cleanup. */
  _restoreReaderKeyForwarding(state, liveViews = null) {
    try {
      const patches = state?.zvKeyPatches;
      if (patches) {
        for (const [view, patch] of patches) {
          if (liveViews?.has(view)) continue;
          try {
            if (patch?.target && patch.prop) {
              patch.target[patch.prop] = patch.orig;
            } else if (patch && view && typeof view._onKeyDown === 'function') {
              view._onKeyDown = patch.orig;
            }
          } catch (_) {}
          patches.delete(view);
        }
      }
      const textFocusPatches = state?.zvTextFocusPatches;
      if (textFocusPatches) {
        for (const [view, patch] of textFocusPatches) {
          if (liveViews?.has(view)) continue;
          try {
            if (view && patch && typeof patch.orig === 'function') {
              view._textAnnotationFocused = patch.orig;
            }
          } catch (_) {}
          textFocusPatches.delete(view);
        }
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _restoreReaderKeyForwarding error: ' + e);
    }
  },

  _removeReaderViewListeners(viewWin, handlers) {
    try { viewWin.removeEventListener('keydown', handlers.keyDown, true); } catch (_) {}
    try { viewWin.removeEventListener('keyup', handlers.keyUp, true); } catch (_) {}
    try { viewWin.removeEventListener('blur', handlers.blur, true); } catch (_) {}
    try { viewWin.removeEventListener('resize', handlers.resize, { passive: true }); } catch (_) {}
    try {
      handlers.doc.removeEventListener('selectionchange', handlers.selection);
      handlers.doc.removeEventListener('pointerdown', handlers.pointerdown, true);
      handlers.doc.removeEventListener('copy', handlers.copy, true);
    } catch (_) {}
    try {
      (handlers.scrollTarget || handlers.scrollEl)
        ?.removeEventListener('scroll', handlers.scroll, { passive: true });
    } catch (_) {}
  },

  _clearReaderPdfViewListeners(state) {
    if (state) state._readerSplitFocus = null;
    if (!state?._pdfViewHandlers) return;
    for (const [viewWin, handlers] of state._pdfViewHandlers.entries()) {
      try { this._clearReaderJumpCue?.(state, viewWin); } catch (_) {}
      this._removeReaderViewListeners(viewWin, handlers);
    }
    state._pdfViewHandlers.clear();
  },

  // ── Spacekeys ─────────────────────────────────────────────────────────────
  // Inspired by upstream Zotero Vim's Spacekeys (dc1ac84, Alex Fink).
  // This version groups the effective bindings and shares the reader's outer
  // document with the mode indicator; note content is never modified.

  SPACEKEYS_LABELS: {
    mainFuzzyAll: ['All library items', '全库条目'],
    mainFuzzyCollection: ['Current collection', '当前分类'],
    readerOutlinePick: ['PDF headings', 'PDF 目录标题'],
    readerCaptionPick: ['PDF captions', 'PDF 图表题注'],
    readerReferencePick: ['Cited references', '引用文献'],
    readerPageGrid: ['Page thumbnails', '页面缩略图'],
    mainTabPick: ['Choose a tab', '选择标签页'],
    mainNotesLayout: ['Notes layout', '笔记布局'],
    toggleReaderNotesSidebar: ['Toggle notes sidebar', '开关笔记侧栏'],
    mainYankCitekey: ['Copy citation key', '复制引用键'],
    mainOpenPDF: ['Open attachment', '打开附件'],
    mainClosePDF: ['Close PDF tab', '关闭 PDF 标签页'],
    mainFocusSearch: ['Focus search', '聚焦搜索栏'],
    mainSearch: ['Search focused pane', '搜索当前栏'],
    mainLibraryHints: ['Jump to a visible library row', '快速定位文献库可见行'],
    openSettings: ['Open settings', '打开设置'],
    showShortcutHelp: ['All plugin shortcuts', '快捷键总览'],
    mainFocusTree: ['Focus collections', '聚焦分类树'],
    mainFocusLeft: ['Focus collections', '聚焦分类树'],
    mainFocusRight: ['Focus details', '聚焦详情栏'],
    mainFocusItems: ['Focus item list', '聚焦条目列表'],
    mainPrevTab: ['Previous tab', '上一个标签页'],
    mainNextTab: ['Next tab', '下一个标签页'],
    toggleReaderSidebarOutline: ['Outline explorer', '目录浏览'],
    toggleReaderSplitHorizontal: ['Horizontal split', '上下分栏'],
    toggleReaderSplitVertical: ['Vertical split', '左右分栏'],
    toggleReaderSpread: ['Single / two-page view', '单页／双页视图'],
    toggleReaderSpreadParity: ['Odd / even page pairing', '奇偶页配对'],
    openReaderThemePicker: ['PDF themes', 'PDF 主题'],
    toggleMarksExplorer: ['Marks explorer', '位置标记'],
    focusReaderSplitLeft: ['Focus left pane', '聚焦左侧分栏'],
    focusReaderSplitRight: ['Focus right pane', '聚焦右侧分栏'],
    focusReaderSplitUp: ['Focus upper pane', '聚焦上方分栏'],
    focusReaderSplitDown: ['Focus lower pane', '聚焦下方分栏'],
    scrollDown: ['Scroll down', '向下滚动'],
    scrollUp: ['Scroll up', '向上滚动'],
    nextPage: ['Next page', '下一页'],
    prevPage: ['Previous page', '上一页'],
    openSearch: ['Search document', '搜索文档'],
    translateSelection: ['Translate selection', '翻译选区'],
  },

  /** Group matching bindings by the next key, keeping case and modifiers intact. */
  _spacekeysRows(modePrefix, buffer, annotation) {
    const zh = this._isZhLocale();
    const prefix = modePrefix + buffer;
    const palette = this._isReaderAnnotationPrefix(modePrefix, buffer);
    const textAnnotation = annotation?.annotationType === 'text';
    const groups = new Map();
    const named = 'arrow(?:left|right|up|down)|page(?:up|down)|backspace|delete|escape|enter|'
      + 'return|tab|home|end|insert|f(?:2[0-4]|1\\d|[1-9])(?!\\d)';
    const nextKey = new RegExp('^(?:(?:ctrl|alt)\\+)*(?:' + named + '|.)', 'u');
    for (const [binding, action] of Object.entries(this.getBindings())) {
      if (!binding.startsWith(prefix)) continue;
      const rest = binding.slice(prefix.length);
      if (!rest) continue;
      const style = palette ? this._annotationStyleForAction(action) : null;
      if (palette && modePrefix === 'normal:' && !style) {
        if (!['placeNote', 'placeText', 'composeText', 'placeArea', 'adjustAnnotation']
          .includes(action)) continue;
        if (action === 'adjustAnnotation'
            && !['note', 'text', 'image', 'highlight', 'underline']
              .includes(annotation?.annotationType)) continue;
      } else if (palette && modePrefix === 'normal:') {
        if (action === 'recolorBlack' && !textAnnotation) continue;
        if (textAnnotation && (style.type === 'underline' || !/^[a-z]$/.test(rest))) continue;
        if (textAnnotation) style.type = 'recolor';
      }
      const token = rest.match(nextKey);
      const key = token[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ action, rest, style });
    }
    const names = zh ? { i: '固定阅读内容', f: '搜索', z: '缩放', b: '标签页和阅读分组', w: '窗口', y: '复制',
      s: '选择集', t: '标签', c: '分类', r: '阅读器' }
      : { i: 'Pin', f: 'Search', z: 'Zoom', b: 'Tabs and reading groups', w: 'Windows', y: 'Copy',
        s: 'Selection set', t: 'Tags', c: 'Collections', r: 'Reader' };
    const rows = Array.from(groups, ([key, entries]) => {
      const exact = entries.find(entry => entry.rest === key);
      const grouped = entries.some(entry => entry.rest !== key);
      const action = (exact || entries[0]).action;
      const labels = this.SPACEKEYS_LABELS[action];
      let label = labels ? labels[zh ? 1 : 0]
        : this._shortcutActionLabel?.(action, zh)
          || String(action).replace(/([a-z])([A-Z])/g, '$1 $2');
      if (grouped && !exact) {
        label = buffer === ' ' && names[key] ? names[key]
          : entries.length === 1 ? label : (zh ? '更多组合' : 'More chords');
      }
      return { key, label, grouped, style: grouped ? null : exact?.style };
    }).sort((a, b) => {
      const first = palette ? a.key.toLowerCase() : a.key;
      const second = palette ? b.key.toLowerCase() : b.key;
      if (first !== second) return first < second ? -1 : 1;
      return a.key > b.key ? -1 : a.key < b.key ? 1 : 0;
    });
    if (!palette) return rows;
    // Pair only the effective same-colour bindings. Remaps and unbindings keep their own labels.
    const byKey = new Map(rows.map(row => [row.key, row]));
    const paired = new Set();
    return rows.filter(row => {
      if (paired.has(row.key)) return false;
      if (!row.style) return true;
      row.swatchLabel = row.label.split(' — ').at(-1);
      const upper = /^[a-z]$/.test(row.key) && byKey.get(row.key.toUpperCase());
      if (row.style.type === 'highlight' && upper?.style?.type === 'underline'
          && upper.style.color === row.style.color) {
        paired.add(upper.key);
        row.key += '/' + upper.key;
        row.label = zh ? '高亮 / 下划线' : 'Highlight / Underline';
      } else if (row.style.type === 'recolor') {
        row.label = zh ? '改色' : 'Recolour';
      } else {
        row.label = row.style.type === 'highlight' ? (zh ? '高亮' : 'Highlight')
          : (zh ? '下划线' : 'Underline');
      }
      return true;
    });
  },

  /** Remove the passive popup, its delayed render and its focus observers. */
  _hideSpacekeys(state) {
    const ui = state?._spacekeys;
    if (!ui) return;
    state._spacekeys = null;
    clearTimeout(ui.timer);
    for (const [target, type, handler] of ui.listeners) {
      try { target.removeEventListener(type, handler, true); } catch (_) {}
    }
    try { ui.el?.remove(); } catch (_) {}
  },

  /** Losing the originating input context cancels its chord as well as its UI. */
  _cancelSpacekeys(state) {
    const ui = state?._spacekeys;
    if (!ui && !this._isReaderHintPrefix(state?.mode + ':', state?.keyBuffer)
        && !state?.keyBuffer?.startsWith(' ')) return;
    this._hideSpacekeys(state);
    if (ui?.source === 'note') this._clearMainContextNoteKeyState(state);
    else {
      clearTimeout(state.keyTimeout);
      state.keyTimeout = null;
      state.keyBuffer = '';
      state.countBuffer = '';
      this._updateIndicator(state);
    }
  },

  _cancelWindowSpacekeys(win, except = null) {
    for (const state of [...this._readerState.values(), ...this._mainWindowState.values()]) {
      if (state !== except && state._spacekeys?.win === win) this._cancelSpacekeys(state);
    }
  },

  /** Called by existing reader/window scans to invalidate tabs or replaced views. */
  _syncSpacekeysContext(state) {
    const ui = state?._spacekeys;
    if (!ui) return;
    const views = state.reader?._internalReader;
    const activeWindows = views ? this._readerActiveWindows(state.reader) : null;
    if (!this.getPref('spacekeys.enabled', true) || ui.sourceWin?.closed
        || (ui.annotationKey !== undefined
          && (this._annotationStyleTarget?.(state, state.reader)?.key ?? null) !== ui.annotationKey)
        || ui.tabID !== ui.win?.Zotero_Tabs?.selectedID
        || (ui.source === 'note' && state._contextNoteEditorWin !== ui.sourceWin)
        || (activeWindows && !activeWindows.includes(ui.sourceWin))) {
      this._cancelSpacekeys(state);
    }
  },

  /** Update from either the generic key buffer or the note editor's leader buffer. */
  _updateSpacekeys(state, modePrefix, buffer = state.keyBuffer, source = 'keys') {
    const leader = buffer?.startsWith(' ') && ['normal:', 'main:', 'visual:'].includes(modePrefix);
    if ((!leader && !this._isReaderHintPrefix(modePrefix, buffer))
        || !this.getPref('spacekeys.enabled', true)) {
      this._hideSpacekeys(state);
      return;
    }
    const annotation = modePrefix === 'normal:' && buffer.startsWith('z')
      ? this._annotationStyleTarget?.(state, state.reader) ?? null : undefined;
    const rows = this._spacekeysRows(modePrefix, buffer, annotation);
    if (!rows.length) { this._hideSpacekeys(state); return; }
    try {
      const sourceWin = source === 'note' ? state._contextNoteEditorWin
        : state.activePdfWin || state.pdfWin || state.win;
      const doc = state.reader?._iframeWindow?.document || state.win?.document;
      if (!doc || !sourceWin) return;
      const win = state.reader?._window || state.reader?._iframe?.ownerDocument?.defaultView
        || state.win || doc.defaultView;
      let ui = state._spacekeys;
      if (ui && (ui.sourceWin !== sourceWin || ui.doc !== doc || ui.source !== source)) {
        this._hideSpacekeys(state);
        ui = null;
      }
      if (!ui) {
        // A reader and a sidebar note have separate states but share a window.
        this._cancelWindowSpacekeys(win, state);
        ui = { doc, win, sourceWin, source, buffer, rows, el: null, timer: null,
          tabID: win?.Zotero_Tabs?.selectedID, listeners: [] };
        state._spacekeys = ui;
        const listen = (target, type, handler) => {
          if (!target?.addEventListener) return;
          target.addEventListener(type, handler, true);
          ui.listeners.push([target, type, handler]);
        };
        const cancel = () => this._cancelSpacekeys(state);
        for (const targetDoc of new Set([doc, sourceWin.document, win?.document])) {
          const active = targetDoc?.activeElement;
          listen(targetDoc, 'pointerdown', cancel);
          listen(targetDoc, 'focusin', event => {
            if (event.target !== active
                && !(active?.isContentEditable && active.contains?.(event.target))) cancel();
          });
        }
        listen(sourceWin, 'blur', event => {
          if (event.target === sourceWin) cancel();
        });
        listen(win, 'deactivate', cancel);
        const delay = Number(this.getPref('spacekeys.delay', 200));
        ui.timer = setTimeout(() => {
          if (state._spacekeys !== ui) return;
          ui.timer = null;
          this._syncSpacekeysContext(state);
          if (state._spacekeys === ui) this._renderSpacekeys(state, ui);
        }, Number.isFinite(delay) ? Math.max(0, Math.min(1000, delay)) : 200);
      }
      ui.buffer = buffer;
      ui.rows = rows;
      ui.annotationKey = annotation === undefined ? undefined : annotation?.key ?? null;
      if (ui.el) this._renderSpacekeys(state, ui);
    } catch (e) {
      this._hideSpacekeys(state);
      Zotero.debug('[ZoteroVim] Spacekeys: ' + e);
    }
  },

  /** Render outside editor-managed content without taking focus or intercepting keys. */
  _renderSpacekeys(state, ui) {
    try {
      const h = tag => ui.doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
      if (!ui.el) {
        ui.el = h('div');
        ui.el.id = 'zv-spacekeys';
        ui.el.setAttribute('role', 'status');
        ui.el.style.cssText =
          'position:fixed;right:14px;bottom:42px;z-index:99998;box-sizing:border-box;'
          + 'max-width:calc(100vw - 28px);width:max-content;max-height:calc(100vh - 64px);'
          + 'overflow:hidden;padding:10px 14px;border:1px solid var(--zv-theme-selected, #45475a);border-radius:8px;'
          + 'background:var(--zv-theme-surface, rgba(30,30,46,.97));color:var(--zv-theme-text, #cdd6f4);box-shadow:0 8px 28px #0005;'
          + 'font:12px/1.6 sans-serif;pointer-events:none;user-select:none;';
        (ui.doc.body || ui.doc.documentElement).appendChild(ui.el);
      }
      while (ui.el.firstChild) ui.el.removeChild(ui.el.firstChild);
      const header = h('div');
      header.style.cssText = 'font:bold 12px/1.5 monospace;color:var(--zv-theme-accent, #89b4fa);margin-bottom:6px;';
      const zh = this._isZhLocale();
      let title = 'Spacekeys';
      if (ui.buffer.startsWith('z')) title = zh ? '标注' : 'Annotations';
      else if (this._isReaderHintPrefix('normal:', ui.buffer)) title = zh ? '跳转' : 'Jump';
      header.textContent = title + '  ' + ui.buffer.replace(/ /g, '␣');
      ui.el.appendChild(header);
      const split = ui.buffer.startsWith('z') && ui.rows.some(row => row.style)
        && ui.rows.some(row => !row.style);
      const columns = split ? h('div') : ui.el;
      if (split) {
        columns.style.cssText = 'display:flex;align-items:flex-start;gap:10px 20px;flex-wrap:wrap;';
        ui.el.appendChild(columns);
      }
      const makeGrid = () => {
        const grid = h('div');
        grid.style.cssText = 'display:grid;grid-template-columns:max-content minmax(0,1fr);'
          + 'gap:2px 14px;max-width:360px;';
        columns.appendChild(grid);
        return grid;
      };
      const colours = makeGrid();
      const actions = split ? makeGrid() : colours;
      if (split) actions.style.cssText += 'border-left:1px solid #8885;padding-left:16px;';
      for (const row of ui.rows) {
        const grid = row.style ? colours : actions;
        const key = h('kbd');
        key.style.cssText = 'font:bold 12px/1.6 monospace;color:var(--zv-theme-hint-text, #f9e2af);';
        key.textContent = row.key === ' ' ? 'Space' : row.key;
        const label = h('span');
        label.style.cssText = 'overflow-wrap:anywhere;';
        label.textContent = row.label + (row.grouped ? '  + ' : '');
        grid.appendChild(key);
        if (row.style) {
          const swatch = h('span');
          swatch.style.cssText = 'display:inline-block;width:10px;height:10px;margin-right:7px;'
            + 'border-radius:2px;vertical-align:baseline;background:' + row.style.color + ';';
          swatch.setAttribute('title', row.swatchLabel);
          swatch.setAttribute('role', 'img');
          swatch.setAttribute('aria-label', row.swatchLabel);
          const cell = h('span');
          cell.appendChild(swatch);
          cell.appendChild(label);
          grid.appendChild(cell);
          continue;
        }
        grid.appendChild(label);
      }
      const footer = h('div');
      footer.style.cssText = 'color:var(--zv-theme-muted, #a6adc8);font-size:11px;margin-top:6px;';
      footer.textContent = zh
        ? 'Esc 取消 · 继续输入组合键' : 'Esc cancel · Keep typing a chord';
      ui.el.appendChild(footer);
    } catch (e) {
      this._hideSpacekeys(state);
      Zotero.debug('[ZoteroVim] render Spacekeys: ' + e);
    }
  },

  // ── Mode indicator ────────────────────────────────────────────────────────

  _createStatusIndicator(doc, id, zIndex) {
    const el = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    el.id = id;
    el.setAttribute('style', [
      'position:fixed', 'bottom:10px', 'right:14px', 'z-index:' + zIndex,
      'font:600 11px/1.5 monospace', 'color:var(--zv-theme-text, #edf0f5)',
      'background:var(--zv-theme-surface, #23262d)', 'padding:2px 8px',
      'max-width:calc(100% - 28px)', 'box-sizing:border-box', 'overflow-wrap:anywhere',
      'border:1px solid var(--zv-theme-border, #49515e)', 'border-inline-start-width:3px',
      'border-radius:6px', 'box-shadow:0 1px 4px #0003', 'pointer-events:none',
      'display:none', 'user-select:none',
    ].join(';'));
    (doc.body || doc.documentElement).appendChild(el);
    return el;
  },

  /** Inject CSS into the PDF.js iframe to ensure text is selectable. */
  _injectSelectionCSS(pdfWin) {
    try {
      const doc = pdfWin.document;
      this._attachTheme(doc);
      if (doc.getElementById('zv-sel-css')) return;
      const s = doc.createElement('style');
      s.id = 'zv-sel-css';
      s.textContent = [
        // Force user-select on the text layer so programmatic selection shows.
        '.textLayer { user-select: text !important; -moz-user-select: text !important; }',
        '.textLayer span { user-select: text !important; cursor: text !important; }',
        // Use the same colors for native selection and the Flash preview.
        ':root { --zv-selection-rgb: var(--zv-theme-selection-rgb, 0, 140, 255); --zv-selection-opacity: var(--zv-theme-selection-opacity, 0.6); }',
        '@media (prefers-color-scheme: dark) {',
        '  :root { --zv-selection-rgb: var(--zv-theme-selection-rgb, 255, 180, 0); --zv-selection-opacity: var(--zv-theme-selection-opacity, 0.75); }',
        '}',
        '.textLayer ::selection {',
        '  background-color: rgba(var(--zv-selection-rgb), var(--zv-selection-opacity)) !important;',
        '  color: inherit !important;',
        '}',
        '.textLayer ::highlight(zv-flash-selection) {',
        '  background-color: rgba(var(--zv-selection-rgb), var(--zv-selection-opacity));',
        '}',
        '.zv-flash-selection-preview {',
        '  opacity: calc(var(--zv-selection-opacity) * var(--zv-flash-text-layer-opacity, 1));',
        '}',
        '.zv-flash-selection-rect { background-color: rgb(var(--zv-selection-rgb)); }',
        ':root[data-zv-flash-preview] .textLayer ::selection { background: transparent !important; }',
        // PDF.js reserves ::after for its loading indicator and hides it after rendering.
        '.page[data-zv-jump-cue]::before {',
        '  content: ""; display: block; position: absolute; inset: var(--zv-jump-cue-inset);',
        '  pointer-events: none; z-index: 8; border-radius: 7px;',
        '  background: var(--zv-theme-accent-faint, rgba(68,196,185,.08)); outline: 2px solid var(--zv-theme-accent, #208d86); outline-offset: 4px;',
        '  box-shadow: 0 0 0 6px var(--zv-theme-control, rgba(247,255,254,.78)), 0 0 15px var(--zv-theme-accent-tint, rgba(26,119,114,.25));',
        '  animation: zv-jump-cue-fade 1.4s ease-out both;',
        '}',
        '@keyframes zv-jump-cue-fade { 0%,55% { opacity: 1; } 100% { opacity: 0; } }',
        '@media (prefers-reduced-motion: reduce) {',
        '  .page[data-zv-jump-cue]::before { animation: none; }',
        '}',
        // Blinking cursor animation for visual mode.
        '@keyframes zv-cursor-blink {',
        '  0%, 100% { opacity: 1; }',
        '  50% { opacity: 0; }',
        '}',
      ].join('\n');
      (doc.head || doc.documentElement).appendChild(s);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _injectSelectionCSS error: ' + e);
    }
  },

  _setIndicatorTone(el, role) {
    const fallback = {
      accent: '#a7c3ed', hint: '#e5c58e', success: '#a6c9b6',
      danger: '#efaeb4', border: '#49515e',
    };
    el.style.borderInlineStartColor = 'var(--zv-theme-' + role + ', ' + fallback[role] + ')';
  },

  _statusIndicatorTone(message) {
    if (message.startsWith('✗')) return 'danger';
    if (message.startsWith('✓') || message.startsWith('-- NOTE INSERT')) return 'success';
    if (message.startsWith('-- NOTE NORMAL')) return 'border';
    return 'accent';
  },

  /** Briefly flash a message in the mode indicator (for visible debugging). */
  _showStatus(state, msg, ms = 2000) {
    if (!state.indicatorEl) return;
    const el = state.indicatorEl;
    el.style.display = 'block';
    el.textContent = msg;
    el.style.fontWeight = '600';
    state._statusActive = true;
    this._setIndicatorTone(el, this._statusIndicatorTone(msg));
    clearTimeout(state._statusTimer);
    state._statusTimer = setTimeout(() => {
      state._statusActive = false;
      if (state.mode === 'normal') el.style.display = 'none';
      this._updateIndicator(state);  // restore mode/progress colour
    }, ms);
  },

  _setMode(state, mode) {
    this._hideSpacekeys(state);
    if (state.mode === 'visual' && mode !== 'visual') {
      this._rememberReaderVisual?.(state, state.activePdfWin || state.pdfWin);
    }
    if (mode !== state.mode) {
      state._modeEpoch = (state._modeEpoch || 0) + 1;
      this._closePlacement?.(state);
      this._closeReaderFlash?.(state, false);
      this._closeReaderLinkHints?.(state);
    }
    if (mode !== 'visual') {
      state.selectionParams = null;
      if (state.annotationRangeEdit) state.countBuffer = '';
      state.annotationRangeEdit = null;
      this._clearOrderedReaderVisual?.(state);
    }
    if (state._outlinePicker && mode !== state.mode) {
      this._closeReaderOutlinePicker(state, false);
    }
    if (state._translationPopup && mode !== state.mode) {
      this._closeTranslationPopup(state, false);
    }
    const viewWin = state.activePdfWin || state.pdfWin;
    if (mode !== 'normal') this._stopSmoothHoldScroll(state, viewWin);
    // Leaving insert mode invalidates any insert session that is still being
    // prepared asynchronously, so an Esc during annotation-item resolution
    // cannot make the comment overlay reappear afterwards.
    if (state.mode === 'insert' && mode !== 'insert') {
      state._insertSessionID = (state._insertSessionID || 0) + 1;
    }
    state.mode = mode;
    if (mode !== 'cursor') state.cursorFindPending = null;
    // Stop the insert-mode focus watchdog when leaving insert mode.
    if (mode !== 'insert') {
      clearTimeout(state.insertWatchdog);
      state.insertWatchdog = null;
    }
    state.keyBuffer = '';
    clearTimeout(state.keyTimeout);
    state.keyTimeout = null;
    if (state.hintMode) this._clearVisualHints(state, viewWin);
    // Remove visual cursor whenever leaving visual mode.
    if (mode !== 'visual' && viewWin) {
      try {
        for (const el of viewWin.document.querySelectorAll('[data-zv-cursor]')) el.remove();
      } catch (_) {}
    }
    if (mode === 'cursor') this._ensureCursorCaret(state, viewWin);
    this._updateIndicator(state);
  },

  /** Describe the selection in the active PDF pane and its available actions. */
  _readerVisualIndicator(state, buffer) {
    const pdfWin = state.activePdfWin || state.pdfWin;
    if (!pdfWin) return '';
    const text = this._readerSelectedText(state, pdfWin);
    let count = 0;
    for (const _ of text) count++;
    const zh = this._isZhLocale();
    const unit = count === 1 && this._uiLanguage() === 'en' ? 'char'
      : this._uiText('zv.ui.characters', zh ? '字符' : 'chars');
    const length = count + ' ' + unit;
    if (state.annotationRangeEdit) {
      return length + ' · ' + this._uiText('zv.ui.editRange',
        zh ? '编辑范围 · Enter 保存 · Esc 取消' : 'Edit range · Enter save · Esc cancel');
    }
    if (!count || buffer) return length;

    const bindings = this.getBindings();
    const visualKeys = Object.keys(bindings).filter(key => key.startsWith('visual:'));
    const annotate = visualKeys.some(key => key.startsWith('visual:z')
      && /^(highlight|underline|addNote)/.test(bindings[key]));
    const hints = [];
    for (const [preferred, action, label, en, cn] of [
      ['y', 'copySelection', 'copy', 'Copy', '复制'],
      ['i', 'addNote', 'comment', 'Comment', '批注'],
      ['z', '', 'annotate', 'Annotate', '标注'],
      ['t', 'translateSelection', 'translate', 'Translate', '翻译'],
    ]) {
      let key = preferred;
      if (action && bindings['visual:' + preferred] !== action) {
        key = visualKeys.find(key => bindings[key] === action)?.slice('visual:'.length);
      }
      if (key && (action || annotate)) {
        hints.push((this._shortcutKeyDisplay?.(key) || key) + ' ' + this._uiText('zv.ui.' + label, zh ? cn : en));
      }
    }
    return [length, ...hints].join(' · ');
  },

  /** Refresh the mode indicator text (mode + any pending key buffer). */
  _updateIndicator(state, bufferOverride) {
    if (!state.indicatorEl) return;
    const mode   = state.mode;
    const buffer = bufferOverride !== undefined ? bufferOverride : state.keyBuffer;
    const progressMode = this.getReaderProgressMode();
    const progressText = progressMode === 'off' ? '' : this._readerProgressText(state);
    const progress = progressText
      && (progressMode === 'always'
          || (progressMode === 'transient' && state._progressVisible))
      ? progressText : '';
    if (mode === 'normal' && !buffer && !state.countBuffer) {
      if (!progress) {
        state.indicatorEl.style.display = 'none';
        return;
      }
      state.indicatorEl.style.display = 'block';
      state.indicatorEl.textContent = progress;
      this._setIndicatorTone(state.indicatorEl, 'border');
      state.indicatorEl.style.fontWeight = 'normal';
      return;
    }
    state.indicatorEl.style.display = 'block';
    const prefix = (state.countBuffer && mode !== 'insert') ? state.countBuffer : '';
    const body = state._readerBodyText && (mode === 'visual' || mode === 'cursor')
      ? (this._isZhLocale() ? ' · ' : ' ')
        + this._uiText('zv.ui.body', this._isZhLocale() ? '正文' : 'BODY') : '';
    const visual = mode === 'visual' ? this._readerVisualIndicator(state, buffer) : '';
    const label = '-- ' + mode.toUpperCase() + body + ' --' + (prefix || buffer ? '  ' + prefix + buffer : '')
      + (visual ? '  ·  ' + visual : '') + (progress ? '  ·  ' + progress : '');
    if (state.indicatorEl.textContent !== label) state.indicatorEl.textContent = label;
    state.indicatorEl.style.fontWeight = '600';
    const tone = { visual: 'accent', cursor: 'hint', insert: 'success' };
    this._setIndicatorTone(state.indicatorEl, tone[mode] || 'border');
  },

  _readerProgressText(state) {
    try {
      const app = state?.activePdfWin?.PDFViewerApplication
        || state?.pdfWin?.PDFViewerApplication;
      const current = Number(app?.pdfViewer?.currentPageNumber);
      const total = Number(app?.pdfDocument?.numPages);
      if (!Number.isFinite(current) || !Number.isFinite(total) || total < 1) return '';
      const page = Math.max(1, Math.min(total, Math.round(current)));
      return page + '/' + total + ' · ' + Math.round(page / total * 100) + '%';
    } catch (_) {
      return '';
    }
  },

  /** Show unobtrusive progress after navigation; always mode stays visible. */
  _showReaderProgress(state, pdfWin) {
    const mode = this.getReaderProgressMode();
    state._progressPreference = mode;
    if (mode === 'off') {
      state._progressVisible = false;
      clearTimeout(state._progressTimer);
      if (!state._statusActive) this._updateIndicator(state);
      return;
    }
    // Loading/zooming a background split also emits scroll. Progress must
    // never change which pane will receive the next forwarded Vim key.
    const active = state.activePdfWin || state.pdfWin;
    if (pdfWin && active && pdfWin !== active) return;
    clearTimeout(state._progressTimer);
    state._progressVisible = mode === 'transient';
    if (!state._statusActive) this._updateIndicator(state);
    if (mode === 'transient') {
      state._progressTimer = setTimeout(() => {
        state._progressVisible = false;
        if (!state._statusActive) this._updateIndicator(state);
      }, 1000);
    }
  },

  // ── Key handling ──────────────────────────────────────────────────────────

  _smoothHoldSpecForEvent(event, state) {
    if (!this.isSmoothScrollEnabled()) return false;
    if (state.mode !== 'normal') return false;
    if (state.countBuffer || state.keyBuffer) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (!['j', 'k', 'H', 'L'].includes(event.key)) return false;

    const bindings = this.getBindings();
    const action = bindings['normal:' + event.key];
    if (action === 'scrollDown')  return { key: event.key, axis: 'y', direction: 1 };
    if (action === 'scrollUp')    return { key: event.key, axis: 'y', direction: -1 };
    if (action === 'scrollRight') return { key: event.key, axis: 'x', direction: 1 };
    if (action === 'scrollLeft')  return { key: event.key, axis: 'x', direction: -1 };
    return null;
  },

  /**
   * Start (or retarget) continuous scrolling while j/k/H/L is held.
   * The scroll config and container are snapshotted once per hold so the
   * per-frame tick does no pref reads or DOM lookups; fractional per-frame
   * deltas are accumulated and applied in whole device pixels so steps stay
   * even and no distance is lost to rounding on high-refresh displays.
   */
  _startSmoothHoldScroll(state, pdfWin, spec) {
    const hold = state.smoothHold;
    if (!hold) return;

    if (hold.active && hold.key === spec.key) return;

    const config = this.getSmoothScrollConfig();
    const sameVector = hold.axis === spec.axis && hold.direction === spec.direction;
    const startSpeed = config.mode === 'follow' ? config.followSpeed : config.initialSpeed;

    hold.active = true;
    hold.releasing = false;
    hold.key = spec.key;
    hold.axis = spec.axis;
    hold.direction = spec.direction;
    hold.lastTS = 0;
    hold.speed = sameVector ? Math.max(startSpeed, hold.speed) : startSpeed;
    hold.config = config;
    hold.container = this._getScrollContainer(pdfWin);
    if (!sameVector) hold.carry = 0;

    // A tap can end before the first frame, discarding any fractional carry.
    const kick = hold.direction * (startSpeed / 120);
    this._scrollContainerBy(hold.container, hold.axis === 'x' ? kick : 0,
      hold.axis === 'y' ? kick : 0);

    if (hold.rafId) return;

    const tick = (ts) => {
      if ((!hold.active && !hold.releasing) || !hold.direction || !hold.axis) {
        hold.rafId = null;
        hold.lastTS = 0;
        return;
      }

      const frameConfig = hold.config || config;

      if (!hold.lastTS) {
        hold.lastTS = ts;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - hold.lastTS) / 1000));
      hold.lastTS = ts;

      if (hold.active) {
        if (frameConfig.mode === 'follow') {
          // Constant-velocity mode: no acceleration curve.
          hold.speed = frameConfig.followSpeed;
        } else {
          hold.speed = Math.min(frameConfig.maxSpeed,
            Math.max(frameConfig.initialSpeed, hold.speed + frameConfig.acceleration * dt));
        }
      } else if (hold.releasing) {
        hold.speed = Math.max(0, hold.speed - frameConfig.deceleration * dt);
        if (hold.speed <= 0) {
          this._stopSmoothHoldScroll(state, pdfWin, true);
          return;
        }
      }

      this._smoothHoldScrollBy(hold, pdfWin, hold.direction * hold.speed * dt);
      hold.rafId = pdfWin.requestAnimationFrame(tick);
    };

    hold.rafId = pdfWin.requestAnimationFrame(tick);
  },

  /**
   * Scroll the held container by `delta` CSS px along the hold axis, snapped
   * to whole device pixels. The unapplied remainder is carried to the next
   * frame. Re-resolves the container if the cached one was detached (e.g.
   * the view was rebuilt mid-hold).
   */
  _smoothHoldScrollBy(hold, pdfWin, delta) {
    let container = hold.container;
    if (!container || !container.isConnected) {
      container = hold.container = this._getScrollContainer(pdfWin);
    }
    let dpr = 1;
    try { dpr = pdfWin.devicePixelRatio || 1; } catch (_) {}
    const total = (hold.carry || 0) + delta;
    const applied = Math.trunc(total * dpr) / dpr;
    hold.carry = total - applied;
    if (!applied) return;
    if (hold.axis === 'x') this._scrollContainerBy(container, applied, 0);
    else this._scrollContainerBy(container, 0, applied);
  },

  _stopSmoothHoldScroll(state, pdfWin, immediate = true) {
    const hold = state?.smoothHold;
    if (!hold) return;
    if (!immediate) {
      hold.active = false;
      hold.releasing = true;
      hold.key = null;
      return;
    }
    hold.active = false;
    hold.releasing = false;
    hold.key = null;
    hold.axis = null;
    hold.direction = 0;
    hold.speed = 0;
    hold.lastTS = 0;
    hold.carry = 0;
    hold.config = null;
    hold.container = null;
    if (hold.rafId) {
      try { pdfWin?.cancelAnimationFrame(hold.rafId); } catch (_) {}
      hold.rafId = null;
    }
  },

  _onKeyUp(event, state, pdfWin) {
    if (!this.isSmoothScrollEnabled()) return;
    if (!['j', 'k', 'H', 'L'].includes(event.key)) return;
    if (state?.smoothHold?.key === event.key) {
      const config = this.getSmoothScrollConfig();
      // Follow mode stops instantly by design; trapezoid decelerates unless
      // "stop immediately on release" is enabled.
      const immediate = config.mode === 'follow' || !!config.stopOnRelease;
      this._stopSmoothHoldScroll(state, pdfWin, immediate);
    }
  },

  /**
   * Show a "PDF loading…" status when a scroll action runs while the PDF
   * document has not finished loading (rate-limited to once per 2 s).
   * Only page-based (PDF) views are gated on pdfDocument — EPUB/snapshot
   * scroll containers are not.  Called from both the smooth-hold path and
   * the classic scroll path in _executeAction.
   */
  _maybePdfLoadingStatus(state, pdfWin) {
    try {
      // Only PDF.js views have a pdfViewer. EPUB/snapshot views also pass
      // _viewHasPageNav() (EPUB has page navigation), but they never expose
      // PDFViewerApplication.pdfViewer and must not show the PDF loading hint.
      const pdfApp = pdfWin.PDFViewerApplication;
      if (!pdfApp?.pdfViewer) return;
      if (pdfApp.pdfDocument) return;
      const now = Date.now();
      if (state._scrollDuringLoadTS && now - state._scrollDuringLoadTS < 2000) return;
      state._scrollDuringLoadTS = now;
      this._showStatus(state, 'PDF loading…', 1500);
    } catch (_) {}
  },

  _onKeyDown(event, reader, state, pdfWin) {
    const help = this._shortcutHelpForWindow?.(reader?._window
      || reader?._iframe?.ownerDocument?.defaultView);
    if (help) { this._onShortcutHelpKeyDown(event, help); return; }
    if (state.annotationRangeEdit && (pdfWin !== state.annotationRangeEdit.pdfWin
        || !this._annotationRangeCurrent(state, state.annotationRangeEdit))) {
      this._setMode(state, 'normal');
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (state._placement) {
      if (state._placement.pdfWin === pdfWin) return this._placementKey(event, state);
      this._closePlacement(state);
    }
    if (state._readerFlash) {
      if (state._readerFlash.pdfWin === pdfWin) {
        if (this._readerFlashCurrent(state)) this._onReaderFlashKeyDown(event, state);
        else {
          this._closeReaderFlash(state, false);
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      this._closeReaderFlash(state, false);
    }
    if ((state._spacekeys && state._spacekeys.sourceWin !== pdfWin)
        || (state.activePdfWin && state.activePdfWin !== pdfWin
          && this._isReaderHintPrefix(state.mode + ':', state.keyBuffer))) {
      this._cancelSpacekeys(state);
    }
    if (state._spacekeys?.annotationKey !== undefined) this._syncSpacekeysContext(state);
    if (state._orderedVisual && state._orderedVisual.pdfWin !== pdfWin) {
      this._clearOrderedReaderVisual(state);
    }
    state.activePdfWin = pdfWin || state.activePdfWin;
    if (!event.repeat && state.mode === 'normal') this._trackReaderJump?.(reader, state, pdfWin);
    if (state.activePdfWin) {
      const split = this._readerSplitForWindow(reader, state.activePdfWin);
      if (split) state._activePanePrimary = split.primary;
    }

    // Leave native controls in reader.html in charge of their own keys.
    if (this._nativeEditableFocused(reader)) {
      this._closeReaderLinkHints?.(state);
      return;
    }
    if (this._readerPinKey?.(state, pdfWin, event)) return;
    if (this._onReaderThemePickerKeyDown(event, state)) return;
    if (this._onReaderLinkHintKeyDown?.(event, state, pdfWin)) return;

    this._onReaderFocusCueEvent?.(state, { kind: 'pdf', win: pdfWin }, event);

    if (state._outlinePicker?.pdfWin === pdfWin) {
      this._onReaderOutlinePickerKeyDown(event, state);
      return;
    }

    if (state._translationPopup) {
      this._onTranslationPopupKeyDown(event, state);
      return;
    }

    if (state.outlineExplorerOpen && this._readerOutlineExplorerFocused(state, pdfWin)) {
      const leader = state.keyBuffer?.startsWith(' ');
      const candidate = state.keyBuffer + this._keyString(event);
      const continuation = leader && Object.keys(this.getBindings()).some(binding =>
        this._bindingMatchesPrefix(binding, state.mode + ':', candidate));
      // Actual leader chords outrank tree-local keys; a canceled prefix leaves
      // j/k and bare / with the outline instead of moving the PDF underneath it.
      if (!continuation) {
        if (leader) this._cancelSpacekeys(state);
        if (this._onReaderOutlineExplorerKeyDown(event, reader, state, pdfWin)) return;
      }
    }

    if (state.marksExplorerOpen) {
      if (this._onReaderMarksExplorerKeyDown(event, reader, state, pdfWin)) {
        return;
      }
    }

    // Hint mode: user is picking a selection starting point.  Coarse stage
    // (sentence starts) → fine stage (word starts inside the sentence).
    // Typed prefixes dim the consumed letters and hide non-matching badges;
    // a full label or a uniquely matching prefix activates immediately.
    if (state.hintMode) {
      const cursorFindPrefix = state.hintTargetMode === 'cursor'
        && ['f', 'F', 't', 'T'].includes(event.key);
      const visualObjectPrefix = state.hintTargetMode === 'visual'
        && state.hintStage === 'coarse' && event.key === 'g';
      if (cursorFindPrefix) {
        if (state.hintStage === 'fine' && state.hintSelected) {
          this._activateHint(state, pdfWin, state.hintSelected);
        } else {
          this._clearVisualHints(state, pdfWin);
          this._placeCursorNearViewportCenter(state, pdfWin);
        }
      } else if (visualObjectPrefix) {
        this._clearVisualHints(state, pdfWin);
        this._placeCursorNearViewportCenter(state, pdfWin);
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
        const key = event.key;
        if (key === 'Escape') {
          if (state.hintStage === 'fine') {
            // Fine → back to coarse sentence-start hints.
            this._showVisualHints(state, pdfWin, state.hintTargetMode);
          } else {
            this._clearVisualHints(state, pdfWin);
            this._setMode(state, 'normal');
          }
        } else if (key === 'Backspace') {
          state.hintBuffer = state.hintBuffer.slice(0, -1);
          this._refreshHintBadges(state, pdfWin);
        } else if (/^[a-zA-Z]$/.test(key)) {
          const next = state.hintBuffer + key.toUpperCase();
          const matches = state.hintBadges.filter(b => b.label.startsWith(next));
          if (!matches.length) {
            state.hintBuffer = '';
            this._refreshHintBadges(state, pdfWin);
            this._showStatus(state, '✗ no hint: ' + next, 900);
            return;
          }
          state.hintBuffer = next;
          this._refreshHintBadges(state, pdfWin);
          const exact = matches.find(b => b.label === next);
          if (exact || matches.length === 1) {
            this._activateHint(state, pdfWin, exact || matches[0]);
          }
        }
        return;
      }
    }

    // Insert mode: pass through except explicitly bound single-key shortcuts.
    if (state.mode === 'insert') {
      const k = this._keyString(event);
      const action = this.getBindings()['insert:' + k];
      if (action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (action === 'exitMode') this._exitAnnotationInsert(state, reader);
        else this._executeAction(action, reader, state, pdfWin);
        return;
      }
      // While the plugin's own comment overlay is focused, keep Zotero's
      // same-window capture listener from also acting on the key (Enter
      // opens the annotation popup, Backspace deletes the annotation).
      // stopImmediatePropagation without preventDefault: the textarea still
      // receives the native keystroke.
      const t = event.target;
      if (state._commentOverlayInput && t === state._commentOverlayInput) {
        event.stopImmediatePropagation();
      }
      return;
    }

    // Ignore when a form element is focused.
    const target = event.target;
    if (target && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
      target.isContentEditable
    )) return;

    const holdSpec = this._smoothHoldSpecForEvent(event, state);
    if (holdSpec) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this._startSmoothHoldScroll(state, pdfWin, holdSpec);
      this._maybePdfLoadingStatus(state, pdfWin);
      return;
    }

    const outlineZoomKey = this._readerOutlineZoomKey(event, state, pdfWin);
    const keyStr = outlineZoomKey || this._keyString(event);
    if (!keyStr) return;

    if (state.annotationRangeEdit) {
      const edit = state.annotationRangeEdit;
      const action = this.getBindings()['visual:' + keyStr]
        || (keyStr === 'e' ? 'extendWordForward' : '');
      const motion = action.startsWith('extend') || action === 'swapVisualEnds';
      if (!motion && (event.ctrlKey || event.altKey || event.metaKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (edit.saving) return;
      // Holding Enter after accepting a Flash match must not also commit the edit.
      if (keyStr === 'enter' || keyStr === 'return') {
        if (!event.repeat) return this._saveAnnotationRange(state, edit);
        return;
      }
      if (keyStr === 'escape' || action === 'exitMode') return this._setMode(state, 'normal');
      if (/^\d$/.test(keyStr) && (keyStr !== '0' || state.countBuffer)) {
        state.countBuffer = (state.countBuffer || '') + keyStr;
        this._updateIndicator(state);
        return;
      }
      const count = Number(state.countBuffer) || 0;
      state.countBuffer = '';
      if (motion || action === 'flashVisual') {
        return this._executeAction(action, reader, state, pdfWin, count);
      }
      return;
    }

    if (keyStr === 'escape' && (state.keyBuffer?.startsWith(' ')
        || this._isReaderHintPrefix(state.mode + ':', state.keyBuffer))) {
      this._cancelSpacekeys(state);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    // Cursor f/F/t/T consumes the next literal character rather than looking
    // it up as another binding. Escape cancels the pending find in place.
    if (state.mode === 'cursor' && state.cursorFindPending) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const pending = state.cursorFindPending;
      // Zotero can deliver the command key twice through its reader
      // forwarding path.  Do not mistake that second copy for the literal
      // character argument (which made f/F/t/T appear to cancel at random).
      if (event.key === pending.motion
          && (event.repeat || Date.now() - pending.startedAt < 35)) {
        return;
      }
      state.cursorFindPending = null;
      if (keyStr !== 'escape' && !event.ctrlKey && !event.metaKey && !event.altKey
          && Array.from(event.key || '').length === 1) {
        this._cursorFindChar(
          state,
          pdfWin,
          pending.motion,
          event.key,
          pending.count
        );
      }
      this._updateIndicator(state);
      return;
    }

    const bindings = this.getBindings();
    const modePrefix = state.mode + ':';
    const directAction = bindings[modePrefix + keyStr];
    if (event.repeat && (directAction === 'mainPrevTab' || directAction === 'mainNextTab')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (state.mode === 'cursor' && !state.countBuffer && !state.keyBuffer) {
      if (['j', 'k', 'h', 'l', 'w', 'W', 'b', 'B', '$'].includes(keyStr)) {
        const now = Date.now();
        if (state.cursorLastKey === keyStr && now - state.cursorLastKeyTS < 35) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        state.cursorLastKey = keyStr;
        state.cursorLastKeyTS = now;
      }
    }

    // Accumulate a count prefix (1–9 to start, 0 to extend) in normal, cursor
    // and visual modes.  Skipped while a prefix key is pending (e.g. mark
    // chords "m1" / "`1") so digits can act as mark characters there.
    if ((state.mode === 'normal' || state.mode === 'cursor' || state.mode === 'visual')
        && !state.keyBuffer && /^\d$/.test(keyStr)) {
      if (keyStr !== '0' || state.countBuffer) {
        state.countBuffer = (state.countBuffer || '') + keyStr;
        event.preventDefault();
        event.stopImmediatePropagation();
        this._updateIndicator(state);
        return;
      }
    }

    // Mark chords (vim-style): "m<x>" set, "`<x>" jump, "dm<x>" delete,
    // "dM" delete all.  Reserved while unbound — skipped if the user binds
    // 'm' or '`' explicitly.  Chords only start from an empty keyBuffer so
    // that "<space>m" etc. still reach the binding table.
    if (state.mode === 'normal' && !bindings['normal:m'] && !bindings['normal:`']) {
      if (!state.keyBuffer && (keyStr === 'm' || keyStr === '`')) {
        state.keyBuffer = keyStr;
        state.countBuffer = '';
        this._armMarkKeyTimeout(state);
        event.preventDefault();
        event.stopImmediatePropagation();
        this._updateIndicator(state);
        return;
      }
      if (state.keyBuffer === 'm' && /^[a-z0-9]$/.test(keyStr)) {
        this._clearMarkKey(state);
        this._setMark(state, reader, pdfWin, keyStr);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (state.keyBuffer === '`' && /^[a-z0-9]$/.test(keyStr)) {
        this._clearMarkKey(state);
        this._jumpMark(state, reader, pdfWin, keyStr);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (state.keyBuffer === 'd' && keyStr === 'm') {
        state.keyBuffer = 'dm';
        this._armMarkKeyTimeout(state);
        event.preventDefault();
        event.stopImmediatePropagation();
        this._updateIndicator(state);
        return;
      }
      if (state.keyBuffer === 'd' && keyStr === 'M') {
        this._clearMarkKey(state);
        this._clearAllMarks(state, reader);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (state.keyBuffer === 'dm' && /^[a-z0-9]$/.test(keyStr)) {
        this._clearMarkKey(state);
        this._delMark(state, reader, keyStr);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }

    // Never reinterpret a pending dd as permission to delete a changed target.
    if (state.mode === 'normal' && bindings['normal:dd'] === 'deleteAnnotation') {
      const previous = state._deleteSnapshot;
      state._deleteSnapshot = !state.keyBuffer && keyStr === 'd'
        ? this._deleteTargetSnapshot(reader, pdfWin) : null;
      if (state.keyBuffer === 'd' && keyStr === 'd'
          && (!previous || previous !== this._deleteTargetSnapshot(reader, pdfWin))) {
        this._clearMarkKey(state);
        event.preventDefault();
        event.stopImmediatePropagation();
        this._showStatus(state, this._isZhLocale() ? '请重新选中一条标注' : 'Reselect one annotation');
        return;
      }
    }
    const newBuffer = state.keyBuffer + keyStr;

    const possible = Object.keys(bindings).filter(k => this._bindingMatchesPrefix(k, modePrefix, newBuffer));
    const exact    = bindings[modePrefix + newBuffer];

    if (possible.length === 0 && !exact) {
      state.keyBuffer = '';
      state.countBuffer = '';
      clearTimeout(state.keyTimeout);
      state.keyTimeout = null;
      // Retry hold scrolling after dropping an unmatched prefix. The first
      // j/k must start the same animation as a bare key, without a one-shot
      // scroll followed by a wait for the operating system's key repeat.
      const fallbackHold = this._smoothHoldSpecForEvent(event, state);
      if (fallbackHold) {
        this._hideSpacekeys(state);
        event.preventDefault();
        event.stopImmediatePropagation();
        this._startSmoothHoldScroll(state, pdfWin, fallbackHold);
        this._maybePdfLoadingStatus(state, pdfWin);
        return;
      }
      const sp = Object.keys(bindings).filter(k => this._bindingMatchesPrefix(k, modePrefix, keyStr));
      const se = bindings[modePrefix + keyStr];
      if (sp.length === 0 && !se) {
        if (outlineZoomKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this._zoomReaderPdf(state, reader, pdfWin, outlineZoomKey === 'ctrl+0'
            ? 'zoomFitWidth' : outlineZoomKey === 'ctrl+-' ? 'zoomOut' : 'zoomIn');
        }
        this._hideSpacekeys(state);
        return;
      }
      // Let the next prefix update the existing hint in place.
      event.preventDefault();
      event.stopImmediatePropagation();
      this._processBuffer(keyStr, se, sp, modePrefix, bindings, state);
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    this._processBuffer(newBuffer, exact, possible, modePrefix, bindings, state);
  },

  /**
   * Escape pressed while editing an annotation comment: save the overlay's
   * text as the official annotation comment, close the overlay,
   * return to normal mode and hand focus back to the PDF view.
   */
  async _exitAnnotationInsert(state, reader) {
    state._composing = false;
    state._composingSince = 0;
    const hadOverlay = !!(state._commentOverlay || state._commentOverlayInput);
    let saved = true;
    if (hadOverlay) {
      try { saved = await this._saveAndCloseAnnotationCommentOverlay(state, true); }
      catch (_) { saved = false; }
      if (!saved && state._commentSession) {
        this._showStatus(state, this._isZhLocale() ? '未保存。请先复制草稿，再按 Esc 将丢弃草稿'
          : 'Not saved. Copy the draft first. Esc again discards it.', 4500);
        return;
      }
    }
    if (state._disposed || state._commentSession) return;
    this._setMode(state, 'normal');
    this._restoreAnnotationDeletionFlag(state, reader);
    try {
      const targetWin = this._activeReaderPdfWin?.(reader) || state.activePdfWin || state.pdfWin;
      targetWin?.focus();
    } catch (_) {}
    if (hadOverlay) {
      this._showStatus(state, saved ? '✓ saved' : '✗ save failed', saved ? 1200 : 2500);
    }
  },

  /**
   * Hand the annotation comment over to a Zotero-native editor (annotation
   * popup or sidebar comment field) that just received focus: save and close
   * the plugin's overlay, return to normal mode, and — unlike
   * _exitAnnotationInsert — leave focus exactly where the user put it so the
   * native editor works without a focus fight.
   */
  async _handOverAnnotationInsert(state, reader) {
    state._composing = false;
    state._composingSince = 0;
    // Kill the focus watchdog before the async save so it cannot steal focus
    // back from the native editor.
    this._setMode(state, 'normal');
    this._restoreAnnotationDeletionFlag(state, reader);
    let saved = true;
    try { saved = await this._saveAndCloseAnnotationCommentOverlay(state); } catch (_) {}
    try { zvLogFile('[ZoteroVim] insert: handed over to native editor, saved=' + saved); } catch (_) {}
  },

  /**
   * Arm the pending-key timeout for mark chords ("m", "`", "dm").
   * Clears a stale prefix so a later key never mis-fires a mark command.
   */
  _armMarkKeyTimeout(state) {
    clearTimeout(state.keyTimeout);
    state.keyTimeout = setTimeout(() => {
      state.keyBuffer = '';
      state.countBuffer = '';
      this._updateIndicator(state);
    }, 1200);
  },

  /** Clear the pending mark prefix and its timeout. */
  _clearMarkKey(state) {
    clearTimeout(state.keyTimeout);
    state.keyTimeout = null;
    state.keyBuffer = '';
    state.countBuffer = '';
    this._updateIndicator(state);
  },

  _isReaderAnnotationPrefix(modePrefix, buffer) {
    return !!buffer?.startsWith('z') && (modePrefix === 'normal:' || modePrefix === 'visual:');
  },

  _isReaderHintPrefix(modePrefix, buffer) {
    if (modePrefix === 'normal:' && (buffer === '[' || buffer === ']')) return true;
    return this._isReaderAnnotationPrefix(modePrefix, buffer);
  },

  _processBuffer(buffer, exact, possible, modePrefix, bindings, state) {
    clearTimeout(state.keyTimeout);
    state.keyTimeout = null;
    const longerPossible = possible.filter(k => k.length > modePrefix.length + buffer.length);
    const leader = buffer.startsWith(' ');

    if (exact && longerPossible.length === 0) {
      state.keyBuffer = '';
      const count = state.countBuffer ? parseInt(state.countBuffer, 10) : 0;
      state.countBuffer = '';
      this._updateIndicator(state);   // clear buffer display before action
      this._hideSpacekeys(state);
      state.executeAction(bindings[modePrefix + buffer], count);
      return;
    }
    if (exact && longerPossible.length > 0) {
      state.keyBuffer = buffer;
      this._updateIndicator(state);
      this._updateSpacekeys(state, modePrefix);
      state.keyTimeout = setTimeout(() => {
        state.keyBuffer = '';
        const count = state.countBuffer ? parseInt(state.countBuffer, 10) : 0;
        state.countBuffer = '';
        this._updateIndicator(state);
        this._hideSpacekeys(state);
        state.executeAction(exact, count);
      }, leader ? this.getSpacekeysTimeout() : 800);
      return;
    }
    if (!exact && possible.length > 0) {
      state.keyBuffer = buffer;
      this._updateIndicator(state);   // show pending buffer (e.g. "z" waiting for next key)
      this._updateSpacekeys(state, modePrefix);
      state.keyTimeout = setTimeout(() => {
        state.keyBuffer = '';
        state._deleteSnapshot = null;
        state.countBuffer = '';
        this._updateIndicator(state);
        this._hideSpacekeys(state);
      }, leader || this._isReaderHintPrefix(modePrefix, buffer)
        ? this.getSpacekeysTimeout() : 1200);
      return;
    }
    state.keyBuffer = '';
    state.countBuffer = '';
    this._updateIndicator(state);
    this._hideSpacekeys(state);
  },

  _keyString(event) {
    const key = event.key;
    if (!key || key === 'Dead' || key === 'Unidentified') return '';
    if (['Control', 'Alt', 'Meta', 'Shift', 'CapsLock'].includes(key)) return '';
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('ctrl');
    if (event.altKey) parts.push('alt');
    parts.push(key.length === 1 ? key : key.toLowerCase());
    return parts.join('+');
  },

  /** Recognize Zotero's PDF zoom keys while the pane's outline owns keyboard input. */
  _readerOutlineZoomKey(event, state, pdfWin) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing
        || event.key === 'Dead'
        || state.mode !== 'normal' || !state.outlineExplorerOpen
        || state._outlineExplorerPdfWin !== pdfWin || !state._outlineExplorerOverlay?.isConnected
        || !pdfWin?.PDFViewerApplication?.pdfDocument || !pdfWin.PDFViewerApplication.pdfViewer) {
      return '';
    }
    const { key, code, shiftKey } = event;
    if (key === '+' || key === '＋' || code === 'NumpadAdd') return 'ctrl++';
    if (key === '=' || key === '＝' || code === 'Equal') return shiftKey ? 'ctrl++' : 'ctrl+=';
    if (!shiftKey && (key === '-' || key === '－' || code === 'Minus'
        || code === 'NumpadSubtract')) return 'ctrl+-';
    if (!shiftKey && (key === '0' || key === '０' || code === 'Digit0')) return 'ctrl+0';
    return '';
  },

  /**
   * Whether vim would consume the given key in the reader's current mode —
   * i.e. the key is an exact binding or a prefix of one.  Used to decide
   * whether Zotero's forwarded keydown (KeyboardManager) should be allowed to
   * handle the key too (Read Aloud, hand/pointer tools, find, …).
   */
  _readerConsumesKey(state, keyStr, pdfWin = null) {
    if (!keyStr) return false;
    if (state._readerPin?.focused && (!pdfWin || pdfWin === state._readerPin.pdfWin)) return true;
    if (state.annotationRangeEdit && !/^(ctrl|alt)\+/.test(keyStr)) return true;
    if (this._shortcutHelpForWindow?.(state.reader?._window
        || state.reader?._iframe?.ownerDocument?.defaultView)) return true;
    if (keyStr === 'escape' && (state.keyBuffer?.startsWith(' ')
        || this._isReaderHintPrefix(state.mode + ':', state.keyBuffer))) return true;
    if (state._outlinePicker && (!pdfWin || state._outlinePicker.pdfWin === pdfWin)) return true;
    if (state._placement && (!pdfWin || state._placement.pdfWin === pdfWin)) return true;
    if (state._readerFlash && (!pdfWin || state._readerFlash.pdfWin === pdfWin)) return true;
    if (this._readerThemePickerOwnsKey(state, keyStr)) return true;
    if (this._readerLinkHintOwnsKey?.(state, keyStr, pdfWin)) return true;
    if (state.outlineExplorerOpen && this._readerOutlineExplorerFocused(state, pdfWin)) return true;
    if (state._translationPopup) return true;
    if (state.mode === 'insert') {
      if (this.getBindings()['insert:' + keyStr]) return true;
      // While editing an annotation comment the plugin traps printable
      // characters, Backspace/Delete and Enter itself (Zotero's focus
      // machinery prevents the editor from receiving real keydowns) — keep
      // Zotero's KeyboardManager from also acting on them (toggling the
      // pointer tool on 's', deleting annotations on Backspace/Delete, …).
      // This also stays active during IME composition (the composition is
      // browser-managed; consuming the forwarded copies only suppresses
      // Zotero's shortcuts) and during stuck sessions.
      if (state.lastAnnotationKey
          && (keyStr.length === 1 || keyStr === 'backspace'
              || keyStr === 'delete' || keyStr === 'enter')) return true;
      return false;
    }
    // The marks explorer overlay consumes every key.
    if (state.marksExplorerOpen) return true;
    // f/F/t/T owns exactly one following key, including keys Zotero would
    // otherwise forward to its KeyboardManager (for example r/read-aloud).
    if (state.mode === 'cursor' && state.cursorFindPending) return true;
    // A pending mark prefix ("m", "`", "dm") means the next alphanumeric key
    // is consumed as a mark character — do not forward it to Zotero (which
    // would e.g. toggle the pointer tool on "ms").
    if (state.mode === 'normal' && state.keyBuffer
        && (state.keyBuffer === 'm' || state.keyBuffer === '`' || state.keyBuffer === 'dm')
        && /^[a-z0-9]$/.test(keyStr)) return true;
    // "dM" deletes all marks — the "M" is consumed by the mark chord.
    if (state.mode === 'normal' && state.keyBuffer === 'd' && keyStr === 'M') return true;
    const modePrefix = state.mode + ':';
    const bindings = this.getBindings();
    // Chord suffixes must also be blocked before Zotero's direct forwarding
    // callback runs (including layout commands such as <space>s).
    const buffers = state.keyBuffer ? [state.keyBuffer + keyStr, keyStr] : [keyStr];
    return buffers.some(buffer => bindings[modePrefix + buffer]
      || Object.keys(bindings).some(k => this._bindingMatchesPrefix(k, modePrefix, buffer)));
  },

  _bindingMatchesPrefix(bindingKey, modePrefix, buffer) {
    if (!bindingKey.startsWith(modePrefix)) return false;
    const tail = bindingKey.slice(modePrefix.length);
    if (!tail.startsWith(buffer)) return false;

    // Prevent single-letter keys like "c" from waiting on ctrl/alt combos
    // such as "ctrl+d" due naive string prefix overlap.
    if (!buffer.includes('+') && buffer.length === 1 && /^[A-Za-z]$/.test(buffer)) {
      if (tail.startsWith('ctrl+') || tail.startsWith('alt+')) return false;
    }
    return true;
  },

  // ── Action dispatcher ─────────────────────────────────────────────────────

  _annotationStyleForAction(action) {
    if (action === 'recolorBlack') return { type: 'recolor', color: '#000000' };
    const match = /^(highlight|underline|recolor)([A-Z][a-z]+)$/.exec(action);
    const colorName = match?.[2].toLowerCase();
    return Object.hasOwn(this.COLORS, colorName)
      ? { type: match[1], color: this.COLORS[colorName] } : null;
  },

  _executeAction(action, reader, state, pdfWin, count = 0) {
    try {
      state._readerJumpRequest = null;
      this._closeReaderLinkHints?.(state);
      Zotero.debug('[ZoteroVim] Action: ' + action + ' (mode:' + state.mode + ', count:' + count + ')');

      if (action === 'openSettings') {
        this._openSettings(state, reader._window || reader._iframe?.ownerDocument?.defaultView,
          pdfWin);
        return;
      }
      if (action === 'showShortcutHelp') {
        this._openShortcutHelp(state,
          reader._window || reader._iframe?.ownerDocument?.defaultView, pdfWin);
        return;
      }
      if (action === 'openCommandPalette') {
        if (state.mode === 'normal') {
          this._openShortcutHelp(state,
            reader._window || reader._iframe?.ownerDocument?.defaultView, pdfWin, true);
        }
        return;
      }

      if (this._handleReaderSidebarAction(state, reader, pdfWin, action)) {
        return;
      }

      if (action === 'repeatLastChange') {
        const last = state.lastReaderChange;
        if (!last) {
          this._showStatus(state, 'No change to repeat', 1200);
          return;
        }
        this._executeAction(last.action, reader, state, pdfWin, count || last.count);
        return;
      }

      const style = this._annotationStyleForAction(action);
      if (style) {
        const { type, color } = style;
        if (state.mode !== 'normal' && type !== 'recolor') {
          if (this._readerChangeTargetAvailable(action, reader, state, pdfWin)) {
            state.lastReaderChange = { action, count };
          }
          return this._annotateSelection(state, reader, pdfWin, type, color);
        }
        const target = this._annotationStyleTarget(state, reader);
        if (!target) {
          if (action === 'recolorBlack') return;
          if ((action === 'highlightBlue' || action === 'recolorBlue')
              && !reader?._internalReader?._state?.selectedAnnotationIDs?.length) {
            this._scrollToPagePosition(pdfWin, 'bottom');
          } else {
            this._showStatus(state, this._isZhLocale()
              ? '✗ 请先选中一个可编辑的标注' : '✗ Select an editable annotation', 2000);
          }
          return;
        }
        const textAnnotation = target.annotationType === 'text';
        if (action === 'recolorBlack' && !textAnnotation) return;
        if (textAnnotation && type === 'underline') return;
        const recolor = type === 'recolor' || textAnnotation;
        if (!recolor && !this._canConvertAnnotation(target)) {
          this._showStatus(state, this._isZhLocale()
            ? '请选择一条高亮或下划线' : 'Select a highlight or underline', 1800);
          return;
        }
        state.lastReaderChange = { action, count };
        return this._styleAnnotation(state, reader, target, color, recolor ? null : type);
      }

      if (action === 'addNote'
          && this._readerChangeTargetAvailable(action, reader, state, pdfWin)) {
        state.lastReaderChange = { action, count };
      }

      const step = this.getScrollStep();
      const getContainer = () => this._getScrollContainer(pdfWin);
      const scrollBy  = (dy, opts) => this._scrollContainerBy(getContainer(), 0, dy, opts);
      const scrollXBy = (dx, opts) => this._scrollContainerBy(getContainer(), dx, 0, opts);
      const viewportH = () => { try { return getContainer()?.clientHeight || 600; } catch (_) { return 600; } };
      // Count prefixes (e.g. `3j`, `5l`, `2ctrl+f`) multiply the step or page
      // count; `G`/`gg` with a count jump to that page number.
      const n = Math.max(1, count || 1);

      // Scrolling and page navigation clear the plugin's last annotation jump.
      const clearAnnotation = () => { state.lastAnnotationKey = null; };

      // While the PDF document is still loading there is nothing rendered to
      // scroll — give feedback so the plugin's aliveness is visible (the
      // injection itself completes in milliseconds; the wait is PDF.js).
      if ([
        'scrollDown', 'scrollUp', 'scrollLeft', 'scrollRight',
        'halfPageDown', 'halfPageUp', 'fullPageDown', 'fullPageUp',
        'scrollTop', 'scrollCenter', 'scrollBottom',
      ].includes(action)) {
        this._maybePdfLoadingStatus(state, pdfWin);
      }

      switch (action) {
        case 'zoomIn':
        case 'zoomOut':
        case 'zoomFitPage':
        case 'zoomFitWidth':
        case 'zoomReset':
          this._zoomReaderPdf(state, reader, pdfWin, action);
          break;

        case 'scrollDown':    clearAnnotation(); scrollBy(step * n);                      break;
        case 'scrollUp':      clearAnnotation(); scrollBy(-step * n);                     break;
        case 'scrollLeft':    clearAnnotation(); scrollXBy(-step * n);                    break;
        case 'scrollRight':   clearAnnotation(); scrollXBy(step * n);                     break;
        case 'halfPageDown':  clearAnnotation(); scrollBy(Math.round(viewportH() / 2) * n, { smooth: true }); break;
        case 'halfPageUp':    clearAnnotation(); scrollBy(-Math.round(viewportH() / 2) * n, { smooth: true });break;
        case 'fullPageDown':  clearAnnotation(); scrollBy(viewportH() * n, { smooth: true });               break;
        case 'fullPageUp':    clearAnnotation(); scrollBy(-viewportH() * n, { smooth: true });              break;
        case 'scrollTop':    clearAnnotation(); this._scrollToPagePosition(pdfWin, 'top');    break;
        case 'scrollCenter': clearAnnotation(); this._scrollToPagePosition(pdfWin, 'center'); break;
        case 'scrollBottom': clearAnnotation(); this._scrollToPagePosition(pdfWin, 'bottom'); break;
        case 'navigateBack':
        case 'navigateForward':
          this._navigateReaderHistory(reader, state, pdfWin, action === 'navigateForward', n);
          break;

        case 'prevPage':
          clearAnnotation();
          if (!this._viewHasPageNav(reader)) {
            this._showStatus(state, '✗ Page navigation not supported here', 1500);
            break;
          }
          for (let i = 0; i < n; i++) {
            try { reader._internalReader.navigateToPreviousPage(); } catch (e) {
              Zotero.debug('[ZoteroVim] prevPage: ' + e); break; }
          }
          break;
        case 'nextPage':
          clearAnnotation();
          if (!this._viewHasPageNav(reader)) {
            this._showStatus(state, '✗ Page navigation not supported here', 1500);
            break;
          }
          for (let i = 0; i < n; i++) {
            try { reader._internalReader.navigateToNextPage(); } catch (e) {
              Zotero.debug('[ZoteroVim] nextPage: ' + e); break; }
          }
          break;
        case 'firstPage':
          clearAnnotation();
          if (!this._viewHasPageNav(reader)) {
            // Snapshot-like views have no pages: gg scrolls to the top.
            const c = getContainer();
            if (c) this._scrollContainerTo(c, 0);
            break;
          }
          if (count > 0) {
            try {
              const readerWin = reader._iframeWindow;
              const navigation = reader._internalReader?.navigate?.(
                Components.utils.cloneInto({ pageIndex: count - 1 }, readerWin));
              this._recordReaderHistoryPoint(reader, state, pdfWin, navigation);
            } catch (e) {
              Zotero.debug('[ZoteroVim] goToPage: ' + e); }
          } else {
            try { reader._internalReader.navigateToFirstPage(); } catch (e) {
              Zotero.debug('[ZoteroVim] firstPage: ' + e); }
            this._recordReaderHistoryPoint(reader, state, pdfWin);
          }
          break;
        case 'lastPage':
          clearAnnotation();
          if (!this._viewHasPageNav(reader)) {
            // Snapshot-like views have no pages: G scrolls to the bottom.
            const c = getContainer();
            if (c) this._scrollContainerTo(c, Math.max(0, (c.scrollHeight || 0) - (c.clientHeight || 0)));
            break;
          }
          if (count > 0) {
            try {
              const readerWin = reader._iframeWindow;
              const navigation = reader._internalReader?.navigate?.(
                Components.utils.cloneInto({ pageIndex: count - 1 }, readerWin));
              this._recordReaderHistoryPoint(reader, state, pdfWin, navigation);
              Zotero.debug('[ZoteroVim] navigate pageIndex=' + (count - 1));
            } catch (e) {
              Zotero.debug('[ZoteroVim] goToPage: ' + e); }
          } else {
            try { reader._internalReader.navigateToLastPage(); } catch (e) {
              Zotero.debug('[ZoteroVim] lastPage: ' + e); }
            this._recordReaderHistoryPoint(reader, state, pdfWin);
          }
          break;

        case 'openSearch':      this._openSearch(reader);                   break;
        case 'searchWordForward':
          this._searchWordUnderCursor(state, reader, pdfWin, false);
          break;
        case 'searchWordBackward':
          this._searchWordUnderCursor(state, reader, pdfWin, true);
          break;
        case 'prevAnnotation':  this._navigateAnnotation(state, reader, -1, pdfWin); break;
        case 'nextAnnotation':  this._navigateAnnotation(state, reader, +1, pdfWin); break;
        case 'prevCitation':
        case 'nextCitation':
          this._cycleReaderCitation(state, reader, pdfWin, action === 'nextCitation' ? n : -n);
          break;
        case 'prevBookmark':
        case 'nextBookmark':
          this._traverseReaderTargets(state, reader, pdfWin, 'bookmark',
            action === 'nextBookmark' ? 1 : -1);
          break;
        case 'prevHeading':
        case 'nextHeading':
        case 'prevFigure':
        case 'nextFigure':
        case 'prevTable':
        case 'nextTable':
          this._traverseReaderTargets(state, reader, pdfWin,
            action.slice(4).toLowerCase(), action.startsWith('next') ? 1 : -1);
          break;
        case 'editAnnotation':
          if (this.isModeEnabled('insert')) {
            this._setMode(state, 'insert');
            this._enterAnnotationInsertMode(state, reader)
              .catch(e => Zotero.debug('[ZoteroVim] _enterAnnotationInsertMode error: ' + e));
          }
          break;
        case 'deleteAnnotation':  return this._deleteAnnotation(state, reader);
        case 'filterYellow':    this._filterByColor(state, reader, this.COLORS.yellow); break;
        case 'filterRed':       this._filterByColor(state, reader, this.COLORS.red);    break;
        case 'filterGreen':     this._filterByColor(state, reader, this.COLORS.green);  break;
        case 'filterBlue':      this._filterByColor(state, reader, this.COLORS.blue);   break;
        case 'filterPurple':    this._filterByColor(state, reader, this.COLORS.purple); break;
        case 'filterClear':     this._filterByColor(state, reader, null);               break;
        case 'yankAnnotation':        this._yankAnnotation(state, reader);          break;
        case 'yankAnnotationComment': this._yankAnnotationComment(state, reader);  break;
        case 'yankParagraph':         this._yankParagraph(state, pdfWin);           break;
        case 'clearSearch':       this._clearSearch(reader, pdfWin, state);  break;
        case 'findNext':
          if (!this._isSearchActive(reader)) {
            this._showStatus(state, 'No active search — press / to search', 1500);
            break;
          }
          try { reader._internalReader?.findNext?.(); } catch (e) {
            Zotero.debug('[ZoteroVim] findNext: ' + e); }
          break;
        case 'findPrevious':
          if (!this._isSearchActive(reader)) {
            this._showStatus(state, 'No active search — press / to search', 1500);
            break;
          }
          try { reader._internalReader?.findPrevious?.(); } catch (e) {
            Zotero.debug('[ZoteroVim] findPrevious: ' + e); }
          break;

        case 'toggleReaderBodyText':
          this._toggleReaderBodyText(state, pdfWin);
          break;
        case 'followReaderLink':
          void this._openReaderLinkHints(state, reader, pdfWin);
          break;

        case 'enterVisual':
          if (this.isModeEnabled('visual')) this._enterVisualMode(state, pdfWin);
          break;
        case 'enterCursor':
          if (this.isModeEnabled('cursor')) this._enterCursorMode(state, pdfWin);
          break;
        case 'flashCursor':
        case 'flashVisual': {
          const mode = action === 'flashCursor' ? 'cursor' : 'visual';
          if (state.mode === 'normal' || state.mode === mode) {
            this._openReaderFlash(state, pdfWin, mode);
          }
          break;
        }
        case 'enterInsert':
          if (this.isModeEnabled('insert')) {
            this._setMode(state, 'insert');
            // If an annotation is currently selected, focus its comment field
            // (in-page popup flow).  The key survives scrolls via Zotero's
            // own selection state (lastAnnotationKey is cleared by scrolling).
            if (this._selectedAnnotationKey(state, reader)) {
              this._enterAnnotationInsertMode(state, reader)
                .catch(e => Zotero.debug('[ZoteroVim] _enterAnnotationInsertMode error: ' + e));
            }
          }
          break;
        case 'exitMode':
          this._setMode(state, 'normal');
          try { pdfWin.getSelection()?.removeAllRanges(); } catch (_) {}
          break;

      // Visual selection via caretPositionFromPoint (j/k)
      // and Selection.modify() for character/word/paragraph.
        case 'extendDown':              this._extendByLine(state, pdfWin, +1, n);          break;
        case 'extendUp':                this._extendByLine(state, pdfWin, -1, n);          break;
        case 'extendRight':             this._extendByChar(state, pdfWin, +1, n);          break;
        case 'extendLeft':              this._extendByChar(state, pdfWin, -1, n);          break;
        case 'extendWordForward':        this._extendByWord(state, pdfWin, 'forward', n);   break;
        case 'extendWordBackward':       this._extendByWord(state, pdfWin, 'backward', n);  break;
        case 'extendLineStart':          this._extendToLineBoundary(state, pdfWin, false);      break;
        case 'extendLineEnd':            this._extendToLineBoundary(state, pdfWin, true);       break;
        case 'extendSentenceForward':    this._extendBySentence(state, pdfWin, +1, n);         break;
        case 'extendSentenceBackward':   this._extendBySentence(state, pdfWin, -1, n);         break;
        case 'extendParagraphForward':   this._extendByParagraph(state, pdfWin, +1, n);        break;
        case 'extendParagraphBackward':  this._extendByParagraph(state, pdfWin, -1, n);        break;
        case 'visualInnerWord':
          this._selectVisualTextObject(state, pdfWin, 'word');
          break;
        case 'visualInnerDoubleQuote':
          this._selectVisualTextObject(state, pdfWin, '"');
          break;
        case 'visualInnerParen':
          this._selectVisualTextObject(state, pdfWin, '(');
          break;
        case 'visualInnerBracket':
          this._selectVisualTextObject(state, pdfWin, '[');
          break;
        case 'visualInnerBrace':
          this._selectVisualTextObject(state, pdfWin, '{');
          break;

        case 'adjustAnnotation': {
          const item = this._selectedAnnotation(state, reader);
          if (item && this._canConvertAnnotation(item)) {
            return this._startAnnotationRangeEdit(state, reader, pdfWin, item);
          }
          return this._startPlacement(state, reader, pdfWin, action);
        }
        case 'placeNote':
        case 'placeText':
        case 'composeText':
        case 'placeArea':
          return this._startPlacement(state, reader, pdfWin, action);
        case 'addNote':
          return this._annotateSelection(state, reader, pdfWin, 'highlight',
            this.getDefaultHighlightColor(), { focusComment: true });
        case 'copySelection':    this._copySelection(state, pdfWin);                           break;
        case 'translateSelection':
          this._translateSelection(state, reader, pdfWin)
            .catch(e => Zotero.debug('[ZoteroVim] _translateSelection error: ' + e));
          break;
        case 'searchSelection':  this._searchSelection(state, reader, pdfWin);                 break;
        case 'swapVisualEnds':   this._swapVisualEnds(state, pdfWin);                          break;

      // Cursor mode navigation
        case 'cursorDown':            this._cursorMoveLine(state, pdfWin, +1, count);          break;
        case 'cursorUp':              this._cursorMoveLine(state, pdfWin, -1, count);          break;
        case 'cursorLeft':            this._cursorMoveByGranularity(state, pdfWin, 'backward', 'character', count); break;
        case 'cursorRight':           this._cursorMoveByGranularity(state, pdfWin, 'forward', 'character', count);  break;
        case 'cursorWordForward':     this._cursorMoveByGranularity(state, pdfWin, 'forward', 'word', count);       break;
        case 'cursorBigWordForward':  this._cursorMoveByGranularity(state, pdfWin, 'forward', 'bigword', count);    break;
        case 'cursorWordBackward':    this._cursorMoveByGranularity(state, pdfWin, 'backward', 'word', count);      break;
        case 'cursorBigWordBackward': this._cursorMoveByGranularity(state, pdfWin, 'backward', 'bigword', count);   break;
        case 'cursorLineStart':       this._cursorMoveToLineBoundary(state, pdfWin, false);                          break;
        case 'cursorLineEnd':         this._cursorMoveToLineBoundary(state, pdfWin, true);                           break;
        case 'cursorFindForward':     this._beginCursorFind(state, 'f', count); break;
        case 'cursorFindBackward':    this._beginCursorFind(state, 'F', count); break;
        case 'cursorTillForward':     this._beginCursorFind(state, 't', count); break;
        case 'cursorTillBackward':    this._beginCursorFind(state, 'T', count); break;
        case 'cursorToVisual':        this._cursorToVisual(state, pdfWin);                      break;

      // Delegate main-window actions from reader context
        case 'mainFuzzyAll':
        case 'mainFuzzyCollection':
        case 'mainTabPick':
        case 'mainNotesLayout':
        case 'toggleReaderNotesSidebar':
        case 'mainYankCitekey':
        case 'mainOpenPDF':
        case 'mainClosePDF':
        case 'mainPrevTab':
        case 'mainNextTab':
          this._delegateToMainWindow(action, count, reader); break;

        case 'toggleReaderSplitHorizontal':
          this._toggleReaderSplit(state, reader, 'horizontal'); break;
        case 'toggleReaderSplitVertical':
          this._toggleReaderSplit(state, reader, 'vertical'); break;
        case 'openReaderThemePicker':
          this._openReaderThemePicker(state, reader, pdfWin); break;
        case 'toggleReaderSpread':
          this._setReaderSpreadMode(state, reader, pdfWin, 'toggle'); break;
        case 'toggleReaderSpreadParity':
          this._setReaderSpreadMode(state, reader, pdfWin, 'parity'); break;
        case 'toggleReadingMode':
          this._toggleReaderReadingMode(state, reader, pdfWin)
            .catch(e => Zotero.debug('[ZoteroVim] toggleReadingMode error: ' + e));
          break;
        case 'setReaderSinglePage':
          this._setReaderSpreadMode(state, reader, pdfWin, 0); break;
        case 'setReaderOddSpread':
          this._setReaderSpreadMode(state, reader, pdfWin, 1); break;
        case 'setReaderEvenSpread':
          this._setReaderSpreadMode(state, reader, pdfWin, 2); break;
        case 'focusReaderSplitLeft':
          this._focusReaderSplit(state, reader, 'left', pdfWin); break;
        case 'focusReaderSplitDown':
          this._focusReaderSplit(state, reader, 'down', pdfWin); break;
        case 'focusReaderSplitUp':
          this._focusReaderSplit(state, reader, 'up', pdfWin); break;
        case 'focusReaderSplitRight':
          this._focusReaderSplit(state, reader, 'right', pdfWin); break;

        default: Zotero.debug('[ZoteroVim] Unknown action: ' + action);
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _executeAction error (' + action + '): ' + e);
    }
  },

  _handleReaderSidebarAction(state, reader, pdfWin, action) {
    if (!pdfWin) return false;

    if (action === 'toggleReaderSidebarOutline') {
      this._toggleReaderOutlineExplorer(state, reader, pdfWin);
      return true;
    }

    if (action === 'toggleMarksExplorer') {
      this._toggleReaderMarksExplorer(state, reader, pdfWin);
      return true;
    }

    if (action === 'focusReaderSidebar') {
      this._focusReaderOutlineExplorer(state, reader, pdfWin);
      return true;
    }

    if (action === 'readerOutlinePick') {
      this._openReaderOutlinePicker(state, reader, pdfWin);
      return true;
    }

    if (action === 'restoreReaderVisual') {
      this._restoreReaderVisual(state, pdfWin);
      return true;
    }
    if (action === 'readerJumpPicker') {
      this._openReaderJumpPicker(state, reader, pdfWin);
      return true;
    }
    if (action === 'pinReaderRegion') {
      this._startPlacement(state, reader, pdfWin, action);
      return true;
    }
    if (['pinReaderPage', 'toggleReaderPin', 'clearReaderPin', 'zoomReaderPinIn',
      'zoomReaderPinOut', 'focusReaderPin', 'nextReaderPin', 'prevReaderPin',
      'clearAllReaderPins', 'readerPinPicker', 'renameReaderPin'].includes(action)) {
      this._readerPinCommand(state, pdfWin, action);
      return true;
    }

    if (action === 'readerPageGrid') {
      this._openReaderPageGrid(state, reader, pdfWin);
      return true;
    }

    if (action === 'readerCaptionPick' || action === 'readerReferencePick') {
      this._openReaderOutlinePicker(state, reader, pdfWin, false,
        action === 'readerCaptionPick' ? 'captions' : 'references');
      return true;
    }

    const outline = state._outlineExplorerOverlay;
    if (state.outlineExplorerOpen && outline?.isConnected
        && state._outlineExplorerPdfWin === pdfWin) {
      if (action === 'focusReaderSplitLeft') {
        const ir = reader?._internalReader;
        if (this._readerOutlineExplorerFocused(state, pdfWin)
            && ir?.splitType === 'vertical' && ir._secondaryView?._iframeWindow === pdfWin
            && ir._primaryView?._iframeWindow) {
          // The right tree is left of its PDF but still right of the other
          // pane. Let normal split navigation continue one region left.
          return false;
        }
        this._focusReaderOutlineExplorer(state, reader, pdfWin);
        return true;
      }
      if (action === 'focusReaderSplitRight'
          && this._readerOutlineExplorerFocused(state, pdfWin)) {
        this._focusReaderOutlineBody(state, pdfWin);
        return true;
      }
    }

    if (!state.outlineExplorerOpen || !this._readerOutlineExplorerFocused(state, pdfWin)) return false;

    switch (action) {
      case 'scrollDown':
        this._moveReaderOutlineExplorer(state, +1);
        return true;
      case 'scrollUp':
        this._moveReaderOutlineExplorer(state, -1);
        return true;
      case 'nextPage':
        this._toggleReaderOutlineExplorerNode(state, true);
        return true;
      case 'prevPage':
        this._toggleReaderOutlineExplorerNode(state, false);
        return true;
      case 'editAnnotation':
        this._activateReaderOutlineExplorer(state, reader, pdfWin);
        return true;
      case 'exitMode':
        this._closeReaderOutlineExplorer(state, pdfWin);
        return true;
      default:
        return false;
    }
  },
};
