/* global Zotero, Components, Services, document, window, MutationObserver, dump,
  ZV_SETTINGS_PANE, ZV_SETTINGS_SELECT, ZV_THEME, ZV_KEYMAP_LABELS, ZV_I18N_CURRENT_LANG, ZV_I18N_RESOLVE, ZV_I18N_APPLY, ZV_I18N_STR, ZV_I18N_ACTION */
"use strict";

// ── Pref helpers ─────────────────────────────────────────────────────────────
// Uses raw XPCOM — the only thing reliably available in every Gecko chrome
// sandbox without imports or external globals.

// Legacy preference branch, kept for migration/compatibility with the
// original zotero-vim add-on (the current add-on ID is zotero-vim-plus@zotero-vim).
const ZV_PREFIX = "extensions.zotero-vim@zotero-vim.";

function _zvPrefs() {
  return Components.classes["@mozilla.org/preferences-service;1"]
    .getService(Components.interfaces.nsIPrefBranch);
}

function _zvGet(key, fallback) {
  try {
    const p    = _zvPrefs();
    const full = ZV_PREFIX + key;
    const t    = p.getPrefType(full);
    if (t === 0)   return fallback;
    if (t === 128) return p.getBoolPref(full);
    if (t === 64)  return p.getIntPref(full);
    return p.getStringPref(full);
  } catch (_) {
    return fallback;
  }
}

function _zvSet(key, value) {
  try {
    const p    = _zvPrefs();
    const full = ZV_PREFIX + key;
    if (typeof value === "boolean")     p.setBoolPref(full, value);
    else if (typeof value === "number") p.setIntPref(full, value);
    else                                p.setStringPref(full, String(value));
    return true;
  } catch (e) {
    dump("[ZoteroVim] prefs set failed (" + key + "): " + e + "\n");
    return false;
  }
}

