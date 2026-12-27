# Zotero Vim Plus

English · [简体中文](README.zh-CN.md) · [Español](README.es-ES.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md) · [Русский](README.ru.md)

<a name="requirements"></a>
<a name="features"></a>

Read and annotate papers with Vim-style keys, then keep typing in Zotero's rich-text
note editor. Supports **Zotero 7–11** on macOS, Linux, and Windows.

Visit the [official Zotero Vim Plus website](https://zorrostardust.github.io/zotero-vim-plus/) to watch the demo, download the plugin, and browse guides in nine languages.

[Download the XPI](https://github.com/ZorroStardust/zotero-vim-plus/releases/latest/download/zoetero-vim-plus.xpi) ·
[Quick start](docs/en/getting-started.md) ·
[Documentation](docs/README.md) ·
[Releases](https://github.com/ZorroStardust/zotero-vim-plus/releases)

[![Zotero Vim Plus demo without audio](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/en.gif)](https://zorrostardust.github.io/zotero-vim-plus/assets/demo/en.gif)

**[v2.2.0](https://github.com/ZorroStardust/zotero-vim-plus/releases/tag/v2.2.0)** · In the original PDF, use `Space f r` to find a cited work, then `[r` / `]r` to revisit its citations. Press `Space z g` for a 3×3 page preview, `Space z p` to fit the page or `Space z w` to fit the width.

## Installation

Download `zoetero-vim-plus.xpi`. In Zotero, open **Tools → Plugins**, click the gear,
and choose **Install Plugin From File…**. Select the XPI and restart if prompted.

Open a PDF and click the page. Try `j` / `k` to scroll, or press `Space` then `/`
to look up shortcuts. To make your first highlight, follow the
[annotation walkthrough](docs/en/annotate-pdfs.md).

<a name="modes"></a>
<a name="normal-mode"></a>
<a name="note-vim-editor"></a>
<a name="cursor-mode"></a>
<a name="visual-mode"></a>
<a name="insert-mode"></a>
<a name="annotation-workflow"></a>
<a name="customising-keybindings"></a>
<a name="settings"></a>

<a name="default-keybindings"></a>

## User guide

[Read and navigate PDFs](docs/en/read-pdfs.md) ·
[Create and edit annotations](docs/en/annotate-pdfs.md) ·
[Find and organize papers](docs/en/manage-library.md) ·
[Edit Zotero notes](docs/en/edit-notes.md) ·
[Look up and customize shortcuts](docs/en/shortcuts.md) ·
[Troubleshoot](docs/en/troubleshooting.md)

<a name="building-from-source"></a>
<a name="architecture-notes"></a>
<a name="todo"></a>

## Development

[Build from source](docs/development.md#building-from-source) ·
[Architecture notes](docs/development.md#architecture-notes) ·
[Previous full README](docs/archive/README.md) ·
[Report an issue](https://github.com/ZorroStardust/zotero-vim-plus/issues)

<a name="license"></a>

## Credits and license

Zotero Vim Plus started as a fork of Alex Fink's [zotero-vim](https://codeberg.org/finktank/zotero-vim).
[Zotero Neo](https://github.com/zhongyangchuwu/Zotero-Neo) grew out of Vim Plus,
and Vim Plus has since ported some features from Neo. Thanks to both projects and their contributors.

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
