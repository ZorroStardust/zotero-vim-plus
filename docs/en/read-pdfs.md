---
lang: en
guide_key: read-pdfs
---
# Read and navigate PDFs

[Documentation](../README.md) · [简体中文](../zh-CN/read-pdfs.md)

Click the PDF page to focus the reader. Use Normal mode for the commands below.
If a search box, outline, or note is active, close it or click the PDF again
before entering a reader command.

## Move through a paper

| Keys | Result |
| --- | --- |
| `j` / `k` | Scroll down / up |
| `Ctrl+d` / `Ctrl+u` | Scroll half a page down / up |
| `h` / `l` | Go to the previous / next page |
| `gg` / `G` | Go to the first / last page |
| `5G` | Go to page 5 |
| `Ctrl+o` / `Ctrl+i` | Go back / forward through reading positions |

By default, history stays in the current pane. To follow jumps across PDFs,
enable **Use Ctrl+o / Ctrl+i across PDF tabs** under **Reader** in preferences
or the `Space p` panel. Switch from paper A to B, press `Ctrl+o` to return to A,
then `Ctrl+i` to revisit B. Each window keeps up to 100 positions and skips
closed tabs. Scrolling updates the current position. A new jump after going
back clears the forward history.

Reading history records jumps such as opening an outline entry. To return to an
exact spot after scrolling, set a mark with `ma`. Jump back by typing a backtick
followed by `a`. Press `Space m` to see your marks. To keep them after restart, enable
**Persist marks** in the plugin settings. Saved marks normally go in the
parent item’s Extra field, with device-local storage as a fallback.

## Preview jump history

Press `Space j` in the original PDF view. By default you see the focused pane’s
native history, newest first. Enable cross-tab history to include other open
PDFs in this window. A dot marks your current position.

- Use `j` / `k` or the arrow keys to preview entries, `Ctrl+d` / `Ctrl+u` to
  move half a list, or `gg` / `G` for the first or last entry.
- Press `/` to filter by title or page, such as `p.12`. Press `Esc` to leave
  the search field and keep the filter.
- Press `Enter` or click a row to jump. You can still go forward with `Ctrl+i`.
  Press `Esc` to dismiss the list without moving the PDF or changing tabs.

## Zoom the focused PDF pane

Press `+` or `=` to zoom in and `-` to zoom out. Use `Space z p` to fit a
whole page, `Space z w` to fit the width, and `Space z 0` to reset zoom.
In Zotero 11, resetting PDF zoom fits the width. The other split pane keeps
its current zoom.

## Browse page thumbnails

Press `Space z g` in the original PDF to preview up to nine pages in a 3×3
grid. The dot marks the page you started on. Move the selection with
`h j k l` or the arrow keys, use `Ctrl+d` / `Ctrl+u` to move nine pages, and
`gg` / `G` for the first or last page. Press `Enter` or click a thumbnail to
jump in this pane. Press `Esc` to close without moving. The zoom stays unchanged.

## Pin a page or region

In the original PDF view, pin a page or frame a chart. Each pin opens a new
tab in a floating panel shared by the PDFs in this Zotero window. Keep up to
12 pins per window, including snapshots from read-only files. Completed
snapshots survive closing the source PDF and expire when the window closes.
Pinning leaves annotations untouched.

| Keys | Action |
| --- | --- |
| `Space i p` | Pin this page. In the thumbnail grid, press `p` to pin the selected page without jumping |
| `Space i r` | Frame a region on one page, optionally starting from a Visual or Flash selection |
| `Space i +` / `Space i -` | Zoom and enter Pin mode |
| `Space i f` / `Space i t` | Focus the panel / toggle visibility |
| `Space i n` / `Space i b` | Next / previous pin |
| `Space i c` / `Space i C` | Remove the active pin / repeat within three seconds to clear all |

Move with `hjkl`, fine-tune with the arrows, or use `g` for the grid.
Press `Enter` for the first corner, move to the opposite corner and confirm
with `Enter`. With text selected, the initial frame is already in place.
Use `o` to swap corners and `HJKL` to resize. `Esc` cancels and keeps the old
pin. Drag the title bar to move the pin.

### Find and rename pins

Press `Space i l` and then `/` to search, or press `/` directly in Pin mode.
Combine a custom name, paper title and page number, for example `baseline p.8`.
Cached previews remain available after closing the source PDF.

- Use the arrows to preview snapshots without navigating. Press `Enter` or click a result to select it.
- Press `Esc` to leave the search field while keeping the filter. Use `j/k` to move, `r` to rename and `x` to remove the selected pin. Press `X` twice within three seconds to clear **all** pins in the window, including filtered-out entries.
- Rename the current pin directly with `Space i R` in Normal mode or `r` in Pin mode. Press `Enter` to save, `Esc` to cancel or save an empty name to restore the original title. Names expire with their snapshots. The library title stays unchanged.

### Control the pin panel

Press `Space i f` or click the panel. A green outline indicates Pin mode.
Hold `+` to zoom, then use `hjkl` to pan. Press `Esc` or click the PDF to
resume reading. Each tab remembers its zoom and scroll position. Edit the
`pin` bindings in either the native preferences or floating settings.