// ── Default bindings (kept in sync with zoteroVim.js) ────────────────────────
const ZV_DEFAULT_BINDINGS = {
  "normal:j":       "scrollDown",
  "normal:k":       "scrollUp",
  "normal:H":       "scrollLeft",
  "normal:L":       "scrollRight",
  "normal:h":       "prevPage",
  "normal:l":       "nextPage",
  "normal:gg":      "firstPage",
  "normal:G":       "lastPage",
  "normal:ctrl+d":  "halfPageDown",
  "normal:ctrl+u":  "halfPageUp",
  "normal:ctrl+f":  "fullPageDown",
  "normal:ctrl+b":  "fullPageUp",
  "normal:+":       "zoomIn",
  "normal:=":       "zoomIn",
  "normal:-":       "zoomOut",
  "normal: zp":     "zoomFitPage",
  "normal: zw":     "zoomFitWidth",
  "normal: z0":     "zoomReset",
  "normal: zg":     "readerPageGrid",
  "normal:gv":      "restoreReaderVisual",
  "normal: j":      "readerJumpPicker",
  "normal: ip":     "pinReaderPage",
  "normal: ir":     "pinReaderRegion",
  "normal: it":     "toggleReaderPin",
  "normal: ic":     "clearReaderPin",
  "normal: i+":     "zoomReaderPinIn",
  "normal: i-":     "zoomReaderPinOut",
  "normal: il":     "readerPinPicker",
  "normal: iR":     "renameReaderPin",
  "pin:/":          "readerPinPicker",
  "pin:r":          "renameReaderPin",
  "normal: if":     "focusReaderPin",
  "normal: in":     "nextReaderPin",
  "normal: ib":     "prevReaderPin",
  "normal: iC":     "clearAllReaderPins",
  "pin:h":          "scrollLeft",
  "pin:j":          "scrollDown",
  "pin:k":          "scrollUp",
  "pin:l":          "scrollRight",
  "pin:ctrl+d":     "halfPageDown",
  "pin:ctrl+u":     "halfPageUp",
  "pin:ctrl+f":     "fullPageDown",
  "pin:ctrl+b":     "fullPageUp",
  "pin:gg":         "pinTop",
  "pin:G":          "pinBottom",
  "pin:0":          "pinLeftEdge",
  "pin:$":          "pinRightEdge",
  "pin:+":          "zoomReaderPinIn",
  "pin:=":          "zoomReaderPinIn",
  "pin:-":          "zoomReaderPinOut",
  "pin:z0":         "zoomReset",
  "pin:zw":         "zoomFitWidth",
  "pin:zp":         "zoomFitPage",
  "pin:H":          "pinNarrow",
  "pin:L":          "pinWiden",
  "pin:K":          "pinShorten",
  "pin:J":          "pinGrow",
  "pin:f":          "pinMaximize",
  "pin:m":          "pinCorner",
  "pin:gt":         "nextReaderPin",
  "pin:gT":         "prevReaderPin",
  "pin:tab":        "nextReaderPin",
  "pin:shift+tab":  "prevReaderPin",
  "pin:x":          "clearReaderPin",
  "pin:X":          "clearAllReaderPins",
  "pin:enter":      "pinSource",
  "pin:q":          "toggleReaderPin",
  "pin:escape":     "exitMode",
  "pin:1":          "pinSlot1",
  "pin:2":          "pinSlot2",
  "pin:3":          "pinSlot3",
  "pin:4":          "pinSlot4",
  "pin:5":          "pinSlot5",
  "pin:6":          "pinSlot6",
  "pin:7":          "pinSlot7",
  "pin:8":          "pinSlot8",
  "pin:9":          "pinSlot9",
  "normal:ctrl+o":  "navigateBack",
  "normal:ctrl+i":  "navigateForward",
  "normal:/":       "openSearch",
  "normal:f":       "followReaderLink",
  "normal::":       "openCommandPalette",
  "normal:*":       "searchWordForward",
  "normal:#":       "searchWordBackward",
  "normal:n":       "findNext",
  "normal:N":       "findPrevious",
  "normal:.":       "repeatLastChange",
  "normal:[a":      "prevAnnotation",
  "normal:]a":      "nextAnnotation",
  "normal:[f":      "prevFigure",
  "normal:]f":      "nextFigure",
  "normal:[r":      "prevCitation",
  "normal:]r":      "nextCitation",
  "normal:[m":      "prevBookmark",
  "normal:]m":      "nextBookmark",
  "normal:[s":      "prevHeading",
  "normal:]s":      "nextHeading",
  "normal:[t":      "prevTable",
  "normal:]t":      "nextTable",
  "normal:enter":   "editAnnotation",
  "normal:return":  "editAnnotation",
  "normal:dd":      "deleteAnnotation",
  "normal:zn":      "placeNote",
  "normal:zx":      "placeText",
  "normal:zX":      "composeText",
  "normal:zv":      "placeArea",
  "normal:ze":      "adjustAnnotation",
  "normal:zk":      "recolorBlack",
  "normal:zy":      "highlightYellow",
  "normal:zY":      "underlineYellow",
  "normal:zr":      "highlightRed",
  "normal:zR":      "underlineRed",
  "normal:zg":      "highlightGreen",
  "normal:zG":      "underlineGreen",
  "normal:zb":      "highlightBlue",
  "normal:zB":      "underlineBlue",
  "normal:zp":      "highlightPurple",
  "normal:zP":      "underlinePurple",
  "normal:zm":      "highlightMagenta",
  "normal:zM":      "underlineMagenta",
  "normal:zo":      "highlightOrange",
  "normal:zO":      "underlineOrange",
  "normal:zs":      "highlightGray",
  "normal:zS":      "underlineGray",
  "normal:y":       "yankAnnotation",
  "normal:yy":      "yankAnnotationComment",
  "normal:zt":      "scrollTop",
  "normal:zz":      "scrollCenter",
  "normal:Zy":      "filterYellow",
  "normal:Zr":      "filterRed",
  "normal:Zg":      "filterGreen",
  "normal:Zb":      "filterBlue",
  "normal:Zp":      "filterPurple",
  "normal:Za":      "filterClear",
  "normal:v":       "enterVisual",
  "normal:c":       "enterCursor",
  "normal:V":       "flashVisual",
  "normal:C":       "flashCursor",
  "normal:i":       "enterInsert",
  "normal:J":       "mainPrevTab",
  "normal:K":       "mainNextTab",
  "normal:ctrl+h":  "focusReaderSplitLeft",
  "normal:ctrl+j":  "focusReaderSplitDown",
  "normal:ctrl+k":  "focusReaderSplitUp",
  "normal:ctrl+l":  "focusReaderSplitRight",
  "normal:escape":  "clearSearch",
  // Normal mode — space-chord bindings (delegate to main window)
  "normal: p":    "openSettings",
  "normal: /":   "showShortcutHelp",
  "normal: e":   "toggleReaderSidebarOutline",
  "normal: -":   "toggleReaderSplitHorizontal",
  "normal: |":   "toggleReaderSplitVertical",
  "normal: s":   "toggleReaderSpread",
  "normal: S":   "toggleReaderSpreadParity",
  "normal: rr":  "toggleReadingMode",
  "normal: rt":  "openReaderThemePicker",
  "normal: rn":  "toggleReaderNotesSidebar",
  "normal: bj":  "mainTabPick",
  "normal: ff":  "mainFuzzyAll",
  "normal: fb":  "mainFuzzyCollection",
  "normal: fh":  "readerOutlinePick",
  "normal: fg":  "readerCaptionPick",
  "normal: fr":  "readerReferencePick",
  "normal: n":   "mainNotesLayout",
  "normal: yy":  "mainYankCitekey",
  "normal: o":   "mainOpenPDF",
  "normal: q":   "mainClosePDF",
  "normal: m":   "toggleMarksExplorer",
  "visual: ir":     "pinReaderRegion",
  "visual:j":       "extendDown",
  "visual:k":       "extendUp",
  "visual:h":       "extendLeft",
  "visual:l":       "extendRight",
  "visual:0":       "extendLineStart",
  "visual:$":       "extendLineEnd",
  "visual:)":       "extendSentenceForward",
  "visual:(":       "extendSentenceBackward",
  "visual:}":       "extendParagraphForward",
  "visual:{":       "extendParagraphBackward",
  "visual:w":       "extendWordForward",
  "visual:b":       "extendWordBackward",
  "visual:giw":     "visualInnerWord",
  "visual:gi\u0022": "visualInnerDoubleQuote",
  "visual:gi(":     "visualInnerParen",
  "visual:gi[":     "visualInnerBracket",
  "visual:gi{":     "visualInnerBrace",
  "visual:zy":      "highlightYellow",
  "visual:zY":      "underlineYellow",
  "visual:zr":      "highlightRed",
  "visual:zR":      "underlineRed",
  "visual:zg":      "highlightGreen",
  "visual:zG":      "underlineGreen",
  "visual:zb":      "highlightBlue",
  "visual:zB":      "underlineBlue",
  "visual:zp":      "highlightPurple",
  "visual:zP":      "underlinePurple",
  "visual:zm":      "highlightMagenta",
  "visual:zM":      "underlineMagenta",
  "visual:zo":      "highlightOrange",
  "visual:zO":      "underlineOrange",
  "visual:zs":      "highlightGray",
  "visual:zS":      "underlineGray",
  "visual:zn":      "placeNote",
  "visual:zx":      "placeText",
  "visual:zX":      "composeText",
  "visual:zv":      "placeArea",
  "visual:za":      "addNote",
  "visual:i":       "addNote",
  "visual:y":       "copySelection",
  "visual:yy":      "yankParagraph",
  "visual:t":       "translateSelection",
  "visual:#":       "searchSelection",
  "visual:o":       "swapVisualEnds",
  "visual:.":       "repeatLastChange",
  "visual:V":       "flashVisual",
  "visual:/":       "flashVisual",
  "visual:v":       "exitMode",
  "visual:escape":  "exitMode",
  "cursor:j":       "cursorDown",
  "cursor:k":       "cursorUp",
  "cursor:h":       "cursorLeft",
  "cursor:l":       "cursorRight",
  "cursor:w":       "cursorWordForward",
  "cursor:W":       "cursorBigWordForward",
  "cursor:b":       "cursorWordBackward",
  "cursor:B":       "cursorBigWordBackward",
  "cursor:0":       "cursorLineStart",
  "cursor:$":       "cursorLineEnd",
  "cursor:f":       "cursorFindForward",
  "cursor:F":       "cursorFindBackward",
  "cursor:t":       "cursorTillForward",
  "cursor:T":       "cursorTillBackward",
  "cursor:*":       "searchWordForward",
  "cursor:#":       "searchWordBackward",
  "cursor:C":       "flashCursor",
  "cursor:/":       "flashCursor",
  "cursor:v":       "cursorToVisual",
  "cursor:escape":  "exitMode",
  "insert:escape":  "exitMode",
  // Main window — <space> chords
  // The space key generates ' ' so the key part starts with a space character.
  // Displayed as <space>xx in the UI to avoid confusion.
  "main: ff":   "mainFuzzyAll",
  "main: fb":   "mainFuzzyCollection",
  "main:s": "mainToggleWorkset",
  "main: ss": "mainShowWorkset",
  "main: sc": "mainClearWorkset",
  "main: bc": "mainCreateReadingGroup",
  "main: ba": "mainAppendReadingGroup",
  "main: bl": "mainShowReadingGroups",
  "main: ta": "mainAddWorksetTag",
  "main: tr": "mainRemoveWorksetTag",
  "main: ca": "mainAddWorksetToCollection",
  "main: bj":   "mainTabPick",
  "main: n":    "mainNotesLayout",
  "main: rn":   "toggleReaderNotesSidebar",
  "main: e":    "mainFocusTree",
  "main: yy":   "mainYankCitekey",
  "main: o":    "mainOpenPDF",
  "main: q":    "mainClosePDF",
  "main: p":    "openSettings",
  "main: /":    "showShortcutHelp",
  "main: wh":   "mainFocusLeft",
  "main: wl":   "mainFocusRight",
  "main: ww":   "mainFocusItems",
  // Main window — bare keys
  "main:/":      "mainSearch",
  "main:f":      "mainLibraryHints",
  "main::":      "openCommandPalette",
  "main:j":      "mainNavDown",
  "main:k":      "mainNavUp",
  "main:h":      "mainTreeCollapse",
  "main:l":      "mainTreeExpand",
  "main:gg":     "mainNavFirst",
  "main:G":      "mainNavLast",
  "main:J":      "mainPrevTab",
  "main:K":      "mainNextTab",
  "main:t0":     "mainColoredTagClear",
  "main:t1":     "mainColoredTag1",
  "main:t2":     "mainColoredTag2",
  "main:t3":     "mainColoredTag3",
  "main:t4":     "mainColoredTag4",
  "main:t5":     "mainColoredTag5",
  "main:t6":     "mainColoredTag6",
  "main:t7":     "mainColoredTag7",
  "main:t8":     "mainColoredTag8",
  "main:t9":     "mainColoredTag9",
  "main:za":     "mainTreeToggle",
  "main:zo":     "mainTreeOpenOnly",
  "main:zc":     "mainTreeCloseOnly",
  "main:R":      "mainTreeExpandAll",
  "main:M":      "mainTreeCollapseAll",
  "main:backspace": "mainTreeParent",
  "main:enter":     "mainActivate",
  "main:return":    "mainActivate",
};

const ZV_ACTION_LABELS = ZV_KEYMAP_LABELS.en;

