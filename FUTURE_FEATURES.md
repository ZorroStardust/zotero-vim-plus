# Future Features

Ideas for new features, triaged by implementation effort.  Move items here to
the README / CHANGELOG once implemented, and mark them done below.

## Tier 1 — Small, low-risk (recommended next batch)

| # | Feature | Notes |
|---|---------|-------|
| 1 | ~~`n` / `N` next / previous search match~~ | **Done in v1.5-dev (commit 66c9c44)** — `findNext` / `findPrevious` actions plus the `findBarReturnBridge` that returns focus to the PDF after Enter in the find popup |
| 2 | ~~`Ctrl+o` / `Ctrl+i` reading history~~ | **Done (unreleased)** — uses the focused native reader view's back/forward stack for major jumps (`gg`/`G`, outline, marks, links and annotations), including split panes and count prefixes; independent of marks |
| 3 | ~~`+` / `-` (and `=`) zoom~~ | **Done (unreleased)** — focused PDF pane zoom and `Space z p` / `Space z w` / `Space z 0` for fit page, fit width and reset |
| 4 | `V` toggle reader sidebar | `_readerSetSidebarOpen` / `_readerIsSidebarOpen` already exist (used by the outline explorer) |
| 5 | ~~Page number / progress in the mode indicator~~ | **Done (unreleased)** — compact `12/34 · 35%` display with Off / transient / always-visible settings; transient is the unobtrusive default |
| 6 | ~~Fuzzy picker: open the selected item's PDF~~ | **Done (commit e5ffea4+)** — `Ctrl+o` in the items picker selects the item and opens its PDF (`_pickerSelectItem` + `_mainOpenPDF`); bare `o` always types into the search box, and `Ctrl+o` in the tab picker does nothing ('o' stays a hint letter) |
| 7 | Reader `gv` re-select the last Visual selection | **Done (unreleased)** in the reader, with per-pane validation after text-layer redraws |
| 8 | ~~Reader `*` / `#` search the word under the caret~~ | **Done (unreleased)** — uses the Cursor caret, or the text nearest viewport centre in Normal mode; `#` starts in the reverse direction |
| 9 | Import / export keybindings as JSON + search box in the Preferences panel | Preferences UX only, no runtime risk |
| 10 | Auto-enter Insert mode when an annotation comment field gains focus | Removes the manual `i` step when clicking into a comment |

## Tier 2 — Medium effort (most "real Vim" feel)

- **Command-line mode `:`** — `:12` jump to page, `:/foo` search, `:sidebar`,
  `:color red`, `:w` save annotation comments.  The reader currently has no
  command line; a `:`-driven overlay (like the outline explorer) would be the
  biggest vim-identity win.
- **~~Cursor mode `f` / `F` / `t` / `T` character find~~** — **Done
  (unreleased)** — current visual line only, Unicode character arguments and
  count prefixes.
- **~~Marks `m` + `` ` ``~~** — **Done (unreleased)** — session marks (`m<x>`
  set, `` `<x> `` instant jump, `dm<x>` delete, `dM` delete all, `<space>m`
  explorer overlay; chars `a`–`z` and `0`–`9`), plus opt-in persistence as a
  child note under the PDF item (Preferences → Marks). Old annotation-tag
  marks migrate automatically.
- **~~Visual-mode text objects `viw` / `vi"` / `vi(` / `vi[` / `vi{`~~** —
  **Done (unreleased)** — direct `vi…` starts at the viewport-centre text when
  no hint has been chosen yet.
- **~~`.` repeat last action~~** — **Done (unreleased)** for annotation-changing
  reader actions (highlight/note creation, deletion and recolouring).
- **~~Note editor: precise motions, search, Visual mode and text objects.~~**
  **Done (unreleased)** — `f/F/t/T`, `;`/`,`, `%`; literal `/`/`?`, `n/N`,
  `*`/`#`; character/line Visual mode and safe `gv`; inner/around words,
  quotes, brackets, sentences, paragraphs and literal tags. Vim regex syntax,
  substitution, block Visual mode and configurable object rules remain deferred.
- **Jump between annotations by colour / author** (`[c` / `]c`).

## Tier 3 — Large projects (stretch)

- **EPUB / snapshot support** — **partially done**: scrolling, search, `gg`/`G`
  and `zt`/`zz`/`zb` now work in snapshots and EPUBs (scroll container
  fallback + view-agnostic search state). Remaining: visual mode, cursor mode
  and annotation commands are still PDF-specific (they depend on the PDF.js
  `.textLayer` DOM and annotation APIs).
- **Deeper native sidebar integration** (README TODO) — the outline explorer
  already drives the native sidebar (`_readerSetSidebarOpen`,
  `_readerActivateOutlineTab`, `_readerOutlineSendKey`, …); extend it to a
  full native outline/annotation navigation workflow.
- **Macro recording (`q` registers)** — needs an action-recording framework.

## Implementation notes

- Every new action must be added to `content/zoteroVim.js` `DEFAULT_BINDINGS`
  **and** `content/prefs.js` `ZV_DEFAULT_BINDINGS`, with English/Chinese labels
  in `content/keymapLabels.js` —
  `tools/check-sync.js` (run by `build.sh`) enforces this.
- Reader actions that Zotero's `KeyboardManager` also handles (Read Aloud
  `l`/`r`, tools `h`/`s`, find `Ctrl+F`) are intercepted by
  `_patchReaderKeyForwarding` / `_readerConsumesKey` — see
  [Zotero built-in shortcut conflicts (Read Aloud)](docs/development.md#zotero-built-in-shortcut-conflicts-read-aloud).
- The vim-style search flow (`findBarReturnBridge`) is the reference pattern
  for bridging focus between reader.html form fields and the PDF iframe.
- When closing the find popup programmatically, use
  `toggleFindPopup({ open: false })` — never re-dispatch an Escape keydown
  into the PDF.js document (the plugin's own capture listener re-processes it).
