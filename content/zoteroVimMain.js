/* global Zotero, Components, Services */
/* eslint-disable no-unused-vars */

const ITEM_PICKER_TYPES = [
  ['regular', 'References', '文献'],
  ['any', 'Any item', '任意条目'],
  ['top', 'Top-level', '顶级条目'],
  ['attachment', 'Attachments', '附件'],
  ['note', 'Notes', '笔记'],
  ['annotation', 'Annotations', '批注'],
];

/**
 * Zotero Vim Plus — main-window methods: window injection, note
 * editor, split views, fuzzy picker, notes layout. Loaded by
 * bootstrap.js after zoteroVim.js and zoteroVimReader.js.
 */

Object.assign(ZoteroVim, {
  // ── Main window injection ─────────────────────────────────────────────────

  _injectIntoMainWindow(win) {
    Zotero.debug('[ZoteroVim] Injecting into main window');
    this._attachTheme(win.document);

    const statusEl = this._createStatusIndicator(win.document, 'zv-main-status', 99999);

    const mainWinState = {
      mode: 'main',
      win,
      keyBuffer: '',
      countBuffer: '',
      keyTimeout: null,
      indicatorEl: null,    // _updateIndicator no-ops for main window
      statusEl,
      activePanelFocus: 'items',  // 'items' | 'collections'
      pickerOpen: false,
      _pickerOverlay: null,
      _pickerInput: null,
      _pickerResults: null,
      _pickerFiltered: [],
      _pickerItems: [],
      _pickerSelected: 0,
      _pickerPointer: null,
      _pickerWin: win,
      _pickerCleanup: null,
      _pickerPrevFocus: null,      // element focused before the picker opened
      _pickerPrevFocusWin: null,   // innermost focused window (e.g. PDF iframe)
      notesLayoutOpen: false,
      _notesOverlay: null,
      _notesStatusEl: null,
      _notesListPane: null,
      _notesPreviewPane: null,
      _notesFocusPane: 'list',
      _notesNavRows: [],
      _notesSelected: 0,
      _notesHintBuffer: '',
      _notesHintTimer: null,
      _notesCmdBuffer: '',
      _notesCmdTimer: null,
      _lastDedupedAction: '',
      _lastDedupedActionTS: 0,
      _contextNoteEditorWin: null,
      _contextNoteEditorDoc: null,
      _contextNoteEditorKeyHandler: null,
      _contextNoteEditorInputHandler: null,
      _contextNoteConsumedInput: null,
      _contextNoteKeyHandling: false,
      _contextNoteDismissedSlashPalette: false,
      _contextNoteSlashPaletteSuspension: null,
      _contextNoteLineNumbers: null,
      _contextNoteMode: 'normal',
      _contextNoteKeyBuffer: '',
      _contextNoteMainBuffer: '',
      _contextNoteCountBuffer: '',
      _contextNoteOperatorCountBuffer: '',
      _contextNoteKeyTimeout: null,
      _contextNoteLastYank: '',
      _contextNoteRegisterType: 'character',
      _contextNoteLastFind: null,
      _contextNoteSearch: null,
      _contextNoteSearchUI: null,
      _contextNotePendingUI: null,
      _contextNoteVisual: null,
      _contextNoteLastVisual: null,
      executeAction: null,  // set below
      cleanup: () => {},
    };
    mainWinState.executeAction = (action, count) =>
      this._executeMainAction(action, win, mainWinState, count);
    this._mainWindowState.set(win, mainWinState);
    this._initNoteDiagnostics?.(win, mainWinState);

    const readerScanHandler = () => {
      this._syncShortcutHelp?.(mainWinState);
      this._syncSpacekeysContext(mainWinState);
      const hints = mainWinState._mainLibraryHints;
      if (hints && !this._mainLibraryHintsCurrent(win, hints)) {
        this._clearMainLibraryHints(mainWinState);
      }
      this._syncWorksetMarkers?.(win, mainWinState);
      this._rescanSelectedReader(win);
      this._syncMainContextNoteListener(win, mainWinState);
    };
    readerScanHandler();
    const readerScanTimer = win.setInterval(readerScanHandler, 1000);
    // Startup burst: catch readers restored during Zotero initialization as
    // soon as their tabs exist, before the 1 s interval ticks.
    for (let i = 1; i <= 4; i++) {
      win.setTimeout(readerScanHandler, i * 250);
    }

    const keyHandler = (e) => this._onMainKeyDown(e, win, mainWinState);
    win.document.addEventListener('keydown', keyHandler, true);

    // Window-level capture listener while the picker is open: window capture
    // runs before ANY document listener, so picker keys (Ctrl+j/k, arrows,
    // Ctrl+o, Ctrl+y, Enter, Escape) are handled even if something at the
    // document level would otherwise swallow them (e.g. browser-style
    // shortcuts such as Ctrl+j).  _onPickerKeyDown guards re-entrancy with
    // the _zvPickerHandled flag.
    const pickerWindowKeyHandler = (e) => {
      const help = this._shortcutHelpForWindow?.(win);
      if (help) { this._onShortcutHelpKeyDown(e, help); return; }
      if (mainWinState.pickerOpen) this._onPickerKeyDown(e, win, mainWinState);
    };
    win.addEventListener('keydown', pickerWindowKeyHandler, true);

    mainWinState.cleanup = () => {
      this._cancelLibrarySearch?.(mainWinState);
      this._clearMainLibraryHints?.(mainWinState);
      mainWinState._libraryWorkset?.clear();
      this._clearWorksetMarkers?.(mainWinState);
      this._closeShortcutHelp?.(mainWinState, false);
      this._cancelSpacekeys(mainWinState);
      win.clearInterval(readerScanTimer);
      this._clearNoteDiagnostics?.(mainWinState);
      win.removeEventListener('keydown', pickerWindowKeyHandler, true);
      win.document.removeEventListener('keydown', keyHandler, true);
      this._closeFuzzyPicker(win, mainWinState);
      this._closeMainNotesLayout(win, mainWinState);
      this._clearMainContextNoteListener(mainWinState);
      clearTimeout(mainWinState.keyTimeout);
      clearTimeout(mainWinState._statusTimer);
      clearTimeout(mainWinState._notesHintTimer);
      clearTimeout(mainWinState._notesCmdTimer);
      clearTimeout(mainWinState._contextNoteKeyTimeout);
      try { statusEl.remove(); } catch (_) {}
    };
  },

  _onMainKeyDown(e, win, winState) {
    const help = this._shortcutHelpForWindow?.(win);
    if (help) { this._onShortcutHelpKeyDown(e, help); return; }
    if (e._zvNoteEditorCommand) return;
    // When picker is open, delegate to _onPickerKeyDown.  Nav keys get full
    // preventDefault+stopPropagation; regular keys only get stopPropagation
    // so they still reach the input element and filter results.
    if (winState.pickerOpen) {
      this._onPickerKeyDown(e, win, winState);
      return;
    }

    if (winState.notesLayoutOpen) {
      this._onMainNotesKeyDown(e, win, winState);
      return;
    }

    if (this._onLibrarySearchKeyDown?.(e, win, winState)) return;
    if (winState._mainLibraryHints && this._onMainLibraryHintKeyDown(e, win, winState)) return;

    // In standalone note tabs, route keys to note-vim first.
    // This prevents main item-list handlers from stealing hjkl/backspace.
    // The editor's original event handles tab switching in Normal mode;
    // forwarded copies must not execute it again (issue #6).
    const active = win?.document?.activeElement;
    const noteTabSelected = this._isStandaloneNoteTabSelected(win);
    const noteVimEnabled = this.isNoteEditorVimEnabled();
    if (noteTabSelected && !noteVimEnabled) {
      // Disabling note Vim must leave native note keys alone, including while
      // its iframe is loading. Explicit library/search focus still works.
      if (!active || /^(browser|iframe)$/i.test(active.localName || active.tagName || '')
          || this._isMainNoteTextEditing(win, e)) return;
    }
    if (noteVimEnabled && noteTabSelected) {
      const noteMode = String(winState?._contextNoteMode || 'normal');

      // Gecko can capture the ORIGINAL content event here before it reaches
      // the note iframe. Let that iframe handle it instead of stopping the
      // event in chrome. Forwarded chrome copies must never run a motion.
      this._syncMainContextNoteListener(win, winState);
      const noteWin = winState?._contextNoteEditorWin || null;
      const eventWin = e.view || e.target?.ownerDocument?.defaultView || null;
      const hasDirectNoteAPI = typeof Zotero.Notes?.getByTabID === 'function';
      if (noteWin && (eventWin === noteWin
          || (winState._contextNoteEditorDoc
            && e.target?.ownerDocument === winState._contextNoteEditorDoc))) return;
      if (!noteWin && !hasDirectNoteAPI) {
        this._onMainContextNoteKeyDown(e, win, winState);
      }
      if (!e.defaultPrevented && noteMode !== 'insert' && !winState._contextNoteSearchUI) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    // Skip when any text-entry element is focused — this covers the main
    // search bar, tag search bar, and any other input/textarea/contenteditable
    // in the Zotero UI.  XUL textbox elements expose localName 'input' after
    // Zotero 7's HTML conversion, but we also guard 'textbox' and 'search'
    // for safety.  Without this guard the space leader key is swallowed and
    // can't be typed in search fields.
    if (active) {
      const tag = active.tagName  || '';
      const loc = active.localName || '';
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable
        || loc === 'input' || loc === 'textarea' || loc === 'textbox' || loc === 'search'
        || (active.shadowRoot && active.shadowRoot.querySelector('input, textarea'));
      if (isInput) {
        // Allow Escape to blur the search bar and return to vim navigation
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          active.blur();
        }
        return;
      }
    }

    // A note iframe is not an editable element in the chrome document.
    // Protect every native note key, not just J/K, even with note Vim disabled.
    if (this._isMainNoteTextEditing(win, e)) return;

    const keyStr = this._keyString(e);
    if (!keyStr) return;

    if (keyStr === 'escape' && winState.keyBuffer?.startsWith(' ')) {
      this._cancelSpacekeys(winState);
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // Keep tab cycling responsive even when a heavy reader tab is still loading.
    // In that phase focus is often on <browser> and normal reader listeners are not ready.
    const bindings = this.getBindings();
    const modePrefix = 'main:';
    const directAction = bindings[modePrefix + keyStr];
    if (!winState.keyBuffer && directAction === 'mainToggleWorkset') {
      if (this._mainDetectFocusedPanel(win, winState, { strict: true }) !== 'items') return;
      if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
    }
    if (directAction === 'mainPrevTab' || directAction === 'mainNextTab') {
      // Skip tab switching while the user is actually editing text — the
      // side-panel note editor, Zotero's annotation-comment popup, or this
      // plugin's own comment overlay all report <browser> as the main
      // window's activeElement, so the input check above does not catch them.
      if (this._isMainTextEditing(win, winState)) return;
      this._cancelWindowSpacekeys(win);
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      this._executeMainAction(directAction, win, winState, 1);
      return;
    }

    // Focus is on an embedded browser element (PDF reader tab content).
    // Restored readers keep focus here after a restart, so route the key
    // into the reader instead of dropping it.
    if (active && active.localName === 'browser') {
      this._forwardReaderKey(e, win);
      return;
    }

    // Selected tab is a reader tab — forward the key to the reader rather
    // than dropping it (main-window bindings are for the library pane).
    try {
      const tabID = win.Zotero_Tabs?.selectedID;
      if (tabID && Zotero.Reader.getByTabID?.(tabID)) {
        this._forwardReaderKey(e, win);
        return;
      }
    } catch (_) {}

    if (!winState.keyBuffer && directAction === 'mainLibraryHints') {
      if (e.isComposing || e.keyCode === 229
          || !this._mainDetectFocusedPanel(win, winState, { strict: true })) return;
      if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
    }

    // Count prefix digits — only when no chord prefix is pending, so that
    // bindings like `main:t1` can extend `t` with a digit (issue #3).
    if (
      !winState.keyBuffer &&
      /^\d$/.test(keyStr) &&
      (keyStr !== '0' || winState.countBuffer)
    ) {
      winState.countBuffer = (winState.countBuffer || '') + keyStr;
      e.preventDefault(); e.stopPropagation();
      return;
    }

    const newBuffer  = winState.keyBuffer + keyStr;

    const possible = Object.keys(bindings).filter(k => this._bindingMatchesPrefix(k, modePrefix, newBuffer));
    const exact    = bindings[modePrefix + newBuffer];

    if (possible.length === 0 && !exact) {
      winState.keyBuffer = '';
      winState.countBuffer = '';
      clearTimeout(winState.keyTimeout);
      winState.keyTimeout = null;
      this._hideSpacekeys(winState);
      // Try single-key fallback
      const sp = Object.keys(bindings).filter(k => this._bindingMatchesPrefix(k, modePrefix, keyStr));
      const se = bindings[modePrefix + keyStr];
      if (sp.length === 0 && !se) return;
      e.preventDefault(); e.stopPropagation();
      this._processBuffer(keyStr, se, sp, modePrefix, bindings, winState);
      return;
    }

    e.preventDefault(); e.stopPropagation();
    this._processBuffer(newBuffer, exact, possible, modePrefix, bindings, winState);
  },

  /**
   * Detect native note focus independently of the optional Vim listener.
   * Iframes retain their activeElement after focus returns to the library, so
   * require the original event, Gecko focus, or the main document's focus chain.
   */
  _isMainNoteTextEditing(win, event = null) {
    try {
      const isEditing = frameWin => {
        const doc = frameWin?.document;
        return !!doc && (this._isEditableElement(doc.activeElement)
          || String(doc.designMode || '').toLowerCase() === 'on');
      };
      const noteWin = this._getActiveMainNoteEditorWindow(win);
      const noteDoc = noteWin?.document;
      if (noteDoc && isEditing(noteWin)) {
        if (event?.target?.ownerDocument === noteDoc || event?.view === noteWin) return true;
        if (Services.focus?.focusedWindow === noteWin) return true;
      }
      // Older library note editors may not be exposed by ZoteroContextPane.
      const eventWin = event?.target?.ownerDocument?.defaultView || event?.view;
      if (this._isLikelyMainNoteEditorWindow(eventWin, win) && isEditing(eventWin)) return true;

      // The chrome activeElement may be a browser/iframe wrapper, with another
      // wrapper inside it. Do not confuse an unfocused side-panel editor with
      // the currently focused collection tree.
      let active = win?.document?.activeElement;
      for (let depth = 0; active && depth < 10; depth += 1) {
        if (active.shadowRoot?.activeElement) {
          active = active.shadowRoot.activeElement;
          continue;
        }
        const frameWin = active.contentWindow;
        if (!frameWin) break;
        if ((frameWin === noteWin || this._isLikelyMainNoteEditorWindow(frameWin, win))
            && isEditing(frameWin)) return true;
        active = frameWin.document?.activeElement;
      }
    } catch (_) {}
    return false;
  },

  /**
   * True when the user is actually editing text somewhere the keystroke should
   * reach the editor rather than trigger a main-mode binding.  Covers the
   * side-panel / standalone note editor and the PDF reader's annotation-
   * comment editor (native textarea or this plugin's overlay).
   *
   * Without this guard the unconditional main:J / main:K fallback at the top
   * of _onMainKeyDown swallows the keystroke and switches tabs even though
   * the activeElement is a <browser> wrapper — see issue #5.  The check is
   * driven by DOM focus (input / textarea / contenteditable) rather than by
   * `_contextNoteMode === 'insert'` alone, because clicking directly into a
   * native editor does not flip the plugin's tracked mode.
   */
  _isMainTextEditing(win, winState) {
    if (!win || !winState) return false;
    // (a) Plugin-tracked insert mode in the note editor.
    if (this.isNoteEditorVimEnabled() && winState._contextNoteMode === 'insert') return true;
    if (this._isMainNoteTextEditing(win)) return true;
    // (b) Native focus on an editable inside the context note editor
    //     (side panel) — even when mode is still 'normal' the user is typing.
    try {
      const noteDoc = winState._contextNoteEditorDoc;
      const active = noteDoc?.activeElement;
      if (active && this._isEditableElement(active)) return true;
    } catch (_) {}
    // (c) Native focus on an editable inside the PDF reader — annotation
    //     comment popup, this plugin's overlay, or the reader's find bar.
    //     Both the reader.html iframe (annotation popups) and the PDF.js
    //     iframe (plugin's overlay textarea lives there) are checked, since
    //     the user-facing `activeElement` lives in only one of them.
    try {
      const tabID = win.Zotero_Tabs?.selectedID;
      const reader = tabID && Zotero.Reader.getByTabID?.(tabID);
      if (!reader) return false;
      if (this._nativeEditableFocused(reader)) return true;
      const rState = this._readerState.get(reader._instanceID);
      const pdfWin = rState?.activePdfWin
        || reader?._internalReader?._primaryView?._iframeWindow
        || reader?._internalReader?._secondaryView?._iframeWindow
        || null;
      if (pdfWin) {
        const pdfActive = pdfWin.document?.activeElement;
        if (pdfActive && this._isEditableElement(pdfActive)) return true;
      }
    } catch (_) {}
    return false;
  },

  _isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
  },

  _executeMainAction(action, win, winState, count, libraryPanel = null) {
    this._cancelWindowSpacekeys(win);
    if (action === 'openSettings') {
      this._openSettings(winState, win);
      return;
    }
    if (action === 'showShortcutHelp') {
      this._openShortcutHelp(winState, win);
      return;
    }
    if (action === 'openCommandPalette') {
      const noteWin = winState._contextNoteEditorWin;
      const source = noteWin && Services.focus?.focusedWindow === noteWin ? noteWin : win;
      this._openShortcutHelp(winState, win, source, true);
      return;
    }
    if (action === 'mainPrevTab' || action === 'mainNextTab') {
      const now = Date.now();
      if (winState._lastDedupedAction === action && now - (winState._lastDedupedActionTS || 0) < 220) {
        return;
      }
      winState._lastDedupedAction = action;
      winState._lastDedupedActionTS = now;
    }

    this._mainSyncFocusedPanel(win, winState);
    Zotero.debug('[ZoteroVim] Main action: ' + action + ' count:' + count);
    if (this._libraryActions?.includes(action)) {
      return this._runLibraryAction(action, win, winState);
    }

    // Colored-tag shortcuts (t1..t9 toggle position N, t0 clears all).
    // Routed before the switch so the ten actions share one implementation.
    const coloredTagMatch = /^mainColoredTag([1-9])$/.exec(action);
    if (coloredTagMatch) {
      this._mainToggleColoredTag(win, winState, Number(coloredTagMatch[1]));
      return;
    }
    if (action === 'mainColoredTagClear') {
      this._mainToggleColoredTag(win, winState, 0);
      return;
    }

    switch (action) {
      case 'mainFuzzyAll':         this._openFuzzyPicker(win, winState, 'all');         break;
      case 'mainFuzzyCollection':  this._openFuzzyPicker(win, winState, 'collection');  break;
      case 'mainTabPick':          this._openFuzzyPicker(win, winState, 'tabs');        break;
      case 'mainNotesLayout':      this._toggleMainNotesLayout(win, winState);          break;
      case 'toggleReaderNotesSidebar':
        this._toggleReaderNotesSidebar(win, winState);
        break;
      case 'mainFocusTree':
      case 'mainFocusLeft':        this._mainFocusPanel(win, winState, 'collections');  break;
      case 'mainFocusItems':
      case 'mainFocusRight':       this._mainFocusPanel(win, winState, 'items');        break;
      case 'mainYankCitekey':      this._mainYankCitekey(win, winState);               break;
      case 'mainOpenPDF':
                                   this._mainOpenPDF(win, winState);                   break;
      case 'mainActivate':         this._mainActivate(win, winState);                  break;
      case 'mainClosePDF':         this._mainClosePDF(win);                            break;
      case 'mainPrevTab':          this._mainCycleTab(win, -1);                        break;
      case 'mainNextTab':          this._mainCycleTab(win, +1);                        break;
      case 'mainFocusSearch':      this._mainFocusSearch(win);                         break;
      case 'mainSearch':           this._mainOpenSearch(win, winState, libraryPanel);  break;
      case 'mainLibraryHints':  this._showMainLibraryHints(win, winState);       break;
      case 'mainNavDown':          this._mainNavigate(win, winState, +1, count);       break;
      case 'mainNavUp':            this._mainNavigate(win, winState, -1, count);       break;
      case 'mainTreeToggle':       this._mainTreeToggle(win, winState);                break;
      case 'mainTreeOpenOnly':     this._mainTreeOpenOnly(win, winState);              break;
      case 'mainTreeCloseOnly':    this._mainTreeCloseOnly(win, winState);             break;
      case 'mainTreeExpand':       this._mainTreeExpand(win, winState);                break;
      case 'mainTreeCollapse':     this._mainTreeCollapse(win, winState);              break;
      case 'mainTreeParent':       this._mainTreeParent(win, winState);                break;
      case 'mainTreeExpandAll':    this._mainTreeExpandAll(win, winState);             break;
      case 'mainTreeCollapseAll':  this._mainTreeCollapseAll(win, winState);           break;
      case 'mainNavFirst':         this._mainNavigate(win, winState, 'first', 0);      break;
      case 'mainNavLast':          this._mainNavigate(win, winState, 'last',  count);  break;
      default: Zotero.debug('[ZoteroVim] Unknown main action: ' + action);
    }
  },

  /**
   * Toggle a Zotero colored tag on the items currently selected in the
   * items pane, mirroring the native Digit1..Digit9 / Digit0 behaviour
   * (see Zotero's items pane shortcut handler).  `number` is 1..9 for
   * toggling a colored-tag position, or 0 to clear every colored tag.
   *
   * Only fires in the items pane; collections-tree selections are not
   * valid targets and the user is shown a status message instead.  Mixed-
   * library selections are also rejected because colored tags are
   * library-scoped and applying different keys would be ambiguous.
   */
  async _mainToggleColoredTag(win, winState, number) {
    try {
      this._mainSyncFocusedPanel(win, winState);
      if (winState.activePanelFocus !== 'items') {
        this._mainShowStatus(win, '✗ colored tags only work in items pane', 1500);
        return;
      }

      const itemsView = win.ZoteroPane?.itemsView;
      const items = itemsView?.getSelectedItems?.() || [];
      if (!items.length) {
        this._mainShowStatus(win, '✗ no items selected', 1500);
        return;
      }

      const libraryIDs = new Set(items.map(i => i.libraryID).filter(Boolean));
      if (libraryIDs.size > 1) {
        this._mainShowStatus(win, '✗ mixed-library selection not supported', 1800);
        return;
      }
      const libraryID = items[0].libraryID;

      if (number === 0) {
        await Zotero.Tags.removeColoredTagsFromItems(items);
        this._mainShowStatus(win, '✓ colored tags cleared', 1200);
        return;
      }

      const colorData = Zotero.Tags.getColorByPosition(libraryID, number - 1);
      if (!colorData) {
        this._mainShowStatus(win, `✗ no colored tag at position ${number}`, 1800);
        return;
      }

      // Match Zotero's native toggle: if any selected item already has the
      // tag, remove it from all; otherwise add it to all.
      const tagRemove = items.some(item => item.hasTag(colorData.name));
      await Zotero.DB.executeTransaction(async () => {
        Zotero.UndoHistory.stageAction(
          tagRemove ? 'undo-action-remove-tag' : 'undo-action-add-tag',
          { count: items.length }
        );
        for (const item of items) {
          if (tagRemove) item.removeTag(colorData.name);
          else item.addTag(colorData.name);
          await item.save();
        }
      });
      this._mainShowStatus(
        win,
        `✓ ${tagRemove ? 'removed' : 'added'} tag: ${colorData.name}`,
        1500
      );
    } catch (err) {
      Zotero.debug('[ZoteroVim] colored tag action failed: ' + err, 1);
      this._mainShowStatus(win, '✗ colored tag action failed', 1800);
    }
  },

  _delegateToMainWindow(action, count, reader) {
    const owner = reader?._iframe?.ownerDocument?.defaultView || reader?._window;
    // A detached reader on older Zotero versions has no main-window state.
    const windows = this._mainWindowState;
    let state = windows.get(owner) || windows.get(reader?._window);
    if (!state && windows.size === 1) state = windows.values().next().value;
    if (!state) state = windows.get(Zotero.getMainWindow?.());
    if (state) this._executeMainAction(action, state.win, state, count);
  },

  /**
   * Resolve a base ID in the current library tab. In Zotero 11 the unsuffixed
   * document ID belongs to the first tab, even when a different tab is active.
   */
  _libraryElement(win, id) {
    const pane = win?.ZoteroPane;
    if (pane && 'libraryView' in pane) return pane.libraryView?.getElement(id) ?? null;
    return win?.document?.getElementById(id);
  },

  /** Resolve the focusable table, including dynamic IDs assigned by Zotero. */
  _libraryTree(win, panel) {
    const collections = panel === 'collections';
    const view = collections ? win.ZoteroPane?.collectionsView : win.ZoteroPane?.itemsView;
    const id = view?.id || (collections ? 'collection-tree' : 'item-tree-main-default');
    const table = this._libraryElement(win, id);
    if (table) return table;
    const hostID = collections ? 'zotero-collections-tree' : 'zotero-items-tree';
    const host = this._libraryElement(win, hostID);
    return host?.querySelector?.('.virtualized-table') || view?.tree || view?.domEl || host;
  },

  _mainSyncFocusedPanel(win, winState) {
    const panel = this._mainDetectFocusedPanel(win, winState);
    if (panel) winState.activePanelFocus = panel;
    return winState.activePanelFocus;
  },

  _mainDetectFocusedPanel(win, winState, { strict = false } = {}) {
    const active = win?.document?.activeElement;
    const zp = win?.ZoteroPane;
    const cv = zp?.collectionsView;
    const iv = zp?.itemsView;

    const isWithin = (root, node) => {
      if (!root || !node) return false;
      if (root === node) return true;
      try {
        if (typeof root.contains === 'function' && root.contains(node)) return true;
      } catch (_) {}
      return false;
    };

    if (active) {
      // Legacy trees may receive focus before their view object is available.
      if (!zp || !('libraryView' in zp)) {
        if (['collection-tree', 'zotero-collections-tree'].includes(active.id)) return 'collections';
        if (['item-tree-main-default', 'zotero-items-tree'].includes(active.id)) return 'items';
      }
      if (isWithin(cv?.tree, active) || isWithin(cv?.domEl, active)
          || isWithin(this._libraryTree(win, 'collections'), active)
          || isWithin(this._libraryElement(win, 'zotero-collections-tree'), active)) {
        return 'collections';
      }
      if (isWithin(iv?.tree, active) || isWithin(iv?.domEl, active)
          || isWithin(this._libraryTree(win, 'items'), active)
          || isWithin(this._libraryElement(win, 'zotero-items-tree'), active)) {
        return 'items';
      }
    }

    if (strict) return null;
    return winState?.activePanelFocus || 'items';
  },

  /**
   * Native PDF viewers add padding around every page. In a split reader,
   * remove only the two adjoining edges so they do not form a wide gutter.
   * Preserve other edges, document page gaps, zoom, scroll and the splitter.
   */
  _syncReaderSplitGutters(reader, state) {
    const ir = reader?._internalReader;
    const views = [ir?._primaryView, ir?._secondaryView];
    const desired = new Map();
    if (views.every(view => view?._iframeWindow)
        && ['vertical', 'horizontal'].includes(ir.splitType)) {
      const horizontal = ir.splitType === 'horizontal';
      const position = view => {
        const frame = view._iframe || view._iframeWindow.frameElement;
        const bounds = frame?.getBoundingClientRect();
        return bounds ? bounds[horizontal ? 'top' : 'left'] : null;
      };
      const first = position(views[0]);
      const second = position(views[1]);
      const ordered = first !== null && second !== null && first > second
        ? [views[1], views[0]] : views;
      ordered.forEach((view, index) => {
        const doc = view._iframeWindow.document;
        const viewer = doc.getElementById('viewer') || doc.querySelector('.pdfViewer');
        if (viewer?.style) {
          desired.set(viewer, horizontal
            ? (index ? 'padding-top' : 'padding-bottom')
            : (index ? 'padding-left' : 'padding-right'));
        }
      });
    }
    const saved = state._readerSplitGutters || (state._readerSplitGutters = new Map());
    for (const [viewer, record] of saved) {
      if (desired.get(viewer) === record.property) continue;
      this._restoreReaderSplitGutter(viewer, record);
      saved.delete(viewer);
    }
    for (const [viewer, property] of desired) {
      const style = viewer.style;
      if (!saved.has(viewer)) {
        saved.set(viewer, { property, value: style.getPropertyValue(property),
          priority: style.getPropertyPriority(property) });
      }
      if (style.getPropertyValue(property) !== '0px'
          || style.getPropertyPriority(property) !== 'important') {
        style.setProperty(property, '0px', 'important');
      }
    }
  },

  _restoreReaderSplitGutter(viewer, record) {
    try {
      if (record.value) viewer.style.setProperty(record.property, record.value, record.priority);
      else viewer.style.removeProperty(record.property);
    } catch (_) {} // The view may already have been destroyed.
  },

  _clearReaderSplitGutters(state) {
    for (const [viewer, record] of state._readerSplitGutters || []) {
      this._restoreReaderSplitGutter(viewer, record);
    }
    state._readerSplitGutters?.clear();
  },

  _toggleReaderSplit(state, reader, orientation) {
    if (!reader) {
      this._showStatus(state, '✗ reader not ready', 1200);
      return;
    }

    const method = orientation === 'vertical' ? 'toggleVerticalSplit' : 'toggleHorizontalSplit';
    const ir = reader._internalReader;
    const previousSplit = String(ir?.splitType || '');
    let ok = false;

    try {
      if (typeof reader[method] === 'function') {
        reader[method]();
        ok = true;
      } else if (typeof ir?.[method] === 'function') {
        ir[method]();
        ok = true;
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _toggleReaderSplit ' + method + ' error: ' + e);
    }

    if (!ok) {
      this._showStatus(state, '✗ split unsupported', 1400);
      return;
    }

    // Opening a split hands input to the new pane, matching the next Vim key's
    // destination. Wait for native PDF initialization, not an arbitrary delay.
    // Changing an existing split's orientation preserves its current focus.
    state._readerSplitFocus = !previousSplit
      ? { role: 'secondary', orientation, view: null, waiting: false, ready: false }
      : previousSplit === orientation
        ? { role: 'primary', orientation: '', view: null, waiting: false, ready: false } : null;
    const sync = () => this._syncReaderPdfViewListeners(reader, state);
    sync();
    setTimeout(sync, 60);
    setTimeout(sync, 220);

    this._showStatus(state, orientation === 'vertical' ? '→ split vertical' : '→ split horizontal', 900);
  },

  /** Complete a split command once its target PDF is ready; later input cancels it. */
  _syncReaderSplitFocus(reader, state) {
    const request = state._readerSplitFocus;
    if (!request) return;
    const ir = reader?._internalReader;
    if (String(ir?.splitType || '') !== request.orientation) {
      state._readerSplitFocus = null;
      return;
    }
    const cue = state._focusCue;
    if (cue && (!cue.active || !this._readerFocusCueSelected(cue, reader))) {
      state._readerSplitFocus = null;
      return;
    }
    const secondary = request.role === 'secondary';
    const view = this._readerSplitView(reader, !secondary)
      || (secondary ? ir?._secondaryView : ir?._primaryView);
    if (!view) return;
    if (request.view && request.view !== view) {
      state._readerSplitFocus = null;
      return;
    }
    request.view = view;
    if (!request.waiting && view.initializedPromise) {
      request.waiting = true;
      Promise.resolve(view.initializedPromise).then(() => {
        if (state._readerSplitFocus !== request) return;
        request.ready = true;
        this._syncReaderPdfViewListeners(reader, state);
      }).catch(e => {
        if (state._readerSplitFocus === request) state._readerSplitFocus = null;
        Zotero.debug('[ZoteroVim] split target initialization: ' + e);
      });
      return;
    }
    if (request.waiting && !request.ready) return;
    const win = view._iframeWindow;
    if (!win?.document?.body) return;
    state._readerSplitFocus = null;
    this._focusReaderPdfWindow(win, state);
  },

  _getActiveContextNoteEditor(win) {
    try {
      const contextPane = win?.ZoteroContextPane;
      if (!contextPane || contextPane.collapsed) return null;
      if (contextPane.context?.mode !== 'notes') return null;
      return contextPane.activeEditor || null;
    } catch (_) {
      return null;
    }
  },

  _getSelectedMainTab(win) {
    try {
      const tabs = win?.Zotero_Tabs;
      if (!tabs) return null;
      const list = Array.isArray(tabs._tabs)
        ? tabs._tabs
        : (Array.isArray(tabs.tabs) ? tabs.tabs : []);
      const selectedID = tabs.selectedID || tabs._selectedID;
      if (!selectedID || !Array.isArray(list) || !list.length) return null;
      return list.find((tab) => {
        const id = tab?.id || tab?.tabID || tab?.dataset?.id;
        return id === selectedID;
      }) || null;
    } catch (_) {
      return null;
    }
  },

  _isStandaloneNoteTabSelected(win) {
    try {
      const selectedType = String(win?.Zotero_Tabs?.selectedType || '').toLowerCase();
      if (selectedType) return /^note(?:-|$)/.test(selectedType);

      const tab = this._getSelectedMainTab(win);
      if (!tab) return false;
      const text = [
        tab?.type,
        tab?.mode,
        tab?.kind,
        tab?.dataset?.type,
        tab?.id,
        tab?.tabID,
        tab?.title,
        tab?.label,
      ].filter(Boolean).join(' ').toLowerCase();
      if (!text) return false;
      if (/\breader\b|\bpdf\b/.test(text)) return false;
      return /\bnote\b|\bnotes\b/.test(text);
    } catch (_) {
      return false;
    }
  },

  _scanStandaloneNoteEditorWindowFromMainDocument(win) {
    try {
      const doc = win?.document;
      if (!doc) return null;
      const nodes = Array.from(doc.querySelectorAll('browser, iframe'));
      const candidates = [];
      for (const node of nodes) {
        let cw = null;
        try { cw = node?.contentWindow || null; } catch (_) { cw = null; }
        if (cw) candidates.push(cw);
      }

      const focusedWin = Services.focus?.focusedWindow || null;
      if (focusedWin && candidates.includes(focusedWin) && this._isLikelyMainNoteEditorWindow(focusedWin, win)) {
        return focusedWin;
      }

      for (const candidate of candidates) {
        if (this._isLikelyMainNoteEditorWindow(candidate, win)) {
          return candidate;
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  },

  _isLikelyMainNoteEditorWindow(noteWin, mainWin = null) {
    try {
      if (!noteWin) return false;
      if (mainWin && noteWin === mainWin) return false;
      if (noteWin.PDFViewerApplication) return false;

      const doc = noteWin.document;
      if (!doc) return false;

      const href = String(noteWin.location?.href || '').toLowerCase();
      if (href.includes('reader.html') || href.includes('pdf.js')) return false;

      const body = doc.body;
      const editableBody = !!(body && (body.isContentEditable || String(body.getAttribute?.('contenteditable') || '').toLowerCase() === 'true'));
      const editableNode = !!doc.querySelector?.('[contenteditable="true"], .ProseMirror, .editor-core, .editor, .tox-edit-area iframe');
      const designModeOn = String(doc.designMode || '').toLowerCase() === 'on';

      return editableBody || editableNode || designModeOn;
    } catch (_) {
      return false;
    }
  },

  _getActiveStandaloneNoteEditorWindow(win) {
    try {
      const tab = this._getSelectedMainTab(win);
      const maybeNoteTab = this._isStandaloneNoteTabSelected(win);
      if (!maybeNoteTab) return null;

      // Zotero 10 exposes the selected note tab's EditorInstance directly.
      // Its _iframeWindow is the window that owns the original keydown and
      // therefore the only place where preventDefault() can suppress text
      // insertion reliably. Keep the DOM scan below for older Zotero builds.
      const tabID = win?.Zotero_Tabs?.selectedID || tab?.id || tab?.tabID || null;
      const getEditorByTabID = Zotero.Notes?.getByTabID;
      if (typeof getEditorByTabID === 'function') {
        const editorInstance = tabID
          ? getEditorByTabID.call(Zotero.Notes, tabID)
          : null;
        const editorWin = editorInstance?._iframeWindow || null;
        if (this._isLikelyMainNoteEditorWindow(editorWin, win)) {
          return editorWin;
        }
        // The selected note may still be loading. Do not attach to another
        // visible note editor while Zotero's direct lookup is authoritative.
        return null;
      }

      const focusedWin = Services.focus?.focusedWindow || null;
      if (this._isLikelyMainNoteEditorWindow(focusedWin, win)) {
        return focusedWin;
      }

      const nestedCandidates = [
        tab?.browser?.contentWindow,
        tab?.iframe?.contentWindow,
        tab?._iframe?.contentWindow,
        tab?.contentWindow,
        tab?._iframeWindow,
      ];
      for (const candidate of nestedCandidates) {
        if (this._isLikelyMainNoteEditorWindow(candidate, win)) {
          return candidate;
        }
      }

      const scanned = this._scanStandaloneNoteEditorWindowFromMainDocument(win);
      if (this._isLikelyMainNoteEditorWindow(scanned, win)) return scanned;
      return null;
    } catch (_) {
      return null;
    }
  },

  _getActiveMainNoteEditorWindow(win) {
    try {
      // A selected note tab must win over the context-pane editor. Otherwise
      // the listener can be installed into a different note iframe while the
      // main-window bridge still executes motions in the selected tab.
      if (this._isStandaloneNoteTabSelected(win)) {
        return this._getActiveStandaloneNoteEditorWindow(win);
      }

      const libraryWin = this._getActiveLibraryNoteEditorWindow(win);
      if (libraryWin) return libraryWin;
      const contextEditor = this._getActiveContextNoteEditor(win);
      const contextWin = this._getContextNoteEditorWindow(contextEditor);
      if (this._isLikelyMainNoteEditorWindow(contextWin, win)) return contextWin;
      return null;
    } catch (_) {
      return null;
    }
  },

  /** The library's item-pane note editor is separate from ZoteroContextPane. */
  _getActiveLibraryNoteEditorWindow(win) {
    try {
      if (win?.Zotero_Tabs?.selectedType !== 'library') return null;
      const doc = win.document;
      const pane = win.ZoteroPane?.itemPane || doc?.getElementById?.('zotero-item-pane');
      const noteMode = pane?.mode === 'note';
      if (pane?.mode && !noteMode) return null;
      const editor = doc?.getElementById?.('zotero-note-editor');
      if (!editor || editor.hidden
          || editor.closest?.('[hidden]:not([hidden="false"]), [collapsed="true"]')) return null;
      const noteWin = this._getContextNoteEditorWindow(editor);
      if (!this._isLikelyMainNoteEditorWindow(noteWin, win)) return null;
      // Older builds may not expose itemPane.mode. Require real focus then,
      // or the command palette that temporarily borrowed this editor's focus.
      const help = this._mainWindowState.get(win)?._shortcutHelp;
      const ownsPalette = help?.palette && help.sourceWin === noteWin;
      if (noteMode || ownsPalette || Services.focus?.focusedWindow === noteWin
          || doc.activeElement?.contentWindow === noteWin) return noteWin;
    } catch (_) {}
    return null;
  },

  _getContextNoteEditorWindow(noteEditor) {
    try {
      return noteEditor?._iframe?.contentWindow || noteEditor?._editorInstance?._iframeWindow || null;
    } catch (_) {
      return null;
    }
  },

  _clearMainContextNoteListener(winState) {
    this._restoreNoteSlashPalette(winState);
    this._noteCloseSearch(winState);
    if (winState) {
      if (winState._contextNoteVisual) winState._contextNoteMode = 'normal';
      winState._contextNoteVisual = null;
      winState._contextNoteLastVisual = null;
      winState._contextNoteLastFind = null;
      winState._contextNoteSearch = null;
    }
    this._clearNoteLineNumbers(winState);
    this._clearMainContextNoteKeyState(winState);
    const noteWin = winState?._contextNoteEditorWin;
    const noteDoc = winState?._contextNoteEditorDoc;
    const handler = winState?._contextNoteEditorKeyHandler;
    const inputHandler = winState?._contextNoteEditorInputHandler;
    try { noteDoc?.documentElement?.classList.remove('zv-note-visual-mode'); } catch (_) {}
    if (noteWin && handler) {
      try { noteWin.removeEventListener('keydown', handler, true); } catch (_) {}
    }
    if (noteDoc && handler) {
      try { noteDoc.removeEventListener('keydown', handler, true); } catch (_) {}
    }
    for (const target of [noteWin, noteDoc]) {
      if (!target || !inputHandler) continue;
      for (const type of ['keypress', 'beforeinput', 'keyup', 'blur']) {
        try { target.removeEventListener(type, inputHandler, true); } catch (_) {}
      }
    }
    if (winState) {
      winState._contextNoteEditorWin = null;
      winState._contextNoteEditorDoc = null;
      winState._contextNoteEditorKeyHandler = null;
      winState._contextNoteEditorInputHandler = null;
      winState._contextNoteConsumedInput = null;
      winState._contextNoteDismissedSlashPalette = false;
    }
  },

  _syncMainContextNoteListener(win, winState) {
    // Diagnostic observers must precede Vim's capture listener and also work
    // with note Vim disabled. They have their own independent cleanup.
    this._syncNoteDiagnosticsEditor?.(win, winState,
      this._getActiveMainNoteEditorWindow(win));
    if (!this.isNoteEditorVimEnabled()) {
      this._clearMainContextNoteListener(winState);
      return;
    }

    const noteWin = this._getActiveMainNoteEditorWindow(win);
    const noteDoc = noteWin?.document || null;
    if (noteWin === winState?._contextNoteEditorWin && noteDoc === winState?._contextNoteEditorDoc) {
      this._syncNoteLineNumbers(winState);
      return;
    }

    this._clearMainContextNoteListener(winState);

    if (!noteWin || !winState) return;
    this._attachTheme(noteDoc);
    const handler = (event) => this._onMainContextNoteKeyDown(event, win, winState);
    try { noteWin.addEventListener('keydown', handler, true); } catch (_) { return; }
    try { noteDoc?.addEventListener('keydown', handler, true); } catch (_) {}
    const inputHandler = event => this._onMainContextNoteInput(event, winState);
    for (const target of [noteWin, noteDoc]) {
      if (!target) continue;
      for (const type of ['keypress', 'beforeinput', 'keyup', 'blur']) {
        try { target.addEventListener(type, inputHandler, true); } catch (_) {}
      }
    }
    winState._contextNoteEditorWin = noteWin;
    winState._contextNoteEditorDoc = noteDoc;
    winState._contextNoteEditorKeyHandler = handler;
    winState._contextNoteEditorInputHandler = inputHandler;
    if (!winState._contextNoteMode) winState._contextNoteMode = 'normal';
    this._syncNoteCursorVisualState(noteDoc, winState._contextNoteMode || 'normal');
    this._syncNoteLineNumbers(winState);
    this._mainShowStatus(win, '-- NOTE ' + String(winState._contextNoteMode || 'normal').toUpperCase() + ' --', 1200);
  },

  _onMainContextNoteKeyDown(event, win, winState) {
    if (!winState) return;
    const help = this._shortcutHelpForWindow?.(win);
    if (help) { this._onShortcutHelpKeyDown(event, help); return; }
    if (!this.isNoteEditorVimEnabled()) return;
    if (event._zvNoteEditorCommand) return;
    // The same handler is installed on both the note window and its document
    // as a capture listener. stopImmediatePropagation() covers handled keys,
    // but insert-mode passthrough returns without stopping propagation; this
    // guard keeps that second invocation from becoming observable if the
    // handler ever does work in that branch.
    if (event._zvContextNoteHandled) return;
    try { event._zvContextNoteHandled = true; } catch (_) {}
    // Keep consumption until keyup or the next real keydown, including when
    // i/a/o/c changes the mode before macOS dispatches its character events.
    winState._contextNoteConsumedInput = null;
    const wasHandling = winState._contextNoteKeyHandling;
    winState._contextNoteKeyHandling = true;
    try {
      this._handleMainContextNoteKeyDown(event, win, winState);
    } finally {
      winState._contextNoteKeyHandling = wasHandling;
      if (event.defaultPrevented) {
        winState._contextNoteConsumedInput = {
          key: event.key, code: event.code, doc: event.target?.ownerDocument,
        };
      }
    }
  },

  /** Block native character input, not Vim's own synchronous editing commands. */
  _onMainContextNoteInput(event, winState) {
    if (!winState || event._zvNoteEditorCommand) return;
    const consumed = winState._contextNoteConsumedInput;
    if (event.type === 'blur' || event.type === 'keyup') {
      this._restoreNoteSlashPalette(winState);
      if (event.type === 'blur' || (consumed && (consumed.code && event.code
          ? event.code === consumed.code : event.key === consumed.key))) {
        winState._contextNoteConsumedInput = null;
      }
      if (event.type === 'keyup'
          && winState._contextNoteMode === 'insert'
          && winState._contextNoteDismissedSlashPalette
          && event.key !== '/' && event.key !== 'Escape') {
        this._dismissReopenedNoteSlashPalette(event.target?.ownerDocument);
      }
      return;
    }
    if (!this.isNoteEditorVimEnabled() || winState._contextNoteKeyHandling
        || event.isTrusted === false || event.cancelable === false) return;
    const target = event.target;
    const doc = target?.ownerDocument;
    if (!doc || doc !== winState._contextNoteEditorDoc) return;
    let consumedInput = consumed?.doc === doc;
    if (consumedInput && event.type === 'keypress') {
      consumedInput = consumed.code && event.code
        ? consumed.code === event.code : consumed.key === event.key;
    }
    if (!consumedInput) {
      if (winState._contextNoteMode === 'insert' || winState._contextNoteSearchUI) return;
      // Toolbars and the search input live in the same iframe, but are not
      // managed note text. Do not intercept their native input.
      const editable = doc.querySelector?.('.ProseMirror');
      if (editable ? target !== editable && !editable.contains?.(target)
        : !this._isEditableElement(target)) return;
      if (/^(format|history)/.test(event.inputType || '')) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  },

  _handleMainContextNoteKeyDown(event, win, winState) {
    if (winState._contextNoteSearchUI) {
      this._noteSearchKeyDown(event, win, winState);
      return;
    }
    let keyStr = this._keyString(event);
    if (!keyStr) return;
    const mode = winState._contextNoteMode || 'normal';
    if (event.isComposing && mode === 'insert') return;

    const isCtrlH = keyStr === 'ctrl+h'
      || (mode !== 'insert' && keyStr === 'ctrl+backspace')
      || ((event.ctrlKey || event.metaKey) && (event.key === 'h' || event.key === 'H' || event.code === 'KeyH'));

    if (isCtrlH) {
      this._clearMainContextNoteKeyState(winState);
      event.preventDefault();
      event.stopImmediatePropagation();
      void this._focusReaderContent(win);
      return;
    }

    if (keyStr === 'ctrl+l') {
      this._clearMainContextNoteKeyState(winState);
      event.preventDefault();
      event.stopImmediatePropagation();
      void this._focusContextNoteEditor(win);
      this._mainShowStatus(win, '▶ note', 700);
      return;
    }

    if (mode === 'insert') {
      this._restoreNoteSlashPalette(winState);
      // A newly typed slash is a fresh request for the palette. The dismissal
      // guard only covers editing back to the exact slash that was dismissed.
      if (event.key === '/') winState._contextNoteDismissedSlashPalette = false;
      else if (keyStr !== 'escape' && winState._contextNoteDismissedSlashPalette) {
        this._suspendNoteSlashPalette(winState, event.target?.ownerDocument);
      }
      if (keyStr === 'escape') {
        // The editor (including Better Notes' slash palette) must receive the
        // original Escape. Do not synthesize events or remove its popup DOM.
        const doc = event.target?.ownerDocument;
        if (this._noteEditorHasDismissiblePopup(doc)) {
          if (this._noteBetterNotesSlashPaletteOpen(doc)) {
            winState._contextNoteDismissedSlashPalette = true;
          }
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        this._clearMainContextNoteKeyState(winState);
        winState._contextNoteMode = 'normal';
        this._restoreNoteSlashPalette(winState);
        this._syncNoteCursorVisualState(event.target?.ownerDocument || null, 'normal', event.target);
        this._mainShowStatus(win, '-- NOTE NORMAL --', 900);
      }
      return;
    }

    // Physical arrows are note motions only outside Insert. A pending f/F/t/T
    // expects a literal character, so an arrow must cancel it, not find h/j/k/l.
    if (!/^[dyc]?[fFtT]$/.test(winState._contextNoteKeyBuffer || '')
        && !event.shiftKey) {
      keyStr = ({ arrowleft: 'h', arrowdown: 'j', arrowup: 'k', arrowright: 'l' })[keyStr]
        || keyStr;
    }

    // Normal mode consumes every key. Cancel the original editor event before
    // changing the selection so ProseMirror cannot turn a motion into text if
    // command execution or cursor synchronisation later fails.
    event.preventDefault();
    event.stopImmediatePropagation();

    if (mode === 'visual' || mode === 'visual-line') {
      this._handleNoteVisualKey(event, keyStr, win, winState);
      return;
    }

    if (keyStr === ':' && !winState._contextNoteKeyBuffer && !winState._contextNoteMainBuffer) {
      this._clearMainContextNoteKeyState(winState);
      const doc = event.target?.ownerDocument;
      if (doc && doc === winState._contextNoteEditorDoc
          && !event.repeat && !event.isComposing && event.keyCode !== 229) {
        this._openShortcutHelp(winState, win, doc.defaultView, true);
      }
      return;
    }

    if (keyStr === 'i' && !winState._contextNoteKeyBuffer
        && !winState._contextNoteMainBuffer) {
      this._clearMainContextNoteKeyState(winState);
      winState._contextNoteMode = 'insert';
      this._syncNoteCursorVisualState(event.target?.ownerDocument || null, 'insert', event.target);
      this._mainShowStatus(win, '-- NOTE INSERT --', 900);
      return;
    }

    if (keyStr === 'escape') {
      this._clearMainContextNoteKeyState(winState);
      winState._contextNoteMode = 'normal';
      this._syncNoteCursorVisualState(event.target?.ownerDocument || null, 'normal', event.target);
      this._mainShowStatus(win, '-- NOTE NORMAL --', 700);
      return;
    }

    const tabAction = this.getBindings()['main:' + keyStr];
    if (!winState._contextNoteKeyBuffer && !winState._contextNoteMainBuffer
        && (tabAction === 'mainPrevTab' || tabAction === 'mainNextTab')) {
      this._clearMainContextNoteKeyState(winState);
      if (!event.repeat) this._executeMainAction(tabAction, win, winState, 1);
      return;
    }

    const handled = this._handleMainContextNoteNormalKey(event, keyStr, win, winState);
    if (handled) {
      if (String(winState._contextNoteMode || 'normal') === 'normal'
          && !winState._contextNoteSearchUI) {
        this._syncNoteCursorVisualState(event.target?.ownerDocument || null, 'normal', event.target);
      }
      return;
    }
  },

  /** Only visible, interactive editor popups take priority over Insert Escape. */
  _noteEditorHasDismissiblePopup(doc) {
    if (!doc) return false;
    try {
      const popups = doc.querySelectorAll(
        '.command-palette, [role="menu"], [role="listbox"], [role="dialog"], '
        + '.popup-container .popup'
      );
      for (const popup of popups) {
        if (popup.hidden || popup.closest('[hidden], [aria-hidden="true"]')) continue;
        // Ignore passive previews/tooltips that have no Escape-driven editor UI.
        if (!popup.matches('.command-palette, [role="menu"], [role="listbox"], [role="dialog"]')
            && !popup.querySelector('input, textarea, button, [tabindex]')) continue;
        if (!popup.getClientRects().length) continue;
        const style = doc.defaultView?.getComputedStyle(popup);
        if (style?.visibility === 'hidden' || style?.display === 'none') continue;
        return true;
      }
    } catch (_) {}
    return false;
  },

  _noteBetterNotesSlashPaletteOpen(doc) {
    try {
      const popup = doc?.querySelector?.('.command-palette');
      if (!popup || popup.hidden || popup.closest('[hidden], [aria-hidden="true"]')) return false;
      if (!popup.getClientRects().length) return false;
      const style = doc.defaultView?.getComputedStyle(popup);
      return style?.visibility !== 'hidden' && style?.display !== 'none';
    } catch (_) {
      return false;
    }
  },

  /**
   * Prevent Better Notes from constructing the dismissed slash palette during
   * this native editor transaction. The option is restored on keyup/blur.
   */
  _suspendNoteSlashPalette(winState, doc) {
    if (!winState || winState._contextNoteSlashPaletteSuspension || !doc) return false;
    try {
      const editorWin = doc.defaultView?.wrappedJSObject || doc.defaultView;
      const view = editorWin?._currentEditorInstance?._editorCore?.view;
      const plugin = Array.from(view?.state?.plugins || [])
        .find(item => item?.spec?.betterNotes === 'magicKey');
      const pluginState = plugin?.getState?.(view.state);
      const options = pluginState?.options;
      if (!options || options.enable === false) return false;
      winState._contextNoteSlashPaletteSuspension = {
        options,
        enabled: options.enable,
      };
      options.enable = false;
      return true;
    } catch (_) {
      winState._contextNoteSlashPaletteSuspension = null;
      return false;
    }
  },

  _restoreNoteSlashPalette(winState) {
    const suspension = winState?._contextNoteSlashPaletteSuspension;
    if (!suspension) return;
    try { suspension.options.enable = suspension.enabled; } catch (_) {}
    winState._contextNoteSlashPaletteSuspension = null;
  },

  /** Fallback for Better Notes versions whose plugin state is inaccessible. */
  _dismissReopenedNoteSlashPalette(doc) {
    if (!this._noteBetterNotesSlashPaletteOpen(doc)) return false;
    try {
      const input = doc.querySelector('.command-palette .popup-input');
      if (!input) return false;
      const KeyboardEvent = doc.defaultView?.KeyboardEvent;
      if (!KeyboardEvent) return false;
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
      }));
      return true;
    } catch (_) {
      return false;
    }
  },

  _clearMainContextNoteKeyState(winState) {
    if (!winState) return;
    if (winState._spacekeys?.source === 'note') this._hideSpacekeys(winState);
    this._noteClearPendingCommand(winState);
    winState._contextNoteKeyBuffer = '';
    winState._contextNoteMainBuffer = '';
    winState._contextNoteCountBuffer = '';
    winState._contextNoteOperatorCountBuffer = '';
    clearTimeout(winState._contextNoteKeyTimeout);
    winState._contextNoteKeyTimeout = null;
  },

  // ── Note pending-command hint (outside managed note content) ─────────────

  /** Describe the buffered command without completing it or moving its caret. */
  _notePendingCommandHint(winState) {
    const mode = winState._contextNoteMode || 'normal';
    if (mode === 'insert' || winState._contextNoteSearchUI) return null;
    const buffer = winState._contextNoteKeyBuffer || '';
    const count = winState._contextNoteCountBuffer || '';
    const operatorCount = winState._contextNoteOperatorCountBuffer || '';
    if (!buffer && !count) return null;
    const zh = this._isZhLocale();
    const visual = mode === 'visual' || mode === 'visual-line';
    const operator = !visual && /^[dyc]/.test(buffer) ? buffer[0] : '';
    const motion = operator ? buffer.slice(1) : buffer;
    const operators = zh ? { d: '删除', y: '复制', c: '修改' }
      : { d: 'Delete', y: 'Yank', c: 'Change' };
    let description;
    if (/^[fFtT]$/.test(motion)) {
      const finds = zh ? {
        f: '向右查找：等待字符', F: '向左查找：等待字符',
        t: '向右停在目标前：等待字符', T: '向左停在目标后：等待字符',
      } : {
        f: 'Find → · type a character', F: 'Find ← · type a character',
        t: 'Till → · type a character', T: 'Till ← · type a character',
      };
      description = finds[motion];
      const total = this._noteCommandCount(winState);
      if (total > 1) description += zh ? '（第 ' + total + ' 个）' : ' · #' + total;
    } else if (motion === 'i' || motion === 'a') {
      description = zh ? (motion === 'i' ? '内部对象' : '包含边界的对象') + '：w / " / ( …'
        : (motion === 'i' ? 'Inner object' : 'Around object') + ': w / " / ( …';
    } else if (motion === 'g') {
      description = zh ? (visual ? '等待 g：跳到指定行' : '等待 g 或 v')
        : (visual ? 'Type g to go to a line' : 'Type g or v');
    } else description = zh ? '等待动作或文本对象' : 'Type a motion or text object';
    if (operator) description = operators[operator] + ' · ' + description;
    return {
      command: operator ? operatorCount + operator + count + motion : count + buffer,
      description, cancel: zh ? 'Esc 取消' : 'Esc cancel',
    };
  },

  /** Non-interactive status pill; never part of saved HTML, selection or undo. */
  _noteSyncPendingCommand(winState, editable) {
    const hint = this._notePendingCommandHint(winState);
    const doc = editable?.ownerDocument;
    if (!hint || !doc?.body) { this._noteClearPendingCommand(winState); return; }
    try {
      let ui = winState._contextNotePendingUI;
      if (ui && (ui.editable !== editable || ui.root.parentNode !== doc.body)) {
        this._noteClearPendingCommand(winState);
        ui = null;
      }
      if (!ui) {
        const root = doc.createElement('div');
        root.className = 'zv-note-command-hint';
        root.setAttribute('role', 'status');
        root.setAttribute('aria-live', 'polite');
        root.setAttribute('aria-atomic', 'true');
        root.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:2147483646;'
          + 'display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;'
          + 'max-width:calc(100% - 16px);box-sizing:border-box;padding:5px 8px;'
          + 'background:var(--zv-theme-surface, var(--color-background,var(--material-background,#f4f4f4)));'
          + 'color:var(--zv-theme-text, var(--fill-primary,#222));border:1px solid var(--zv-theme-border, rgba(128,128,128,.55));'
          + 'border-radius:5px;box-shadow:0 2px 8px #0002;font:12px/1.4 sans-serif;'
          + 'pointer-events:none;user-select:none;';
        const command = doc.createElement('kbd');
        command.style.cssText = 'font:bold 12px/1.4 monospace;padding:1px 5px;'
          + 'border-radius:3px;background:var(--zv-theme-accent-tint, rgba(96,150,255,.18));overflow-wrap:anywhere;';
        const description = doc.createElement('span');
        description.style.cssText = 'min-width:0;overflow-wrap:anywhere;';
        const cancel = doc.createElement('span');
        cancel.style.cssText = 'opacity:.65;white-space:nowrap;font-size:11px;';
        const style = doc.createElement('style');
        style.textContent = '@media print { .zv-note-command-hint { display:none!important; } }';
        root.appendChild(command);
        root.appendChild(description);
        root.appendChild(cancel);
        root.appendChild(style);
        ui = { root, command, description, cancel, editable, win: doc.defaultView };
        // Losing editor focus cancels pending commands as well as their hint.
        ui.onFocusOut = event => {
          if (event.relatedTarget === editable || editable.contains?.(event.relatedTarget)) return;
          this._clearMainContextNoteKeyState(winState);
        };
        ui.onBlur = () => this._clearMainContextNoteKeyState(winState);
        winState._contextNotePendingUI = ui;
        editable.addEventListener?.('focusout', ui.onFocusOut);
        ui.win.addEventListener?.('blur', ui.onBlur);
        doc.body.appendChild(root);
      }
      // Bound only the display width, not the buffered command/count itself.
      ui.command.textContent = hint.command.length > 32
        ? hint.command.slice(0, 10) + '…' + hint.command.slice(-16) : hint.command;
      ui.command.title = hint.command;
      ui.description.textContent = hint.description;
      ui.cancel.textContent = hint.cancel;
    } catch (e) {
      this._noteClearPendingCommand(winState);
      Zotero.debug('[ZoteroVim] note command hint: ' + e);
    }
  },

  _noteClearPendingCommand(winState) {
    const ui = winState?._contextNotePendingUI;
    if (!ui) return;
    winState._contextNotePendingUI = null;
    try { ui.editable.removeEventListener('focusout', ui.onFocusOut); } catch (_) {}
    try { ui.win.removeEventListener('blur', ui.onBlur); } catch (_) {}
    try { ui.root.remove(); } catch (_) {}
  },

  _syncNoteCursorVisualState(noteDoc, mode = 'normal', target = null) {
    const doc = noteDoc || target?.ownerDocument || null;
    if (!doc) return;
    this._ensureNoteCursorVisualStyle(doc);

    const html = doc.documentElement;
    if (!html) return;
    const normalClass = 'zv-note-normal-mode';
    const insertClass = 'zv-note-insert-mode';
    const isNormal = String(mode || 'normal') === 'normal';
    html.classList.toggle('zv-note-visual-mode', mode === 'visual' || mode === 'visual-line');
    html.classList.toggle(normalClass, isNormal);
    html.classList.toggle(insertClass, mode === 'insert');

    const editableEl = this._resolveEditableFromTarget(target)
      || this._resolveEditableFromTarget(doc.activeElement)
      || this._findEditableInDocument(doc);
    if (!editableEl) return;

    if (mode === 'visual' || mode === 'visual-line') return;
    this._noteRestoreLineCaret(editableEl);
  },

  _ensureNoteCursorVisualStyle(doc) {
    try {
      if (!doc) return;
      let style = doc.getElementById('zv-note-caret-style');
      if (!style) {
        style = doc.createElement('style');
        style.id = 'zv-note-caret-style';
        (doc.head || doc.documentElement || doc.body)?.appendChild(style);
      }
      style.textContent = [
        'html.zv-note-normal-mode, html.zv-note-normal-mode body,',
        'html.zv-note-normal-mode [contenteditable="true"], html.zv-note-normal-mode textarea, html.zv-note-normal-mode input {',
        '  caret-color: var(--zv-theme-accent, rgb(96, 150, 255)) !important;',
        '  caret-animation: auto !important;',
        '}',
        'html.zv-note-visual-mode [contenteditable="true"],',
        'html.zv-note-visual-mode textarea { caret-color: var(--zv-theme-accent, rgb(170, 130, 240)) !important; }',
        'html.zv-note-insert-mode, html.zv-note-insert-mode body,',
        'html.zv-note-insert-mode [contenteditable="true"], html.zv-note-insert-mode textarea, html.zv-note-insert-mode input {',
        '  caret-color: var(--zv-theme-hint-text, rgb(255, 148, 77)) !important;',
        '  caret-animation: auto !important;',
        '}',
        '@media (prefers-color-scheme: dark) {',
        '  html.zv-note-normal-mode, html.zv-note-normal-mode body,',
        '  html.zv-note-normal-mode [contenteditable="true"], html.zv-note-normal-mode textarea, html.zv-note-normal-mode input {',
        '    caret-color: var(--zv-theme-accent, rgb(180, 206, 255)) !important;',
        '  }',
        '  html.zv-note-insert-mode, html.zv-note-insert-mode body,',
        '  html.zv-note-insert-mode [contenteditable="true"], html.zv-note-insert-mode textarea, html.zv-note-insert-mode input {',
        '    caret-color: var(--zv-theme-hint-text, rgb(255, 176, 118)) !important;',
        '  }',
        '}',
      ].join('\n');
    } catch (_) {}
  },

  // ── Note line-number gutter ──────────────────────────────────────────────

  /** Remove UI-only numbering, observers and pending paint when an editor is detached. */
  _clearNoteLineNumbers(winState) {
    const state = winState?._contextNoteLineNumbers;
    if (!state) return;
    winState._contextNoteLineNumbers = null;
    state.disposed = true;
    try { state.win.cancelAnimationFrame(state.frame); } catch (_) {}
    try { state.mutations?.disconnect(); } catch (_) {}
    try { state.resize?.disconnect(); } catch (_) {}
    for (const [target, type, handler] of state.listeners) {
      try { target.removeEventListener(type, handler, true); } catch (_) {}
    }
    try { state.editable.classList.remove('zv-note-numbered-editor'); } catch (_) {}
    try { state.layer.remove(); } catch (_) {}
    try { state.style.remove(); } catch (_) {}
  },

  /**
   * Attach to the native view only. The gutter is outside ProseMirror's managed
   * DOM, so numbering never enters saved HTML, clipboard text or undo history.
   * The existing editor scan also detects preference changes and view replacement.
   */
  _syncNoteLineNumbers(winState) {
    const doc = winState?._contextNoteEditorDoc;
    if (!doc || !this.isNoteLineNumbersEnabled()) {
      this._clearNoteLineNumbers(winState);
      return;
    }
    try {
      const win = doc.defaultView;
      const nativeWin = win.wrappedJSObject || win;
      const editable = nativeWin._currentEditorInstance?._editorCore?.view?.dom;
      const ctx = this._noteEditorContext(editable);
      if (!ctx || !ctx.view.coordsAtPos || !editable.isConnected) {
        this._clearNoteLineNumbers(winState);
        return;
      }
      const existing = winState._contextNoteLineNumbers;
      if (existing?.editable === editable && existing.view === ctx.view) {
        // Native selection-only transactions need not change the DOM.
        if (existing.model?.doc !== ctx.view.state.doc
            || existing.selection !== ctx.view.state.selection) {
          this._queueNoteLineNumbers(existing);
        }
        return;
      }
      this._clearNoteLineNumbers(winState);

      const layer = doc.createElement('div');
      layer.className = 'zv-note-line-numbers';
      layer.setAttribute('aria-hidden', 'true');
      layer.setAttribute('contenteditable', 'false');
      const style = doc.createElement('style');
      style.id = 'zv-note-line-number-style';
      const state = {
        win, doc, editable, view: ctx.view, winState, layer, style, listeners: [],
        basePadding: parseFloat(win.getComputedStyle(editable).paddingLeft) || 0,
        headingMargins: new WeakMap(), headingGaps: new WeakMap(),
        width: 0, frame: null, model: null, selection: null, disposed: false,
      };
      winState._contextNoteLineNumbers = state;
      (doc.head || doc.documentElement).appendChild(style);
      (doc.body || doc.documentElement).appendChild(layer);
      editable.classList.add('zv-note-numbered-editor');
      const queue = () => this._queueNoteLineNumbers(state);
      const listen = (target, type) => {
        target.addEventListener(type, queue, true);
        state.listeners.push([target, type, queue]);
      };
      for (const type of ['selectionchange', 'input', 'scroll', 'load']) listen(doc, type);
      listen(win, 'resize');
      if (doc.fonts?.addEventListener) listen(doc.fonts, 'loadingdone');

      if (typeof win.MutationObserver === 'function') {
        state.mutations = new win.MutationObserver(queue);
        state.mutations.observe(editable, Components.utils.cloneInto({
          childList: true, characterData: true, subtree: true, attributes: true,
        }, win));
      }
      if (typeof win.ResizeObserver === 'function') {
        state.resize = new win.ResizeObserver(queue);
        state.resize.observe(editable);
        // Includes the scroller and centered editor container, not just content height.
        for (let el = editable.parentElement; el; el = el.parentElement) {
          state.resize.observe(el);
        }
      }
      queue();
    } catch (e) {
      this._clearNoteLineNumbers(winState);
      Zotero.debug('[ZoteroVim] note line-number setup: ' + e);
    }
  },

  _queueNoteLineNumbers(state) {
    if (state.disposed || state.frame !== null) return;
    state.frame = state.win.requestAnimationFrame(() => {
      state.frame = null;
      if (state.disposed) return;
      try { this._paintNoteLineNumbers(state); } catch (e) {
        state.layer.replaceChildren();
        Zotero.debug('[ZoteroVim] note line-number paint: ' + e);
      }
    });
  },

  /** Cache logical line starts per immutable document, not per scroll or selection. */
  _noteLineNumberModel(editable, previous = null) {
    const ctx = this._noteEditorContext(editable);
    if (!ctx) return null;
    if (previous?.doc === ctx.view.state.doc && previous.view === ctx.view) return previous;
    const snapshot = this._noteTextSnapshot(editable);
    if (!snapshot?.ctx) return null;
    const model = { doc: ctx.view.state.doc, view: ctx.view, snapshot, groups: [], starts: [] };
    for (const block of snapshot.blocks) {
      let cell = null;
      for (let i = block.ancestors.length - 1; i >= 0; i -= 1) {
        const ancestor = block.ancestors[i];
        if (/^(table_cell|table_header|tableCell|tableHeader)$/.test(ancestor.node.type.name)) {
          cell = ancestor;
          break;
        }
      }
      const group = {
        from: block.from, cellPos: cell?.pos,
        heading: block.node.type.name === 'heading', lines: [],
      };
      let offset = block.start;
      while (offset <= block.end) {
        model.starts.push(offset);
        group.lines.push({ number: model.starts.length, pos: snapshot.points[offset] });
        const next = snapshot.text.indexOf('\n', offset);
        if (next < 0 || next >= block.end) break;
        offset = next + 1;
      }
      model.groups.push(group);
    }
    return model;
  },

  _noteLineNumberCurrent(model, caret = null) {
    const offset = caret ?? this._noteNativeCaretOffset(model.snapshot);
    let low = 0;
    let high = model.starts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (model.starts[mid] <= offset) low = mid + 1;
      else high = mid;
    }
    return Math.max(1, low);
  },

  /** Intersect with scroll/overflow ancestors so labels cannot cover the toolbar. */
  _noteLineNumberViewport(editable) {
    const win = editable.ownerDocument.defaultView;
    const rect = editable.getBoundingClientRect();
    const clip = {
      left: Math.max(0, rect.left), top: Math.max(0, rect.top),
      right: Math.min(win.innerWidth, rect.right),
      bottom: Math.min(win.innerHeight, rect.bottom),
    };
    for (let el = editable.parentElement; el; el = el.parentElement) {
      const css = win.getComputedStyle(el);
      const bounds = el.getBoundingClientRect();
      const left = bounds.left + el.clientLeft;
      const top = bounds.top + el.clientTop;
      if (/auto|scroll|hidden|clip/.test(css.overflowX)) {
        clip.left = Math.max(clip.left, left);
        clip.right = Math.min(clip.right, left + el.clientWidth);
      }
      if (/auto|scroll|hidden|clip/.test(css.overflowY)) {
        clip.top = Math.max(clip.top, top);
        clip.bottom = Math.min(clip.bottom, top + el.clientHeight);
      }
    }
    return clip;
  },

  _noteLineNumberElementSelector(editable, el) {
    const path = [];
    while (el && el !== editable) {
      let index = 1;
      for (let sibling = el.previousElementSibling; sibling;
        sibling = sibling.previousElementSibling) {
        index += 1;
      }
      path.unshift(el.tagName.toLowerCase() + ':nth-child(' + index + ')');
      el = el.parentElement;
    }
    return el === editable && path.length
      ? '.zv-note-numbered-editor > ' + path.join(' > ') : '';
  },

  /**
   * Read a visible H1–H6 pseudo-element badge without changing its native style.
   * Ignore Zotero's empty, wide click-target pseudo-elements. Transparent wide
   * labels and inline SVG icons are measured inside the click target's padding.
   */
  _noteHeadingMarkerBox(state, block, coords = null) {
    const bounds = block.getBoundingClientRect();
    const px = value => parseFloat(value) || 0;
    for (const pseudo of ['::before', '::after']) {
      const css = state.win.getComputedStyle(block, pseudo);
      const imageMarker = /url\(/i.test(css.content || '')
        || /url\(/i.test(css.backgroundImage || '');
      if ((!/\bH[1-6]\b/i.test(css.content || '') && !imageMarker)
          || css.display === 'none' || css.visibility === 'hidden') continue;
      const fontSize = px(css.fontSize) || 10;
      const textWidth = fontSize * 1.4;
      const width = px(css.width) || textWidth;
      // Better Notes puts an 18px SVG inside a padded 64px click target.
      // Its visible center is not the center of that pseudo-element's box.
      let imageWidth = 0;
      const svgURL = /url\(["']?(data:image\/svg\+xml[^"')]+)["']?\)/i
        .exec(css.content || '');
      if (svgURL) {
        try {
          const comma = svgURL[1].indexOf(',');
          const data = svgURL[1].slice(comma + 1);
          const svg = /;base64/i.test(svgURL[1].slice(0, comma))
            ? state.win.atob(data) : decodeURIComponent(data);
          const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] || '';
          imageWidth = px(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i
            .exec(tag)?.[1]);
        } catch (_) {}
      }
      const borderX = px(css.borderLeftWidth) + px(css.borderRightWidth);
      const borderY = px(css.borderTopWidth) + px(css.borderBottomWidth);
      const boxWidth = width + (css.boxSizing === 'border-box' ? 0
        : borderX + px(css.paddingLeft) + px(css.paddingRight));
      const boxHeight = (px(css.height) || px(css.lineHeight) || fontSize * 1.2)
        + (css.boxSizing === 'border-box' ? 0
          : borderY + px(css.paddingTop) + px(css.paddingBottom));
      let left = bounds.left + px(css.marginLeft);
      if (css.left && css.left !== 'auto') left += px(css.left);
      else if (css.right && css.right !== 'auto') {
        left = bounds.right - px(css.right) - px(css.marginRight) - boxWidth;
      } else if (coords) left = coords.left + px(css.marginLeft);
      let top = (coords?.top ?? bounds.top) + px(css.marginTop);
      if (css.top && css.top !== 'auto') top = bounds.top + px(css.top) + px(css.marginTop);
      else if (css.bottom && css.bottom !== 'auto') {
        top = bounds.bottom - px(css.bottom) - px(css.marginBottom) - boxHeight;
      }
      const matrix = /^matrix\(([^)]+)\)$/.exec(css.transform || '');
      if (matrix) {
        const values = matrix[1].split(',').map(Number);
        left += values[4] || 0;
        top += values[5] || 0;
      }
      const hasBox = imageMarker || borderX || borderY
        || (css.backgroundColor && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(css.backgroundColor));
      const labelWidth = imageWidth || (hasBox ? boxWidth : Math.min(width, textWidth));
      const innerWidth = imageWidth ? boxWidth - borderX
        - px(css.paddingLeft) - px(css.paddingRight) : boxWidth;
      const alignedInset = css.textAlign === 'right' || css.textAlign === 'end'
        ? innerWidth - labelWidth : css.textAlign === 'center'
          ? (innerWidth - labelWidth) / 2 : 0;
      const inset = imageWidth ? px(css.borderLeftWidth) + px(css.paddingLeft) + alignedInset
        : hasBox ? 0 : alignedInset;
      return {
        center: left + inset + labelWidth / 2,
        bottom: top + (hasBox ? boxHeight : px(css.lineHeight) || fontSize * 1.2),
      };
    }
    return null;
  },

  /** Only badged headings need vertical clearance; preserve native em-based margins. */
  _noteLineNumberHeadingRules(state) {
    const rules = [];
    for (const group of state.model?.groups || []) {
      if (!group.heading) continue;
      const block = state.view.nodeDOM(group.from);
      if (!block?.getBoundingClientRect || !this._noteHeadingMarkerBox(state, block)) continue;
      const selector = this._noteLineNumberElementSelector(state.editable, block);
      if (!selector) continue;
      if (!state.headingMargins.has(block)) {
        const css = state.win.getComputedStyle(block);
        const fontSize = parseFloat(css.fontSize) || 16;
        state.headingMargins.set(block,
          Math.max(0, parseFloat(css.marginBottom) || 0) / fontSize);
      }
      const em = state.headingMargins.get(block).toFixed(4);
      const gap = state.headingGaps.get(block) || 0;
      rules.push('  ' + selector + ' { margin-bottom: max('
        + gap + 'px, ' + em + 'em) !important; }');
    }
    return rules.join('\n');
  },

  _noteLineNumberStyle(state, count) {
    const width = Math.max(24, String(count).length * 8 + 8);
    const headingRules = this._noteLineNumberHeadingRules(state);
    if (state.width === width && state.headingRules === headingRules) return false;
    state.width = width;
    state.headingRules = headingRules;
    // Reuse the original compact margin. Heading badges and numbers share it
    // vertically instead of making every paragraph surrender an extra column.
    state.padding = Math.max(state.basePadding, width + 8);
    state.style.textContent = [
      // Limit spacing changes to screen: printing keeps Zotero's original layout.
      '@media screen {',
      '  .zv-note-numbered-editor { padding-left: ' + state.padding + 'px !important; }',
      '  .zv-note-numbered-editor td, .zv-note-numbered-editor th {',
      '    padding-left: ' + (width + 10) + 'px !important;',
      '  }',
      headingRules,
      '}',
      '.zv-note-line-numbers {',
      '  position: fixed; overflow: hidden; z-index: 1; pointer-events: none;',
      '  user-select: none; -moz-user-select: none;',
      '}',
      '.zv-note-line-numbers > span {',
      '  position: absolute; box-sizing: border-box; text-align: right; padding-right: 4px;',
      '  font: 12px monospace; color: var(--zv-theme-muted, var(--fill-tertiary, #777)); border-radius: 3px;',
      '}',
      '.zv-note-line-numbers > .zv-note-current-line {',
      '  color: var(--zv-theme-accent, var(--accent-blue, #3975d5)); background: var(--zv-theme-accent-tint, var(--accent-blue10, #e5efff));',
      '  font-weight: bold;',
      '}',
      '.zv-note-line-numbers > .zv-note-heading-line {',
      '  font-size: 9px; text-align: center; padding: 0 1px; border-radius: 2px;',
      '}',
      '@media (prefers-color-scheme: dark) {',
      '  .zv-note-line-numbers > span { color: var(--zv-theme-muted, var(--fill-tertiary, #aaa)); }',
      '  .zv-note-line-numbers > .zv-note-current-line {',
      '    color: var(--zv-theme-accent, var(--accent-blue, #b4ceff)); background: var(--zv-theme-accent-tint, var(--accent-blue10, #263b57));',
      '  }',
      '}',
      '@media print { .zv-note-line-numbers { display: none !important; } }',
    ].join('\n');
    return true;
  },

  /**
   * Skip offscreen text blocks before measuring individual lines. Binary-search
   * very long code/hard-break blocks. Table cells get their own reserved gutter,
   * but keep global document-order numbers matching G and j/k.
   */
  _paintNoteLineNumbers(state) {
    if (!state.editable.isConnected) { state.layer.replaceChildren(); return; }
    const model = this._noteLineNumberModel(state.editable, state.model);
    if (!model) { state.layer.replaceChildren(); return; }
    state.model = model;
    state.selection = state.view.state.selection;
    this._noteLineNumberStyle(state, model.starts.length);
    const clip = this._noteLineNumberViewport(state.editable);
    const width = Math.max(0, clip.right - clip.left);
    const height = Math.max(0, clip.bottom - clip.top);
    const style = state.layer.style;
    style.left = clip.left + 'px';
    style.top = clip.top + 'px';
    style.width = width + 'px';
    style.height = height + 'px';
    if (!width || !height) { state.layer.replaceChildren(); return; }
    const current = this._noteLineNumberCurrent(model, state.winState?._contextNoteVisual?.head);
    const rootRect = state.editable.getBoundingClientRect();
    const left = rootRect.left + state.padding - state.width - 8;
    const fragment = state.doc.createDocumentFragment();
    for (const group of model.groups) {
      const block = state.view.nodeDOM(group.from);
      if (!block?.getBoundingClientRect) continue;
      const bounds = block.getBoundingClientRect();
      const headingGap = group.heading ? Math.max(14, state.headingGaps.get(block) || 0) : 0;
      if (bounds.bottom + headingGap < clip.top || bounds.top > clip.bottom) continue;
      const cell = group.cellPos === undefined ? null : state.view.nodeDOM(group.cellPos);
      const cellRect = cell?.getBoundingClientRect();
      const x = cellRect ? cellRect.left + 5 : left;
      const marker = group.heading ? this._noteHeadingMarkerBox(state, block) : null;
      let low = 0;
      let high = group.lines.length;
      // A compact heading number may still be visible after its text has scrolled out.
      while (!marker && low < high) {
        const mid = (low + high) >> 1;
        const coords = state.view.coordsAtPos(group.lines[mid].pos, 1);
        if (coords.bottom < clip.top) low = mid + 1;
        else high = mid;
      }
      let lastHeadingBottom = -Infinity;
      for (let i = low; i < group.lines.length; i += 1) {
        const line = group.lines[i];
        const coords = state.view.coordsAtPos(line.pos, 1);
        if (coords.top > clip.bottom) break;
        let rowX = x;
        let rowTop = coords.top;
        let rowWidth = state.width;
        let rowHeight = Math.max(14, coords.bottom - coords.top);
        if (marker) {
          rowWidth = Math.ceil(Math.max(18, String(line.number).length * 5.4 + 4));
          rowHeight = 10;
          rowX = Math.max(clip.left,
            Math.min(marker.center - rowWidth / 2, coords.left - rowWidth - 2));
          rowTop = Math.max(i === 0 ? marker.bottom + 1 : coords.bottom + 1,
            lastHeadingBottom + 1);
          lastHeadingBottom = rowTop + rowHeight;
        }
        if (rowTop > clip.bottom || rowTop + rowHeight < clip.top
            || rowX + rowWidth < clip.left || rowX > clip.right) continue;
        const row = state.doc.createElement('span');
        row.textContent = String(line.number);
        row.className = [line.number === current ? 'zv-note-current-line' : '',
          marker ? 'zv-note-heading-line' : ''].filter(Boolean).join(' ');
        row.style.cssText = 'left:' + (rowX - clip.left) + 'px;top:'
          + (rowTop - clip.top) + 'px;width:' + rowWidth + 'px;height:'
          + rowHeight + 'px;line-height:' + rowHeight + 'px;';
        fragment.appendChild(row);
      }
      if (marker && Number.isFinite(lastHeadingBottom)) {
        state.headingGaps.set(block, Math.max(0, Math.ceil(lastHeadingBottom - bounds.bottom + 2)));
      }
    }
    state.layer.replaceChildren(fragment);
    if (this._noteLineNumberStyle(state, model.starts.length)) this._queueNoteLineNumbers(state);
  },

  _findEditableInDocument(doc) {
    if (!doc) return null;
    try {
      const active = doc.activeElement;
      if (active && (active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) return active;
    } catch (_) {}
    try {
      return doc.querySelector?.('[contenteditable="true"], .ProseMirror, .editor-core, .editor') || null;
    } catch (_) {
      return null;
    }
  },

  _noteRestoreLineCaret(editableEl) {
    const doc = editableEl?.ownerDocument;
    const sel = doc?.getSelection?.();
    if (!sel) return false;
    if (doc.activeElement !== editableEl) {
      try { editableEl.focus({ preventScroll: true }); } catch (_) { try { editableEl.focus(); } catch (_) {} }
    }
    try {
      if (!sel.rangeCount) {
        sel.selectAllChildren(editableEl);
        sel.collapseToEnd();
        return true;
      }
      if (!sel.isCollapsed) sel.collapseToStart();
      return true;
    } catch (_) {
      return false;
    }
  },

  _handleMainBindingsInNoteNormal(keyStr, win, winState) {
    if (!winState || !keyStr) return false;

    const bindings = this.getBindings();
    const modePrefix = 'main:';
    const mainBuffer = String(winState._contextNoteMainBuffer || '');

    // Bridge <space> leader bindings from main mode while focus is in note editor.
    if (mainBuffer || keyStr === ' ') {
      this._noteClearPendingCommand(winState);
      const candidate = mainBuffer + keyStr;
      const possible = Object.keys(bindings).filter((k) => this._bindingMatchesPrefix(k, modePrefix, candidate));
      const exact = bindings[modePrefix + candidate];

      if (possible.length === 0 && !exact) {
        this._clearMainContextNoteKeyState(winState);
        return true;
      }

      const longer = possible.some(k => k.length > modePrefix.length + candidate.length);
      if (!exact || longer) {
        winState._contextNoteMainBuffer = candidate;
        this._updateSpacekeys(winState, modePrefix, candidate, 'note');
        clearTimeout(winState._contextNoteKeyTimeout);
        winState._contextNoteKeyTimeout = setTimeout(() => {
          this._clearMainContextNoteKeyState(winState);
          if (exact) this._executeMainAction(exact, win, winState, 1);
        }, this.getSpacekeysTimeout());
        return true;
      }

      this._clearMainContextNoteKeyState(winState);
      this._executeMainAction(exact, win, winState, 1);
      return true;
    }

    return false;
  },

  _handleMainContextNoteNormalKey(event, keyStr, win, winState) {
    const editableEl = this._resolveEditableFromTarget(event.target);
    if (!editableEl) {
      this._clearMainContextNoteKeyState(winState);
      return false;
    }

    this._noteNormalizeCaretForNormalOps(editableEl);

    // f2 / f<space> are character arguments, never counts or leader bindings.
    const pending = winState._contextNoteKeyBuffer || '';
    if (/^[dyc]?[fFtT]$/.test(pending)) {
      const count = this._noteCommandCount(winState);
      this._clearMainContextNoteKeyState(winState);
      if (Array.from(keyStr).length !== 1) return true;
      return this._executeMainContextNoteCommand(
        editableEl, pending + keyStr, count, win, winState);
    }

    if (this._handleMainBindingsInNoteNormal(keyStr, win, winState)) {
      return true;
    }

    if (/^\d$/.test(keyStr) && (keyStr !== '0' || winState._contextNoteCountBuffer)) {
      winState._contextNoteCountBuffer = (winState._contextNoteCountBuffer || '') + keyStr;
      clearTimeout(winState._contextNoteKeyTimeout);
      winState._contextNoteKeyTimeout = null;
      this._noteSyncPendingCommand(winState, editableEl);
      return true;
    }

    const newBuffer = (winState._contextNoteKeyBuffer || '') + keyStr;
    const command = this._matchMainContextNoteCommand(newBuffer, keyStr);

    if (command === 'pending') {
      if (/^[dyc]$/.test(newBuffer)) {
        winState._contextNoteOperatorCountBuffer = winState._contextNoteCountBuffer || '';
        winState._contextNoteCountBuffer = '';
      }
      winState._contextNoteKeyBuffer = newBuffer;
      clearTimeout(winState._contextNoteKeyTimeout);
      // Counts, operators and character arguments wait for input or Escape.
      // Only configurable leader chords use a timeout; a paused df must not
      // turn the eventual x argument into an unrelated character deletion.
      winState._contextNoteKeyTimeout = null;
      this._noteSyncPendingCommand(winState, editableEl);
      return true;
    }

    if (!command) {
      this._clearMainContextNoteKeyState(winState);
      const fallback = this._matchMainContextNoteCommand(keyStr, keyStr);
      if (!fallback || fallback === 'pending') return false;
      return this._executeMainContextNoteCommand(editableEl, fallback, 1, win, winState);
    }

    const hasCount = !!(winState._contextNoteCountBuffer
      || winState._contextNoteOperatorCountBuffer);
    const count = this._noteCommandCount(winState);
    this._clearMainContextNoteKeyState(winState);
    return this._executeMainContextNoteCommand(editableEl, command, count, win, winState, hasCount);
  },

  _matchMainContextNoteCommand(buffer, keyStr) {
    if (/^[dyc]?[fFtT]$/.test(buffer) || /^[dyc][ia]$/.test(buffer)) return 'pending';
    if (/^[dyc][ia][wWsp()[\]{}<>bB"'`t]$/.test(buffer)) return buffer;
    if (/^[dyc]?[fFtT]/.test(buffer)
        && Array.from(buffer.replace(/^[dyc]?[fFtT]/, '')).length === 1) return buffer;
    if (/^[dyc][%;,nN/?]$/.test(buffer)) return buffer;
    if ([';', ',', '%', '/', '?', 'n', 'N', '*', '#', 'v', 'V', 'gv'].includes(buffer)) {
      return buffer;
    }
    if (buffer === 'g') return 'pending';
    if (buffer === 'd') return 'pending';
    if (buffer === 'y') return 'pending';
    if (buffer === 'c') return 'pending';

    const opMotions = new Set(['h', 'j', 'k', 'l', 'w', 'W', 'e', 'E', 'b', 'B', '0', '^', '$', 'G']);
    if (buffer.length === 2 && (buffer[0] === 'd' || buffer[0] === 'y' || buffer[0] === 'c') && opMotions.has(buffer[1])) {
      return buffer;
    }

    if (buffer === 'gg') return 'gg';
    if (buffer === 'dd') return 'dd';
    if (buffer === 'yy') return 'yy';
    if (['h', 'j', 'k', 'l', 'w', 'W', 'e', 'E', 'b', 'B', '0', '^', '$', 'G', 'x', 'a', 'A', 'I', 'o', 'O', 'p', 'P', 'u', 'ctrl+r'].includes(buffer)) return buffer;
    if (['h', 'j', 'k', 'l', 'w', 'W', 'e', 'E', 'b', 'B', '0', '^', '$', 'G', 'x', 'a', 'A', 'I', 'o', 'O', 'p', 'P', 'u', 'ctrl+r'].includes(keyStr)) return keyStr;
    return null;
  },

  _executeMainContextNoteCommand(editableEl, command, count, win, winState, hasCount = false) {
    if (!editableEl) return false;

    if (/^[dyc][ia]/.test(command)) {
      return this._noteOperateTextObject(
        editableEl, command[0], command.slice(1), count, win, winState);
    }
    if (/^[dyc]?[fFtT]/.test(command) || /^[dyc]?[%;,nN]$/.test(command)) {
      return this._notePreciseCommand(editableEl, command, count, win, winState, hasCount);
    }
    if (/^[dyc]?[/?]$/.test(command)) {
      const operator = command.length > 1 ? command[0] : null;
      return this._noteOpenSearch(editableEl, command.endsWith('/') ? 1 : -1,
        win, winState, operator, count);
    }
    if (command === '*' || command === '#') {
      return this._noteSearchWord(editableEl, command === '*' ? 1 : -1, count, win, winState);
    }
    if (command === 'v' || command === 'V' || command === 'gv') {
      return this._noteEnterVisual(editableEl, command, win, winState);
    }
    if (/^[dyc][hjklwebWEB0^$G]$/.test(command)) {
      return this._noteOperateByMotion(
        editableEl, command[0], command[1], count, win, winState, hasCount);
    }

    switch (command) {
      case 'h':
      case 'j':
      case 'k':
      case 'l':
      case 'w':
      case 'W':
      case 'e':
      case 'E':
      case 'b':
      case 'B':
      case '0':
      case '^':
      case '$':
        return this._moveNoteCaretByKey(editableEl, command, count);
      case 'a':
      case 'A':
      case 'I':
      case 'o':
      case 'O': {
        const placement = command === 'a' ? 'append-char'
          : command === 'A' ? 'append-line'
            : command === 'I' ? 'insert-line-start'
              : command === 'o' ? 'open-below'
                : 'open-above';
        const switched = this._noteSwitchToInsert(editableEl, placement);
        if (switched) {
          winState._contextNoteMode = 'insert';
          this._syncNoteCursorVisualState(editableEl.ownerDocument || null, 'insert', editableEl);
          this._mainShowStatus(win, '-- NOTE INSERT --', 900);
        }
        return switched;
      }
      case 'gg':
        return this._noteGoToLine(editableEl, count);
      case 'G':
        return hasCount
          ? this._noteGoToLine(editableEl, count)
          : this._noteGoToLastLine(editableEl);
      case 'x':
        return this._noteDeleteChar(editableEl, count, winState);
      case 'u':
        return this._noteUndoRedo(editableEl, false);
      case 'ctrl+r':
        return this._noteUndoRedo(editableEl, true);
      case 'p':
        return this._notePasteRegister(editableEl, winState, false, count);
      case 'P':
        return this._notePasteRegister(editableEl, winState, true, count);
      case 'dd': {
        const deletedText = this._noteDeleteLines(editableEl, count, win);
        if (deletedText) {
          winState._contextNoteLastYank = deletedText;
          winState._contextNoteRegisterType = 'line';
          this._mainShowStatus(win, '▶ dd', 700);
          return true;
        }
        return false;
      }
      case 'yy': {
        const yankedText = this._noteYankLines(editableEl, count);
        if (yankedText) {
          winState._contextNoteLastYank = yankedText;
          winState._contextNoteRegisterType = 'line';
          this._mainShowStatus(win, '✓ yy', 900);
          return true;
        }
        return false;
      }
      default:
        this._clearMainContextNoteKeyState(winState);
        return false;
    }
  },

  // ── Note editing primitives ──────────────────────────────────────────────

  /**
   * Resolve Zotero's native ProseMirror view, not a descendant formatting node.
   * All edits use its transactions so saving and undo see the same document.
   */
  _noteEditorContext(editableEl) {
    try {
      const win = editableEl?.ownerDocument?.defaultView;
      const editorWin = win?.wrappedJSObject || win;
      const core = editorWin?._currentEditorInstance?._editorCore;
      const view = core?.view;
      if (!view?.state?.doc || !view.dispatch || !view.dom) return null;
      if (view.dom !== editableEl && !view.dom.contains(editableEl)) return null;
      return { win: editorWin, core, view };
    } catch (_) {
      return null;
    }
  },

  _noteNativeSelection(ctx, tr, from, to = from) {
    const doc = tr.doc;
    const anchor = Math.max(0, Math.min(from, doc.content.size));
    const head = Math.max(0, Math.min(to, doc.content.size));
    const data = Components.utils.cloneInto({ type: 'text', anchor, head }, ctx.win);
    const selection = ctx.view.state.selection.constructor.fromJSON(doc, data);
    return tr.setSelection(selection);
  },

  /** Map the live native/DOM caret into a cached snapshot without rescanning text. */
  _noteNativeCaretOffset(snapshot) {
    const { ctx, editableEl, points } = snapshot;
    let caret = ctx.view.state.selection.head ?? ctx.view.state.selection.from;
    try {
      const active = editableEl.ownerDocument.activeElement;
      const sel = editableEl.ownerDocument.getSelection();
      if ((!active || active === editableEl || ctx.view.dom.contains(active))
          && sel?.rangeCount && ctx.view.dom.contains(sel.anchorNode)) {
        caret = ctx.view.posAtDOM(sel.focusNode || sel.anchorNode,
          sel.focusOffset ?? sel.anchorOffset);
      }
    } catch (_) {}
    let low = 0;
    let high = points.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (points[mid] < caret) low = mid + 1;
      else high = mid;
    }
    if (!low) return 0;
    if (low === points.length) return Math.max(0, low - 1);
    return caret - points[low - 1] <= points[low] - caret ? low - 1 : low;
  },

  /**
   * Build a text/position map without losing the editor's rich-text structure.
   * Paragraph boundaries and hard breaks are logical newlines; soft wrapping
   * never changes the meaning of dd, O or a numbered line.
   */
  _noteTextSnapshot(editableEl) {
    if (!editableEl) return null;
    const tag = String(editableEl.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      return {
        editableEl, text: String(editableEl.value || ''),
        caret: Number(editableEl.selectionStart || 0), control: true,
      };
    }

    const ctx = this._noteEditorContext(editableEl);
    const doc = editableEl.ownerDocument;
    const sel = doc?.getSelection?.();
    const snapshot = { editableEl, ctx, text: '', points: [], blocks: [], caret: 0 };
    const append = (text, pointAt) => {
      const start = snapshot.text.length;
      for (let i = 0; i <= text.length; i += 1) snapshot.points[start + i] = pointAt(i);
      snapshot.text += text;
    };

    if (ctx) {
      const walk = (node, pos, ancestors) => {
        if (node.isTextblock) {
          if (snapshot.blocks.length) snapshot.text += '\n';
          const start = snapshot.text.length;
          const inline = (parent, base) => {
            let offset = 0;
            for (let i = 0; i < parent.childCount; i += 1) {
              const child = parent.child(i);
              const childPos = base + offset;
              if (child.isText) {
                append(child.text, n => childPos + n);
              } else if (child.isLeaf) {
                append(/^(hardBreak|hard_break)$/.test(child.type.name) ? '\n' : '\uFFFC',
                  n => childPos + n);
              } else {
                inline(child, childPos + 1);
              }
              offset += child.nodeSize;
            }
          };
          snapshot.points[start] = pos + 1;
          inline(node, pos + 1);
          snapshot.points[snapshot.text.length] = pos + node.nodeSize - 1;
          snapshot.blocks.push({
            start, end: snapshot.text.length, from: pos, to: pos + node.nodeSize,
            node, ancestors,
          });
          return;
        }
        let offset = 0;
        for (let i = 0; i < node.childCount; i += 1) {
          const child = node.child(i);
          walk(child, pos + offset + (node === ctx.view.state.doc ? 0 : 1),
            ancestors.concat([{ node, pos }]));
          offset += child.nodeSize;
        }
      };
      walk(ctx.view.state.doc, 0, []);
      snapshot.caret = this._noteNativeCaretOffset(snapshot);
      return snapshot;
    }

    const blocks = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE',
      'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
    const walkDOM = node => {
      if (node.nodeType === 3) {
        append(node.nodeValue || '', n => ({ node, offset: n }));
        return;
      }
      if (node.tagName === 'BR') {
        const parent = node.parentNode;
        const index = Array.prototype.indexOf.call(parent.childNodes, node);
        append('\n', n => ({ node: parent, offset: index + n }));
        return;
      }
      const isBlock = node !== editableEl && blocks.has(node.tagName);
      if (isBlock && snapshot.text && !snapshot.text.endsWith('\n')) snapshot.text += '\n';
      const start = snapshot.text.length;
      if (!node.childNodes.length) snapshot.points[start] = { node, offset: 0 };
      for (const child of node.childNodes) walkDOM(child);
      if (isBlock) snapshot.blocks.push({ start, end: snapshot.text.length, element: node });
    };
    walkDOM(editableEl);
    try {
      const range = doc.createRange();
      range.selectNodeContents(editableEl);
      range.setEnd(sel.anchorNode, sel.anchorOffset);
      // Points are authoritative even when Range.toString() omits paragraph breaks.
      for (let i = 0; i < snapshot.points.length; i += 1) {
        const p = snapshot.points[i];
        if (p?.node === sel.anchorNode && p.offset === sel.anchorOffset) {
          snapshot.caret = i;
          return snapshot;
        }
      }
      snapshot.caret = Math.min(snapshot.text.length, range.toString().length);
    } catch (_) {}
    return snapshot;
  },

  _noteLineBounds(text, caret) {
    const start = caret > 0 ? text.lastIndexOf('\n', caret - 1) + 1 : 0;
    const next = text.indexOf('\n', caret);
    return { start, end: next < 0 ? text.length : next };
  },

  _noteSelectOffsets(snapshot, from, to = from, focus = true) {
    if (!snapshot) return false;
    from = Math.max(0, Math.min(from, snapshot.text.length));
    to = Math.max(0, Math.min(to, snapshot.text.length));
    const el = snapshot.editableEl;
    try {
      if (snapshot.control) {
        el.setSelectionRange(Math.min(from, to), Math.max(from, to),
          from <= to ? 'forward' : 'backward');
        if (focus) el.focus();
      } else if (snapshot.ctx) {
        const ctx = snapshot.ctx;
        const tr = this._noteNativeSelection(
          ctx, ctx.view.state.tr, snapshot.points[from], snapshot.points[to]);
        ctx.view.dispatch(tr.scrollIntoView());
        if (focus) ctx.view.focus();
      } else {
        const a = snapshot.points[from];
        const b = snapshot.points[to];
        if (!a || !b) return false;
        const range = el.ownerDocument.createRange();
        const start = from <= to ? a : b;
        const end = from <= to ? b : a;
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        const sel = el.ownerDocument.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        if (from > to && sel.extend) {
          sel.collapse(a.node, a.offset);
          sel.extend(b.node, b.offset);
        }
        if (focus) el.focus();
      }
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] note selection: ' + e);
      return false;
    }
  },

  _noteControlReplace(el, from, to, text) {
    if (el.readOnly || el.disabled) return false;
    try {
      el.setRangeText(text, from, to, 'end');
      const win = el.ownerDocument.defaultView;
      const options = Components.utils.cloneInto({ bubbles: true }, win);
      el.dispatchEvent(new win.Event('input', options));
      return true;
    } catch (_) {
      return false;
    }
  },

  _noteReplaceOffsets(snapshot, from, to, text = '') {
    if (!snapshot) return false;
    const el = snapshot.editableEl;
    if (snapshot.control) return this._noteControlReplace(el, from, to, text);
    if (snapshot.ctx) {
      const ctx = snapshot.ctx;
      if (ctx.core.readOnly || ctx.view.editable === false) return false;
      try {
        let tr = ctx.view.state.tr;
        const a = snapshot.points[from];
        const b = snapshot.points[to];
        tr = this._noteNativeSelection(ctx, tr, a, b);
        tr = text ? tr.insertText(text, a, b) : tr.delete(a, b);
        tr = this._noteNativeSelection(ctx, tr, a + text.length);
        ctx.view.dispatch(tr.scrollIntoView());
        ctx.view.focus();
        return true;
      } catch (e) {
        Zotero.debug('[ZoteroVim] note edit: ' + e);
        return false;
      }
    }
    if (!this._noteSelectOffsets(snapshot, from, to)) return false;
    // Native editing commands retain the browser's undo history on older editors.
    try {
      return !!el.ownerDocument.execCommand(text ? 'insertText' : 'delete', false, text);
    } catch (_) {
      return false;
    }
  },

  _noteWordKind(char, big = false) {
    if (!char || /\s/u.test(char)) return 0;
    if (big) return 1;
    return /[\p{L}\p{M}\p{N}_]/u.test(char) ? 1 : 2;
  },

  _noteCharAt(text, pos) {
    const code = text.codePointAt(pos);
    return code === undefined ? '' : String.fromCodePoint(code);
  },

  _noteNextChar(text, pos) {
    return Math.min(text.length, pos + (text.codePointAt(pos) > 0xFFFF ? 2 : 1));
  },

  _notePrevChar(text, pos) {
    let previous = Math.max(0, pos - 1);
    const code = text.charCodeAt(previous);
    if (previous > 0 && code >= 0xDC00 && code <= 0xDFFF
        && text.charCodeAt(previous - 1) >= 0xD800
        && text.charCodeAt(previous - 1) <= 0xDBFF) previous -= 1;
    return previous;
  },

  _noteMotionOffset(snapshot, key, count = 1) {
    const text = snapshot.text;
    let pos = snapshot.caret;
    const n = Math.max(1, Math.min(count || 1, text.length + 1));
    const bounds = this._noteLineBounds(text, pos);
    if (key === '0') return bounds.start;
    if (key === '^') {
      const leading = text.slice(bounds.start, bounds.end).match(/^\s*/u)[0].length;
      return Math.min(bounds.end, bounds.start + leading);
    }
    if (key === '$') {
      let line = bounds;
      for (let i = 1; i < n && line.end < text.length; i += 1) {
        line = this._noteLineBounds(text, line.end + 1);
      }
      return line.end;
    }
    if (key === 'h' || key === 'l') {
      for (let i = 0; i < n; i += 1) {
        pos = key === 'h' ? Math.max(bounds.start, this._notePrevChar(text, pos))
          : Math.min(bounds.end, this._noteNextChar(text, pos));
      }
      return pos;
    }
    if (key === 'j' || key === 'k') {
      const column = pos - bounds.start;
      let line = bounds;
      for (let i = 0; i < n; i += 1) {
        if (key === 'j' && line.end < text.length) {
          line = this._noteLineBounds(text, line.end + 1);
        } else if (key === 'k' && line.start > 0) {
          line = this._noteLineBounds(text, line.start - 1);
        } else break;
      }
      const target = Math.min(line.end, line.start + column);
      const code = text.charCodeAt(target);
      return code >= 0xDC00 && code <= 0xDFFF ? target - 1 : target;
    }
    const big = key === key.toUpperCase();
    const kind = p => this._noteWordKind(this._noteCharAt(text, p), big);
    for (let i = 0; i < n; i += 1) {
      if (key === 'w' || key === 'W') {
        const current = kind(pos);
        while (pos < text.length && kind(pos) === current) pos = this._noteNextChar(text, pos);
        while (pos < text.length && !kind(pos)) pos = this._noteNextChar(text, pos);
      } else if (key === 'b' || key === 'B') {
        pos = this._notePrevChar(text, pos);
        while (pos > 0 && !kind(pos)) pos = this._notePrevChar(text, pos);
        const current = kind(pos);
        while (pos > 0 && kind(this._notePrevChar(text, pos)) === current) {
          pos = this._notePrevChar(text, pos);
        }
      } else if (key === 'e' || key === 'E') {
        pos = this._noteNextChar(text, pos);
        while (pos < text.length && !kind(pos)) pos = this._noteNextChar(text, pos);
        const current = kind(pos);
        while (this._noteNextChar(text, pos) < text.length
            && kind(this._noteNextChar(text, pos)) === current) {
          pos = this._noteNextChar(text, pos);
        }
      }
    }
    return pos;
  },

  _moveNoteCaretByKey(editableEl, keyStr, count = 1) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    return this._noteSelectOffsets(snapshot, this._noteMotionOffset(snapshot, keyStr, count));
  },

  _noteGoToLine(editableEl, lineNumber) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    let pos = 0;
    for (let i = 1; i < lineNumber && pos < snapshot.text.length; i += 1) {
      const end = snapshot.text.indexOf('\n', pos);
      if (end < 0) break;
      pos = end + 1;
    }
    return this._noteSelectOffsets(snapshot, pos);
  },

  _noteGoToLastLine(editableEl) {
    const snapshot = this._noteTextSnapshot(editableEl);
    return snapshot ? this._noteSelectOffsets(
      snapshot, this._noteLineBounds(snapshot.text, snapshot.text.length).start) : false;
  },

  _noteSetRegister(winState, text, type = 'character') {
    if (!winState) return;
    winState._contextNoteLastYank = text;
    winState._contextNoteRegisterType = type;
  },

  _noteCopyText(text) {
    try {
      Components.classes['@mozilla.org/widget/clipboardhelper;1']
        .getService(Components.interfaces.nsIClipboardHelper).copyString(text);
      return true;
    } catch (_) {
      return false;
    }
  },

  _noteDeleteChar(editableEl, count = 1, winState = null) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const end = this._noteMotionOffset(snapshot, 'l', count);
    if (end === snapshot.caret) return false;
    const text = snapshot.text.slice(snapshot.caret, end);
    if (!this._noteReplaceOffsets(snapshot, snapshot.caret, end)) return false;
    this._noteSetRegister(winState, text);
    return true;
  },

  _noteOperateByMotion(editableEl, operator, motion, count, win, winState, hasCount = false) {
    if (motion === 'j' || motion === 'k' || motion === 'G') {
      const snapshot = this._noteTextSnapshot(editableEl);
      if (!snapshot) return false;
      const here = this._noteLineBounds(snapshot.text, snapshot.caret);
      let target;
      if (motion === 'G') {
        const lines = snapshot.text.split('\n');
        const targetLine = hasCount ? Math.min(lines.length, count) : lines.length;
        target = lines.slice(0, targetLine - 1).reduce((n, s) => n + s.length + 1, 0);
      } else {
        target = this._noteMotionOffset(snapshot, motion, count);
      }
      const start = Math.min(here.start, this._noteLineBounds(snapshot.text, target).start);
      const end = Math.max(here.end, this._noteLineBounds(snapshot.text, target).end);
      return this._noteOperateRange(snapshot, operator, start, end, win, winState, true);
    }
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    let end = this._noteMotionOffset(snapshot, motion, count);
    // e is inclusive; cw on a nonblank word does not delete the following space.
    if (motion === 'e' || motion === 'E') end = this._noteNextChar(snapshot.text, end);
    if (operator === 'c' && (motion === 'w' || motion === 'W')
        && this._noteWordKind(this._noteCharAt(snapshot.text, snapshot.caret))) {
      const big = motion === 'W';
      const kind = this._noteWordKind(this._noteCharAt(snapshot.text, snapshot.caret), big);
      end = snapshot.caret;
      while (end < snapshot.text.length
          && this._noteWordKind(this._noteCharAt(snapshot.text, end), big) === kind) {
        end = this._noteNextChar(snapshot.text, end);
      }
      if (count > 1 && end < snapshot.text.length) {
        const caret = this._notePrevChar(snapshot.text, end);
        end = this._noteNextChar(snapshot.text, this._noteMotionOffset(
          Object.assign({}, snapshot, { caret }), big ? 'E' : 'e', count - 1));
      }
    }
    return this._noteOperateRange(snapshot, operator,
      Math.min(snapshot.caret, end), Math.max(snapshot.caret, end), win, winState);
  },

  _noteOperateRange(snapshot, operator, from, to, win, winState, linewise = false) {
    let text = snapshot.text.slice(from, to);
    if (linewise) text += '\n';
    if (!text && operator !== 'c') return false;
    if (operator === 'y') {
      if (!this._noteCopyText(text)) return false;
      this._noteSelectOffsets(snapshot, from);
    } else if (operator === 'd' || operator === 'c') {
      if (linewise && operator === 'c' && !this._noteLineEditSafe(snapshot, from, to, win)) {
        return false;
      }
      if (linewise && operator === 'd') {
        if (!this._noteDeleteLineRange(snapshot, from, to, win)) return false;
      } else if (!this._noteReplaceOffsets(snapshot, from, to)) return false;
      if (operator === 'c') {
        winState._contextNoteMode = 'insert';
        this._syncNoteCursorVisualState(snapshot.editableEl.ownerDocument, 'insert',
          snapshot.editableEl);
      }
    } else return false;
    this._noteSetRegister(winState, text, linewise ? 'line' : 'character');
    this._mainShowStatus(win, operator === 'c' ? '-- NOTE INSERT --' : '✓ ' + operator, 900);
    return true;
  },

  _noteOperateTextObject(editableEl, operator, textObject, count, win, winState) {
    const snapshot = this._noteTextSnapshot(editableEl);
    const range = snapshot && this._noteTextObjectRange(snapshot, textObject, count);
    if (!range) { this._mainShowStatus(win, '✗ text object not found', 900); return false; }
    return this._noteOperateRange(snapshot, operator,
      range.from, range.to, win, winState, range.linewise);
  },

  // ── Note precise motions and text objects ────────────────────────────────

  _noteCommandCount(winState) {
    const motion = Number(winState._contextNoteCountBuffer || 1);
    const operator = Number(winState._contextNoteOperatorCountBuffer || 1);
    return Math.max(1, Math.min(10000, motion * operator || 1));
  },

  /** Find one Unicode character on this logical line; till repeats skip the old target. */
  _noteFindOffset(snapshot, motion, char, count, repeat = false) {
    const { text, caret } = snapshot;
    const line = this._noteLineBounds(text, caret);
    const forward = motion === 'f' || motion === 't';
    const till = motion === 't' || motion === 'T';
    let pos = caret;
    let remaining = Math.max(1, count);
    while (forward ? pos < line.end : pos > line.start) {
      pos = forward ? this._noteNextChar(text, pos) : this._notePrevChar(text, pos);
      if (pos >= line.end || this._noteCharAt(text, pos) !== char) continue;
      const target = till ? (forward ? this._notePrevChar(text, pos)
        : this._noteNextChar(text, pos)) : pos;
      if (repeat && target === caret) continue;
      if (--remaining === 0) return target;
    }
    return null;
  },

  _noteIsEscaped(text, pos) {
    let slashes = 0;
    while (pos > 0 && text[--pos] === '\\') slashes++;
    return slashes % 2 === 1;
  },

  /** Balanced pairs in plain text, ignoring escaped delimiters and one-line strings. */
  _noteDelimiterPairs(text, angles = false) {
    const openers = angles ? '([{<' : '([{';
    const closers = angles ? ')]}>' : ')]}';
    const stack = [];
    const pairs = [];
    for (let pos = 0; pos < text.length; pos = this._noteNextChar(text, pos)) {
      const char = text[pos];
      if (!(openers + closers + '"\'`').includes(char)) continue;
      if (this._noteIsEscaped(text, pos)) continue;
      if ('"\'`'.includes(char)
          && !(char === "'" && /[\p{L}\p{N}]/u.test(text[pos - 1] || ''))) {
        const end = this._noteLineBounds(text, pos).end;
        let close = pos + 1;
        while (close < end && (text[close] !== char || this._noteIsEscaped(text, close))) {
          close++;
        }
        if (close < end) { pos = close; continue; }
      }
      const opening = openers.indexOf(char);
      const closing = closers.indexOf(char);
      if (opening >= 0) stack.push({ char, from: pos });
      else if (closing >= 0 && stack.length
          && stack[stack.length - 1].char === openers[closing]) {
        const start = stack.pop();
        pairs.push({ from: start.from, to: pos, char: start.char });
      }
    }
    return pairs;
  },

  _notePreciseMotion(snapshot, motion, count, winState, hasCount = false) {
    if (/^[fFtT]/.test(motion)) {
      const char = motion.slice(1);
      winState._contextNoteLastFind = { motion: motion[0], char };
      const offset = this._noteFindOffset(snapshot, motion[0], char, count);
      return offset === null ? null : { offset, inclusive: /[ft]/.test(motion[0]) };
    }
    if (motion === ';' || motion === ',') {
      const last = winState._contextNoteLastFind;
      if (!last) return null;
      const opposite = { f: 'F', F: 'f', t: 'T', T: 't' };
      const find = motion === ',' ? opposite[last.motion] : last.motion;
      const offset = this._noteFindOffset(snapshot, find, last.char, count, true);
      return offset === null ? null : { offset, inclusive: /[ft]/.test(find) };
    }
    if (motion === '%') {
      if (hasCount) {
        if (count > 100) return null;
        const lines = snapshot.text.split('\n');
        const index = Math.max(0, Math.ceil(lines.length * count / 100) - 1);
        const offset = lines.slice(0, index).reduce((n, s) => n + s.length + 1, 0);
        return { offset, linewise: true };
      }
      const end = this._noteLineBounds(snapshot.text, snapshot.caret).end;
      let pos = snapshot.caret;
      while (pos < end && !'()[]{}'.includes(snapshot.text[pos])) pos++;
      const pair = this._noteDelimiterPairs(snapshot.text)
        .find(p => p.from === pos || p.to === pos);
      return pair ? { offset: pair.from === pos ? pair.to : pair.from, inclusive: true } : null;
    }
    if (motion === 'n' || motion === 'N') {
      const search = winState._contextNoteSearch;
      if (!search) return null;
      const result = this._noteSearchResult(snapshot, search,
        search.direction * (motion === 'N' ? -1 : 1), count);
      return result ? { offset: result.offset, search: result } : null;
    }
    return null;
  },

  _notePreciseCommand(editableEl, command, count, win, winState, hasCount) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const operator = /^[dyc]/.test(command) ? command[0] : null;
    const motion = operator ? command.slice(1) : command;
    const result = this._notePreciseMotion(snapshot, motion, count, winState, hasCount);
    if (!result) { this._mainShowStatus(win, '✗ no match', 900); return false; }
    if (!operator) {
      if (result.search) this._noteSearchStatus(win, result.search);
      return this._noteSelectOffsets(snapshot, result.offset);
    }
    let from = Math.min(snapshot.caret, result.offset);
    let to = Math.max(snapshot.caret, result.offset);
    if (result.linewise) {
      from = this._noteLineBounds(snapshot.text, from).start;
      to = this._noteLineBounds(snapshot.text, to).end;
    } else if (result.inclusive) to = this._noteNextChar(snapshot.text, to);
    return this._noteOperateRange(snapshot, operator, from, to, win, winState, result.linewise);
  },

  /** Return an exclusive range shared by d/y/c and Visual mode, never a DOM rewrite. */
  _noteTextObjectRange(snapshot, object, count = 1) {
    const around = object[0] === 'a';
    const type = object[1];
    const text = snapshot.text;
    const caret = snapshot.caret;
    count = Math.max(1, Math.min(10000, count || 1));
    if (type === 'w' || type === 'W') {
      if (!text.length) return null;
      const kind = p => this._noteWordKind(this._noteCharAt(text, p), type === 'W');
      let from = Math.min(caret, this._notePrevChar(text, text.length));
      const current = kind(from);
      let to = from;
      while (from > 0 && kind(this._notePrevChar(text, from)) === current) {
        from = this._notePrevChar(text, from);
      }
      if (around) {
        if (!current) while (to < text.length && !kind(to)) to = this._noteNextChar(text, to);
        for (let i = 0; i < count && to < text.length; i++) {
          const word = kind(to);
          while (to < text.length && kind(to) === word) to = this._noteNextChar(text, to);
          if (i + 1 < count) {
            while (to < text.length && !kind(to)) to = this._noteNextChar(text, to);
          }
        }
        const end = to;
        if (current) while (to < text.length && /[ \t]/.test(text[to])) to++;
        if (to === end && current) while (from > 0 && /[ \t]/.test(text[from - 1])) from--;
      } else {
        for (let i = 0; i < count && to < text.length; i++) {
          const run = kind(to);
          while (to < text.length && kind(to) === run) to = this._noteNextChar(text, to);
        }
      }
      return { from, to };
    }
    if ('"\'`'.includes(type)) {
      const line = this._noteLineBounds(text, caret);
      const quotes = [];
      for (let pos = line.start; pos < line.end; pos++) {
        if (text[pos] === type && !this._noteIsEscaped(text, pos)) quotes.push(pos);
      }
      let pair = null;
      for (let i = 0; i + 1 < quotes.length; i += 2) {
        if (quotes[i + 1] >= caret) { pair = [quotes[i], quotes[i + 1]]; break; }
      }
      if (!pair) return null;
      let from = pair[0] + 1;
      let to = pair[1];
      if (around || count > 1) { from--; to++; }
      if (around) {
        const end = to;
        while (to < line.end && /[ \t]/.test(text[to])) to++;
        if (to === end) while (from > line.start && /[ \t]/.test(text[from - 1])) from--;
      }
      return { from, to };
    }
    const aliases = { ')': '(', ']': '[', '}': '{', '>': '<', b: '(', B: '{' };
    const delimiter = aliases[type] || type;
    if ('([{<'.includes(delimiter)) {
      let pairs = this._noteDelimiterPairs(text, true).filter(p => p.char === delimiter
        && p.from <= caret && p.to >= caret);
      pairs.sort((a, b) => (a.to - a.from) - (b.to - b.from));
      if (!pairs.length) {
        const end = this._noteLineBounds(text, caret).end;
        const next = this._noteDelimiterPairs(text, true)
          .filter(p => p.char === delimiter && p.from >= caret && p.from < end)
          .sort((a, b) => a.from - b.from)[0];
        if (next) pairs = [next];
      }
      const pair = pairs[count - 1];
      return pair ? { from: pair.from + (around ? 0 : 1),
        to: pair.to + (around ? 1 : 0) } : null;
    }
    if (type === 't') {
      const stack = [];
      const pairs = [];
      const tags = /<\/?([\p{L}_][\p{L}\p{N}_.:-]*)(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?\s*>/gu;
      let match;
      while ((match = tags.exec(text))) {
        if (/\/\s*>$/.test(match[0])
            || /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i
              .test(match[1])) continue;
        if (match[0][1] !== '/') stack.push({ name: match[1], from: match.index,
          inner: tags.lastIndex });
        else if (stack.length && stack[stack.length - 1].name === match[1]) {
          const start = stack.pop();
          pairs.push({ from: start.from, to: tags.lastIndex, inner: start.inner,
            end: match.index });
        }
      }
      const pair = pairs.filter(p => p.from <= caret && p.to > caret)
        .sort((a, b) => (a.to - a.from) - (b.to - b.from))[count - 1];
      return pair ? { from: around ? pair.from : pair.inner,
        to: around ? pair.to : pair.end } : null;
    }
    if (type === 'p') {
      let paragraphs = snapshot.blocks;
      if (!paragraphs?.length) {
        paragraphs = [];
        const lines = text.split('\n');
        let pos = 0;
        for (const line of lines) {
          const end = pos + line.length;
          const last = paragraphs[paragraphs.length - 1];
          if (line.trim() && last && text.slice(last.start, last.end).trim()) last.end = end;
          else paragraphs.push({ start: pos, end });
          pos = end + 1;
        }
      }
      let index = paragraphs.findIndex(p => p.end >= caret);
      if (index < 0) index = paragraphs.length - 1;
      const empty = p => !text.slice(p.start, p.end).trim();
      let first = index;
      let last = index;
      if (empty(paragraphs[index])) {
        while (first > 0 && empty(paragraphs[first - 1])) first--;
        while (last + 1 < paragraphs.length && empty(paragraphs[last + 1])) last++;
      } else {
        for (let i = 1; i < count && last + 1 < paragraphs.length; i++) {
          do { last++; } while (last + 1 < paragraphs.length && empty(paragraphs[last]));
        }
      }
      if (around) {
        const end = last;
        while (last + 1 < paragraphs.length && empty(paragraphs[last + 1])) last++;
        if (last === end) while (first > 0 && empty(paragraphs[first - 1])) first--;
      }
      return { from: paragraphs[first].start, to: paragraphs[last].end, linewise: true };
    }
    if (type === 's') {
      const sentences = [];
      const endings = /[.!?][)\]"']*(?=\s|$)|[。！？][”’」』）]*/gu;
      const boundaries = new Set([text.length]);
      for (const block of snapshot.blocks || []) boundaries.add(block.end);
      const emptyLines = /\n[ \t]*\n/gu;
      let match;
      while ((match = emptyLines.exec(text))) boundaries.add(match.index);
      while ((match = endings.exec(text))) boundaries.add(endings.lastIndex);
      let start = 0;
      for (const end of Array.from(boundaries).sort((a, b) => a - b)) {
        if (end > start) sentences.push({ from: start, to: end });
        start = end;
      }
      for (const sentence of sentences) {
        while (sentence.from < sentence.to && /\s/u.test(text[sentence.from])) sentence.from++;
      }
      const index = sentences.findIndex(s => s.to > caret);
      if (index < 0) return null;
      let from = sentences[index].from;
      let to = sentences[Math.min(sentences.length - 1, index + count - 1)].to;
      while (to > from && /\s/u.test(text[to - 1])) to--;
      if (around) {
        const end = to;
        while (to < text.length && /\s/u.test(text[to])) to++;
        if (to === end) while (from > 0 && /\s/u.test(text[from - 1])) from--;
      }
      return { from, to };
    }
    return null;
  },

  // ── Note Visual mode ────────────────────────────────────────────────────

  _noteEnterVisual(editableEl, command, win, winState) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const last = winState._contextNoteLastVisual;
    if (command === 'gv' && (!last || last.editable !== editableEl || last.text !== snapshot.text)) {
      this._mainShowStatus(win, '✗ no unchanged Visual selection', 1000);
      return false;
    }
    winState._contextNoteVisual = command === 'gv' ? Object.assign({}, last)
      : { editable: editableEl, text: snapshot.text, anchor: snapshot.caret,
        head: snapshot.caret, linewise: command === 'V' };
    return this._noteRenderVisual(snapshot, win, winState);
  },

  _noteVisualRange(snapshot, visual) {
    const from = Math.min(visual.anchor, visual.head);
    const to = Math.max(visual.anchor, visual.head);
    return visual.linewise ? {
      from: this._noteLineBounds(snapshot.text, from).start,
      to: this._noteLineBounds(snapshot.text, to).end, linewise: true,
    } : { from, to: visual.empty ? to : this._noteNextChar(snapshot.text, to) };
  },

  _noteVisualCaret(text, pos) {
    const line = this._noteLineBounds(text, pos);
    return pos === line.end && pos > line.start ? this._notePrevChar(text, pos) : pos;
  },

  _noteRenderVisual(snapshot, win, winState) {
    const visual = winState._contextNoteVisual;
    if (!visual) return false;
    const range = this._noteVisualRange(snapshot, visual);
    // The native selection head stays on the moving edge even when reversed.
    const end = range.linewise && range.to < snapshot.text.length ? range.to + 1 : range.to;
    const forward = visual.head >= visual.anchor;
    const selected = this._noteSelectOffsets(snapshot,
      forward ? range.from : end, forward ? end : range.from);
    winState._contextNoteMode = visual.linewise ? 'visual-line' : 'visual';
    this._syncNoteCursorVisualState(snapshot.editableEl.ownerDocument,
      winState._contextNoteMode, snapshot.editableEl);
    this._mainShowStatus(win, visual.linewise ? '-- NOTE VISUAL LINE --' : '-- NOTE VISUAL --', 900);
    return selected;
  },

  _noteLeaveVisual(snapshot, win, winState) {
    const visual = winState._contextNoteVisual;
    if (!visual) return false;
    winState._contextNoteLastVisual = Object.assign({}, visual);
    winState._contextNoteVisual = null;
    winState._contextNoteMode = 'normal';
    this._clearMainContextNoteKeyState(winState);
    this._noteSelectOffsets(snapshot, visual.head);
    this._syncNoteCursorVisualState(snapshot.editableEl.ownerDocument, 'normal', snapshot.editableEl);
    this._mainShowStatus(win, '-- NOTE NORMAL --', 700);
    return true;
  },

  /** Visual tracks its own inclusive anchor/head, rather than collapsing browser selections. */
  _handleNoteVisualKey(event, key, win, winState) {
    const visual = winState._contextNoteVisual;
    const snapshot = visual && this._noteTextSnapshot(visual.editable);
    if (!snapshot) return false;
    if (snapshot.text !== visual.text) {
      // Mouse edits or another editor instance may invalidate old offsets.
      this._noteLeaveVisual(snapshot, win, winState);
      return false;
    }
    snapshot.caret = visual.head;
    if (key === 'escape') return this._noteLeaveVisual(snapshot, win, winState);
    const pending = winState._contextNoteKeyBuffer || '';
    if (/^[fFtT]$/.test(pending) && Array.from(key).length !== 1) {
      this._clearMainContextNoteKeyState(winState);
      return true;
    }
    if (!/^[fFtT]$/.test(pending)
        && /^\d$/.test(key) && (key !== '0' || winState._contextNoteCountBuffer)) {
      winState._contextNoteCountBuffer = (winState._contextNoteCountBuffer || '') + key;
      this._noteSyncPendingCommand(winState, visual.editable);
      return true;
    }
    const hasCount = !!winState._contextNoteCountBuffer;
    const count = this._noteCommandCount(winState);
    const command = pending + key;
    if (/^[fFtTia]$/.test(command) || command === 'g') {
      winState._contextNoteKeyBuffer = command;
      this._noteSyncPendingCommand(winState, visual.editable);
      return true;
    }
    this._clearMainContextNoteKeyState(winState);
    if (command === 'v' || command === 'V') {
      const linewise = command === 'V';
      if (linewise === visual.linewise) return this._noteLeaveVisual(snapshot, win, winState);
      visual.linewise = linewise;
    } else if (command === 'o') {
      const anchor = visual.anchor;
      visual.anchor = visual.head;
      visual.head = anchor;
    } else if (['d', 'x', 'y', 'c'].includes(command)) {
      const range = this._noteVisualRange(snapshot, visual);
      const changed = this._noteOperateRange(snapshot, command === 'x' ? 'd' : command,
        range.from, range.to, win, winState, range.linewise);
      if (!changed) return false;
      winState._contextNoteLastVisual = Object.assign({}, visual);
      winState._contextNoteVisual = null;
      if (command !== 'c') winState._contextNoteMode = 'normal';
      this._syncNoteCursorVisualState(snapshot.editableEl.ownerDocument,
        winState._contextNoteMode, snapshot.editableEl);
      return true;
    } else if (/^[ia][wWsp()[\]{}<>bB"'`t]$/.test(command)) {
      const repeated = visual.object === command;
      const objectCount = repeated ? visual.objectCount + count : count;
      const objectSnapshot = Object.assign({}, snapshot,
        { caret: repeated ? visual.objectCaret : visual.head });
      const range = this._noteTextObjectRange(objectSnapshot, command, objectCount);
      if (!range) { this._mainShowStatus(win, '✗ text object not found', 900); return false; }
      visual.object = command;
      visual.objectCount = objectCount;
      visual.objectCaret = objectSnapshot.caret;
      visual.anchor = range.from;
      visual.head = range.to > range.from ? this._notePrevChar(snapshot.text, range.to) : range.from;
      visual.empty = range.from === range.to;
      visual.linewise = !!range.linewise;
      return this._noteRenderVisual(snapshot, win, winState);
    } else if (command === '/' || command === '?') {
      return this._noteOpenSearch(visual.editable, command === '/' ? 1 : -1, win, winState);
    } else if (command === '*' || command === '#') {
      return this._noteSearchWord(visual.editable, command === '*' ? 1 : -1, count, win, winState);
    } else {
      let offset;
      if (/^[hjklwWeEbB0^$]$/.test(command)) {
        offset = this._noteMotionOffset(snapshot, command, count);
      } else if (command === 'gg' || command === 'G') {
        const lines = snapshot.text.split('\n');
        const line = command === 'G' && !hasCount ? lines.length : Math.min(count, lines.length);
        offset = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0);
      } else {
        const result = this._notePreciseMotion(snapshot, command, count, winState, hasCount);
        if (!result) { this._mainShowStatus(win, '✗ no match', 900); return false; }
        offset = result.offset;
        if (result.search) this._noteSearchStatus(win, result.search);
      }
      visual.head = this._noteVisualCaret(snapshot.text, offset);
      visual.empty = false;
    }
    visual.object = null;
    return this._noteRenderVisual(snapshot, win, winState);
  },

  // ── Note search (UI-only; literal, Unicode-safe and wrapping) ─────────────

  _noteSearchMatches(text, search) {
    const matches = [];
    const pattern = search?.pattern || '';
    if (!pattern) return matches;
    let pos = 0;
    while ((pos = text.indexOf(pattern, pos)) >= 0) {
      const end = pos + pattern.length;
      const word = p => this._noteWordKind(this._noteCharAt(text, p)) === 1;
      if (!search.wholeWord || ((!pos || !word(this._notePrevChar(text, pos)))
          && (end === text.length || !word(end)))) matches.push(pos);
      pos = this._noteNextChar(text, pos);
    }
    return matches;
  },

  _noteSearchResult(snapshot, search, direction, count = 1) {
    const matches = this._noteSearchMatches(snapshot.text, search);
    if (!matches.length) return null;
    let index = direction > 0 ? matches.findIndex(p => p > snapshot.caret)
      : matches.length - 1;
    if (direction < 0) while (index >= 0 && matches[index] >= snapshot.caret) index--;
    const wrapped = index < 0 || (direction > 0 ? count - 1 + index >= matches.length
      : index - count + 1 < 0);
    if (index < 0) index = direction > 0 ? 0 : matches.length - 1;
    index = ((index + direction * (count - 1)) % matches.length + matches.length) % matches.length;
    return { offset: matches[index], length: search.pattern.length,
      index: index + 1, total: matches.length, wrapped };
  },

  _noteSearchStatus(win, result) {
    this._mainShowStatus(win, '✓ ' + result.index + '/' + result.total
      + (result.wrapped ? ' ↻' : ''), 1100);
  },

  _noteApplySearchResult(snapshot, result, win, winState, focus = true) {
    const visual = winState._contextNoteVisual;
    if (visual) {
      visual.head = this._noteVisualCaret(snapshot.text, result.offset);
      visual.object = null;
      visual.empty = false;
      if (focus) this._noteRenderVisual(snapshot, win, winState);
      else {
        const range = this._noteVisualRange(snapshot, visual);
        this._noteSelectOffsets(snapshot, range.from, range.to, false);
      }
    } else this._noteSelectOffsets(snapshot, result.offset,
      focus ? result.offset : result.offset + result.length, focus);
    this._noteSearchStatus(win, result);
  },

  _noteSearchWord(editableEl, direction, count, win, winState) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    if (winState._contextNoteVisual) snapshot.caret = winState._contextNoteVisual.head;
    if (!this._noteWordKind(this._noteCharAt(snapshot.text, snapshot.caret))) return false;
    const range = this._noteTextObjectRange(snapshot, 'iw');
    const pattern = snapshot.text.slice(range.from, range.to);
    const search = { pattern, direction,
      wholeWord: this._noteWordKind(this._noteCharAt(pattern, 0)) === 1 };
    winState._contextNoteSearch = search;
    const result = this._noteSearchResult(snapshot, search, direction, count);
    if (!result) return false;
    this._noteApplySearchResult(snapshot, result, win, winState);
    return true;
  },

  /** The search input lives outside ProseMirror, so it cannot enter note HTML or undo. */
  _noteOpenSearch(editableEl, direction, win, winState, operator = null, count = 1) {
    this._noteClearPendingCommand(winState);
    this._noteCloseSearch(winState);
    const snapshot = this._noteTextSnapshot(editableEl);
    const doc = editableEl.ownerDocument;
    if (!snapshot || !doc.body) return false;
    const visual = winState._contextNoteVisual;
    if (visual) snapshot.caret = visual.head;
    try {
      const root = doc.createElement('div');
      root.id = 'zv-note-search';
      root.setAttribute('role', 'search');
      root.style.cssText = 'position:fixed;bottom:8px;left:8px;right:8px;z-index:2147483647;'
        + 'display:flex;align-items:center;gap:6px;padding:6px 8px;'
        + 'background:var(--zv-theme-surface, var(--material-background,var(--color-background,#f4f4f4)));'
        + 'color:var(--zv-theme-text, var(--fill-primary,#222));'
        + 'border:1px solid var(--zv-theme-border, #888);border-radius:5px;font:12px sans-serif;box-shadow:0 2px 8px #0003;';
      const label = doc.createElement('span');
      label.textContent = direction > 0 ? '/' : '?';
      const input = doc.createElement('input');
      input.type = 'text';
      input.setAttribute('aria-label', direction > 0 ? 'Search note forward' : 'Search note backward');
      input.setAttribute('autocomplete', 'off');
      input.style.cssText = 'flex:1;min-width:0;background:transparent;color:inherit;'
        + 'border:0;outline:none;font:inherit;';
      input.placeholder = 'Enter ↵ · Esc';
      const status = doc.createElement('span');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.style.whiteSpace = 'nowrap';
      root.appendChild(label);
      root.appendChild(input);
      root.appendChild(status);
      const style = doc.createElement('style');
      style.textContent = '@media print { #zv-note-search { display:none!important; } }';
      root.appendChild(style);
      const highlight = doc.createElement('div');
      highlight.className = 'zv-note-search-match';
      highlight.setAttribute('aria-hidden', 'true');
      highlight.style.cssText = 'position:fixed;inset:0;pointer-events:none;';
      root.appendChild(highlight);
      const ui = { root, input, status, highlight, snapshot, direction, win, operator, count,
        nativeDoc: snapshot.ctx?.view.state.doc,
        visual: visual ? Object.assign({}, visual) : null,
        previousSearch: winState._contextNoteSearch };
      winState._contextNoteSearchUI = ui;
      ui.onInput = () => this._notePreviewSearch(winState);
      ui.onBlur = () => this._noteCancelSearch(winState, false);
      ui.onViewport = () => this._noteQueueSearchHighlight(ui);
      input.addEventListener('input', ui.onInput);
      input.addEventListener('blur', ui.onBlur);
      doc.defaultView.addEventListener?.('scroll', ui.onViewport, true);
      doc.defaultView.addEventListener?.('resize', ui.onViewport);
      doc.body.appendChild(root);
      input.focus();
      return true;
    } catch (e) {
      this._noteCloseSearch(winState);
      Zotero.debug('[ZoteroVim] note search UI: ' + e);
      return false;
    }
  },

  _notePreviewSearch(winState) {
    const ui = winState._contextNoteSearchUI;
    if (!ui) return;
    const pattern = ui.input.value || '';
    ui.search = pattern ? { pattern, direction: ui.direction, wholeWord: false }
      : ui.previousSearch && Object.assign({}, ui.previousSearch, { direction: ui.direction });
    ui.result = ui.search && this._noteSearchResult(ui.snapshot, ui.search, ui.direction, ui.count);
    if (ui.visual) winState._contextNoteVisual = Object.assign({}, ui.visual);
    if (ui.result) {
      this._noteApplySearchResult(ui.snapshot, ui.result, ui.win, winState, false);
      ui.status.textContent = ui.result.index + '/' + ui.result.total + (ui.result.wrapped ? ' ↻' : '');
    } else {
      if (ui.visual) {
        const range = this._noteVisualRange(ui.snapshot, ui.visual);
        this._noteSelectOffsets(ui.snapshot, range.from, range.to, false);
      } else this._noteSelectOffsets(ui.snapshot, ui.snapshot.caret, ui.snapshot.caret, false);
      ui.status.textContent = pattern ? '0/0' : '';
    }
    this._noteQueueSearchHighlight(ui);
  },

  _noteQueueSearchHighlight(ui) {
    const win = ui.snapshot.editableEl.ownerDocument.defaultView;
    if (ui.frame || ui.disposed) return;
    // Controls already paint their own selected text; older DOM editors can
    // use the same range overlay without requiring CSS Highlights support.
    if (!win.requestAnimationFrame) return;
    ui.frame = win.requestAnimationFrame(() => {
      ui.frame = null;
      this._notePaintSearchHighlight(ui);
    });
  },

  /** Paint a preview above the note without inserting spans into managed rich text. */
  _notePaintSearchHighlight(ui) {
    if (ui.disposed) return;
    const snapshot = ui.snapshot;
    ui.highlight.textContent = '';
    if (!ui.result || snapshot.control
        || (snapshot.ctx && snapshot.ctx.view.state.doc !== ui.nativeDoc)) return;
    try {
      const doc = snapshot.editableEl.ownerDocument;
      const start = snapshot.points[ui.result.offset];
      const end = snapshot.points[ui.result.offset + ui.result.length];
      const a = snapshot.ctx ? snapshot.ctx.view.domAtPos(start) : start;
      const b = snapshot.ctx ? snapshot.ctx.view.domAtPos(end) : end;
      const range = doc.createRange();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      const clip = this._noteLineNumberViewport(snapshot.editableEl);
      for (const rect of range.getClientRects()) {
        const left = Math.max(clip.left, rect.left);
        const top = Math.max(clip.top, rect.top);
        const right = Math.min(clip.right, rect.right);
        const bottom = Math.min(clip.bottom, rect.bottom);
        if (right <= left || bottom <= top) continue;
        const marker = doc.createElement('span');
        marker.style.cssText = 'position:fixed;pointer-events:none;'
          + 'background:var(--zv-theme-hint-faint, rgba(255,190,40,.32));border-radius:2px;'
          + 'box-shadow:inset 0 0 0 1px var(--zv-theme-hint-border, rgba(210,140,0,.55));'
          + 'left:' + left + 'px;top:' + top + 'px;'
          + 'width:' + (right - left) + 'px;height:' + (bottom - top) + 'px;';
        ui.highlight.appendChild(marker);
      }
    } catch (_) {}
  },

  _noteSearchKeyDown(event, win, winState) {
    const ui = winState._contextNoteSearchUI;
    if (!ui || event.isComposing) return;
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { this._noteCancelSearch(winState); return; }
    this._notePreviewSearch(winState);
    const accept = event.key === 'Enter' && ui.search && ui.result;
    const current = this._noteTextSnapshot(ui.snapshot.editableEl);
    // An asynchronous external edit invalidates all preview offsets.
    const unchanged = current?.text === ui.snapshot.text;
    this._noteCloseSearch(winState);
    if (accept && unchanged) {
      winState._contextNoteSearch = ui.search;
      if (ui.operator) {
        const changed = this._noteOperateRange(current, ui.operator,
          Math.min(ui.snapshot.caret, ui.result.offset),
          Math.max(ui.snapshot.caret, ui.result.offset), win, winState);
        if (!changed) {
          this._noteSelectOffsets(current, ui.snapshot.caret);
          this._mainShowStatus(win, '✗ operation unavailable', 900);
        }
      } else this._noteApplySearchResult(current, ui.result, win, winState);
    } else {
      winState._contextNoteSearch = ui.previousSearch;
      if (ui.visual && unchanged) {
        winState._contextNoteVisual = ui.visual;
        this._noteRenderVisual(current, win, winState);
      } else if (current) {
        if (ui.visual) { winState._contextNoteVisual = null; winState._contextNoteMode = 'normal'; }
        this._noteSelectOffsets(current, ui.snapshot.caret);
      }
      if (event.key === 'Enter') this._mainShowStatus(win, '✗ no match', 900);
    }
    this._clearMainContextNoteKeyState(winState);
  },

  _noteCancelSearch(winState, focus = true) {
    const ui = winState?._contextNoteSearchUI;
    if (!ui) return;
    this._noteCloseSearch(winState);
    winState._contextNoteSearch = ui.previousSearch;
    const current = this._noteTextSnapshot(ui.snapshot.editableEl);
    if (ui.visual && current?.text === ui.snapshot.text) {
      winState._contextNoteVisual = ui.visual;
      if (focus) this._noteRenderVisual(current, ui.win, winState);
      else {
        const range = this._noteVisualRange(current, ui.visual);
        const end = range.linewise && range.to < current.text.length ? range.to + 1 : range.to;
        const forward = ui.visual.head >= ui.visual.anchor;
        this._noteSelectOffsets(current, forward ? range.from : end,
          forward ? end : range.from, false);
      }
    } else if (current) {
      if (ui.visual) { winState._contextNoteVisual = null; winState._contextNoteMode = 'normal'; }
      this._noteSelectOffsets(current, ui.snapshot.caret, ui.snapshot.caret, focus);
    }
    this._clearMainContextNoteKeyState(winState);
  },

  _noteCloseSearch(winState) {
    const ui = winState?._contextNoteSearchUI;
    if (!ui) return;
    winState._contextNoteSearchUI = null;
    ui.disposed = true;
    const win = ui.snapshot.editableEl.ownerDocument.defaultView;
    try { win.cancelAnimationFrame(ui.frame); } catch (_) {}
    try { win.removeEventListener('scroll', ui.onViewport, true); } catch (_) {}
    try { win.removeEventListener('resize', ui.onViewport); } catch (_) {}
    try { ui.input.removeEventListener('input', ui.onInput); } catch (_) {}
    try { ui.input.removeEventListener('blur', ui.onBlur); } catch (_) {}
    try { ui.root.remove(); } catch (_) {}
  },

  _noteNormalizeCaretForNormalOps(editableEl) {
    if (editableEl.tagName === 'TEXTAREA' || editableEl.tagName === 'INPUT') {
      editableEl.setSelectionRange(editableEl.selectionStart, editableEl.selectionStart);
      return;
    }
    const sel = editableEl.ownerDocument?.getSelection?.();
    if (!sel) return;
    try {
      if (!sel.rangeCount) {
        sel.selectAllChildren(editableEl);
        sel.collapseToStart();
      } else if (!sel.isCollapsed) sel.collapseToStart();
    } catch (_) {}
  },

  _noteUndoRedo(editableEl, redo = false) {
    const doc = editableEl.ownerDocument;
    try {
      const win = doc.defaultView?.wrappedJSObject || doc.defaultView;
      const method = redo ? 'doRedo' : 'doUndo';
      if (typeof win?.[method] === 'function') return !!win[method]();
      const command = redo ? 'cmd_redo' : 'cmd_undo';
      const controller = doc.defaultView?.controllers?.getControllerForCommand(command);
      if (controller?.isCommandEnabled(command)) {
        controller.doCommand(command);
        return true;
      }
      editableEl.focus();
      if (doc.execCommand(redo ? 'redo' : 'undo')) return true;
      // Older Zotero editors expose history through ProseMirror's keymap only.
      // Bypass our own capture handlers, and report success only if the editor
      // actually consumed the command (not merely because dispatch succeeded).
      if (!win?.KeyboardEvent) return false;
      const mac = /Mac/i.test(win.navigator?.platform || '');
      const options = Components.utils.cloneInto({
        key: 'z', code: 'KeyZ', ctrlKey: !mac, metaKey: mac, shiftKey: !!redo,
        bubbles: true, cancelable: true,
      }, win);
      const event = new win.KeyboardEvent('keydown', options);
      event._zvNoteEditorCommand = true;
      editableEl.dispatchEvent(event);
      return event.defaultPrevented;
    } catch (e) {
      Zotero.debug('[ZoteroVim] note undo/redo: ' + e);
      return false;
    }
  },

  _noteLineSpan(snapshot, count = 1) {
    const first = this._noteLineBounds(snapshot.text, snapshot.caret);
    let last = first;
    for (let i = 1; i < count && last.end < snapshot.text.length; i += 1) {
      last = this._noteLineBounds(snapshot.text, last.end + 1);
    }
    return { from: first.start, to: last.end };
  },

  _noteLineUnit(block) {
    if (!block) return null;
    const ancestors = block.ancestors || [];
    const parent = ancestors[ancestors.length - 1];
    // A list item's only paragraph represents the entire list line.
    if (/^(listItem|list_item)$/.test(parent?.node.type.name || '')
        && parent.node.childCount === 1) {
      return { node: parent.node, from: parent.pos, to: parent.pos + parent.node.nodeSize };
    }
    return { node: block.node, from: block.from, to: block.to };
  },

  /** A plain-text line register cannot recreate rich nodes, marks or block structure. */
  _noteLineEditSafe(snapshot, from, to, win) {
    if (snapshot.control) return true;
    const blocks = snapshot.blocks.filter(b => b.start <= to && b.end >= from);
    const plain = block => {
      if (!snapshot.ctx) {
        const el = block.element;
        return ['P', 'DIV'].includes(el?.tagName)
          && !el.querySelector?.(':not(br)') && !el.hasAttribute?.('style');
      }
      const node = block.node;
      if (node.type.name !== 'paragraph' || block.ancestors.length > 1) return false;
      const defaults = node.type.defaultAttrs;
      if (Object.entries(node.attrs || {}).some(([name, value]) => defaults
        ? value !== defaults[name]
        : value != null && value !== false && value !== 0 && value !== 'left')) return false;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (!child.isText || child.marks?.length) return false;
      }
      return true;
    };
    // Non-text blocks (e.g. a horizontal rule) do not appear in the text snapshot.
    const safe = blocks.every((block, i) => plain(block) && (!snapshot.ctx || !i
      || blocks[i - 1].to === block.from)) && (blocks.length || (!snapshot.ctx
      && !snapshot.editableEl.querySelector?.(':not(br)')));
    if (!safe && win) this._mainShowStatus(win, this._isZhLocale()
      ? '已保护富文本，请使用原生编辑器修改' : 'Rich content protected. Use the native editor.', 2400);
    return !!safe;
  },

  _noteDeleteLineRange(snapshot, from, to, win) {
    if (!this._noteLineEditSafe(snapshot, from, to, win)) return false;
    if (snapshot.ctx) {
      const first = snapshot.blocks.find(b => b.start === from);
      const last = snapshot.blocks.find(b => b.end === to);
      if (first && last) {
        const a = this._noteLineUnit(first);
        const b = this._noteLineUnit(last);
        const ctx = snapshot.ctx;
        if (ctx.core.readOnly || ctx.view.editable === false) return false;
        try {
          const tr = ctx.view.state.tr.delete(a.from, b.to);
          const pos = Math.min(a.from, tr.doc.content.size);
          const selection = ctx.view.state.selection.constructor.near(tr.doc.resolve(pos), 1);
          ctx.view.dispatch(tr.setSelection(selection).scrollIntoView());
          ctx.view.focus();
          return true;
        } catch (e) {
          Zotero.debug('[ZoteroVim] note delete line: ' + e);
          return false;
        }
      }
    }
    if (to < snapshot.text.length) to += 1;
    else if (from > 0) from -= 1;
    return this._noteReplaceOffsets(snapshot, from, to);
  },

  _noteDeleteLines(editableEl, count = 1, win = null) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const { from, to } = this._noteLineSpan(snapshot, count);
    const text = snapshot.text.slice(from, to) + '\n';
    return this._noteDeleteLineRange(snapshot, from, to, win) ? text : false;
  },

  _noteYankLines(editableEl, count = 1) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return '';
    const { from, to } = this._noteLineSpan(snapshot, count);
    const text = snapshot.text.slice(from, to) + '\n';
    if (!this._noteCopyText(text)) return '';
    this._noteSelectOffsets(snapshot, from);
    return text;
  },

  _noteEnterInsertAt(editableEl, placement) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const motion = placement === 'append-char' ? 'l'
      : placement === 'append-line' ? '$' : '^';
    return this._noteSelectOffsets(snapshot, this._noteMotionOffset(snapshot, motion));
  },

  _noteSwitchToInsert(editableEl, placement) {
    if (placement === 'open-below') return this._noteOpenLine(editableEl, false);
    if (placement === 'open-above') return this._noteOpenLine(editableEl, true);
    return this._noteEnterInsertAt(editableEl, placement);
  },

  /**
   * Insert whole empty blocks at explicit model positions. No simulated Enter
   * and no splitting at the old caret: O and o differ solely by insertion side.
   */
  _noteInsertNativeLines(snapshot, lines, above) {
    const ctx = snapshot.ctx;
    if (!ctx || ctx.core.readOnly || ctx.view.editable === false) return false;
    const block = snapshot.blocks.find(b => snapshot.caret >= b.start
      && snapshot.caret <= b.end);
    if (!block) return false;
    const line = this._noteLineBounds(snapshot.text, snapshot.caret);
    const isCode = /^(codeBlock|code_block)$/.test(block.node.type.name);
    if (isCode || line.start > block.start || line.end < block.end) {
      const pos = snapshot.points[above ? line.start : line.end];
      try {
        let tr = ctx.view.state.tr;
        if (isCode) {
          const text = lines.join('\n');
          tr = tr.insertText(above ? text + '\n' : '\n' + text, pos);
        } else {
          const type = ctx.view.state.schema.nodes.hardBreak
            || ctx.view.state.schema.nodes.hard_break;
          let cursor = pos;
          if (!above) { tr = tr.insert(cursor, type.create()); cursor += 1; }
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i]) {
              tr = tr.insertText(lines[i], cursor);
              cursor += lines[i].length;
            }
            if (above || i < lines.length - 1) {
              tr = tr.insert(cursor, type.create());
              cursor += 1;
            }
          }
        }
        tr = this._noteNativeSelection(ctx, tr, pos + (above ? 0 : 1));
        ctx.view.dispatch(tr.scrollIntoView());
        ctx.view.focus();
        return true;
      } catch (e) {
        Zotero.debug('[ZoteroVim] note insert logical line: ' + e);
        return false;
      }
    }
    const unit = this._noteLineUnit(block);
    try {
      let pos = above ? unit.from : unit.to;
      let tr = ctx.view.state.tr;
      const firstPos = pos;
      let firstCaret = pos + 1;
      for (let i = 0; i < lines.length; i += 1) {
        const paragraph = ctx.view.state.schema.nodes.paragraph;
        let node = lines[i]
          ? paragraph.create(null, ctx.view.state.schema.text(lines[i]))
          : paragraph.createAndFill();
        if (/^(listItem|list_item)$/.test(unit.node.type.name)) {
          node = unit.node.type.createAndFill(null, node);
          if (i === 0) firstCaret = firstPos + 2;
        }
        tr = tr.insert(pos, node);
        pos += node.nodeSize;
      }
      tr = this._noteNativeSelection(ctx, tr, firstCaret);
      ctx.view.dispatch(tr.scrollIntoView());
      ctx.view.focus();
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] note insert line: ' + e);
      return false;
    }
  },

  _noteOpenLine(editableEl, above = false) {
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const line = this._noteLineBounds(snapshot.text, snapshot.caret);
    if (snapshot.ctx) {
      return this._noteInsertNativeLines(snapshot, [''], above);
    }
    if (snapshot.control) {
      const pos = above ? line.start : line.end;
      if (!this._noteControlReplace(editableEl, pos, pos, '\n')) return false;
      return this._noteSelectOffsets(
        this._noteTextSnapshot(editableEl), pos + (above ? 0 : 1));
    }
    // Non-ProseMirror contenteditable fallback: resolve the nearest real block,
    // not the inherited isContentEditable descendant under the caret.
    try {
      const doc = editableEl.ownerDocument;
      const sel = doc.getSelection();
      let block = sel.anchorNode;
      if (block?.nodeType === 3) block = block.parentElement;
      while (block && block !== editableEl
          && !/^(P|DIV|LI|PRE|H[1-6])$/.test(block.tagName)) block = block.parentElement;
      if (!block || block === editableEl) return false;
      const node = doc.createElement(block.tagName === 'LI' ? 'li' : 'p');
      node.appendChild(doc.createElement('br'));
      block.parentNode.insertBefore(node, above ? block : block.nextSibling);
      const range = doc.createRange();
      range.selectNodeContents(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      const options = Components.utils.cloneInto({ bubbles: true }, doc.defaultView);
      editableEl.dispatchEvent(new doc.defaultView.Event('input', options));
      return true;
    } catch (_) {
      return false;
    }
  },

  _notePasteRegister(editableEl, winState, before = false, count = 1) {
    const text = String(winState?._contextNoteLastYank || '');
    if (!text) return false;
    const snapshot = this._noteTextSnapshot(editableEl);
    if (!snapshot) return false;
    const n = Math.max(1, Math.min(count || 1, 10000));
    if (winState._contextNoteRegisterType === 'line') {
      const lines = text.replace(/\n$/, '').split('\n');
      const repeated = [];
      for (let i = 0; i < n; i += 1) repeated.push(...lines);
      if (snapshot.ctx) return this._noteInsertNativeLines(snapshot, repeated, before);
      const line = this._noteLineBounds(snapshot.text, snapshot.caret);
      const pos = before ? line.start : line.end;
      const inserted = before ? repeated.join('\n') + '\n' : '\n' + repeated.join('\n');
      return this._noteReplaceOffsets(snapshot, pos, pos, inserted);
    }
    const pos = before ? snapshot.caret : this._noteMotionOffset(snapshot, 'l');
    return this._noteReplaceOffsets(snapshot, pos, pos, text.repeat(n));
  },

  _resolveEditableFromTarget(target) {
    if (!target) return null;
    let el = target.nodeType === 1 ? target : target.parentElement;
    while (el) {
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') return el;
      if (el.isContentEditable) {
        while (el.parentElement?.isContentEditable) el = el.parentElement;
        return el;
      }
      el = el.parentElement;
    }
    return null;
  },

  async _focusReaderContent(win) {
    try {
      const tabID = win?.Zotero_Tabs?.selectedID;
      const reader = tabID ? Zotero.Reader.getByTabID?.(tabID) : null;
      if (!reader) return false;
      const state = this._readerState.get(reader._instanceID)
        || this._readerStateByItemID.get(reader.itemID)
        || null;
      const targetWin = state?.activePdfWin || this._activeReaderPdfWin(reader, null);
      if (targetWin && this._focusReaderPdfWindow(targetWin, state)) {
        return true;
      }
      await reader.focus?.();
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _focusReaderContent error: ' + e);
      return false;
    }
  },

  _focusReaderPdfWindow(viewWin, state = null) {
    if (!viewWin) return false;

    try {
      if (state) {
        state._readerSplitFocus = null;
        state.activePdfWin = viewWin;
        if (state.outlineExplorerOpen) this._setReaderOutlineExplorerFocus(state, false);
        this._setReaderFocusCueOwner?.(state, 'pdf', viewWin);
      }
      viewWin.focus?.();

      const doc = viewWin.document;
      const focusTarget = doc?.querySelector?.([
        '#viewerContainer',
        '#viewer',
        '.pdfViewer',
        '.page[data-page-number]',
        '.textLayer',
        'body',
      ].join(','));

      focusTarget?.focus?.({ preventScroll: true });
      doc?.documentElement?.focus?.({ preventScroll: true });
      doc?.body?.focus?.({ preventScroll: true });
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _focusReaderPdfWindow error: ' + e);
      return false;
    }
  },

  async _focusContextNoteEditor(win) {
    try {
      const noteEditor = this._getActiveContextNoteEditor(win);
      if (noteEditor?.focus) {
        await noteEditor.focus();
        this._focusCueContextNote?.(win);
        return true;
      }

      const noteWin = this._getActiveMainNoteEditorWindow(win);
      if (!noteWin) return false;
      noteWin.focus?.();
      const doc = noteWin.document;
      const target = doc?.querySelector?.('[contenteditable="true"], .ProseMirror, .editor, .editor-core, body') || doc?.body || null;
      target?.focus?.({ preventScroll: true });
      this._focusCueContextNote?.(win);
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _focusContextNoteEditor error: ' + e);
      return false;
    }
  },

  /** Toggle the reader's native notes pane without replacing its selected note. */
  _toggleReaderNotesSidebar(win, winState) {
    try {
      const tabID = win?.Zotero_Tabs?.selectedID;
      const reader = tabID && Zotero.Reader.getByTabID?.(tabID);
      const pane = win?.ZoteroContextPane;
      if (!reader || !pane?.context) return;

      if (!pane.collapsed && pane.context.mode === 'notes') {
        pane.collapsed = true;
        void this._focusReaderContent(win);
      } else {
        pane.context.mode = 'notes';
        if (pane.collapsed) pane.collapsed = false;
        else pane.updateAddToNote?.();
      }
      this._syncMainContextNoteListener(win, winState);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _toggleReaderNotesSidebar error: ' + e);
    }
  },

  async _openNoteInReaderContextPane(win, noteID) {
    try {
      const tabID = win?.Zotero_Tabs?.selectedID;
      const reader = tabID ? Zotero.Reader.getByTabID?.(tabID) : null;
      if (!reader || !noteID) return false;

      const noteItem = Zotero.Items.get(noteID);
      if (!noteItem?.isNote?.()) return false;

      const contextPane = win.ZoteroContextPane;
      const contextRoot = contextPane?.context;
      if (!contextPane || !contextRoot) return false;

      const attachment = Zotero.Items.get(reader.itemID);
      const libraryID = attachment?.libraryID || noteItem.libraryID;

      if (contextPane.collapsed) {
        contextPane.collapsed = false;
      }
      contextRoot.mode = 'notes';
      if (typeof contextRoot._selectNotesContext === 'function') {
        contextRoot._selectNotesContext(libraryID);
      }

      const notesContext = contextRoot._getNotesContext?.(libraryID)
        || contextRoot._getCurrentNotesContext?.();
      if (!notesContext || typeof notesContext._setPinnedNote !== 'function') return false;

      notesContext.updateNotesListFromCache?.();
      notesContext._setPinnedNote(noteItem);
      contextPane.updateAddToNote?.();
      const winState = this._mainWindowState.get(win);
      if (winState) this._syncMainContextNoteListener(win, winState);
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _openNoteInReaderContextPane error: ' + e);
      return false;
    }
  },

  _focusReaderSplit(state, reader, direction, pdfWin) {
    const ir = reader?._internalReader;
    const splitType = String(ir?.splitType || '');
    const mainWin = Zotero.getMainWindow?.() || null;
    const noteEditor = this._getActiveMainNoteEditorWindow(mainWin);
    if (!reader || !ir || !['vertical', 'horizontal'].includes(splitType)) {
      if (direction === 'right' && noteEditor) {
        void this._focusContextNoteEditor(mainWin);
        this._showStatus(state, '▶ note', 700);
        return;
      }
      this._showStatus(state, '✗ split inactive', 1200);
      return;
    }

    const primaryWin = this._readerSplitView(reader, true)?._iframeWindow
      || ir._primaryView?._iframeWindow || pdfWin;
    const secondaryWin = this._readerSplitView(reader, false)?._iframeWindow
      || ir._secondaryView?._iframeWindow;
    if (!primaryWin || !secondaryWin) {
      this._showStatus(state, '✗ split view unavailable', 1400);
      return;
    }

    const focusedWin = Services.focus?.focusedWindow;
    let current = null;
    if (focusedWin === secondaryWin) current = 'secondary';
    else if (focusedWin === primaryWin || focusedWin === pdfWin) current = 'primary';
    else if (state.activePdfWin === secondaryWin) current = 'secondary';
    else if (state.activePdfWin === primaryWin) current = 'primary';

    if (direction === 'right' && splitType === 'vertical' && current === 'secondary' && noteEditor) {
      void this._focusContextNoteEditor(mainWin);
      this._showStatus(state, '▶ note', 700);
      return;
    }

    let target = null;
    if (splitType === 'vertical') {
      if (direction === 'left') target = 'primary';
      else if (direction === 'right') target = 'secondary';
      else target = current === 'secondary' ? 'primary' : 'secondary';
    } else {
      if (direction === 'up') target = 'primary';
      else if (direction === 'down') target = 'secondary';
      else target = current === 'secondary' ? 'primary' : 'secondary';
    }

    const targetWin = target === 'secondary' ? secondaryWin : primaryWin;
    try {
      if (!this._focusReaderPdfWindow(targetWin, state)) {
        throw new Error('focus helper failed');
      }
      this._showStatus(state, target === 'secondary' ? '▶ split B' : '▶ split A', 700);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _focusReaderSplit error: ' + e);
      this._showStatus(state, '✗ focus failed', 1200);
    }
  },

  _mainNavigate(win, winState, dir, count) {
    try {
      const zp = win.ZoteroPane;
      if (this._mainSyncFocusedPanel(win, winState) === 'collections') {
        const cv = zp.collectionsView;
        if (!cv) return;
        if (this._mainNavigateFilteredCollections?.(win, winState, cv, dir, count)) return;
        const cur  = cv.selection?.focused ?? 0;
        const last = (cv.rowCount || 1) - 1;
        const next = dir === 'first' ? 0
                   : dir === 'last'  ? last
                   : Math.max(0, Math.min(last, cur + dir * Math.max(1, count)));
        cv.selection.select(next);
        cv.ensureRowIsVisible?.(next);
      } else {
        const iv = zp.itemsView;
        if (!iv) return;
        const cur  = iv.selection?.focused ?? 0;
        const last = (iv.rowCount || 1) - 1;
        const next = dir === 'first' ? 0
                   : dir === 'last'  ? (count > 0 ? Math.min(count - 1, last) : last)
                   : Math.max(0, Math.min(last, cur + dir * Math.max(1, count)));
        iv.selection.select(next);
        iv.ensureRowIsVisible?.(next);
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainNavigate error: ' + e);
    }
  },

  _mainActivate(win, winState) {
    const panel = this._mainSyncFocusedPanel(win, winState);
    if (panel === 'collections') {
      this._mainFocusPanel(win, winState, 'items');
      this._mainShowStatus(win, '▶ items', 900);
      return;
    }
    this._mainOpenPDF(win, winState);
  },

  _mainCollectionsView(win, winState, { requireFocused = true } = {}) {
    const panel = this._mainSyncFocusedPanel(win, winState);
    if (requireFocused && panel !== 'collections') {
      this._mainShowStatus(win, '✗ focus collections tree first');
      return null;
    }
    const cv = win?.ZoteroPane?.collectionsView;
    if (!cv) {
      this._mainShowStatus(win, '✗ collections tree unavailable');
      return null;
    }
    return cv;
  },

  _mainTreeExpand(win, winState) {
    const panel = this._mainSyncFocusedPanel(win, winState);
    if (panel !== 'collections') {
      this._mainFocusPanel(win, winState, 'items');
      this._mainShowStatus(win, '▶ items', 900);
      return;
    }

    const cv = this._mainCollectionsView(win, winState);
    if (!cv) return;
    const idx = cv.selection?.focused ?? -1;
    if (idx < 0) return;

    if (cv.isContainer?.(idx) && !cv.isContainerOpen?.(idx) && !cv.isContainerEmpty?.(idx)) {
      cv.toggleOpenState?.(idx);
      this._mainShowStatus(win, '→ expanded');
      return;
    }
    this._mainFocusPanel(win, winState, 'items');
    this._mainShowStatus(win, '▶ items', 900);
  },

  async _mainTreeToggle(win, winState) {
    try {
      const cv = this._mainEnsureCollectionsFocus(win, winState, { ensureSelection: false });
      if (!cv) return;
      const idx = this._mainResolveCollectionsRow(cv);
      if (idx < 0) return;
      if (!cv.isContainer?.(idx) || cv.isContainerEmpty?.(idx)) {
        this._mainShowStatus(win, '→ no child collections', 1000);
        this._mainRefocusCollectionsTree(win, cv);
        return;
      }
      const isOpen = !!cv.isContainerOpen?.(idx);
      await cv.toggleOpenState?.(idx);
      this._mainRefocusCollectionsTree(win, cv);
      this._mainShowStatus(win, isOpen ? '→ collapsed' : '→ expanded', 900);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainTreeToggle error: ' + e);
      this._mainShowStatus(win, '✗ toggle failed');
    }
  },

  async _mainTreeOpenOnly(win, winState) {
    try {
      const cv = this._mainEnsureCollectionsFocus(win, winState, { ensureSelection: false });
      if (!cv) return;
      const idx = this._mainResolveCollectionsRow(cv);
      if (idx < 0) return;
      if (!cv.isContainer?.(idx) || cv.isContainerEmpty?.(idx)) {
        this._mainShowStatus(win, '→ no child collections', 1000);
        this._mainRefocusCollectionsTree(win, cv);
        return;
      }
      if (cv.isContainerOpen?.(idx)) {
        this._mainRefocusCollectionsTree(win, cv);
        this._mainShowStatus(win, '→ already expanded', 900);
        return;
      }
      await cv.toggleOpenState?.(idx);
      this._mainRefocusCollectionsTree(win, cv);
      this._mainShowStatus(win, '→ expanded', 900);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainTreeOpenOnly error: ' + e);
      this._mainShowStatus(win, '✗ open failed');
    }
  },

  async _mainTreeCloseOnly(win, winState) {
    try {
      const cv = this._mainEnsureCollectionsFocus(win, winState, { ensureSelection: false });
      if (!cv) return;
      const idx = this._mainResolveCollectionsRow(cv);
      if (idx < 0) return;
      if (!cv.isContainer?.(idx) || cv.isContainerEmpty?.(idx)) {
        this._mainShowStatus(win, '→ no child collections', 1000);
        this._mainRefocusCollectionsTree(win, cv);
        return;
      }
      if (!cv.isContainerOpen?.(idx)) {
        this._mainRefocusCollectionsTree(win, cv);
        this._mainShowStatus(win, '→ already collapsed', 900);
        return;
      }
      await cv.toggleOpenState?.(idx);
      this._mainRefocusCollectionsTree(win, cv);
      this._mainShowStatus(win, '→ collapsed', 900);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainTreeCloseOnly error: ' + e);
      this._mainShowStatus(win, '✗ collapse failed');
    }
  },

  _mainEnsureCollectionsFocus(win, winState, opts = null) {
    const cv = win?.ZoteroPane?.collectionsView;
    if (!cv) {
      this._mainShowStatus(win, '✗ collections tree unavailable');
      return null;
    }
    try { cv.focus?.(); } catch (_) {}
    if (opts?.ensureSelection !== false) {
      this._mainEnsureCollectionsSelection(cv, { fallbackToFirst: opts?.fallbackToFirst !== false });
    }
    winState.activePanelFocus = 'collections';
    return cv;
  },

  _mainResolveCollectionsRow(cv) {
    try {
      if (!cv) return -1;
      const focused = Number.isInteger(cv.selection?.focused) ? cv.selection.focused : -1;
      if (focused >= 0 && cv.getRow?.(focused)) return focused;

      const selectedCollectionID = cv.getSelectedCollection?.(true);
      if (selectedCollectionID) {
        const selectedIdx = cv.getRowIndexByID?.('C' + selectedCollectionID);
        if (typeof selectedIdx === 'number' && selectedIdx >= 0) return selectedIdx;
      }
    } catch (_) {}
    return -1;
  },

  _mainEnsureCollectionsSelection(cv, opts = null) {
    try {
      if (!cv?.selection) return;
      const focused = Number.isInteger(cv.selection.focused) ? cv.selection.focused : -1;
      if (cv.selection.count > 0 && focused >= 0) return;
      const resolved = this._mainResolveCollectionsRow(cv);
      if (resolved >= 0) {
        cv.selection.select?.(resolved);
        cv.ensureRowIsVisible?.(resolved);
        return;
      }
      if (opts?.fallbackToFirst === false) return;
      if ((cv.rowCount || 0) <= 0) return;
      const idx = focused >= 0 ? Math.min(focused, cv.rowCount - 1) : 0;
      cv.selection.select?.(idx);
      cv.ensureRowIsVisible?.(idx);
    } catch (_) {}
  },

  _mainEnsureItemsSelection(iv) {
    try {
      if (!iv?.selection) return;
      const focused = Number.isInteger(iv.selection.focused) ? iv.selection.focused : -1;
      if (iv.selection.count > 0 && focused >= 0) return;
      if ((iv.rowCount || 0) <= 0) return;
      const idx = focused >= 0 ? Math.min(focused, iv.rowCount - 1) : 0;
      iv.selection.select?.(idx);
      iv.ensureRowIsVisible?.(idx);
    } catch (_) {}
  },

  _mainRefocusCollectionsTree(win, cv) {
    const tab = win.Zotero_Tabs?.selectedID;
    const focus = () => {
      if (win.closed || win.Zotero_Tabs?.selectedID !== tab
          || win.ZoteroPane?.collectionsView !== cv) return;
      try { cv?.focus?.(); } catch (_) {}
      try { this._libraryTree(win, 'collections')?.focus?.(); } catch (_) {}
    };
    focus();
    setTimeout(focus, 30);
  },

  _mainTreeCollapse(win, winState) {
    const panel = this._mainSyncFocusedPanel(win, winState);
    if (panel !== 'collections') {
      this._mainFocusPanel(win, winState, 'collections');
      this._mainShowStatus(win, '▶ collections', 900);
      return;
    }

    const cv = this._mainCollectionsView(win, winState);
    if (!cv) return;
    const idx = cv.selection?.focused ?? -1;
    if (idx < 0) return;

    if (cv.isContainer?.(idx) && cv.isContainerOpen?.(idx)) {
      cv.toggleOpenState?.(idx);
      this._mainShowStatus(win, '→ collapsed');
      return;
    }
    this._mainTreeParent(win, winState, { silentIfMissing: true });
  },

  _mainTreeParent(win, winState, opts = null) {
    const cv = this._mainCollectionsView(win, winState);
    if (!cv) return;
    const idx = cv.selection?.focused ?? -1;
    if (idx < 0) return;

    const parent = cv.getParentIndex?.(idx);
    if (typeof parent === 'number' && parent >= 0) {
      cv.selection?.select?.(parent);
      cv.ensureRowIsVisible?.(parent);
      this._mainShowStatus(win, '→ parent', 900);
      return;
    }
    if (!opts?.silentIfMissing) this._mainShowStatus(win, '→ top level', 900);
  },

  _mainTreeExpandAll(win, winState) {
    const cv = this._mainCollectionsView(win, winState);
    if (!cv) return;

    let changed = false;
    const maxPasses = Math.min(300, Math.max(25, (cv.rowCount || 0) + 10));
    for (let pass = 0; pass < maxPasses; pass++) {
      let passChanged = false;
      const rows = cv.rowCount || 0;
      for (let i = 0; i < rows; i++) {
        if (!cv.isContainer?.(i) || cv.isContainerOpen?.(i) || cv.isContainerEmpty?.(i)) continue;
        cv.toggleOpenState?.(i);
        passChanged = true;
        changed = true;
      }
      if (!passChanged) break;
    }
    this._mainShowStatus(win, changed ? '→ expanded all' : '→ already expanded', 900);
  },

  _mainTreeCollapseAll(win, winState) {
    const cv = this._mainCollectionsView(win, winState);
    if (!cv) return;

    let changed = false;
    for (let i = (cv.rowCount || 0) - 1; i >= 0; i--) {
      if (!cv.isContainer?.(i) || !cv.isContainerOpen?.(i)) continue;
      cv.toggleOpenState?.(i);
      changed = true;
    }
    this._mainShowStatus(win, changed ? '→ collapsed all' : '→ already collapsed', 900);
  },

  _mainFocusPanel(win, winState, panel) {
    try {
      const target = this._libraryTree(win, panel);
      if (target?.focus) target.focus();
      winState.activePanelFocus = panel;
      if (panel === 'collections') {
        this._mainEnsureCollectionsSelection(win.ZoteroPane?.collectionsView);
      } else {
        this._mainEnsureItemsSelection(win.ZoteroPane?.itemsView);
      }
      Zotero.debug('[ZoteroVim] _mainFocusPanel: ' + panel);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainFocusPanel error: ' + e);
    }
  },

  async _mainOpenPDF(win, winState, item = null) {
    // Mirrors Zotero's native Enter/double-click behaviour (zoteroPane.js
    // viewItems): attachments open via viewAttachment, regular items open
    // their best attachment (Zotero's getBestAttachment order — PDF matching
    // the item URL first, then other PDFs, then snapshots/EPUB/…), and items
    // without any attachment fall back to the URL field / DOI in an external
    // browser.  Notes open as notes.
    try {
      if (!item) {
        let items = win.ZoteroPane.getSelectedItems();
        if (!items.length) {
          this._mainEnsureItemsSelection(win.ZoteroPane?.itemsView);
          items = win.ZoteroPane.getSelectedItems();
        }
        item = items[0];
      }
      if (!item) { this._mainShowStatus(win, '✗ No item selected'); return; }

      if (item.isAttachment()) {
        win.ZoteroPane.viewAttachment(item.id);
        return;
      }
      if (item.isNote()) {
        win.ZoteroPane.openNote(item.id);
        return;
      }

      let att = null;
      if (typeof item.getBestAttachment === 'function') {
        try { att = await item.getBestAttachment(); } catch (_) {}
      }
      if (!att) {
        const atts = item.getAttachments()
          .map(id => Zotero.Items.get(id))
          .filter(a => a && a.isAttachment());
        att = atts.find(a => a.attachmentContentType === 'application/pdf') || atts[0] || null;
      }
      if (att) {
        win.ZoteroPane.viewAttachment(att.id);
        Zotero.debug('[ZoteroVim] _mainOpenPDF: attID=' + att.id);
        return;
      }

      let uri = item.getField('url');
      if (!uri) {
        const doi = item.getField('DOI');
        if (doi) uri = 'https://doi.org/' + (Zotero.Utilities.cleanDOI?.(doi) || doi);
      }
      if (uri) {
        win.ZoteroPane.loadURI(uri);
        return;
      }
      this._mainShowStatus(win, '✗ No attachment');
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainOpenPDF error: ' + e);
      this._mainShowStatus(win, '✗ ' + String(e).slice(0, 40));
    }
  },

  _mainClosePDF(win) {
    try {
      const tabs = win.Zotero_Tabs;
      if (tabs) tabs.close(tabs.selectedID);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainClosePDF error: ' + e);
    }
  },

  _mainCycleTab(win, dir) {
    try {
      const tabs = win.Zotero_Tabs;
      if (!tabs) return;

      const directFns = dir < 0
        ? ['selectPrev', 'selectPrevious', 'prev']
        : ['selectNext', 'next'];
      for (const fn of directFns) {
        if (typeof tabs[fn] === 'function') {
          tabs[fn]();
          this._postMainTabSwitchRecover(win);
          return;
        }
      }

      const list = Array.isArray(tabs._tabs)
        ? tabs._tabs
        : (Array.isArray(tabs.tabs) ? tabs.tabs : null);
      const selectedID = tabs.selectedID || tabs._selectedID;
      if (!list || list.length < 2 || !selectedID) return;

      const ids = list
        .map(t => t?.id || t?.tabID || t?.dataset?.id)
        .filter(Boolean);
      const curIdx = ids.indexOf(selectedID);
      if (curIdx < 0) return;

      const nextIdx = (curIdx + dir + ids.length) % ids.length;
      const nextID = ids[nextIdx];
      if (!nextID) return;

      const selectFns = ['select', 'selectTab', 'showTab'];
      for (const fn of selectFns) {
        if (typeof tabs[fn] === 'function') {
          tabs[fn](nextID);
          this._postMainTabSwitchRecover(win);
          return;
        }
      }

      tabs.selectedID = nextID;
      this._postMainTabSwitchRecover(win);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainCycleTab error: ' + e);
    }
  },

  _postMainTabSwitchRecover(win) {
    if (!win) return;

    const run = () => {
      try { this._rescanSelectedReader(win); } catch (_) {}
      try {
        const winState = this._mainWindowState.get(win);
        if (winState) this._syncMainContextNoteListener(win, winState);
      } catch (_) {}
      this._recoverMainTabFocusAfterSwitch(win);
    };

    // Tab content (especially large readers) may need multiple ticks to become focusable.
    setTimeout(run, 0);
    setTimeout(run, 60);
    setTimeout(run, 180);
    setTimeout(run, 420);
    setTimeout(run, 900);
  },

  _recoverMainTabFocusAfterSwitch(win) {
    void this._focusReaderContent(win)
      .then((focusedReader) => {
        if (focusedReader) return;
        if (this._isStandaloneNoteTabSelected(win)) return;

        const doc = win?.document;
        const active = doc?.activeElement;
        if (!active) return;

        const isSearchFocus = active.id === 'zotero-tb-search-input'
          || (typeof active.closest === 'function' && !!active.closest('#zotero-tb-search'))
          || (String(active.tagName || '').toUpperCase() === 'INPUT'
            && String(active.type || '').toLowerCase() === 'search')
          || String(active.localName || '').toLowerCase() === 'search';
        if (!isSearchFocus) return;

        const winState = this._mainWindowState.get(win);
        if (!winState) return;

        // A slash search started after the tab switch owns focus until it finishes.
        if (winState._librarySearch
            && this._librarySearchCurrent(win, winState, winState._librarySearch)) return;
        try { active.blur?.(); } catch (_) {}
        const panel = this._mainSyncFocusedPanel(win, winState);
        this._mainFocusPanel(win, winState, panel === 'collections' ? 'collections' : 'items');
      })
      .catch((e) => {
        Zotero.debug('[ZoteroVim] _recoverMainTabFocusAfterSwitch error: ' + e);
      });
  },

  _mainFocusSearch(win) {
    this._mainOpenItemSearch(win, this._mainWindowState.get(win));
  },

  _mainYankCitekey(win, winState) {
    try {
      const items = win.ZoteroPane.getSelectedItems();
      if (!items.length) { this._mainShowStatus(win, '✗ No item selected'); return; }
      const item    = items[0];
      const citekey = Zotero.BetterBibTeX?.KeyManager?.get(item.id)?.citationKey;
      if (!citekey) { this._mainShowStatus(win, '✗ No citekey (BBT not ready?)'); return; }
      const clip = Components.classes['@mozilla.org/widget/clipboardhelper;1']
        .getService(Components.interfaces.nsIClipboardHelper);
      clip.copyString(citekey);
      this._mainShowStatus(win, '✓ @' + citekey);
      Zotero.debug('[ZoteroVim] _mainYankCitekey: @' + citekey);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainYankCitekey error: ' + e);
      this._mainShowStatus(win, '✗ ' + String(e).slice(0, 40));
    }
  },

  _mainShowStatus(win, msg, ms = 2000) {
    try {
      const winState = this._mainWindowState.get(win);
      const el = winState?.statusEl;
      if (!el) return;
      el.style.display = 'block';
      el.textContent = msg;
      this._setIndicatorTone(el, this._statusIndicatorTone(msg));
      clearTimeout(winState._statusTimer);
      winState._statusTimer = setTimeout(() => { el.style.display = 'none'; }, ms);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainShowStatus error: ' + e);
    }
  },

  // ── Fuzzy picker ──────────────────────────────────────────────────────────

  async _openFuzzyPicker(win, winState, scope, choices = null) {
    if (winState.pickerOpen) return;
    if (winState.notesLayoutOpen) this._closeMainNotesLayout(win, winState);
    winState.pickerOpen  = true;
    winState._pickerWin  = win;

    // Remember where focus was before the picker steals it, so closing can
    // restore it.  Zotero only refocuses the reader on Escape when it actually
    // sees the key (our picker handler stops propagation), so without this
    // the reader stays unfocused and all vim bindings are dead until a second
    // Escape triggers Zotero's own fallback.
    try {
      winState._pickerPrevFocus = win.document.activeElement || null;
      winState._pickerPrevFocusWin = Services.focus?.focusedWindow || null;
    } catch (_) {
      winState._pickerPrevFocus = null;
      winState._pickerPrevFocusWin = null;
    }

    const doc  = win.document;
    const root = doc.body || doc.documentElement;
    // XUL document — must use HTML namespace so CSS (position:fixed, flex) works.
    const H = 'http://www.w3.org/1999/xhtml';
    const h = (tag) => doc.createElementNS(H, tag);

    // ── Build overlay DOM ───────────────────────────────────────────────────
    const overlay = h('div');
    overlay.id = 'zv-picker-overlay';
    overlay.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;' +
      'background:rgba(0,0,0,0.6);z-index:99999;' +
      'display:flex;align-items:flex-start;justify-content:center;padding-top:10vh;';

    const modal = h('div');
    modal.style.cssText =
      'background:var(--zv-theme-surface, #1e1e2e);color:var(--zv-theme-text, #cdd6f4);width:60vw;max-height:70vh;' +
      'border-radius:8px;overflow:hidden;display:flex;flex-direction:column;' +
      'box-shadow:0 20px 60px rgba(0,0,0,0.8);font:13px/1.4 monospace;';

    const inputWrap = h('div');
    inputWrap.style.cssText = 'padding:10px 12px;border-bottom:1px solid var(--zv-theme-control, #313244);';

    const input = h('input');
    input.type = 'text';
    const form = choices?.form;
    const isItemPicker = scope === 'all' || scope === 'collection';
    const isTabPicker = scope === 'tabs';
    const zh = this._isZhLocale();
    input.placeholder = choices ? choices.placeholder
      : scope === 'collections' ? (zh ? '搜索分类…' : 'Search collections...')
      : (zh ? '搜索条目…' : 'Search items...');
    input.style.cssText =
      'width:100%;box-sizing:border-box;background:var(--zv-theme-control, #313244);color:var(--zv-theme-text, #cdd6f4);' +
      'border:none;outline:none;border-radius:4px;padding:6px 10px;font:13px/1 monospace;';

    const results = h('div');
    results.style.cssText = 'overflow-y:auto;flex:1;max-height:55vh;';
    if (isTabPicker) results.style.position = 'relative';
    const loadingMsg = h('div');
    loadingMsg.style.cssText = 'padding:12px;color:var(--zv-theme-muted, #6c7086)';
    loadingMsg.textContent = zh ? '正在加载…' : 'Loading…';
    results.appendChild(loadingMsg);

    const hintBar = h('div');
    hintBar.style.cssText =
      'padding:4px 12px;font-size:11px;color:var(--zv-theme-muted, #6c7086);border-top:1px solid var(--zv-theme-control, #313244);flex-shrink:0;';
    hintBar.textContent = choices ? choices.hint
      : scope === 'collections' ? (zh ? 'Ctrl+j/k 导航 · Enter 选择分类 · Esc 关闭'
        : 'Ctrl+j/k navigate · Enter select collection · Esc close')
      : zh ? 'Ctrl+j/k 导航 · Enter 选择 · Ctrl+o 打开 · Ctrl+y 复制引文 · ' +
        'Ctrl+Shift+y 复制引用键 · Esc 关闭'
      : 'Ctrl+j/k navigate · Enter select · Ctrl+o open · Ctrl+y yank citation · ' +
        'Ctrl+Shift+y yank citekey · Esc close';

    if (form) {
      this._buildPickerForm(win, winState, modal, inputWrap, input, results, form, h);
    } else {
      inputWrap.appendChild(input);
    }
    modal.appendChild(inputWrap);
    modal.appendChild(results);
    modal.appendChild(hintBar);
    overlay.appendChild(modal);
    root.appendChild(overlay);

    winState._pickerOverlay  = overlay;
    winState._pickerInput    = input;
    winState._pickerResults  = results;
    winState._pickerSelected = 0;
    winState._pickerFiltered = [];
    winState._pickerItems    = [];
    winState._pickerPointer  = null;
    winState._pickerScope    = scope;
    winState._pickerChoices  = choices;
    winState._tabPicker = isTabPicker ? { zh, hintBar, searching: false, prefix: '', hints: [] } : null;
    if (isTabPicker) {
      this._setTabPickerSearch(winState, false);
      input.addEventListener('click', () => {
        if (input.readOnly) this._setTabPickerSearch(winState, true);
      });
    }
    const itemSearch = isItemPicker ? { zh, mode: 0, type: 0, data: null, request: 0 } : null;
    winState._pickerItemSearch = itemSearch;
    if (itemSearch) this._buildItemPickerControls(winState, inputWrap);

    // Dismiss on backdrop click
    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) this._closeFuzzyPicker(win, winState, true);
    });
    overlay.addEventListener('mousemove', (ev) => this._onPickerMouseMove(ev, winState));

    const onInput = () => {
      winState._pickerSelected = 0;
      this._filterAndRenderPicker(winState, input.value);
    };

    if (!form) input.addEventListener('input', onInput);

    winState._pickerCleanup = () => {
      try { input.removeEventListener('input', onInput); } catch (_) {}
    };

    setTimeout(() => {
      if (winState._pickerInput !== input) return;
      if (form && form.field === undefined) {
        winState._pickerCancelButton.focus();
      } else {
        input.focus();
        if (form) input.select?.();
      }
    }, 30);

    if (form) return;

    // ── Load items ──────────────────────────────────────────────────────────
    try {
      let pickerItems;
      if (choices) {
        pickerItems = choices.rows;
      } else if (scope === 'tabs') {
        pickerItems = this._buildTabPickerItems(win);
      } else if (scope === 'collections') {
        pickerItems = await this._buildCollectionPickerItems(zh);
      } else if (itemSearch) {
        itemSearch.data = await this._loadItemPickerItems(win, scope);
      }
      if (!winState.pickerOpen || winState._pickerInput !== input) return;
      winState._pickerItems = pickerItems || [];
    } catch (e) {
      if (!winState.pickerOpen || winState._pickerInput !== input) return;
      Zotero.debug('[ZoteroVim] _openFuzzyPicker load error: ' + e);
      while (results.firstChild) results.removeChild(results.firstChild);
      const errEl = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      errEl.style.cssText = 'padding:12px;color:var(--zv-theme-danger, #f38ba8)';
      errEl.textContent = (zh ? '加载失败：' : 'Error loading items: ') + String(e).slice(0, 80);
      results.appendChild(errEl);
      return;
    }

    if (winState.pickerOpen && winState._pickerInput === input) {
      this._filterAndRenderPicker(winState, input.value);
      if (choices?.initialID) {
        const index = winState._pickerFiltered.findIndex(row => row.id === choices.initialID);
        if (index >= 0) {
          winState._pickerSelected = index;
          this._updatePickerSelection(winState);
        }
      }
    }
  },

  _buildPickerForm(win, state, modal, inputWrap, input, results, form, h) {
    const zh = this._isZhLocale();
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', form.title);
    modal.style.width = 'min(520px, 90vw)';

    const title = h('div');
    title.style.cssText = 'font-size:15px;font-weight:bold;padding:14px 12px 0;';
    title.textContent = form.title;
    modal.appendChild(title);

    inputWrap.style.borderBottom = 'none';
    if (form.field !== undefined) {
      input.value = form.initial || '';
      input.setAttribute('aria-label', form.field);
      inputWrap.appendChild(input);
    } else {
      inputWrap.hidden = true;
    }
    results.removeChild(results.firstChild);
    const details = h('div');
    details.style.cssText = 'color:var(--zv-theme-muted, #bac2de);padding:4px 12px 12px;white-space:pre-wrap;'
      + 'overflow-wrap:anywhere;';
    details.textContent = form.details || '';
    if (details.textContent) results.appendChild(details);

    const controls = h('div');
    controls.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;padding:8px 12px 12px;';
    const button = (text, color, background, run) => {
      const el = h('button');
      el.type = 'button';
      el.style.cssText = 'border:0;border-radius:4px;padding:5px 10px;cursor:pointer;'
        + 'font:inherit;color:' + color + ';background:' + background + ';';
      el.textContent = text;
      el.addEventListener('click', run);
      controls.appendChild(el);
      return el;
    };
    state._pickerCancelButton = button(zh ? '取消' : 'Cancel', 'var(--zv-theme-text, #cdd6f4)', 'var(--zv-theme-control, #313244)',
      () => this._closeFuzzyPicker(win, state, true));
    const submit = button(form.confirm, 'var(--zv-theme-surface, #1e1e2e)', form.destructive ? 'var(--zv-theme-danger, #f38ba8)' : 'var(--zv-theme-accent, #89b4fa)',
      () => this._submitPickerForm(win, state));
    if (form.field !== undefined) {
      const validate = () => { submit.disabled = !input.value.trim(); };
      validate();
      input.addEventListener('input', validate);
    }
    results.appendChild(controls);
  },

  async _submitPickerForm(win, state) {
    const form = state._pickerChoices?.form;
    if (!form) return;
    const value = state._pickerInput.value.trim();
    if (form.field !== undefined && !value) return;
    this._closeFuzzyPicker(win, state);
    try { await form.submit(value); } catch (e) { this._libraryActionError(win, e); }
  },

  _filterAndRenderPicker(winState, query) {
    if (winState._pickerItemSearch) {
      this._filterItemPicker(winState, query);
      return;
    }
    if (winState._tabPicker) {
      winState._pickerFiltered = this._rankTabPickerItems(winState._pickerItems, query);
      this._renderPickerResults(winState);
      return;
    }
    const q = query.toLowerCase().trim();
    // Sequential fuzzy: each character of the query must appear in order.
    const items = q ? winState._pickerItems.filter(it => {
      let idx = 0;
      for (const c of q) {
        const found = it.searchStr.indexOf(c, idx);
        if (found < 0) return false;
        idx = found + 1;
      }
      return true;
    }) : winState._pickerItems;
    winState._pickerFiltered = items.slice(0, 100);
    this._renderPickerResults(winState);
  },

  /** Prefer title phrases and words, with the usual fuzzy match and tab metadata as fallbacks. */
  _rankTabPickerItems(items, input) {
    const query = this._normalizePickerSearchText(input);
    if (!query) return items;

    const terms = query.split(' ');
    return items.map(item => {
      const { titleField, metadataFields } = item;
      const titleRank = this._rankPickerMatch([titleField], query, terms);
      const phrase = terms.length > 1 && titleField.text.includes(query);
      const prefix = titleField.text.startsWith(query);
      const metadataRank = titleRank ? 0
        : this._rankPickerMatch([titleField, ...metadataFields], query, terms);
      return { item, phrase, titleRank, prefix, metadataRank };
    }).filter(match => match.titleRank || match.metadataRank)
      .sort((a, b) => b.phrase - a.phrase || b.titleRank - a.titleRank
        || b.prefix - a.prefix || b.metadataRank - a.metadataRank)
      .map(match => match.item);
  },

  /** Add independent mode and type controls. Both use the same path as their shortcuts. */
  _buildItemPickerControls(winState, container) {
    const search = winState._pickerItemSearch;
    const h = tag => container.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', tag);
    const groups = [
      ['mode', this.ITEM_SEARCH_MODES, search.zh ? '搜索范围' : 'Search in', 'Ctrl+h/l'],
      ['type', ITEM_PICKER_TYPES, search.zh ? '条目类型' : 'Item type', 'Ctrl+Shift+h/l'],
    ];
    search.buttons = {};
    for (const [setting, choices, label, keys] of groups) {
      const group = h('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      group.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:6px;';
      const caption = h('span');
      caption.style.cssText = 'color:var(--zv-theme-muted, #a6adc8);font-size:11px;margin-right:4px;';
      caption.textContent = label + ' · ' + keys;
      group.appendChild(caption);
      search.buttons[setting] = choices.map((choice, index) => {
        const button = h('button');
        button.type = 'button';
        button.textContent = choice[search.zh ? 2 : 1];
        button.style.cssText = 'cursor:pointer;color:var(--zv-theme-text, #cdd6f4);border:1px solid var(--zv-theme-selected, #45475a);' +
          'border-radius:4px;padding:2px 6px;font:inherit;font-size:11px;';
        button.addEventListener('click', () => this._setItemPickerOption(winState, setting, index));
        group.appendChild(button);
        return button;
      });
      container.appendChild(group);
      this._updateItemPickerButtons(search, setting);
    }
  },

  _updateItemPickerButtons(search, setting) {
    search.buttons[setting].forEach((button, index) => {
      const active = search[setting] === index;
      button.setAttribute('aria-pressed', String(active));
      button.style.backgroundColor = active ? 'var(--zv-theme-selected, #45475a)' : 'transparent';
      button.style.borderColor = active ? 'var(--zv-theme-accent, #89b4fa)' : 'var(--zv-theme-selected, #45475a)';
    });
  },

  _setItemPickerOption(winState, setting, index) {
    const search = winState._pickerItemSearch;
    const input = winState._pickerInput;
    search[setting] = index;
    this._updateItemPickerButtons(search, setting);
    winState._pickerSelected = 0;
    input.focus();
    this._filterItemPicker(winState, input.value);
  },

  /** Capture the picker scope and resolve each item's top-level parent for grouped hits. */
  async _loadItemPickerItems(win, scope) {
    const pane = win.ZoteroPane;
    const collection = scope === 'collection' ? pane.collectionsView?.getSelectedCollection?.() : null;
    const selectedLibraryID = pane.getSelectedLibraryIDs
      ? pane.getSelectedLibraryIDs()[0] : pane.getSelectedLibraryID?.();
    const libraryID = collection?.libraryID ?? selectedLibraryID ?? Zotero.Libraries.userLibraryID;
    const items = collection ? Array.from(collection.getChildItems(false, false))
      : await Zotero.Items.getAll(libraryID, false, false);
    if (collection) {
      for (const item of items) {
        if (item.isRegularItem()) {
          const childIDs = item.getAttachments().concat(item.getNotes());
          if (childIDs.length) items.push(...Zotero.Items.get(childIDs));
        } else if (item.isAttachment() && item.isFileAttachment()) {
          items.push(...item.getAnnotations());
        }
      }
    }

    const itemsByID = new Map(items.filter(item => !item.deleted).map(item => [item.id, item]));
    const records = new Map();
    for (const item of itemsByID.values()) {
      let root = item;
      while (root?.parentID) root = itemsByID.get(root.parentID);
      if (!root) continue; // An ancestor is outside the scope or in the trash.
      records.set(item.id, { item, rootID: root.id,
        type: item.isRegularItem() ? 'regular' : item.itemType, dateAdded: item.dateAdded || '' });
    }
    const recent = [...records.values()].sort((a, b) =>
      b.dateAdded.localeCompare(a.dateAdded) || b.item.id - a.item.id);
    return { libraryID, records, recent };
  },

  /** Build and cache the fields only when a record is needed for matching or display. */
  _itemPickerRow(record, search) {
    if (record.row) return record.row;
    const { item, type, rootID } = record;
    const rawTitle = item.getDisplayTitle?.() || item.getField('title')
      || (type === 'annotation' && (item.annotationText || item.annotationComment)) || '';
    const creators = type === 'regular' ? item.getCreators() : [];
    const author = creators[0]?.lastName || creators[0]?.name || '';
    const year = type === 'regular' ? item.getField('year') || '' : '';
    const citekey = type === 'regular' ? (
      Zotero.BetterBibTeX?.KeyManager?.get(item.id)?.citationKey
      || (Zotero.ItemFields?.getID('citationKey') && item.getField('citationKey')) || ''
    ) : '';
    const fields = [rawTitle, year, citekey, ...creators.flatMap(creator => [
      creator.name, creator.lastName, [creator.firstName, creator.lastName].filter(Boolean).join(' '),
    ])].map(value => this._pickerSearchField(value)).filter(field => field.text);
    const typeChoice = ITEM_PICKER_TYPES.find(choice => choice[0] === type);
    const kind = type === 'regular' ? '' : typeChoice?.[search.zh ? 2 : 1] || type;
    const parent = rootID === item.id ? '' : search.data.records.get(rootID)?.item.getDisplayTitle?.();
    record.row = { id: item.id, source: item, type, title: rawTitle || (search.zh ? '无标题' : 'Untitled'),
      citekey, author, year, kind, parent, fields };
    return record.row;
  },

  /** Apply the active item type and search mode. Stale native searches cannot replace rows. */
  _filterItemPicker(winState, input) {
    const search = winState._pickerItemSearch;
    const data = search.data;
    if (!data) return;
    clearTimeout(search.timer);
    const request = ++search.request;
    const mode = this.ITEM_SEARCH_MODES[search.mode][0];
    const type = ITEM_PICKER_TYPES[search.type][0];
    const query = this._normalizePickerSearchText(input).replace(/(^| )@(?=\S)/g, '$1');
    const terms = query.split(' ');
    const candidates = data.recent.filter(({ item, rootID, type: itemType }) =>
      type === 'any' || (type === 'top' ? item.id === rootID : itemType === type));
    const show = (rows, message) => {
      winState._pickerFiltered = rows;
      this._renderPickerResults(winState, message);
    };
    const rank = (records, native = false) => records.map(record => {
      const row = this._itemPickerRow(record, search);
      return { row, rank: this._rankPickerMatch(row.fields, query, terms) };
    }).filter(match => native || match.rank > 0).sort((a, b) => b.rank - a.rank)
      .slice(0, 100).map(match => match.row);

    if (!query) {
      show(candidates.slice(0, 100).map(record => this._itemPickerRow(record, search)));
    } else if (mode === 'titleCreatorYear') {
      show(rank(candidates));
    } else {
      show([], search.zh ? '搜索中…' : 'Searching…');
      const isCurrent = () => winState._pickerItemSearch === search && search.request === request;
      search.timer = setTimeout(async () => {
        try {
          const native = new Zotero.Search();
          native.libraryID = data.libraryID;
          native.addCondition('quicksearch-' + mode, 'contains', input.trim());
          const results = await native.search();
          if (!isCurrent()) return;
          const matches = new Set();
          for (const id of results) {
            const record = data.records.get(id);
            if (record) matches.add(type === 'regular' || type === 'top' ? record.rootID : id);
          }
          show(rank(candidates.filter(record => matches.has(record.item.id)), true));
        } catch (e) {
          Zotero.debug('[ZoteroVim] _filterItemPicker search error: ' + e);
          if (isCurrent()) show([], search.zh ? '搜索失败' : 'Search failed');
        }
      }, 150);
    }
  },

  _onPickerKeyDown(e, win, winState) {
    // The picker is also routed through a window-level capture listener
    // (registered in _injectIntoMainWindow) so that keys like Ctrl+j/k are
    // seen before any document-level handler could swallow them.  Guard
    // against the same event being processed twice.
    if (e._zvPickerHandled) return;
    try { e._zvPickerHandled = true; } catch (_) {}
    const k = e.key;
    const keyLower = String(k || '').toLowerCase();
    const code = String(e.code || '');
    const maxIdx = Math.max(0, (winState._pickerFiltered.length || 1) - 1);
    const itemSearch = winState._pickerItemSearch;

    if (e.isComposing || e.keyCode === 229) {
      e.stopPropagation();
      return;
    }
    const form = winState._pickerChoices?.form;
    if (form) {
      e.stopPropagation();
      if (k === 'Escape') {
        e.preventDefault();
        this._closeFuzzyPicker(win, winState, true);
      } else if (k === 'Enter') {
        e.preventDefault();
        if (!e.repeat) {
          if (e.target?.localName === 'button') e.target.click();
          else this._submitPickerForm(win, winState);
        }
      } else if (k === 'Tab') {
        const buttons = winState._pickerResults.querySelectorAll('button:not(:disabled)');
        const input = winState._pickerInput;
        const targets = form.field === undefined ? [...buttons] : [input, ...buttons];
        const index = targets.indexOf(win.document.activeElement);
        const next = index < 0 ? (e.shiftKey ? targets.length - 1 : 0)
          : (index + (e.shiftKey ? -1 : 1) + targets.length) % targets.length;
        e.preventDefault();
        targets[next]?.focus();
      }
      return;
    }
    if (itemSearch && e.ctrlKey && !e.altKey && !e.metaKey
        && (keyLower === 'h' || keyLower === 'l')) {
      e.preventDefault(); e.stopPropagation();
      const setting = e.shiftKey ? 'type' : 'mode';
      const count = itemSearch.buttons[setting].length;
      const offset = keyLower === 'h' ? -1 : 1;
      this._setItemPickerOption(winState, setting, (itemSearch[setting] + offset + count) % count);
      return;
    }
    if (itemSearch && e.target?.localName === 'button' && (k === 'Enter' || k === ' ')) {
      e.preventDefault(); e.stopPropagation();
      e.target.click();
      return;
    }

    if (winState._tabPicker && this._onTabPickerKeyDown(e, win, winState)) return;
    if (k === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      this._closeFuzzyPicker(win, winState);
      return;
    }
    const choiceCommand = winState._pickerChoices?.commands?.[this._keyString(e)];
    if (choiceCommand) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) this._pickerSelectItem(win, winState, false, choiceCommand);
      return;
    }
    if (k === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      this._pickerSelectItem(win, winState);
      return;
    }
    // Pass the picker result to the open action, even while Zotero is updating selection.
    if (itemSearch && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && keyLower === 'o') {
      e.preventDefault(); e.stopPropagation();
      this._pickerSelectItem(win, winState, true);
      return;
    }
    const isCtrlDown = e.ctrlKey && (keyLower === 'n' || keyLower === 'j' || code === 'KeyN' || code === 'KeyJ');
    const isCtrlUp = e.ctrlKey && (keyLower === 'p' || keyLower === 'k' || code === 'KeyP' || code === 'KeyK');

    const direction = k === 'ArrowDown' || isCtrlDown ? 1 : k === 'ArrowUp' || isCtrlUp ? -1 : 0;
    if (direction) {
      e.preventDefault(); e.stopPropagation();
      if (winState._tabPicker?.prefix) this._updateTabPickerHints(winState, '');
      winState._pickerSelected = Math.max(0, Math.min(maxIdx, winState._pickerSelected + direction));
      this._updatePickerSelection(winState);
      return;
    }
    // Search text, including y/yy, stays native. Copy only with an explicit
    // modifier, immediately, so typing speed never changes the action.
    if (itemSearch && e.ctrlKey && !e.metaKey && !e.altKey && keyLower === 'y') {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) this._pickerYankCitekey(win, winState);
      else this._pickerYankCitation(win, winState);
      return;
    }
    // All other keys: stop Zotero from reacting but allow the key to type in
    // the input element (no preventDefault).
    e.stopPropagation();
  },

  /** Handle tab-only commands while leaving text input and shared navigation to the picker. */
  _onTabPickerKeyDown(e, win, winState) {
    const { searching, prefix, hints } = winState._tabPicker;
    const key = e.key;
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (key === 'd' || key === 'u')) {
      e.preventDefault(); e.stopPropagation();
      if (prefix) this._updateTabPickerHints(winState, '');
      this._moveTabPickerHalfPage(winState, key === 'd' ? 1 : -1);
      return true;
    }
    if (key === 'Escape' && (searching || prefix || e.repeat)) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) {
        if (searching) this._setTabPickerSearch(winState, false);
        else this._updateTabPickerHints(winState, '');
      }
      return true;
    }
    if (searching || e.ctrlKey || e.altKey || e.metaKey
        || (key.length !== 1 && key !== 'Backspace')) return false;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return true;

    if (key === '/') {
      this._setTabPickerSearch(winState, true);
    } else if (key === 'G' || (key === 'g' && prefix === 'g')) {
      this._updateTabPickerHints(winState, '');
      winState._pickerSelected = key === 'G' ? Math.max(0, winState._pickerFiltered.length - 1) : 0;
      this._updatePickerSelection(winState);
    } else if (key === 'g') {
      this._updateTabPickerHints(winState, 'g');
    } else if (/^[a-z]$/i.test(key)) {
      const label = (prefix === 'g' ? '' : prefix) + key.toLowerCase();
      const index = hints.findIndex(hint => hint.label === label);
      if (index >= 0) {
        winState._pickerSelected = index;
        this._pickerSelectItem(win, winState);
      } else {
        const partial = hints.some(hint => hint.label.startsWith(label));
        this._updateTabPickerHints(winState, partial ? label : '');
      }
    } else if (prefix) {
      this._updateTabPickerHints(winState, '');
    }
    return true;
  },

  _setTabPickerSearch(winState, searching) {
    const { zh } = winState._tabPicker;
    const input = winState._pickerInput;
    winState._tabPicker.searching = searching;
    input.readOnly = !searching;
    input.placeholder = searching ? (zh ? '搜索标签页标题…' : 'Search tab titles…')
      : (zh ? '按 / 搜索标签页标题…' : 'Press / to search tab titles…');
    input.setAttribute('aria-label', zh ? '搜索标签页标题' : 'Search tab titles');
    this._updateTabPickerHints(winState, '');
    if (searching) input.focus({ preventScroll: true });
  },

  /** Mark the entered prefix in place so scrolling never changes the hint assignments. */
  _updateTabPickerHints(winState, prefix) {
    const tabs = winState._tabPicker;
    const { zh, searching, hints, hintBar } = tabs;
    tabs.prefix = prefix;
    for (const { label, badge } of hints) {
      badge.hidden = searching;
      badge.style.opacity = !label.startsWith(prefix) && prefix !== 'g' ? '0.35' : '';
    }
    const move = zh ? 'Ctrl+j/k 逐条 · Ctrl+d/u 半页 · Enter 选择'
      : 'Ctrl+j/k move · Ctrl+d/u half-page · Enter select';
    if (searching) {
      hintBar.textContent = move + (zh ? ' · Esc 返回提示' : ' · Esc show hints');
      return;
    }
    const hint = prefix ? (zh ? '已输入 ' : 'Typed ') + prefix + '…'
      : (zh ? '输入提示字母' : 'Type a hint');
    hintBar.textContent = hint + (zh ? ' · / 搜索 · ' : ' · / search · ') + move
      + (zh ? ' · gg/G 首尾 · Esc 取消或关闭' : ' · gg/G first/last · Esc cancel or close');
  },

  /** Scroll by half the results viewport and move the highlighted row with it. */
  _moveTabPickerHalfPage(winState, direction) {
    const list = winState._pickerResults;
    const row = list.children[winState._pickerSelected];
    if (!winState._pickerFiltered.length || !row) return;
    const top = list.scrollTop;
    const bottom = Math.max(top, top + list.clientHeight - row.offsetHeight);
    const start = Math.max(top, Math.min(row.offsetTop, bottom));
    const delta = Math.max(1, Math.round(list.clientHeight / 2)) * direction;
    const target = start + delta;
    const index = Array.from(list.children).findIndex(item => item.offsetTop + item.offsetHeight > target);
    list.scrollTop = top + delta;
    winState._pickerSelected = index < 0 ? list.children.length - 1 : index;
    this._updatePickerSelection(winState);
  },

  _pickerYankCitation(win, winState) {
    const item = (winState._pickerFiltered || [])[winState._pickerSelected];
    if (!item) return;
    if (item.type !== 'regular') {
      this._mainShowStatus(win, winState._pickerItemSearch.zh
        ? '请选择文献以复制引文' : 'Select a reference to copy its citation');
      return;
    }
    const parts = [];
    if (item.citekey) parts.push('@' + item.citekey);
    if (item.title)   parts.push(item.title);
    const meta = [item.author, item.year].filter(Boolean).join(', ');
    if (meta) parts.push('(' + meta + ')');
    const text = parts.join('  ');
    try {
      Components.classes['@mozilla.org/widget/clipboardhelper;1']
        .getService(Components.interfaces.nsIClipboardHelper)
        .copyString(text);
      this._mainShowStatus(win, '✓ ' + (item.citekey ? '@' + item.citekey : item.title));
    } catch (e) {
      Zotero.debug('[ZoteroVim] _pickerYankCitation error: ' + e);
    }
    this._closeFuzzyPicker(win, winState);
  },

  _renderPickerResults(winState, message) {
    const container = winState._pickerResults;
    if (!container) return;
    const items    = winState._pickerFiltered || [];
    const doc = container.ownerDocument;
    const H   = 'http://www.w3.org/1999/xhtml';
    const h   = (tag) => doc.createElementNS(H, tag);
    const tabs = winState._tabPicker;
    if (tabs) tabs.hints = [];

    while (container.firstChild) container.removeChild(container.firstChild);

    if (items.length === 0) {
      const noEl = h('div');
      noEl.style.cssText = 'padding:12px;color:var(--zv-theme-muted, #6c7086)';
      const zh = winState._pickerItemSearch?.zh ?? this._isZhLocale();
      noEl.textContent = message || (zh ? '无结果' : 'No results');
      container.appendChild(noEl);
      return;
    }

    const frag = doc.createDocumentFragment();
    const win = winState._pickerWin;
    const isCollectionPicker = winState._pickerScope === 'collections';
    // Reserve g for gg/G. Tabs beyond the two-letter capacity remain selectable.
    const labels = tabs ? this._hintLabelList(
      Math.min(items.length, (this._hintAlphabet().length - 1) ** 2), null, 'G'
    ) : [];

    items.forEach((item, i) => {
      const row = h('div');
      row.dataset.zvPickerIndex = String(i);
      row.style.cssText = 'padding:6px 12px;cursor:pointer;border-left:3px solid transparent;';

      const line1 = h('div');
      const cite  = h('span');
      cite.style.cssText = 'color:var(--zv-theme-accent, #89b4fa);font-weight:bold;margin-right:8px;';
      if (tabs) {
        const label = labels[i]?.toLowerCase();
        if (label) {
          cite.textContent = '[' + label + ']';
          cite.hidden = tabs.searching;
          tabs.hints.push({ label, badge: cite });
        }
      } else if (isCollectionPicker) {
        cite.textContent = item.kind;
      } else {
        cite.textContent = item.citekey ? '@' + item.citekey : '';
      }
      const titleSpan = h('span');
      titleSpan.style.cssText = 'color:var(--zv-theme-text, #cdd6f4);';
      titleSpan.textContent   = item.title.length > 72
        ? item.title.slice(0, 72) + '…' : item.title;
      if (labels[i] || isCollectionPicker) line1.appendChild(cite);
      line1.appendChild(titleSpan);
      if (item.citekey && !tabs && !isCollectionPicker) {
        cite.style.marginRight = '0';
        cite.style.marginLeft = '8px';
        line1.appendChild(cite);
      }

      const meta = h('div');
      meta.style.cssText = 'color:var(--zv-theme-muted, #6c7086);font-size:11px;margin-top:1px;padding-left:2px;';
      meta.textContent = isCollectionPicker ? item.path : tabs
        ? [item.kind, item.selected ? 'selected' : ''].filter(Boolean).join(' · ')
        : [[item.author, item.year].filter(Boolean).join(', '), item.kind, item.parent]
          .filter(Boolean).join(' · ');

      row.appendChild(line1);
      if (meta.textContent) row.appendChild(meta);
      frag.appendChild(row);

      row.addEventListener('click', () => {
        winState._pickerSelected = i;
        this._pickerSelectItem(win, winState);
      });
    });

    container.appendChild(frag);
    this._updatePickerSelection(winState);
  },

  /** Update highlights in place so navigation never recreates hovered rows. */
  _updatePickerSelection(winState, scroll = true) {
    const container = winState._pickerResults;
    if (!container || !winState._pickerFiltered.length) return;
    const selected = winState._pickerSelected;
    for (let i = 0; i < container.children.length; i++) {
      const row = container.children[i];
      row.style.borderLeftColor = i === selected ? 'var(--zv-theme-accent, #89b4fa)' : 'transparent';
      row.style.backgroundColor = i === selected ? 'var(--zv-theme-control, #313244)' : 'transparent';
    }
    if (scroll) container.children[selected]?.scrollIntoView({ block: 'nearest' });
  },

  /**
   * Keep a pointer baseline across filtering and keyboard scrolling. Gecko
   * can synthesize mouse events after layout changes without pointer movement;
   * those must not override keyboard selection. Hover never scrolls the list.
   */
  _onPickerMouseMove(event, winState) {
    const previous = winState._pickerPointer;
    const point = { x: event.screenX, y: event.screenY };
    winState._pickerPointer = point;
    if (!previous || (previous.x === point.x && previous.y === point.y)) return;
    const row = event.target?.closest?.('[data-zv-picker-index]');
    if (!row || !winState._pickerResults?.contains(row)) return;
    const index = Number(row.dataset.zvPickerIndex);
    if (index === winState._pickerSelected) return;
    winState._pickerSelected = index;
    this._updatePickerSelection(winState, false);
  },

  async _pickerSelectItem(win, winState, open = false, command) {
    const item = (winState._pickerFiltered || [])[winState._pickerSelected];
    if (!item) return;
    const input = winState._pickerInput;
    const choices = winState._pickerChoices;
    try {
      if (choices) {
        this._closeFuzzyPicker(win, winState);
        await (command || choices.select)(item);
        return;
      }
      if (winState._pickerScope === 'tabs') {
        this._mainSelectTab(win, item.id);
        Zotero.debug('[ZoteroVim] pickerSelectTab: id=' + item.id);
      } else if (winState._pickerScope === 'collections') {
        const tab = win.Zotero_Tabs?.selectedID;
        const view = win.ZoteroPane.collectionsView;
        this._closeFuzzyPicker(win, winState);
        const active = win.document.activeElement;
        await view.selectByID(item.id);
        if (!win.closed && win.Zotero_Tabs?.selectedID === tab
            && win.document.activeElement === active
            && this._mainWindowState.get(win) === winState) {
          this._mainFocusPanel(win, winState, 'collections');
        }
        return;
      } else {
        this._closeFuzzyPicker(win, winState);
        if (item.type === 'annotation') {
          await win.ZoteroPane.viewAttachment(item.source.parentID, null, false, {
            location: { annotationID: item.source.key },
          });
        } else {
          await win.ZoteroPane.selectItem(item.id);
          if (open && !win.closed) await this._mainOpenPDF(win, winState, item.source);
        }
        return;
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _pickerSelectItem error: ' + e);
      if (choices) this._libraryActionError?.(win, e);
    }
    if (winState._pickerInput === input) this._closeFuzzyPicker(win, winState);
  },

  _buildTabPickerItems(win) {
    try {
      const tabs = win.Zotero_Tabs;
      if (!tabs) return [];
      const list = Array.isArray(tabs._tabs)
        ? tabs._tabs
        : (Array.isArray(tabs.tabs) ? tabs.tabs : []);
      const selectedID = tabs.selectedID || tabs._selectedID;
      return list
        .map(tab => {
          const id = tab?.id || tab?.tabID || tab?.dataset?.id;
          if (!id) return null;
          const title = (tab?.title || tab?.label || tab?.name || tab?.dataset?.title || '').trim() || id;
          const typeRaw = tab?.type || tab?.mode || tab?.dataset?.type || '';
          const kind = String(typeRaw || (String(id).includes('reader') ? 'reader' : 'tab'));
          const selected = selectedID ? id === selectedID : false;
          return {
            id,
            title,
            kind,
            selected,
            titleField: this._pickerSearchField(title),
            metadataFields: [id, kind, selected ? 'selected current' : '']
              .filter(Boolean).map(value => this._pickerSearchField(value)),
          };
        })
        .filter(Boolean);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _buildTabPickerItems error: ' + e);
      return [];
    }
  },

  _mainSelectTab(win, tabID) {
    try {
      const tabs = win.Zotero_Tabs;
      if (!tabs || !tabID) return;
      const selectFns = ['select', 'selectTab', 'showTab'];
      for (const fn of selectFns) {
        if (typeof tabs[fn] === 'function') {
          tabs[fn](tabID);
          this._postMainTabSwitchRecover(win);
          return;
        }
      }
      tabs.selectedID = tabID;
      this._postMainTabSwitchRecover(win);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainSelectTab error: ' + e);
    }
  },

  _pickerYankCitekey(win, winState) {
    const item = (winState._pickerFiltered || [])[winState._pickerSelected];
    if (!item) return;
    if (!item.citekey) {
      this._mainShowStatus(win, '✗ No citekey');
      this._closeFuzzyPicker(win, winState);
      return;
    }
    try {
      Components.classes['@mozilla.org/widget/clipboardhelper;1']
        .getService(Components.interfaces.nsIClipboardHelper)
        .copyString(item.citekey);
      this._mainShowStatus(win, '✓ @' + item.citekey);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _pickerYankCitekey error: ' + e);
    }
    this._closeFuzzyPicker(win, winState);
  },

  _closeFuzzyPicker(win, winState, cancel = false) {
    if (!winState || !winState.pickerOpen) return;
    const onCancel = cancel && winState._pickerChoices?.form?.cancel;
    winState.pickerOpen = false;
    try { winState._pickerCleanup?.(); } catch (_) {}
    try {
      const ov = winState._pickerOverlay;
      if (ov?.parentNode) ov.parentNode.removeChild(ov);
    } catch (_) {}
    winState._pickerOverlay  = null;
    winState._pickerInput    = null;
    winState._pickerResults  = null;
    winState._pickerItems    = [];
    winState._pickerFiltered = [];
    winState._pickerCleanup  = null;
    winState._pickerPointer  = null;
    winState._pickerScope    = null;
    winState._pickerChoices  = null;
    winState._tabPicker = null;
    winState._pickerCancelButton = null;
    clearTimeout(winState._pickerItemSearch?.timer);
    winState._pickerItemSearch = null;

    // Restore focus to wherever it was before the picker opened.  The overlay
    // removal leaves focus on <body>: if the selected tab is a reader, the
    // main-window bindings are skipped (reader-tab guard) and the reader's own
    // listeners are inactive until something refocuses the PDF iframe.
    const prevEl  = winState._pickerPrevFocus;
    const prevWin = winState._pickerPrevFocusWin;
    winState._pickerPrevFocus = null;
    winState._pickerPrevFocusWin = null;
    try {
      if (prevEl && prevEl.isConnected) prevEl.focus();
      else if (prevWin) prevWin.focus();
    } catch (_) {}
    if (onCancel) Promise.resolve().then(onCancel).catch(e => this._libraryActionError(win, e));
  },

  _toggleMainNotesLayout(win, winState) {
    if (winState.notesLayoutOpen) {
      this._closeMainNotesLayout(win, winState);
      return;
    }
    this._openMainNotesLayout(win, winState);
  },

  _onMainNotesKeyDown(e, win, winState) {
    if (!winState.notesLayoutOpen) return;
    const keyStr = this._keyString(e);
    const focusPane = winState._notesFocusPane || 'list';
    if (keyStr === 'tab') {
      e.preventDefault();
      e.stopPropagation();
      const stops = winState._notesOverlay.querySelectorAll('[data-notes-focus], button:enabled');
      const index = Array.from(stops).indexOf(e.target);
      const next = index < 0 ? (e.shiftKey ? stops.length - 1 : 0)
        : (index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
      stops[next].focus({ preventScroll: true });
      return;
    }
    if (e.target?.localName === 'button' && (keyStr === 'enter' || keyStr === ' ')) return;
    if (keyStr === 'ctrl+j' || keyStr === 'ctrl+k') {
      e.preventDefault();
      e.stopPropagation();
      this._mainNotesSwitchSection(win, winState, keyStr === 'ctrl+j' ? 'all' : 'current');
      return;
    }

    if (focusPane === 'preview') {
      switch (keyStr) {
        case 'escape':
          e.preventDefault();
          e.stopPropagation();
          this._closeMainNotesLayout(win, winState, true);
          return;
        case 'n':
          e.preventDefault();
          e.stopPropagation();
          void this._mainNotesCreateAndOpen(win, winState, { usePreviousItem: true, openTarget: 'context' });
          return;
        case 'N':
          e.preventDefault();
          e.stopPropagation();
          void this._mainNotesCreateAndOpen(win, winState, { usePreviousItem: false, openTarget: 'tab' });
          return;
        case 'enter':
        case 'return':
          e.preventDefault();
          e.stopPropagation();
          void this._mainNotesOpenSelected(win, winState, { openTarget: e.shiftKey ? 'tab' : 'context' });
          return;
        case 'ctrl+h':
          e.preventDefault();
          e.stopPropagation();
          this._mainNotesSetFocusPane(winState, 'list');
          return;
        case 'j':
        case 'arrowdown':
          e.preventDefault();
          e.stopPropagation();
          this._mainNotesScrollPreview(winState, +90);
          return;
        case 'k':
        case 'arrowup':
          e.preventDefault();
          e.stopPropagation();
          this._mainNotesScrollPreview(winState, -90);
          return;
        case 'ctrl+d':
          e.preventDefault();
          e.stopPropagation();
          this._mainNotesScrollPreview(winState, this._mainNotesPreviewStep(winState));
          return;
        case 'ctrl+u':
          e.preventDefault();
          e.stopPropagation();
          this._mainNotesScrollPreview(winState, -this._mainNotesPreviewStep(winState));
          return;
        default:
          e.stopPropagation();
          return;
      }
    }

    if (keyStr === 'g') {
      e.preventDefault();
      e.stopPropagation();
      if (winState._notesCmdBuffer === 'g') {
        winState._notesSelected = 0;
        this._clearMainNotesCmdBuffer(winState, false);
        this._refreshMainNotesLayout(win, winState);
      } else {
        winState._notesCmdBuffer = 'g';
        clearTimeout(winState._notesCmdTimer);
        winState._notesCmdTimer = setTimeout(() => this._clearMainNotesCmdBuffer(winState), 700);
        this._setMainNotesLayoutStatus(winState, 'g ... (gg top)');
      }
      return;
    }

    // 'n' is a command key (create note), not a hint key.
    if (keyStr === 'n') {
      e.preventDefault();
      e.stopPropagation();
      void this._mainNotesCreateAndOpen(win, winState, { usePreviousItem: true, openTarget: 'context' });
      return;
    }

    const hintKey = this._mainNotesHintKey(e);
    if (hintKey) {
      e.preventDefault();
      e.stopPropagation();
      this._mainNotesSelectByHint(win, winState, hintKey);
      return;
    }

    switch (keyStr) {
      case 'escape':
        e.preventDefault();
        e.stopPropagation();
        this._closeMainNotesLayout(win, winState, true);
        return;
      case 'j':
      case 'arrowdown':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesMoveSelection(win, winState, +1, 1);
        return;
      case 'k':
      case 'arrowup':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesMoveSelection(win, winState, -1, 1);
        return;
      case 'h':
      case 'ctrl+h':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesSetFocusPane(winState, 'list');
        return;
      case 'ctrl+l':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesSetFocusPane(winState, 'preview');
        return;
      case 'ctrl+d':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesMoveSelection(win, winState, +1, this._mainNotesFastStep(winState));
        return;
      case 'ctrl+u':
        e.preventDefault();
        e.stopPropagation();
        this._mainNotesMoveSelection(win, winState, -1, this._mainNotesFastStep(winState));
        return;
      case 'G':
        e.preventDefault();
        e.stopPropagation();
        winState._notesSelected = Math.max(0, (winState._notesNavRows || []).length - 1);
        this._clearMainNotesCmdBuffer(winState, false);
        this._refreshMainNotesLayout(win, winState);
        return;
      case 'enter':
      case 'return':
        e.preventDefault();
        e.stopPropagation();
        void this._mainNotesOpenSelected(win, winState, { openTarget: e.shiftKey ? 'tab' : 'context' });
        return;
      case 'N':
        e.preventDefault();
        e.stopPropagation();
        void this._mainNotesCreateAndOpen(win, winState, { usePreviousItem: false, openTarget: 'tab' });
        return;
      default:
        this._clearMainNotesHintBuffer(winState, false);
        this._clearMainNotesCmdBuffer(winState, false);
        e.stopPropagation();
    }
  },

  async _mainNotesCreateAndOpen(win, winState, opts = null) {
    const overlay = winState._notesOverlay;
    if (winState._notesCreating === overlay) return;
    winState._notesCreating = overlay;
    try {
      const usePreviousItem = !!opts?.usePreviousItem;
      const openTarget = (opts?.openTarget === 'tab') ? 'tab' : 'context';
      const createdNoteID = usePreviousItem
        ? await this._createMainPreviousChildNote(win, winState)
        : await this._createMainCurrentChildNote(win, winState._notesBaseItem);
      if (!createdNoteID) return;

      if (openTarget === 'context' && await this._openNoteInReaderContextPane(win, createdNoteID)) {
        if (winState._notesOverlay === overlay) this._closeMainNotesLayout(win, winState);
        this._mainShowStatus(win, '✓ new child note', 1200);
        return;
      }

      await this._openNoteByTarget(win, createdNoteID, { openInWindow: false });
      if (winState._notesOverlay === overlay) this._closeMainNotesLayout(win, winState);
      this._mainShowStatus(win, '✓ new child note', 1200);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainNotesCreateAndOpen error: ' + e);
      this._mainShowStatus(win, '✗ create note failed');
    } finally {
      if (winState._notesCreating === overlay) winState._notesCreating = null;
    }
  },

  async _openMainNotesLayout(win, winState) {
    if (!winState || winState.notesLayoutOpen) return;
    this._closeFuzzyPicker(win, winState);

    const doc = win.document;
    const root = doc.body || doc.documentElement;
    const H = 'http://www.w3.org/1999/xhtml';
    const h = (tag) => doc.createElementNS(H, tag);

    const overlay = h('div');
    overlay.id = 'zv-notes-layout-overlay';
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,0.62);z-index:99999;' +
      'display:flex;align-items:center;justify-content:center;padding:4vh 4vw;';

    const modal = h('div');
    modal.style.cssText =
      'width:min(1100px, 92vw);height:min(760px, 88vh);background:var(--zv-theme-surface, #23262d);color:var(--zv-theme-text, #edf0f5);' +
      'border:1px solid var(--zv-theme-border, #49515e);border-radius:10px;overflow:hidden;' +
      'display:flex;flex-direction:column;box-shadow:0 22px 72px rgba(0,0,0,0.62);' +
      'font:13px/1.45 system-ui,sans-serif;color-scheme:var(--zv-theme-scheme, dark);';

    const header = h('div');
    header.style.cssText =
      'padding:10px 14px;background:var(--zv-theme-control, #2d323b);border-bottom:1px solid var(--zv-theme-border, #49515e);' +
      'display:flex;justify-content:space-between;align-items:center;gap:10px;';
    const title = h('div');
    title.id = 'zv-notes-layout-title';
    title.textContent = 'Notes';
    title.style.cssText = 'font-size:15px;font-weight:700;';
    header.appendChild(title);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', title.id);

    const body = h('div');
    body.style.cssText = 'display:grid;grid-template-columns:minmax(0, 36%) minmax(0, 1fr);' +
      'flex:1;min-height:0;';

    const listPane = h('section');
    const previewPane = h('section');
    const listStatus = h('div');
    const previewStatus = h('div');
    for (const [pane, status] of [[listPane, listStatus], [previewPane, previewStatus]]) {
      pane.tabIndex = -1;
      pane.setAttribute('data-notes-focus', '');
      pane.style.cssText = 'display:flex;flex-direction:column;min-height:0;outline:none;';
      status.style.cssText = 'padding:6px 12px;font-weight:600;';
      pane.appendChild(status);
    }
    listPane.style.borderRight = '1px solid var(--zv-theme-border, #49515e)';
    listPane.setAttribute('aria-label', 'Note list');
    previewPane.setAttribute('aria-label', 'Note preview');

    const controls = h('div');
    controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;padding:4px 8px;';
    const makeButton = (label, action) => {
      const button = h('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'font:inherit;color:inherit;background:var(--zv-theme-control, #2d323b);' +
        'border:1px solid var(--zv-theme-border, #49515e);border-radius:4px;padding:3px 7px;' +
        'cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      button.addEventListener('click', action);
      return button;
    };
    const scopeButtons = {
      current: makeButton('Current item', () => this._mainNotesSwitchSection(win, winState, 'current')),
      all: makeButton('All notes', () => this._mainNotesSwitchSection(win, winState, 'all')),
    };
    scopeButtons.current.title = 'Current item · Ctrl+k';
    scopeButtons.all.title = 'All notes · Ctrl+j';
    controls.append(scopeButtons.current, scopeButtons.all);

    const list = h('div');
    list.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:4px 8px;';
    listPane.append(controls, list);

    const preview = h('div');
    preview.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:16px 20px;';
    previewPane.appendChild(preview);
    body.append(listPane, previewPane);

    const makeKey = (label) => {
      const key = h('kbd');
      key.style.cssText = 'font:11px/1.4 monospace;white-space:nowrap;' +
        'padding:1px 4px;border-radius:3px;background:var(--zv-theme-recessed, #1b1e24);';
      key.textContent = label;
      return key;
    };

    const createControls = h('div');
    createControls.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;' +
      'flex-wrap:wrap;gap:5px;';
    createControls.setAttribute('role', 'group');
    createControls.setAttribute('aria-label', 'New note');
    const createLabel = h('span');
    createLabel.textContent = 'New note';
    createLabel.style.cssText = 'font-size:12px;color:var(--zv-theme-muted, #b3bccb);';
    createControls.appendChild(createLabel);

    const makeCreateControl = (label, shortcut, options) => {
      const wrapper = h('span');
      const button = makeButton(label, () => {
        void this._mainNotesCreateAndOpen(win, winState, options);
      });
      button.style.cssText += 'display:inline-flex;align-items:center;gap:5px;font-size:12px;';
      button.appendChild(makeKey(shortcut));
      wrapper.appendChild(button);
      createControls.appendChild(wrapper);
      return { wrapper, button };
    };
    const createForSelected = makeCreateControl('Note’s parent', 'n', {
      usePreviousItem: true, openTarget: 'context',
    });
    const createForCurrent = makeCreateControl('Current item', 'N', {
      usePreviousItem: false, openTarget: 'tab',
    });
    header.appendChild(createControls);

    const footer = h('div');
    footer.style.cssText = 'display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;' +
      'padding:7px 12px;border-top:1px solid var(--zv-theme-border, #49515e);' +
      'font-size:11px;color:var(--zv-theme-muted, #b3bccb);';
    const addShortcut = (shortcut, label, tooltip = '') => {
      const group = h('span');
      group.style.cssText = 'display:inline-flex;align-items:center;gap:4px;white-space:nowrap;';
      group.title = tooltip;
      const key = makeKey(shortcut);
      const description = h('span');
      description.textContent = label;
      group.append(key, description);
      footer.appendChild(group);
      return { key, description };
    };
    const move = addShortcut('j/k', 'Select');
    const pane = addShortcut('Ctrl+l', 'Preview');
    addShortcut('Ctrl+j/k', 'Switch scope', 'Ctrl+j: All notes · Ctrl+k: Current item');
    addShortcut('Enter', 'Open', 'Open in sidebar when available, otherwise in a tab');
    addShortcut('Shift+Enter', 'Open in tab');
    addShortcut('Esc', 'Close');
    const status = h('span');
    status.setAttribute('role', 'status');
    status.style.color = 'var(--zv-theme-accent, #a7c3ed)';
    status.hidden = true;
    footer.appendChild(status);
    modal.append(header, body, footer);
    overlay.appendChild(modal);

    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) {
        ev.preventDefault();
        this._closeMainNotesLayout(win, winState, true);
      }
    });
    listPane.addEventListener('focusin', () => this._mainNotesSetFocusPane(winState, 'list', false));
    previewPane.addEventListener('focusin', () => this._mainNotesSetFocusPane(winState, 'preview', false));
    previewPane.addEventListener('mousedown', () => this._mainNotesSetFocusPane(winState, 'preview'));

    const focusedDoc = Services.focus?.focusedWindow?.document;
    winState._notesReturnFocus = focusedDoc?.activeElement || doc.activeElement;
    root.appendChild(overlay);
    winState.notesLayoutOpen = true;
    winState._notesOverlay = overlay;
    winState._notesStatusEl = status;
    winState._notesShortcutLabels = { move, pane };
    winState._notesListPane = listPane;
    winState._notesPreviewPane = previewPane;
    winState._notesPaneLabels = { list: listStatus, preview: previewStatus };
    winState._notesList = list;
    winState._notesPreview = preview;
    winState._notesScopeButtons = scopeButtons;
    winState._notesCreateButtons = { selected: createForSelected, current: createForCurrent };
    winState._notesScope = 'current';
    winState._notesScopes = {
      current: { rows: [], selected: 0, scrollTop: 0 },
      all: { rows: [], selected: 0, scrollTop: 0 },
    };
    winState._notesNavRows = [];
    winState._notesSelected = 0;
    this._clearMainNotesHintBuffer(winState, false);
    this._clearMainNotesCmdBuffer(winState, false);
    winState._notesBaseItem = this._getMainCurrentBaseItem(win);
    winState._notesLoading = true;
    this._refreshMainNotesLayout(win, winState);
    this._mainNotesSetFocusPane(winState, 'list');

    try {
      const payload = await this._collectMainNotesRows(win, winState._notesBaseItem);
      if (winState._notesOverlay !== overlay) return;
      winState._notesLoading = false;
      winState._notesScopes.current.rows = payload.current;
      winState._notesScopes.all.rows = payload.all;
      this._refreshMainNotesLayout(win, winState);
      if (payload.filteredMachineCount > 0) {
        this._mainShowStatus(win, '→ hidden ' + payload.filteredMachineCount + ' machine notes', 1800);
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _openMainNotesLayout error: ' + e);
      if (winState._notesOverlay !== overlay) return;
      winState._notesLoading = false;
      winState._notesLoadError = true;
      this._refreshMainNotesLayout(win, winState);
    }
  },

  _notesLayoutHintAlphabet() {
    // Lowercase n always creates a note in this dialog.
    return this._readerOutlineExplorerHintAlphabet().replace('n', '');
  },

  _buildMainNotesHints(count) {
    const alphabet = this._notesLayoutHintAlphabet();
    const base = alphabet.length;
    const width = Math.max(1, Math.ceil(Math.log(Math.max(1, count)) / Math.log(base)));
    return Array.from({ length: count }, (_, index) => {
      let hint = '';
      for (let i = 0; i < width; i++) {
        hint = alphabet[index % base] + hint;
        index = Math.floor(index / base);
      }
      return hint;
    });
  },

  _mainNotesHintKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return '';
    const key = String(event.key || '').toLowerCase();
    return this._notesLayoutHintAlphabet().includes(key) ? key : '';
  },

  _setMainNotesLayoutStatus(winState, text = null) {
    if (!winState?._notesStatusEl) return;
    const preview = winState._notesFocusPane === 'preview';
    const { move, pane } = winState._notesShortcutLabels;
    move.description.textContent = preview ? 'Scroll' : 'Select';
    pane.key.textContent = preview ? 'Ctrl+h' : 'Ctrl+l';
    pane.description.textContent = preview ? 'List' : 'Preview';
    winState._notesStatusEl.textContent = text || '';
    winState._notesStatusEl.hidden = !text;
  },

  _mainNotesSetFocusPane(winState, pane, moveFocus = true) {
    const changed = winState._notesFocusPane !== pane;
    winState._notesFocusPane = pane;
    for (const [name, label] of Object.entries(winState._notesPaneLabels)) {
      const active = name === pane;
      label.textContent = (name === 'list' ? 'List' : 'Preview') + (active ? ' · Keyboard focus' : '');
      label.style.color = active ? 'var(--zv-theme-accent, #a7c3ed)' : 'var(--zv-theme-muted, #b3bccb)';
      label.style.background = active ? 'var(--zv-theme-selected, #363f50)' : '';
    }
    if (changed) {
      this._clearMainNotesHintBuffer(winState, false);
      this._clearMainNotesCmdBuffer(winState, false);
    }
    this._setMainNotesLayoutStatus(winState);
    if (moveFocus) {
      const target = pane === 'list' ? winState._notesListPane : winState._notesPreviewPane;
      target.focus({ preventScroll: true });
    }
  },

  _mainNotesPreviewStep(winState) {
    const el = winState?._notesPreview;
    if (!el) return 240;
    return Math.max(120, Math.floor((el.clientHeight || 480) * 0.55));
  },

  _mainNotesScrollPreview(winState, delta) {
    const el = winState?._notesPreview;
    if (!el || !delta) return;
    try { el.scrollBy({ top: delta, behavior: 'auto' }); } catch (_) { el.scrollTop += delta; }
  },

  _clearMainNotesHintBuffer(winState, resetStatus = true) {
    winState._notesHintBuffer = '';
    clearTimeout(winState._notesHintTimer);
    winState._notesHintTimer = null;
    if (resetStatus) this._setMainNotesLayoutStatus(winState, null);
  },

  _clearMainNotesCmdBuffer(winState, resetStatus = true) {
    winState._notesCmdBuffer = '';
    clearTimeout(winState._notesCmdTimer);
    winState._notesCmdTimer = null;
    if (resetStatus && !winState._notesHintBuffer) this._setMainNotesLayoutStatus(winState, null);
  },

  _refreshMainNotesLayout(win, winState) {
    const section = winState._notesScope;
    const scope = winState._notesScopes[section];
    const list = winState._notesList;
    const rowsChanged = winState._notesRenderedRows !== scope.rows;
    if (rowsChanged) {
      winState._notesRenderedRows = scope.rows;
      winState._notesNavRows = scope.rows;
      const hints = this._buildMainNotesHints(scope.rows.length);
      this._renderMainNotesSection(list, scope.rows, {
        hints,
        showParent: section === 'all',
        emptyMessage: winState._notesLoading ? 'Loading notes…' :
          (section === 'current' ? 'No notes under current item.' : 'No notes found in library.'),
        onPick: (index) => {
          winState._notesSelected = index;
          this._mainNotesSetFocusPane(winState, 'list');
          this._refreshMainNotesLayout(win, winState);
        },
        onOpen: () => this._mainNotesOpenSelected(win, winState),
      });
      for (const [name, button] of Object.entries(winState._notesScopeButtons)) {
        const active = name === section;
        button.setAttribute('aria-pressed', String(active));
        button.style.color = active ? 'var(--zv-theme-accent, #a7c3ed)' : '';
        button.style.fontWeight = active ? '700' : '';
        button.style.borderColor = active ? 'var(--zv-theme-accent, #a7c3ed)' : '';
      }
    }
    if (winState._notesLoadError) {
      this._renderMainNotesSection(list, [], { emptyMessage: 'Failed to load notes.' });
    }

    const selected = scope.rows[winState._notesSelected];
    const selectedEl = selected ? list.children[winState._notesSelected] : null;
    const previousEl = list.querySelector('[aria-current="true"]');
    if (previousEl && previousEl !== selectedEl) {
      previousEl.removeAttribute('aria-current');
      previousEl.style.background = '';
      previousEl.style.borderLeftColor = 'transparent';
    }
    if (selectedEl) {
      selectedEl.setAttribute('aria-current', 'true');
      selectedEl.style.background = 'var(--zv-theme-selected, #363f50)';
      selectedEl.style.borderLeftColor = 'var(--zv-theme-accent, #a7c3ed)';
      if (!rowsChanged) selectedEl.scrollIntoView({ block: 'nearest' });
    }
    if (rowsChanged) list.scrollTop = scope.scrollTop;

    const preview = winState._notesPreview;
    if (rowsChanged || winState._notesPreviewRow !== selected || winState._notesLoadError) {
      winState._notesPreviewRow = selected;
      this._renderMainNotesPreview(preview, selected, {
        message: winState._notesLoadError ? 'Failed to load note preview.' :
          (winState._notesLoading ? 'Loading note preview…' : 'No note selected.'),
      });
      preview.scrollTop = 0;
    }
    const currentItem = winState._notesBaseItem;
    const currentTitle = currentItem && !currentItem.isNote?.() && !currentItem.isAttachment?.()
      ? currentItem.getDisplayTitle?.() || currentItem.getField?.('title') || 'Current item'
      : '';
    const buttons = winState._notesCreateButtons;
    for (const [{ button, wrapper }, title, location, unavailable] of [
      [buttons.selected, selected?.parentTitle, 'sidebar when available',
        'Select a note with a parent item to create a sibling note'],
      [buttons.current, currentTitle, 'tab',
        'Open a reader or select a parent item to create a child note'],
    ]) {
      button.disabled = !title;
      button.style.opacity = title ? '' : '0.55';
      button.style.cursor = title ? 'pointer' : 'default';
      wrapper.title = title ? 'New note under ' + title + ' · Open in ' + location : unavailable;
      button.setAttribute('aria-label', wrapper.title);
    }
    this._setMainNotesLayoutStatus(winState);
  },

  _mainNotesMoveSelection(win, winState, direction, step) {
    const rows = winState._notesNavRows || [];
    if (!rows.length) return;
    this._clearMainNotesHintBuffer(winState, false);
    this._clearMainNotesCmdBuffer(winState, false);
    const delta = Math.max(1, step || 1) * (direction >= 0 ? 1 : -1);
    winState._notesSelected = Math.max(0, Math.min(rows.length - 1, winState._notesSelected + delta));
    this._refreshMainNotesLayout(win, winState);
  },

  _mainNotesSwitchSection(win, winState, section) {
    const scope = winState._notesScopes[winState._notesScope];
    if (winState._notesScope !== section) {
      scope.selected = winState._notesSelected;
      scope.scrollTop = winState._notesList.scrollTop;
      winState._notesScope = section;
      winState._notesSelected = winState._notesScopes[section].selected;
      this._refreshMainNotesLayout(win, winState);
    }
    this._mainNotesSetFocusPane(winState, 'list');
  },

  _mainNotesFastStep(winState) {
    const total = (winState._notesNavRows || []).length;
    return Math.max(5, Math.floor(total / 10) || 10);
  },

  _mainNotesSelectByHint(win, winState, key) {
    const rows = winState._notesNavRows || [];
    if (!rows.length) return;

    const hints = this._buildMainNotesHints(rows.length);
    const buffer = (winState._notesHintBuffer || '') + String(key || '').toLowerCase();
    const matches = hints
      .map((hint, idx) => ({ hint, idx }))
      .filter(({ hint }) => hint && hint.startsWith(buffer));

    if (!matches.length) {
      this._clearMainNotesHintBuffer(winState, false);
      this._setMainNotesLayoutStatus(winState, 'Hint not found');
      winState._notesHintTimer = setTimeout(() => this._clearMainNotesHintBuffer(winState), 1200);
      return;
    }

    winState._notesHintBuffer = buffer;
    clearTimeout(winState._notesHintTimer);
    winState._notesHintTimer = setTimeout(() => this._clearMainNotesHintBuffer(winState), 1200);

    const exact = matches.find(v => v.hint === buffer);
    if (exact) {
      winState._notesSelected = exact.idx;
      this._clearMainNotesHintBuffer(winState, false);
      this._refreshMainNotesLayout(win, winState);
    } else {
      this._setMainNotesLayoutStatus(winState, 'Hint: ' + buffer);
    }
  },

  async _mainNotesOpenSelected(win, winState, opts = null) {
    const rows = winState._notesNavRows || [];
    if (!rows.length) return;
    const selected = rows[winState._notesSelected];
    const noteID = selected?.id;
    if (!noteID) return;
    const openTarget = (opts?.openTarget === 'tab') ? 'tab' : 'context';

    try {
      if (openTarget === 'context' && await this._openNoteInReaderContextPane(win, noteID)) {
        this._closeMainNotesLayout(win, winState);
        return;
      }

      await this._openNoteByTarget(win, noteID, { openInWindow: false });
      this._closeMainNotesLayout(win, winState);
    } catch (e) {
      Zotero.debug('[ZoteroVim] _mainNotesOpenSelected error: ' + e);
      this._mainShowStatus(win, '✗ open note failed');
    }
  },

  async _openNoteByTarget(win, noteID, opts = null) {
    try {
      const openInWindow = !!opts?.openInWindow;
      try { await win?.ZoteroPane?.selectItem?.(noteID); } catch (_) {}
      if (typeof win?.ZoteroPane?.openNote === 'function') {
        await win.ZoteroPane.openNote(noteID, { openInWindow: !!openInWindow });
      } else {
        await Zotero.Notes.open(noteID, null, { openInWindow: !!openInWindow });
      }
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _openNoteByTarget error: ' + e);
      throw e;
    }
  },

  _getMainCurrentBaseItem(win) {
    const tabID = win?.Zotero_Tabs?.selectedID;
    const reader = tabID ? Zotero.Reader?.getByTabID?.(tabID) : null;
    const selected = win?.ZoteroPane?.getSelectedItems?.() || [];
    let currentBaseItem = (reader?.itemID && Zotero.Items.get(reader.itemID)) || selected[0];
    if (currentBaseItem?.isAttachment?.() && currentBaseItem.parentItemID) {
      currentBaseItem = Zotero.Items.get(currentBaseItem.parentItemID) || currentBaseItem;
    }
    return currentBaseItem || null;
  },

  async _createMainCurrentChildNote(win, currentBaseItem) {
    if (!currentBaseItem) {
      this._mainShowStatus(win, '✗ no current item selected');
      return null;
    }

    if (currentBaseItem?.isNote?.()) {
      this._mainShowStatus(win, '✗ select a parent item to create child note');
      return null;
    }

    if (currentBaseItem?.isAttachment?.()) {
      this._mainShowStatus(win, '✗ select a parent item to create child note');
      return null;
    }

    try {
      const note = new Zotero.Item('note');
      note.libraryID = currentBaseItem.libraryID || Zotero.Libraries.userLibraryID;
      note.parentID = currentBaseItem.id;
      note.setNote('<p></p>');
      await note.saveTx();
      return note.id || null;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _createMainCurrentChildNote error: ' + e);
      this._mainShowStatus(win, '✗ create note failed');
      return null;
    }
  },

  _getMainNotesSelectedBaseItem(winState) {
    try {
      const rows = winState?._notesNavRows || [];
      const selected = rows[winState?._notesSelected];
      const noteID = selected?.id;
      if (!noteID) return null;
      const note = Zotero.Items.get(noteID);
      if (!note?.isNote?.()) return null;
      return this._getMainNotesParentItem(note);
    } catch (_) {
      return null;
    }
  },

  /** Resolve the parent used for the note's source label and sibling creation. */
  _getMainNotesParentItem(note) {
    let item = note.parentID ? Zotero.Items.get(note.parentID) : null;
    if (item?.isAttachment?.() && item.parentItemID) {
      item = Zotero.Items.get(item.parentItemID) || item;
    }
    return item && !item.isNote?.() && !item.isAttachment?.() ? item : null;
  },

  async _createMainPreviousChildNote(win, winState) {
    const previousBaseItem = this._getMainNotesSelectedBaseItem(winState);
    if (!previousBaseItem) {
      this._mainShowStatus(win, '✗ no previous item from selected note');
      return null;
    }

    if (previousBaseItem?.isNote?.() || previousBaseItem?.isAttachment?.()) {
      this._mainShowStatus(win, '✗ selected note has no valid parent item');
      return null;
    }

    try {
      const note = new Zotero.Item('note');
      note.libraryID = previousBaseItem.libraryID || Zotero.Libraries.userLibraryID;
      note.parentID = previousBaseItem.id;
      note.setNote('<p></p>');
      await note.saveTx();
      return note.id || null;
    } catch (e) {
      Zotero.debug('[ZoteroVim] _createMainPreviousChildNote error: ' + e);
      this._mainShowStatus(win, '✗ create note failed');
      return null;
    }
  },

  async _collectMainNotesRows(win, currentBaseItem) {
    const rowsFromNotes = (notes, opts = null) => {
      const out = [];
      let filteredMachineCount = 0;
      for (const note of notes) {
        if (!note?.isNote?.()) continue;
        const noteHTML = String(note.getNote?.() || '');
        const noteText = this._extractNotePlainText(win.document, noteHTML);
        const title = (note.getDisplayTitle?.() || note.getNoteTitle?.() || note.getField?.('title') || '').trim() || 'Untitled note';
        const tags = Array.from(note.getTags?.() || []).map(t => String(t?.tag || '')).filter(Boolean);
        if (opts?.hideMachineRecords && this._shouldHideInAllNotes(note, title, noteText, noteHTML, tags)) {
          filteredMachineCount++;
          continue;
        }
        const parent = this._getMainNotesParentItem(note);
        const parentTitle = parent && (parent.getDisplayTitle?.() || parent.getField?.('title') || 'Untitled item');
        out.push({
          id: note.id,
          parentTitle,
          title,
          text: noteText || '(empty)',
          meta: parentTitle || (tags.length ? ('tags: ' + tags.slice(0, 4).join(', ')) : ''),
          dateModified: String(note.dateModified || ''),
        });
      }
      return { rows: out, filteredMachineCount };
    };

    let currentNotes = [];
    if (currentBaseItem?.isNote?.()) {
      currentNotes = [currentBaseItem];
    } else if (currentBaseItem?.getNotes) {
      currentNotes = Array.from(currentBaseItem.getNotes() || [])
        .map(id => Zotero.Items.get(id))
        .filter(Boolean);
    }

    const currentRows = rowsFromNotes(currentNotes).rows;

    const libID = Zotero.Libraries.userLibraryID;
    await Zotero.Schema.schemaUpdatePromise;
    const s = new Zotero.Search();
    s.libraryID = libID;
    s.addCondition('itemType', 'is', 'note');
    const noteIDs = await s.search();
    const allNotes = Zotero.Items.get(noteIDs).filter(item => item?.isNote?.() && !item.deleted);
    const allNoteRows = rowsFromNotes(allNotes, { hideMachineRecords: true });
    const allRows = allNoteRows.rows
      .sort((a, b) => (Date.parse(b.dateModified) || 0) - (Date.parse(a.dateModified) || 0))
      .slice(0, 400);

    return { current: currentRows, all: allRows, filteredMachineCount: allNoteRows.filteredMachineCount || 0 };
  },

  _isMachineRecordNote(title, text) {
    const t = String(title || '').trim();
    const s = String(text || '').trim();
    const combined = (t + ' ' + s).trim();
    if (!combined) return true;

    const hasLetterOrCJK = /[A-Za-z\u4E00-\u9FFF]/.test(combined);
    const compact = combined.replace(/\s+/g, '');
    const noiseOnly = compact.replace(/[0-9:\-/.TZ+_#@,;|()[\]{}]/g, '');
    if (!hasLetterOrCJK && compact.length > 0 && noiseOnly.length <= 2) return true;

    const shortText = s.length <= 120;
    const tsOnly = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s)
      || /^\d{10,13}$/.test(s)
      || /^\d{1,2}:\d{2}(?::\d{2})?$/.test(s);
    if (shortText && tsOnly) return true;

    const keyValueLines = s.split(/\n+/).map(v => v.trim()).filter(Boolean);
    if (keyValueLines.length > 0 && keyValueLines.length <= 4) {
      const metaKey = /^(timestamp|time|created|updated|modified|date|last\s*sync|synced|epoch|mtime|ctime)\s*[:=]/i;
      const allMetaKV = keyValueLines.every(line => {
        if (!metaKey.test(line)) return false;
        const value = line.replace(/^[^:=]+[:=]\s*/, '');
        return value.length > 0 && value.length <= 60;
      });
      if (allMetaKV) return true;
    }

    const looksLikeLogTitle = /^(timestamp|time\s*record|sync\s*record|machine\s*record|auto\s*record)$/i.test(t);
    if (looksLikeLogTitle && shortText) return true;

    return false;
  },

  _looksLikeMachineJSON(text) {
    const s = String(text || '').trim();
    if (!s || s.length > 2000) return false;
    if (!((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']')))) return false;
    try {
      const obj = JSON.parse(s);
      const machineKeys = [
        'readingtime', 'reading_time', 'readtime', 'duration', 'elapsed',
        'timestamp', 'startedat', 'endedat', 'updatedat', 'lastread', 'last_read',
        'heartbeat', 'session', 'progress', 'percent', 'source', 'plugin', 'meta',
      ];
      const scan = (value, depth = 0) => {
        if (depth > 3 || value == null) return { keys: 0, machine: 0 };
        if (Array.isArray(value)) {
          return value.slice(0, 20).reduce((acc, it) => {
            const r = scan(it, depth + 1);
            acc.keys += r.keys;
            acc.machine += r.machine;
            return acc;
          }, { keys: 0, machine: 0 });
        }
        if (typeof value === 'object') {
          const keys = Object.keys(value);
          let machine = 0;
          for (const k of keys) {
            const key = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
            if (machineKeys.some(m => key.includes(m))) machine++;
          }
          const nested = keys.slice(0, 20).reduce((acc, k) => {
            const r = scan(value[k], depth + 1);
            acc.keys += r.keys;
            acc.machine += r.machine;
            return acc;
          }, { keys: 0, machine: 0 });
          return { keys: keys.length + nested.keys, machine: machine + nested.machine };
        }
        return { keys: 0, machine: 0 };
      };
      const stat = scan(obj, 0);
      return stat.keys > 0 && (stat.machine / stat.keys) >= 0.35;
    } catch (_) {
      return false;
    }
  },

  _shouldHideInAllNotes(note, title, text, html, tags = null) {
    if (note?.deleted) return true;

    const t = String(title || '').trim();
    const body = String(text || '').trim();
    const raw = (String(html || '') + '\n' + t + '\n' + body).toLowerCase();
    const tagList = Array.isArray(tags)
      ? tags
      : Array.from(note?.getTags?.() || []).map(x => String(x?.tag || '')).filter(Boolean);
    const tagsLower = tagList.map(v => v.toLowerCase());

    const readingTimePattern = /(reading\s*time|readingtime|read\s*time|readtime|zotero-reading-time)/i;
    const tagHasReadingTime = tagsLower.some(tag => readingTimePattern.test(tag));
    const titleHasReadingTime = readingTimePattern.test(t);
    const bodyHasReadingTime = readingTimePattern.test(body.slice(0, 500));
    if ((tagHasReadingTime || titleHasReadingTime || bodyHasReadingTime) && body.length < 4000) {
      return true;
    }

    if (this._looksLikeMachineJSON(body)) return true;

    if (/<div[^>]+data-schema-version=/i.test(html || '') && !/[\u4E00-\u9FFFA-Za-z]{8,}/.test(body)) {
      return true;
    }

    if (this._isMachineRecordNote(t, body)) return true;

    const machineTagPattern = /(timestamp|timelog|time-log|sync-log|heartbeat|machine|auto[-_ ]?record|cache|state)/i;
    const nonEmptyTags = tagsLower.filter(Boolean);
    if (nonEmptyTags.length > 0 && nonEmptyTags.every(tag => machineTagPattern.test(tag)) && body.length < 800) {
      return true;
    }

    if (!note?.parentID && body.length <= 40 && /^\d{10,13}$/.test(body)) return true;

    return false;
  },

  _extractNotePlainText(doc, html) {
    try {
      const container = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      container.innerHTML = String(html || '');
      return String(container.textContent || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch (_) {
      return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  },

  _renderMainNotesSection(container, rows, opts = null) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);

    const doc = container.ownerDocument;
    const H = 'http://www.w3.org/1999/xhtml';
    const h = (tag) => doc.createElementNS(H, tag);

    if (!rows?.length) {
      const empty = h('div');
      empty.style.cssText = 'padding:10px;color:var(--zv-theme-muted, #b3bccb);';
      empty.textContent = opts?.emptyMessage || 'No notes.';
      container.appendChild(empty);
      return;
    }

    const frag = doc.createDocumentFragment();
    rows.forEach((row, index) => {
      const item = h('div');
      item.style.cssText = 'display:flex;align-items:baseline;gap:8px;cursor:pointer;' +
        'padding:5px 7px;border-left:2px solid transparent;border-radius:3px;';

      const hint = opts?.hints?.[index];
      if (hint) {
        const code = h('kbd');
        code.style.cssText = 'min-width:2ch;color:var(--zv-theme-muted, #b3bccb);font-size:11px;';
        code.textContent = hint;
        item.appendChild(code);
      }

      const text = h('div');
      text.style.minWidth = '0';
      const title = h('div');
      title.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      title.textContent = row.title || 'Untitled note';
      item.title = title.textContent;
      text.appendChild(title);
      if (opts?.showParent) {
        const parent = h('div');
        parent.style.cssText = title.style.cssText +
          'font-size:11px;color:var(--zv-theme-muted, #b3bccb);';
        parent.textContent = row.parentTitle || 'Standalone note';
        item.title += '\n' + parent.textContent;
        text.appendChild(parent);
      }

      item.appendChild(text);
      item.addEventListener('click', () => opts?.onPick?.(index));
      item.addEventListener('dblclick', () => void opts?.onOpen?.());
      frag.appendChild(item);
    });
    container.appendChild(frag);
  },

  _renderMainNotesPreview(container, row, opts = null) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);

    const doc = container.ownerDocument;
    const H = 'http://www.w3.org/1999/xhtml';
    const h = (tag) => doc.createElementNS(H, tag);

    if (!row) {
      const empty = h('div');
      empty.style.cssText = 'padding:12px;color:var(--zv-theme-muted, #b3bccb);';
      empty.textContent = opts?.message || 'No note selected.';
      container.appendChild(empty);
      return;
    }

    const title = h('h3');
    title.style.cssText = 'margin:0 0 8px 0;font-size:18px;line-height:1.35;color:var(--zv-theme-text, #edf0f5);';
    title.textContent = row.title || 'Untitled note';

    const meta = h('div');
    meta.style.cssText = 'font-size:12px;color:var(--zv-theme-muted, #b3bccb);margin-bottom:12px;';
    meta.textContent = row.meta || '';

    const body = h('div');
    body.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65;';
    const noteText = row.text || '(empty)';
    const firstLine = noteText.split('\n', 1)[0].trim();
    body.textContent = firstLine === row.title && noteText.includes('\n')
      ? noteText.slice(noteText.indexOf('\n') + 1).trimStart()
      : noteText;

    container.appendChild(title);
    if (meta.textContent) container.appendChild(meta);
    container.appendChild(body);
  },

  _closeMainNotesLayout(win, winState, restoreFocus = false) {
    if (!winState?.notesLayoutOpen) return;
    winState.notesLayoutOpen = false;
    this._clearMainNotesHintBuffer(winState, false);
    this._clearMainNotesCmdBuffer(winState, false);
    try {
      const overlay = winState._notesOverlay;
      if (overlay?.parentNode) overlay.parentNode.removeChild(overlay);
    } catch (_) {}
    winState._notesOverlay = null;
    winState._notesStatusEl = null;
    winState._notesShortcutLabels = null;
    winState._notesListPane = null;
    winState._notesPreviewPane = null;
    winState._notesFocusPane = 'list';
    winState._notesList = null;
    winState._notesPreview = null;
    winState._notesScopes = null;
    winState._notesPaneLabels = null;
    winState._notesScopeButtons = null;
    winState._notesCreateButtons = null;
    winState._notesRenderedRows = null;
    winState._notesPreviewRow = null;
    winState._notesBaseItem = null;
    winState._notesLoading = false;
    winState._notesLoadError = false;
    winState._notesNavRows = [];
    winState._notesSelected = 0;
    const returnFocus = winState._notesReturnFocus;
    winState._notesReturnFocus = null;
    if (restoreFocus && returnFocus?.isConnected) {
      try { returnFocus.focus({ preventScroll: true }); } catch (_) {}
    }
  },
});