const ZV_PIN_ACTIONS = new Set(Object.entries(ZV_DEFAULT_BINDINGS)
  .filter(([key]) => key.startsWith("pin:")).map(([, action]) => action));
const ZV_ALL_ACTIONS = Object.keys(ZV_ACTION_LABELS).sort();

const ZV_SCROLL_DEFAULTS = {
  mode: 'follow',
  scrollStep: 60,
  smoothFollowSpeed: 2000,
  smoothInitialSpeed: 2000,
  smoothMaxSpeed: 2000,
  smoothAcceleration: 2600,
  smoothDeceleration: 4200,
  smoothStopOnRelease: false,
};

// True when the pref key exists at all (regardless of value) — used to
// distinguish "never set" from "explicitly set" during legacy migration.
function _zvHasPref(key) {
  try {
    return _zvPrefs().getPrefType(ZV_PREFIX + key) !== 0;
  } catch (_) {
    return false;
  }
}

function _zvClampInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function _zvFlashStatus(el, text, color) {
  if (!el) return;
  el.textContent = text;
  if (color) el.style.color = "var(--zv-theme-success, " + color + ")";
  window.setTimeout(() => { el.textContent = ""; }, 1800);
}

// XUL <checkbox> fires neither "change" nor "input": state changes arrive as
// "command" (click path) and "CheckboxStateChange" (checked setter — covers
// keyboard and programmatic toggles). Bind both, plus click, deduped by the
// last seen value so saving happens exactly once per toggle.
function _zvBindCheckbox(cb, onChange) {
  let last = cb.checked;
  const handler = () => {
    if (cb.checked === last) return;
    last = cb.checked;
    onChange(cb.checked);
  };
  cb.addEventListener("command", handler);
  cb.addEventListener("CheckboxStateChange", handler);
  cb.addEventListener("click", handler);
}

// Bind a checkbox to a pref key and flash "Saved!" feedback on toggle.
function _zvOnSelect(select, handler) {
  select.addEventListener(select.localName === "select" ? "change" : "command", handler);
}