| Keys in Pin mode | Action |
| --- | --- |
| `+` or `=`, `-` | Zoom around the centre. Ctrl or Cmd with the mouse wheel zooms around the pointer |
| `z0`, `zw`, `zp` | Reset, fit width, fit content |
| `Ctrl+d/u`, `Ctrl+f/b` | Scroll half a screen or a full screen |
| `gg`, `G`, `0`, `$` | Top, bottom, left edge, right edge |
| `gt` / `gT`, `Tab` / `Shift+Tab`, `1`–`9` | Cycle tabs or select by number. Clicking a tab also selects it |
| `x`, `X` | Remove the active pin or press `X` twice within three seconds to clear all. Click × on any tab to remove it |
| `H/L`, `K/J` | Adjust width or height. You can also drag the lower right corner |
| `f`, `m` | Maximize or restore, move to the next corner |
| `Enter`, `q` | Jump to the source or hide the panel |

## Find where a paper is cited

In the original PDF view, press `Space f r` and type an author, title,
year or citation number. For example, try `Smith 2020` or `15`. Each row shows
the detected citation count and PDF pages. Choose a row with `Ctrl+j` /
`Ctrl+k` or the arrow keys, then press `Enter` to jump to the nearest citation
in the text. Press `Ctrl+o` to return, or `Esc` to cancel the picker.

| In the reference picker | Action |
| --- | --- |
| `Ctrl+b` | Jump to the bibliography entry |
| `Ctrl+y` | Copy the detected reference text |
| `Ctrl+o` | Open the DOI or publication URL when available |
| `Ctrl+s` | Search Google Scholar with the selected reference text |

After jumping with `Enter` or `Ctrl+b`, press `]r` or `[r` in Normal mode to
cycle through the same work's citations in this pane. Counts work too, for
example `2]r`. The picker searches the PDF locally. Only `Ctrl+s` sends the
reference query to Google Scholar.

Results depend on the citations Zotero recognizes. Zotero 11 skips citation
detection for PDFs over 100 pages. If the full scan is unavailable or empty,
the picker can use loaded citations or explicit bibliography links in the PDF.
These results may be incomplete. Scanned images without text or links may
return no results.

## Find a term or a section

- To find text, press `/`, type a query, and press `Enter`. Use `n` / `N` to move
  through matches and `Esc` to close the search.
- To find a section by title, press `Space f h`. If the PDF has an outline, the
  picker starts at your current chapter. Type part of a heading, select it,
  and press `Enter` to jump.
- To browse the outline as a tree, press `Space e`. Use `j` / `k` to move and
  `l` / `h` to expand or collapse a heading. Press `Enter` to jump or `Esc`
  to close the outline.

## Compare two parts of the same PDF

Press `Space -` to open a top/bottom split. Search or jump to a heading in the
new pane while keeping the original view available. Use `Ctrl+j` or `Ctrl+k` to
switch focus between panes. Press `Space -` again to close the split. For a
left/right split, press Space then `|` and use `Ctrl+h` / `Ctrl+l` to move
focus between the two PDF panes.

For facing pages in the focused pane, press `Space s`. Press `Space S` to
switch odd/even pairing. Page pairing follows the physical PDF order, including
cover pages.

## Follow links and find captions

In Zotero 10 Reading Mode you can also use `f`. Teal marks citations, blue marks annotations and gold marks other links. A `›` indicates a preview. Typing filters labels in place. In dense clusters the first letter also expands the region.

In PDF Normal mode, press `f` to show
letter hints on visible links, citations, and annotations. Type the hint to
jump within the paper, select an annotation, or preview a reference or external
link. In a preview, use `Enter` to open the selected target and `Esc` to back
out. For a list of references, use `Ctrl+j` / `Ctrl+k` to move and `Space` to
mark rows. Press `y` to copy the marked references.

To find a figure or table by its caption, press `Space f g`, search by label,
caption text, or page, then press `Enter` on a match. Use these keys to move
by target in reading order:

| Previous / next | Target |
| --- | --- |
| `[f` / `]f` | Figure |
| `[t` / `]t` | Table |
| `[s` / `]s` | Outline heading |
| `[m` / `]m` | Saved Vim mark |
| `[a` / `]a` | Annotation |

While typing in PDF search, use `Ctrl+j` to toggle **Highlight all**,
`Ctrl+k` for **Match case**, or `Ctrl+l` for **Whole words**. In the PDF,
press `:` and run **Toggle body text only** to skip recognized headers,
page numbers, captions, and footnotes in Flash and keyboard selections. Run
the command again to include all selectable text.

## Change the PDF reading theme

In PDF Normal mode, press `Space r t` to open Zotero's Appearance popup.
Press `f` to show letter hints, then type a hint to apply the theme.
Press `Esc` to close the popup. To change the colors of Vim Plus panels
and hints, use [Vim Plus settings](shortcuts.md#run-commands-and-open-settings-from-the-keyboard).

## Read EPUBs, snapshots, and PDF Reading Mode

Click inside an EPUB, web snapshot, or Zotero 10 PDF Reading Mode to scroll
with `j` / `k`. Use `/` and `n` / `N` to search, `gg` / `G` to go to the
beginning or end (first or last page in PDF Reading Mode), or marks to return
to a position. In PDF Reading Mode, press `Space r r` in Normal mode to toggle
the native reflow view for the focused split. Visual and Cursor mode, copy and
translate, text annotations, the outline picker/explorer (`Space f h`, `Space e`),
the caption picker (`Space f g`), Flash hints, and figure/table/bookmark/heading
jumps (`[f` / `]f`, `[t` / `]t`, `[m` / `]m`, `[s` / `]s`) also work in PDF
Reading Mode. Keyboard text selection and annotation workflows are not
available in EPUBs or snapshots.
