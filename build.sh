#!/usr/bin/env bash
# Build the Zotero Vim plugin as an installable .xpi file.
# Usage: ./build.sh
set -euo pipefail

PLUGIN_ID="zotero-vim-plus@zotero-vim"
OUTPUT="zoetero-vim-plus.xpi"

# Optional sanity checks. Only `zip` is required to build; if `node` is
# available, verify JS syntax and that the hand-maintained keybinding/i18n
# tables (zoteroVim.js vs prefs.js/i18n.js) have not drifted.
if command -v node >/dev/null 2>&1; then
  echo "Checking JS syntax and binding-table sync ..."
  node --check bootstrap.js
  node --check content/i18n.js
  node --check content/theme.js
  node --check content/keymapLabels.js
  node --check content/zoteroVimHelp.js
  node --check content/zoteroVimSettings.js
  node --check content/zoteroVim.js
  node --check content/zoteroVimReader.js
  node --check content/zoteroVimReflow.js
  node --check content/zoteroVimFlash.js
  node --check content/zoteroVimLinks.js
  node --check content/zoteroVimPageGrid.js
  node --check content/zoteroVimNavigation.js
  node --check content/zoteroVimPlacement.js
  node --check content/zoteroVimMain.js
  node --check content/zoteroVimSearch.js
  node --check content/zoteroVimLibrary.js
  node --check content/zoteroVimFocus.js
  node --check content/zoteroVimNoteDiagnostics.js
  node --check content/prefs.js
  node tools/check-sync.js
  node tools/check-bindings.js
  node tools/check-spacekeys.js
  node tools/check-shortcut-help.js
  node tools/check-library-search.js
  node tools/check-fuzzy-picker.js
  node tools/check-reader-outline-picker.js
  node tools/check-reader-placement.js
  node tools/check-reader-focus.js
  node tools/check-reader-history.js
  node tools/check-reader-safety.js
  node tools/check-reader-scroll.js
  node tools/check-reader-reading-mode.js
  node tools/check-reader-layout.js
  node tools/check-reader-text.js
  node tools/check-reader-translation.js
  node tools/check-plugin-manifest.js
  node tools/check-note-editor-routing.js
  node tools/check-note-native-input.js
  node tools/check-note-input-guard.js
  node tools/check-note-diagnostics.js
  node tools/check-note-editing.js
  node tools/check-note-advanced.js
  node tools/check-note-line-numbers.js
  node tools/check-insert-mode-shifts.js
  node tools/check-count-digit-guard.js
  node tools/check-reader-listeners.js
else
  echo "Warning: node not found — skipping syntax and sync checks."
fi

echo "Building $OUTPUT ..."

# Remove previous build.
rm -f "$OUTPUT"

# An .xpi is just a zip of the plugin root (without the outer directory).
zip -r "$OUTPUT" \
  manifest.json \
  bootstrap.js \
  content/ \
  icons/

echo "Done: $OUTPUT"
echo ""
echo "To install:"
echo "  1. Open Zotero → Tools → Plugins"
echo "  2. Click the gear icon → Install Plugin From File..."
echo "  3. Select $(pwd)/$OUTPUT"