function _zvSaveCheckbox(cb, key, statusEl) {
  _zvBindCheckbox(cb, (value) => {
    _zvSet(key, value);
    _zvFlashStatus(statusEl, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
  });
}

// ── DOM init ─────────────────────────────────────────────────────────────────
// Zotero loads pane scripts BEFORE inserting the pane markup (see _loadPane()
// in Zotero's preferences.js), so _zvInit() must wait for the pane elements.
// A fixed retry budget silently kills the whole pane if the first insertion is
// slow (e.g. right after install), so the wait is unbounded: exponential
// backoff capped at 1s, plus a MutationObserver that wakes up the moment the
// markup lands.

var _zvInitTries = 0;
var _zvInitStarted = 0;
var _zvInitObserver = null;
var _zvLogTS = 0;
var _zvBindingBaseline = "";
var _zvTableDefaults = null;
var _zvResetPending = false;

// Append a diagnostic line to <profile>/zv-startup.log (same file bootstrap.js
// uses) and mirror it to Zotero.debug.
function _zvLog(msg) {
  try { Zotero.debug('[ZoteroVim] [prefs] ' + msg); } catch (_) {}
  try {
    if (!_zvLogTS) _zvLogTS = Date.now();
    const dir = (typeof Zotero.getProfileDirectory === 'function')
      ? Zotero.getProfileDirectory()
      : Components.classes['@mozilla.org/file/directory_service;1']
          .getService(Components.interfaces.nsIProperties)
          .get('ProfD', Components.interfaces.nsIFile);
    const file = dir.clone();
    file.append('zv-startup.log');
    const stream = Components.classes['@mozilla.org/network/file-output-stream;1']
      .createInstance(Components.interfaces.nsIFileOutputStream);
    stream.init(file, 0x02 | 0x08 | 0x10, 0o600, 0);
    const line = (Date.now() - _zvLogTS) + 'ms  [prefs] ' + msg + '\n';
    stream.write(line, line.length);
    stream.close();
  } catch (_) {}
}

// Run one init section in isolation so a single failure can't kill the pane.
function _zvSection(name, fn) {
  try {
    fn();
    _zvLog('section "' + name + '" wired');
  } catch (e) {
    _zvLog('section "' + name + '" FAILED: ' + e);
    if (e && e.stack) _zvLog(e.stack);
  }
}

function _zvScheduleInit() {
  // 50ms → 100ms → 200ms → 400ms → 800ms → 1000ms (capped), forever.
  const delay = Math.min(1000, 50 * Math.pow(2, Math.min(5, _zvInitTries++)));
  window.setTimeout(_zvInit, delay);
}

// Wake up the moment the pane markup is inserted into the prefs document.
function _zvWatchForPane() {
  try {
    if (_zvInitObserver) return;
    _zvInitObserver = new MutationObserver(() => _zvInit());
    _zvInitObserver.observe(document.documentElement, { childList: true, subtree: true });
  } catch (_) {}
}

function _zvInit() {
  const scrollInput = document.getElementById("zv-scroll-step");
  if (!scrollInput) {
    _zvScheduleInit();
    return;
  }
  if (scrollInput._zvInited) return;
  scrollInput._zvInited = true;
  if (!_zvInitStarted) _zvInitStarted = Date.now();
  const lang = ZV_I18N_CURRENT_LANG();

  _zvSection("language", () => {
    const langSelect = document.getElementById("zv-language");
    if (langSelect) {
      langSelect.value = lang;
      _zvOnSelect(langSelect, () => {
        const next = ZV_I18N_RESOLVE(langSelect.value) || "en";
        _zvSet("language", next);
        ZV_I18N_APPLY(document, next);
        document.getElementById("zv-theme")?._zvSyncThemeCards?.();
        _zvLabelBindingSearch(next);
        // Relabel in place: duplicate/invalid rows are still unsaved edits.
        const tbody = document.getElementById("zv-bindings-body");
        for (const option of tbody?.querySelectorAll("option") || []) {
          if (ZV_ACTION_LABELS[option.value]) {
            option.textContent = ZV_I18N_ACTION(option.value, next) || option.value;
          }
        }
        for (const button of tbody?.querySelectorAll(".zv-unbind-button") || []) {
          button.title = ZV_I18N_STR("zv.bindings.unbind", next);
          button.setAttribute("aria-label", button.title);
        }
        _zvReadTable();
      });
    }
    ZV_I18N_APPLY(document, lang);
  });

  if (typeof ZV_SETTINGS_PANE === "undefined") _zvSection("tabs", _zvInitNativeTabs);

  _zvSection("appearance", () => {
    if (typeof ZV_THEME !== "undefined" && typeof ZV_SETTINGS_PANE === "undefined") {
      ZV_THEME.attach(document);
    }
    const select = document.getElementById("zv-theme");
    if (!select) return;
    const saved = _zvGet("theme", "classic");
    const options = Array.from(select.querySelectorAll("option, menuitem"));
    select.value = options.some(option => option.getAttribute("value") === saved)
      ? saved : "classic";
    const editor = document.getElementById("zv-theme-editor");
    const syncEditor = () => { if (editor) editor.hidden = select.value !== "custom"; };
    syncEditor();
    _zvOnSelect(select, () => {
      if (!_zvSet("theme", select.value)) select.value = _zvGet("theme", "classic");
      syncEditor();
    });
    if (editor && typeof ZV_THEME !== "undefined") {
      _zvInitCustomTheme(editor);
      select._zvSyncThemeCards = _zvRenderThemeCards(select, editor);
    }
  });

  // ── Modes ──────────────────────────────────────────────────────────────────
  _zvSection("modes", () => {
    const visualCb = document.getElementById("zv-visual-enabled");
    const cursorCb = document.getElementById("zv-cursor-enabled");
    const insertCb = document.getElementById("zv-insert-enabled");
    const noteEditorCb = document.getElementById("zv-note-editor-enabled");
    const noteNumbersCb = document.getElementById("zv-note-line-numbers");
    const readerProgressSelect = document.getElementById("zv-reader-progress");
    const modesStatus = document.getElementById("zv-modes-status");
    const notesStatus = document.getElementById("zv-notes-status");

    _zvSyncNavigation();
    for (const value of ["hints", "flash"]) {
      const radio = document.getElementById("zv-nav-" + value);
      if (!radio) continue;
      radio.addEventListener("change", () => {
        if (radio.checked) _zvChangeNavigation("navigation.defaultMethod", value, modesStatus);
      });
    }
    const slash = document.getElementById("zv-slash-flash");
    if (slash) {
      slash.checked = _zvGet("navigation.slashFlash", true);
      _zvBindCheckbox(slash, value => _zvChangeNavigation("navigation.slashFlash", value, modesStatus));
    }
    if (visualCb) {
      visualCb.checked = _zvGet("mode.visual.enabled", true);
      _zvSaveCheckbox(visualCb, "mode.visual.enabled", modesStatus);
    }
    if (cursorCb) {
      cursorCb.checked = _zvGet("mode.cursor.enabled", true);
      _zvSaveCheckbox(cursorCb, "mode.cursor.enabled", modesStatus);
    }
    if (insertCb) {
      insertCb.checked = _zvGet("mode.insert.enabled", true);
      _zvSaveCheckbox(insertCb, "mode.insert.enabled", modesStatus);
    }
    if (noteEditorCb) {
      noteEditorCb.checked = _zvGet("noteEditor.enabled", true);
      _zvSaveCheckbox(noteEditorCb, "noteEditor.enabled", notesStatus);
    }
    if (noteNumbersCb) {
      noteNumbersCb.checked = _zvGet("noteEditor.lineNumbers", true);
      _zvSaveCheckbox(noteNumbersCb, "noteEditor.lineNumbers", notesStatus);
    }
    const jumps = document.getElementById("zv-reader-jumplist");
    if (jumps) {
      jumps.checked = _zvGet("reader.jumplist", false);
      _zvSaveCheckbox(jumps, "reader.jumplist", modesStatus);
    }
    if (readerProgressSelect) {
      const progress = _zvGet("reader.progress", "transient");
      readerProgressSelect.value = ["off", "transient", "always"].includes(progress)
        ? progress : "transient";
      _zvOnSelect(readerProgressSelect, () => {
        _zvSet("reader.progress", readerProgressSelect.value);
        _zvFlashStatus(
          modesStatus,
          ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()),
          "#5FB236"
        );
      });
    }
  });

  // ── Spacekeys ──────────────────────────────────────────────────────────────
  _zvSection("spacekeys", () => {
    const enabled = document.getElementById("zv-spacekeys-enabled");
    const status = document.getElementById("zv-spacekeys-status");
    if (enabled) {
      enabled.checked = _zvGet("spacekeys.enabled", true);
      _zvSaveCheckbox(enabled, "spacekeys.enabled", status);
    }
    for (const [id, pref, fallback, min, max, factor] of [
      ["zv-spacekeys-delay", "spacekeys.delay", 200, 0, 1000, 1],
      ["zv-spacekeys-timeout", "spacekeys.timeout", 10000, 1, 30, 1000],
    ]) {
      const input = document.getElementById(id);
      if (!input) continue;
      input.value = _zvClampInt(_zvGet(pref, fallback) / factor, fallback / factor, min, max);
      input.addEventListener("change", () => {
        const value = _zvClampInt(input.value, fallback / factor, min, max);
        input.value = value;
        _zvSet(pref, value * factor);
        _zvFlashStatus(status, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
      });
    }
  });

  // ── Marks ──────────────────────────────────────────────────────────────────
  _zvSection("marks", () => {
    const marksPersistCb = document.getElementById("zv-marks-persist-enabled");
    const marksStatus = document.getElementById("zv-marks-config-status");
    if (marksPersistCb) {
      marksPersistCb.checked = _zvGet("marks.persist", false);
      _zvSaveCheckbox(marksPersistCb, "marks.persist", marksStatus);
    }
  });

  // ── Scroll ─────────────────────────────────────────────────────────────────
  _zvSection("scroll", () => {
    const modeSelect = document.getElementById("zv-scroll-mode");
    const followSpeedInput = document.getElementById("zv-smooth-follow-speed");
    const initialSpeedInput = document.getElementById("zv-smooth-initial-speed");
    const maxSpeedInput = document.getElementById("zv-smooth-max-speed");
    const accelInput = document.getElementById("zv-smooth-accel");
    const decelInput = document.getElementById("zv-smooth-decel");
    const stopOnReleaseCb = document.getElementById("zv-smooth-stop-on-release");
    const scrollStatus = document.getElementById("zv-scroll-config-status");
    const stepRow = document.getElementById("zv-scroll-step-row");
    const followRow = document.getElementById("zv-scroll-follow-row");
    const trapezoidBlock = document.getElementById("zv-scroll-trapezoid-block");

    // Legacy migration: no scroll.mode yet → honor an explicitly set old
    // smoothScroll bool (true → trapezoid, false → step); otherwise use the
    // default mode.
    const savedMode = _zvGet("scroll.mode", "");
    const mode = (savedMode === "step" || savedMode === "follow" || savedMode === "trapezoid")
      ? savedMode
      : (_zvHasPref("smoothScroll")
          ? (_zvGet("smoothScroll", true) ? "trapezoid" : "step")
          : ZV_SCROLL_DEFAULTS.mode);

    scrollInput.value = _zvGet("scrollStep", ZV_SCROLL_DEFAULTS.scrollStep);
    if (modeSelect) modeSelect.value = mode;
    if (followSpeedInput) {
      followSpeedInput.value = _zvGet("smoothScroll.followSpeed", ZV_SCROLL_DEFAULTS.smoothFollowSpeed);
    }
    if (initialSpeedInput) {
      initialSpeedInput.value = _zvGet("smoothScroll.initialSpeed", ZV_SCROLL_DEFAULTS.smoothInitialSpeed);
    }
    if (maxSpeedInput) {
      maxSpeedInput.value = _zvGet("smoothScroll.maxSpeed", ZV_SCROLL_DEFAULTS.smoothMaxSpeed);
    }
    if (accelInput) {
      accelInput.value = _zvGet("smoothScroll.acceleration", ZV_SCROLL_DEFAULTS.smoothAcceleration);
    }
    if (decelInput) {
      decelInput.value = _zvGet("smoothScroll.deceleration", ZV_SCROLL_DEFAULTS.smoothDeceleration);
    }
    if (stopOnReleaseCb) {
      stopOnReleaseCb.checked = _zvGet("smoothScroll.stopOnRelease", ZV_SCROLL_DEFAULTS.smoothStopOnRelease);
    }

    // Show only the parameter group of the active mode.
    const updateModeUI = () => {
      const m = modeSelect ? modeSelect.value : mode;
      if (stepRow) stepRow.hidden = m !== "step";
      if (followRow) followRow.hidden = m !== "follow";
      if (trapezoidBlock) trapezoidBlock.hidden = m !== "trapezoid";
    };

    // Scroll settings save automatically on change; numeric inputs are clamped
    // on "change" (fires on blur / Enter), so typing is never interrupted.
    const saveScrollConfig = () => {
      const scrollStep = _zvClampInt(scrollInput.value, ZV_SCROLL_DEFAULTS.scrollStep, 10, 500);
      const followSpeed = _zvClampInt(followSpeedInput?.value, ZV_SCROLL_DEFAULTS.smoothFollowSpeed, 100, 6000);
      const initialSpeed = _zvClampInt(initialSpeedInput?.value, ZV_SCROLL_DEFAULTS.smoothInitialSpeed, 50, 2000);
      const maxSpeed = _zvClampInt(maxSpeedInput?.value, ZV_SCROLL_DEFAULTS.smoothMaxSpeed, 100, 6000);
      const acceleration = _zvClampInt(accelInput?.value, ZV_SCROLL_DEFAULTS.smoothAcceleration, 100, 10000);
      const deceleration = _zvClampInt(decelInput?.value, ZV_SCROLL_DEFAULTS.smoothDeceleration, 100, 12000);
      const finalMaxSpeed = Math.max(maxSpeed, initialSpeed);

      scrollInput.value = scrollStep;
      if (followSpeedInput) followSpeedInput.value = followSpeed;
      if (initialSpeedInput) initialSpeedInput.value = initialSpeed;
      if (maxSpeedInput) maxSpeedInput.value = finalMaxSpeed;
      if (accelInput) accelInput.value = acceleration;
      if (decelInput) decelInput.value = deceleration;

      _zvSet("scrollStep", scrollStep);
      _zvSet("smoothScroll.followSpeed", followSpeed);
      _zvSet("smoothScroll.initialSpeed", initialSpeed);
      _zvSet("smoothScroll.maxSpeed", finalMaxSpeed);
      _zvSet("smoothScroll.acceleration", acceleration);
      _zvSet("smoothScroll.deceleration", deceleration);
      _zvSet("smoothScroll.stopOnRelease", !!stopOnReleaseCb?.checked);

      _zvFlashStatus(scrollStatus, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
    };

    updateModeUI();
    if (modeSelect) {
      _zvOnSelect(modeSelect, () => {
        _zvSet("scroll.mode", modeSelect.value);
        updateModeUI();
        _zvFlashStatus(scrollStatus, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
      });
    }
    scrollInput.addEventListener("change", saveScrollConfig);
    if (followSpeedInput) followSpeedInput.addEventListener("change", saveScrollConfig);
    if (initialSpeedInput) initialSpeedInput.addEventListener("change", saveScrollConfig);
    if (maxSpeedInput) maxSpeedInput.addEventListener("change", saveScrollConfig);
    if (accelInput) accelInput.addEventListener("change", saveScrollConfig);
    if (decelInput) decelInput.addEventListener("change", saveScrollConfig);
    if (stopOnReleaseCb) _zvSaveCheckbox(stopOnReleaseCb, "smoothScroll.stopOnRelease", scrollStatus);
  });

  // ── Default highlight colour ───────────────────────────────────────────────
  _zvSection("colour", () => {
    const colorSelect = document.getElementById("zv-default-color");
    const colorStatus = document.getElementById("zv-default-color-status");
    if (colorSelect) {
      colorSelect.value = _zvGet("defaultHighlightColor", "yellow");
      _zvOnSelect(colorSelect, () => {
        _zvSet("defaultHighlightColor", colorSelect.value);
        _zvFlashStatus(colorStatus, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
      });
    }
  });

  // ── Keybindings table ──────────────────────────────────────────────────────
  _zvSection("bindings", () => {
    _zvRenderTable(_zvLoadBindings());
    _zvBindingBaseline = _zvBindingDraftSignature();

    const addBtn   = document.getElementById("zv-add-binding");
    const resetBtn = document.getElementById("zv-reset-bindings");

    if (addBtn)   addBtn.addEventListener("click", _zvAddRow);
    if (resetBtn) resetBtn.addEventListener("click", () => {
      _zvResetPending = true;
      _zvRenderTable(_zvDefaults());
      if (typeof ZV_SETTINGS_PANE === "undefined") _zvSaveBindings();
    });

    const saveBtn    = document.getElementById("zv-save");
    const saveStatus = document.getElementById("zv-save-status");
    if (saveBtn) {
      saveBtn.textContent = ZV_I18N_STR("zv.bindings.apply", lang);
      saveBtn.addEventListener("click", () => {
        if (saveStatus) saveStatus.textContent = "";
        if (_zvSaveBindings() && saveStatus) {
          _zvFlashStatus(saveStatus, ZV_I18N_STR("zv.status.saved", ZV_I18N_CURRENT_LANG()), "#5FB236");
        }
      });
    }
    _zvInitBindingSearch();
  });

  try { _zvInitObserver?.disconnect(); } catch (_) {}
  _zvLog('prefs init complete in ' + (Date.now() - _zvInitStarted) + 'ms ('
         + (_zvInitTries + 1) + ' attempts)');
}

/** Show each preset with its own colors, regardless of the active theme. */
function _zvRenderThemeCards(select, editor) {
  const h = tag => select.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const grid = h("div");
  grid.id = "zv-theme-cards";
  grid.setAttribute("role", "radiogroup");
  const palettes = ZV_THEME.palettes;
  const cards = Array.from(select.options, option => {
    const button = h("button");
    button.type = "button";
    button.className = "zv-theme-card";
    button.setAttribute("role", "radio");
    const name = h("span");
    name.className = "zv-theme-card-name";
    const preview = h("span");
    preview.className = "zv-theme-card-preview";
    preview.setAttribute("aria-hidden", "true");
    const samples = option.value === "system" ? [palettes.latte, palettes.mocha]
      : [option.value === "custom" ? ZV_THEME.readCustom()
        : palettes[option.value] || palettes.classic];
    for (const palette of samples) {
      const sample = h("span");
      sample.className = "zv-theme-sample";
      for (const key of ["border", "surface", "text", "accent", "control"]) {
        sample.style.setProperty("--zv-preview-" + key, palette[key]);
      }
      const type = h("span");
      type.className = "zv-theme-sample-type";
      type.textContent = "Aa";
      const swatches = h("span");
      swatches.className = "zv-theme-swatches";
      for (const key of ["control", "text", "accent", "success", "danger", "hint"]) {
        const swatch = h("span");
        swatch.style.backgroundColor = palette[key];
        swatches.appendChild(swatch);
      }
      sample.append(type, swatches);
      preview.appendChild(sample);
    }
    button.append(name, preview);
    button.addEventListener("click", () => {
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    grid.appendChild(button);
    return { button, name, option };
  });
  const custom = cards.find(card => card.option.value === "custom");
  const sample = custom.button.querySelector(".zv-theme-sample");
  const swatches = sample.querySelector(".zv-theme-swatches").children;
  const refreshPreview = () => {
    const colors = {};
    for (const input of editor.querySelectorAll("[data-theme-color]")) {
      colors[input.dataset.themeColor] = input.value.trim();
    }
    const palette = ZV_THEME.customPalette(colors);
    for (const key of ["border", "surface", "text", "accent", "control"]) {
      sample.style.setProperty("--zv-preview-" + key, palette[key]);
    }
    ["control", "text", "accent", "success", "danger", "hint"].forEach((key, index) => {
      swatches[index].style.backgroundColor = palette[key];
    });
  };
  editor.addEventListener("input", refreshPreview);
  editor.addEventListener("change", refreshPreview);
  const sync = () => {
    grid.setAttribute("aria-label", ZV_I18N_STR("zv.theme.label", ZV_I18N_CURRENT_LANG()));
    for (const { button, name, option } of cards) {
      name.textContent = option.label;
      button.setAttribute("aria-label", option.label);
      button.setAttribute("aria-checked", String(option.selected));
      button.tabIndex = option.selected ? 0 : -1;
    }
  };
  select.hidden = true;
  select.after(grid);
  select.addEventListener("change", sync);
  grid.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (_zvMoveThemeCard(event.target, event.key)) event.preventDefault();
  });
  sync();
  return sync;
}

function _zvMoveThemeCard(target, key) {
  if (!target?.classList?.contains("zv-theme-card")) return false;
  const step = ["ArrowRight", "ArrowDown", "l", "j"].includes(key) ? 1
    : ["ArrowLeft", "ArrowUp", "h", "k"].includes(key) ? -1 : 0;
  if (!step) return false;
  const grid = target.parentElement;
  const next = step > 0 ? target.nextElementSibling || grid.firstElementChild
    : target.previousElementSibling || grid.lastElementChild;
  next.click();
  next.focus();
  return true;
}

function _zvInitNativeTabs() {
  const pane = document.getElementById("zotero-vim-prefs");
  if (!pane) return;
  const h = tag => pane.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const groups = Array.from(pane.children).filter(node => node.hasAttribute("data-zv-settings-page"));
  const bar = h("div");
  bar.id = "zv-native-prefs-tabs";
  bar.setAttribute("role", "tablist");
  pane.insertBefore(bar, groups[0]);
  const tabs = ["general", "appearance", "reader", "notes", "keys"].map(id => {
    const panel = h("section");
    panel.id = "zv-native-prefs-" + id;
    panel.setAttribute("data-zv-native-panel", "");
    panel.setAttribute("role", "tabpanel");
    const button = h("button");
    button.type = "button";
    button.id = panel.id + "-tab";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", panel.id);
    panel.setAttribute("aria-labelledby", button.id);
    const label = "zv.settings." + id;
    button.setAttribute("data-i18n", label);
    button.textContent = ZV_I18N_STR(label, ZV_I18N_CURRENT_LANG());
    for (const group of groups) {
      if (group.getAttribute("data-zv-settings-page") === id) panel.appendChild(group);
    }
    bar.appendChild(button);
    pane.appendChild(panel);
    return { button, panel };
  });
  const select = index => {
    tabs.forEach(({ button, panel }, i) => {
      button.setAttribute("aria-selected", String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      panel.hidden = i !== index;
    });
  };
  tabs.forEach(({ button, panel }, index) => {
    button.addEventListener("click", () => select(index));
    if (panel.id === "zv-native-prefs-keys") {
      panel.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229 || event.altKey
            || !(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
        event.preventDefault();
        if (!event.repeat) document.getElementById("zv-save").click();
      });
    }
    button.addEventListener("keydown", event => {
      const { key } = event;
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
      event.preventDefault();
      const next = key === "Home" ? 0 : key === "End" ? tabs.length - 1
        : (index + tabs.length + (key === "ArrowRight" ? 1 : -1)) % tabs.length;
      select(next);
      tabs[next].button.focus();
    });
  });
  select(0);
}

function _zvLabelBindingSearch(lang) {
  const search = document.getElementById("zv-bindings-search");
  if (!search) return;
  search.placeholder = ZV_I18N_STR("zv.bindings.search", lang);
  search.setAttribute("aria-label", search.placeholder);
}

function _zvInitBindingSearch() {
  const search = document.getElementById("zv-bindings-search");
  if (!search) return;
  _zvLabelBindingSearch(ZV_I18N_CURRENT_LANG());
  const rows = document.getElementById("zv-bindings-body");
  const filter = () => {
    const query = search.value.trim().toLowerCase();
    for (const row of rows.rows) {
      const key = row.querySelector("input").value;
      const selects = row.querySelectorAll("select");
      const selected = selects[selects.length - 1].selectedOptions[0];
      row.hidden = ![key, key.replace(/<space>/g, "space "), row.dataset.mode,
        selected?.value, selected?.textContent]
        .some(text => text?.toLowerCase().includes(query));
    }
  };
  search.addEventListener("input", filter);
  const clear = () => { search.value = ""; filter(); };
  for (const id of ["zv-add-binding", "zv-reset-bindings"]) {
    document.getElementById(id).addEventListener("click", clear, true);
  }
  document.getElementById("zv-save").addEventListener("click", () => {
    const invalid = rows.querySelector("input[aria-invalid=true]");
    if (invalid) {
      clear();
      invalid.focus();
    }
  });
}

function _zvInitCustomTheme(editor) {
  const fields = document.getElementById("zv-theme-fields");
  const status = document.getElementById("zv-theme-status");
  const lang = ZV_I18N_CURRENT_LANG();
  for (const role of ZV_THEME.customKeys) {
    const label = document.createElement("label");
    label.style.display = "grid";
    const name = document.createElement("span");
    name.setAttribute("data-i18n", "zv.theme." + role);
    name.textContent = ZV_I18N_STR("zv.theme." + role, lang);
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.themeColor = role;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.style.width = "9em";
    label.append(name, input);
    fields.appendChild(label);
    input.addEventListener("input", () => {
      input.removeAttribute("aria-invalid");
      status.textContent = "";
    });
  }

  const scheme = document.getElementById("zv-theme-scheme");
  const fill = palette => {
    scheme.value = palette.scheme;
    for (const input of fields.querySelectorAll("input")) {
      input.value = palette[input.dataset.themeColor];
      input.removeAttribute("aria-invalid");
    }
    status.textContent = "";
    // The floating pane uses this event to refresh its scheme button and preview.
    scheme.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  fill(ZV_THEME.readCustom());
  editor.querySelector("#zv-theme-reset").addEventListener("click", () => {
    fill(ZV_THEME.customPalette());
  });
  editor.querySelector("#zv-theme-save").addEventListener("click", () => {
    const palette = { scheme: scheme.value };
    let invalid;
    for (const input of fields.querySelectorAll("input")) {
      const color = input.value.trim();
      const valid = /^#[0-9a-f]{6}$/i.test(color);
      input.setAttribute("aria-invalid", String(!valid));
      if (valid) palette[input.dataset.themeColor] = color.toLowerCase();
      else if (!invalid) invalid = input;
    }
    const currentLang = ZV_I18N_CURRENT_LANG();
    if (invalid) {
      status.textContent = ZV_I18N_STR("zv.theme.invalid", currentLang);
      invalid.focus();
    } else if (_zvSet("theme.custom", JSON.stringify(palette))) {
      fill(palette);
      _zvFlashStatus(status, ZV_I18N_STR("zv.status.saved", currentLang), "#5FB236");
    } else {
      status.textContent = ZV_I18N_STR("zv.theme.failed", currentLang);
    }
  });
}

// ── Table helpers ─────────────────────────────────────────────────────────────

// Keep in sync with ZoteroVim._defaultBindings (checked by tools/check-bindings.js).
function _zvDefaults() {
  const bindings = { ...ZV_DEFAULT_BINDINGS };
  if (_zvGet("navigation.defaultMethod", "hints") === "flash") {
    for (const key of ["v", "c"]) {
      const lower = "normal:" + key;
      const upper = "normal:" + key.toUpperCase();
      [bindings[lower], bindings[upper]] = [bindings[upper], bindings[lower]];
    }
  }
  if (!_zvGet("navigation.slashFlash", true)) {
    delete bindings["visual:/"];
    delete bindings["cursor:/"];
  }
  return bindings;
}

function _zvOverrides() {
  try {
    const saved = JSON.parse(_zvGet("bindings", "") || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch (_) {}
  return {};
}

function _zvLoadBindings(saved = _zvOverrides()) {
  const bindings = _zvDefaults();
  if (typeof saved["normal: r"] === "string" && saved["normal: r"]) {
    delete bindings["normal: rr"];
    delete bindings["normal: rt"];
    delete bindings["normal: rn"];
  }
  if (typeof saved["main: r"] === "string" && saved["main: r"]) delete bindings["main: rn"];
  // Do not turn an existing custom key into a prefix, or shadow a longer chord.
  for (const added of ["normal:gv", "normal: j", "normal: ip", "normal: ir", "normal: it",
    "normal: il", "normal: iR", "normal: if", "normal: in", "normal: ib", "normal: iC",
    "normal: ic", "normal: i+", "normal: i-", "visual: ir", "pin:/", "pin:r"]) {
    if (Object.keys(saved).some(key => typeof saved[key] === "string" && saved[key]
        && (added.startsWith(key) || key.startsWith(added)))) delete bindings[added];
  }
  for (const [key, action] of Object.entries(saved)) {
    if (action === null) delete bindings[key];
    else if (typeof action === "string" && action) bindings[key] = action;
  }
  return bindings;
}

/** Compare drafts with the defaults in effect when the table was drawn. */
function _zvBindingOverrides(bindings) {
  const defaults = _zvTableDefaults || _zvDefaults();
  const overrides = {};
  for (const key of Object.keys(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(bindings, key)) overrides[key] = null;
  }
  for (const [key, action] of Object.entries(bindings)) {
    if (action !== defaults[key]) overrides[key] = action;
  }
  // An explicit override can coincide with one preset, or hide a disabled alias.
  if (!_zvResetPending) {
    const saved = _zvOverrides();
    for (const key of ["normal:v", "normal:V", "normal:c", "normal:C", "visual:/", "cursor:/"]) {
      if (saved[key] === null && !(key in bindings)) overrides[key] = null;
      if (typeof saved[key] === "string" && saved[key] === bindings[key]) overrides[key] = saved[key];
    }
  }
  return overrides;
}

/** Show the effective keys, including overrides, alongside the selected preset. */
function _zvSyncNavigation(bindings = _zvLoadBindings()) {
  const method = _zvGet("navigation.defaultMethod", "hints") === "flash" ? "flash" : "hints";
  const actions = {
    hints: ["enterVisual", "enterCursor"],
    flash: ["flashVisual", "flashCursor"],
  };
  for (const [value, names] of Object.entries(actions)) {
    const radio = document.getElementById("zv-nav-" + value);
    if (radio) radio.checked = value === method;
    const keys = document.getElementById("zv-nav-" + value + "-keys");
    if (keys) {
      keys.textContent = ["v", "c", "V", "C"]
        .filter(key => names.includes(bindings["normal:" + key]))
        .map(key => key === key.toUpperCase() ? "⇧" + key : key).join(" / ");
    }
  }
}

function _zvChangeNavigation(key, value, status) {
  const lang = ZV_I18N_CURRENT_LANG();
  if (!_zvSet(key, value)) {
    _zvSyncNavigation();
    if (status) status.textContent = ZV_I18N_STR("zv.bindings.error.save", lang);
    return;
  }
  _zvFlashStatus(status, ZV_I18N_STR("zv.status.saved", lang), "#5FB236");
  const live = _zvLoadBindings();
  _zvSyncNavigation(live);
  if (!_zvTableDefaults) return;
  const draft = _zvHasBindingDraft();
  const bindings = draft && _zvReadTable();
  // Leave incomplete rows in place. Apply will rebase them after validation.
  if (draft && !bindings) return;
  const overrides = draft ? _zvBindingOverrides(bindings) : null;
  _zvBindingBaseline = JSON.stringify(_zvBindingsToRows(live).map(({ mode, key, action }) =>
    JSON.stringify([mode, _zvKeyToDisplay(key), action])).sort());
  _zvRenderTable(draft ? _zvLoadBindings(overrides) : live, true);
}

function _zvBindingsToRows(bindings) {
  const modeOrder = { normal: 0, visual: 1, cursor: 2, insert: 3, pin: 4, main: 5 };
  return Object.entries(bindings)
    .map(([full, action]) => {
      const colon = full.indexOf(":");
      return { mode: full.slice(0, colon), key: full.slice(colon + 1), action };
    })
    .sort((a, b) => {
      const d = (modeOrder[a.mode] ?? 9) - (modeOrder[b.mode] ?? 9);
      return d !== 0 ? d : a.key < b.key ? -1 : 1;
    });
}

// Convert a stored key (e.g. " ff") to a display string (e.g. "<space>ff").
function _zvKeyToDisplay(key) {
  return key.replace(/ /g, "<space>");
}
// Convert a display string back to a stored key.
function _zvKeyFromDisplay(display) {
  return display.replace(/<space>/g, " ");
}

function _zvMakeRow(mode, key, action, isNew) {
  const lang = ZV_I18N_CURRENT_LANG();
  const tr = document.createElement("tr");
  tr.style.borderBottom = "1px solid #eee";
  tr.dataset.mode = mode || "normal";   // CSS [data-mode=...] handles colouring

  // Mode cell
  const tdMode = document.createElement("td");
  tdMode.style.cssText = "padding:5px 10px;font-family:monospace;text-transform:uppercase;font-size:.85em;font-weight:bold;";

  if (isNew) {
    const modeSel = document.createElement("select");
    modeSel.setAttribute("aria-label", ZV_I18N_STR("zv.bindings.mode", lang));
    modeSel.style.cssText = "padding:2px 4px;font-family:monospace;";
    for (const m of ["normal", "visual", "cursor", "insert", "pin", "main"]) {
      const o = document.createElement("option");
      o.value = m; o.textContent = m;
      if (m === mode) o.selected = true;
      modeSel.appendChild(o);
    }
    modeSel.addEventListener("change", () => {
      tr.dataset.mode = modeSel.value;
      fillActions(modeSel.value, actSel.value);
      if (actSel.hidden) actSel.dispatchEvent(new window.Event("change", { bubbles: true }));   // CSS re-colours via [data-mode]
      _zvReadTable();
    });
    tdMode.appendChild(modeSel);
    tr.dataset.newRow = "1";
  } else {
    tdMode.textContent = mode;
  }
  tr.appendChild(tdMode);

  // Key cell
  const tdKey   = document.createElement("td");
  tdKey.style.cssText = "padding:5px 10px;";
  const keyInput = document.createElement("input");
  keyInput.type  = "text";
  keyInput.setAttribute("aria-label", ZV_I18N_STR("zv.bindings.key", lang));
  keyInput.value = _zvKeyToDisplay(key);   // ' ff' → '<space>ff'
  keyInput.style.cssText = "font-family:monospace;width:120px;padding:2px 4px;";
  keyInput.addEventListener("input", _zvReadTable);
  tdKey.appendChild(keyInput);
  const error = document.createElement("small");
  error.className = "zv-binding-error";
  error.style.cssText = "display:block;max-width:240px;";
  tdKey.appendChild(error);
  tr.appendChild(tdKey);

  // Action cell
  const tdAct   = document.createElement("td");
  tdAct.style.cssText = "padding:5px 10px;";
  const actSel  = document.createElement("select");
  actSel.setAttribute("aria-label", ZV_I18N_STR("zv.bindings.action", lang));
  actSel.style.cssText = "width:100%;padding:2px 4px;";
  actSel.addEventListener("change", _zvReadTable);
  function fillActions(scope, selected) {
    actSel.textContent = "";
    for (const a of ZV_ALL_ACTIONS) {
      const pinOnly = a.startsWith("pin") && ZV_PIN_ACTIONS.has(a);
      if (scope === "pin" ? !ZV_PIN_ACTIONS.has(a) : pinOnly) continue;
      const o = document.createElement("option");
      o.value = a;
      o.textContent = ZV_I18N_ACTION(a, lang) || a;
      if (a === selected) o.selected = true;
      actSel.appendChild(o);
    }
  }
  fillActions(mode, action);
  tdAct.appendChild(actSel);
  tr.appendChild(tdAct);

  // Delete cell
  const tdDel = document.createElement("td");
  tdDel.style.cssText = "padding:5px 6px;text-align:center;";
  const delBtn = document.createElement("button");
  delBtn.textContent = "×";
  delBtn.className = "zv-unbind-button";
  delBtn.title = ZV_I18N_STR("zv.bindings.unbind", lang);
  delBtn.style.cssText = "cursor:pointer;padding:0 6px;font-size:1.1em;background:none;border:1px solid #ccc;border-radius:3px;";
  delBtn.setAttribute("aria-label", delBtn.title);
  delBtn.addEventListener("click", () => {
    const rows = Array.from(tr.parentElement?.children || []).filter(row => !row.hidden);
    const index = rows.indexOf(tr);
    tr.remove();
    _zvReadTable();
    const next = rows[index + 1] || rows[index - 1];
    (next?.querySelector(".zv-unbind-button")
      || document.getElementById("zv-add-binding"))?.focus?.();
  });
  tdDel.appendChild(delBtn);
  tr.appendChild(tdDel);

  if (typeof ZV_SETTINGS_SELECT !== "undefined") {
    for (const select of tr.querySelectorAll("select")) ZV_SETTINGS_SELECT(select);
  }
  return tr;
}

function _zvRenderTable(bindings, reuse = false) {
  const tbody = document.getElementById("zv-bindings-body");
  if (!tbody) return;
  _zvTableDefaults = _zvDefaults();
  // Each action selector contains the entire action list. Reuse unchanged rows
  // when switching presets instead of rebuilding tens of thousands of options.
  const existing = new Map();
  if (reuse) {
    for (const tr of tbody.querySelectorAll("tr")) {
      if (tr.dataset.newRow) continue;
      const full = tr.dataset.mode + ":" + _zvKeyFromDisplay(tr.querySelector("input").value);
      if (bindings[full] === tr.querySelector("select").value) existing.set(full, tr);
    }
  }
  tbody.innerHTML = "";
  for (const { mode, key, action } of _zvBindingsToRows(bindings)) {
    tbody.appendChild(existing.get(mode + ":" + key) || _zvMakeRow(mode, key, action, false));
  }
  _zvReadTable();
  const search = document.getElementById("zv-bindings-search");
  if (search?.value) search.dispatchEvent(new window.Event("input"));
}

function _zvAddRow() {
  const tbody = document.getElementById("zv-bindings-body");
  if (!tbody) return;
  const row = _zvMakeRow("normal", "", "scrollDown", true);
  tbody.appendChild(row);
  _zvReadTable();
  row.querySelector("input").focus?.();
}

/** Validate the notation actually emitted by _keyString, without changing case. */
function _zvBindingKeyError(mode, key) {
  if (!key) return "zv.bindings.error.empty";
  if (mode === "pin" && key === "shift+tab") return "";
  const withoutLeader = key.startsWith(" ") ? key.slice(1) : key;
  const modifierSpace = /^(?:ctrl\+)?(?:alt\+)? $/.test(key);
  if (/[<>]/.test(key) || (/\s/.test(withoutLeader) && !modifierSpace)) {
    return "zv.bindings.error.key";
  }
  if (["normal", "cursor", "main"].includes(mode) && /^[1-9]/.test(key)) {
    return "zv.bindings.error.count";
  }
  const named = /^(?:enter|return|escape|tab|backspace|delete|home|end|pageup|pagedown|insert|arrowleft|arrowright|arrowup|arrowdown|f(?:[1-9]|1\d|2[0-4]))$/;
  const modified = /^(?:ctrl\+)?(?:alt\+)?(.+)$/.exec(key);
  const hasModifier = /^(?:ctrl|alt|shift|meta|cmd|control)\+/i.test(key);
  if (hasModifier) {
    const base = modified?.[1] || "";
    if (!/^(?:ctrl\+|alt\+)/.test(key)
        || !base || /^(?:shift|meta|cmd|control|ctrl|alt)\+/i.test(base)
        || (mode === "insert" && !(Array.from(base).length === 1 || named.test(base)))) {
      return "zv.bindings.error.key";
    }
  }
  if (/^(?:control|alt|meta|shift|capslock|dead|unidentified|space)$/i.test(key)) {
    return "zv.bindings.error.key";
  }
  if (mode === "insert" && !hasModifier && Array.from(key).length !== 1 && !named.test(key)) {
    return "zv.bindings.error.insert";
  }
  return "";
}

function _zvReadTable() {
  const tbody  = document.getElementById("zv-bindings-body");
  const result = {};
  if (!tbody) return null;
  const rows = [];
  const seen = new Map();
  for (const tr of tbody.querySelectorAll("tr")) {
    const keyInput = tr.querySelector("input");
    const actSel   = tr.querySelectorAll("select")[tr.dataset.newRow ? 1 : 0];
    const modeSel  = tr.dataset.newRow ? tr.querySelector("select") : null;
    const modeTd   = tr.querySelector("td:first-child");

    const mode   = modeSel ? modeSel.value : (modeTd?.textContent.trim().toLowerCase() || "");
    const key = keyInput ? _zvKeyFromDisplay(keyInput.value) : "";
    const action = actSel  ? actSel.value : "";
    const row = { tr, keyInput, error: _zvBindingKeyError(mode, key) };
    if (!["normal", "visual", "cursor", "insert", "pin", "main"].includes(mode)
        || !ZV_ALL_ACTIONS.includes(action)) row.error = "zv.bindings.error.key";
    const full = mode + ":" + key;
    if (seen.has(full)) {
      row.error = "zv.bindings.error.duplicate";
      seen.get(full).error = row.error;
    } else seen.set(full, row);
    rows.push(row);
    result[full] = action;
  }
  const lang = ZV_I18N_CURRENT_LANG();
  for (const row of rows) {
    const message = row.error ? ZV_I18N_STR(row.error, lang) : "";
    row.keyInput?.setAttribute("aria-invalid", row.error ? "true" : "false");
    const label = row.tr.querySelector(".zv-binding-error");
    if (label) label.textContent = message;
  }
  const invalid = rows.some(row => row.error);
  const status = document.getElementById("zv-bindings-status");
  if (status) status.textContent = invalid
    ? ZV_I18N_STR("zv.bindings.error.summary", lang) : "";
  // An invalid table never overwrites the last working configuration.
  return invalid ? null : result;
}

function _zvBindingDraftSignature() {
  const tbody = document.getElementById("zv-bindings-body");
  const rows = Array.from(tbody.querySelectorAll("tr"), row => {
    const selects = row.querySelectorAll("select");
    return JSON.stringify([
      row.dataset.mode, row.querySelector("input").value, selects[selects.length - 1].value,
    ]);
  });
  return JSON.stringify(rows.sort());
}

function _zvHasBindingDraft() {
  return _zvResetPending || _zvBindingDraftSignature() !== _zvBindingBaseline;
}

function _zvSaveBindings() {
  const bindings = _zvReadTable();
  if (!bindings) return false;
  const overrides = _zvBindingOverrides(bindings);
  const saved = _zvSet("bindings", Object.keys(overrides).length ? JSON.stringify(overrides) : "");
  if (saved) {
    _zvResetPending = false;
    _zvSyncNavigation();
    const defaults = _zvDefaults();
    if (defaults["normal:v"] !== _zvTableDefaults["normal:v"]
        || defaults["visual:/"] !== _zvTableDefaults["visual:/"]) {
      _zvRenderTable(_zvLoadBindings());
    }
    _zvBindingBaseline = _zvBindingDraftSignature();
  } else {
    const status = document.getElementById("zv-bindings-status");
    if (status) status.textContent = ZV_I18N_STR("zv.bindings.error.save", ZV_I18N_CURRENT_LANG());
  }
  return saved;
}

// Boot
_zvInit();
if (typeof ZV_SETTINGS_PANE === "undefined") _zvWatchForPane();
