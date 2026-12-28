---
lang: en
guide_key: annotate-pdfs
---
# Select text and annotate PDFs

[Documentation](../README.md) · [简体中文](../zh-CN/annotate-pdfs.md)

Start in a PDF with selectable text. Click the PDF page and make sure the reader
is in Normal mode.

## Place native annotations with the keyboard

Start in the original PDF or select text on one page in Visual mode. Press `z` to see colours and annotation commands.

1. Press `zX`, write your text and press `Ctrl+Enter` (also `Cmd+Enter` on Mac) to preview. The plugin looks for space around text, figures and annotations and can reduce the font size for narrow margins. Check the preview, especially on scans or faint artwork.
2. Cycle with `Tab` or `Shift+Tab`, or type a candidate letter. Press `g` and choose a grid cell. Repeat to refine. Move with `hjkl` and fine-tune with the arrow keys.
3. Use `i` to edit, `H/L` for width and `+/-` for font size. Press `Enter` to save. `Esc` exits the grid or cancels the draft.

Use `zx` to choose a position before pressing `Enter` to type. Use `zn` for a standalone note or `za` for a highlight with a comment. For an area, press `zv`, confirm the first corner with `Enter` and position the opposite corner. A text selection starts with a rectangle already drawn. Use `o` to swap corners and `J/K` for height.

Select an existing note, text box or area with `f`, then press `ze` to adjust it. New text boxes are checked for overflow after rendering. If text remains clipped, preview the height correction with `ze` and save with `Enter`. Use Zotero’s native controls for rotated text boxes.

## Edit a highlight or underline

In the original PDF, use `f` to select a single highlight or underline and press `ze`.
Visual mode restores the selected text. Use `h` / `l` for characters, `j` / `k` for lines,
`w` / `b` for words and `o` to switch ends. During range editing, `e` also moves forward
by word. Press `Enter` to update the same annotation or `Esc` to cancel. Its colour,
comments, tags and links are preserved.

Press `Shift+V` to search visible text on the original page. Type a hint or press
`Enter` to move the active end to a match. Press `Enter` again to save. During
search, `Esc` restores the previous selection and keeps the range editor open.

Keep the selection on its original page. Read-only, external and multi-page annotations
cannot be edited this way. If the PDF text layer does not match the saved highlight,
the plugin leaves it unchanged.

## Make a highlight

1. Press `v` to enter Visual mode. Letter hints appear at visible sentence starts.
2. Type a sentence hint to show the words in that sentence. Type the same hint
   again to start at the beginning of the sentence, or choose another hint to
   start at a specific word. Type the letters in lowercase.
3. Extend the selection with `w` / `b` by word or `j` / `k` by line.
   Press `o` to switch which end you are adjusting.
4. Press `z` then `y` to create a yellow highlight. Use `y` alone to copy the
   selected text, or `za` to highlight and open the annotation comment editor.

The indicator at the lower right shows the selected character count as you
adjust the selection and reminds you of `y` to copy, `i` to add a comment,
`z` for annotation colors, and `t` to translate.

While choosing hints, `Esc` backs up one level. When a selection is active, it
exits Visual mode. To place a text caret first, press `c` in Normal mode,
choose a hint, then press `v` from Cursor mode to start selecting there.

## Revisit an annotation

Press `]a` / `[a` in the PDF to select the next / previous annotation.
You can see the selected annotation in the PDF and in the annotation sidebar.
Press `i` or `Enter` to edit its comment. `Enter` inserts a new line in the
editor and `Esc` saves the comment and returns to Normal mode.

Comments autosave after two seconds of inactivity. Closing a tab also triggers
a save. If another editor changed the comment, its changes take priority.
If saving fails on `Esc`, copy your draft before pressing `Esc` again to discard it.
If saving fails during tab close, reopen the same annotation's comment editor
to recover the draft. It stays in memory only for the current plugin session.

With an annotation selected, press `y` for its highlighted text or type `yy`
quickly for its comment. Use `dd` to delete a single editable annotation.
A change of target between keypresses cancels deletion. Where Zotero supports
native undo, press `Ctrl+Z` (`Cmd+Z` on Mac) to restore it.

To filter the annotation sidebar by color, use `Zy` for
yellow, `Zr` for red, `Zg` for green, `Zb` for blue, or `Zp` for purple.
`Za` clears the filter.

## Find and select a visible word with Flash

The Flash bar shows the mode, query, match count and any label prefix on one
line. A second line appears if there is no searchable text, no match, or you
need to narrow the search.

Open **Reader** in the plugin preferences or the `Space p` settings panel.
In Normal mode, `v` / `c` use letter hints by default. Choose **Flash search** to
swap them with `Shift+V` / `Shift+C`. Custom bindings and explicit unbindings take priority.

In Visual or Cursor mode, `/` also opens Flash by default, including during `ze`
range edits. You can turn this shortcut off independently. Normal mode keeps
`/` for full-document search.

With the default settings and the PDF focused, press `Shift+V` (`V`)
and type part of a word or phrase visible in the current pane. Type a result's
hint letters or click its badge to select the full match. Press `Enter` to
choose the match nearest the center of the viewport. You can then extend the
selection, copy it with `y`, or highlight it with `zy`.

Press `Shift+V` again in Visual mode to move the active end of the selection
while keeping its anchor. Press `Esc` to cancel the lookup and restore the
prior selection. For a caret at the start of a match, use `Shift+C` from
Normal or Cursor mode.

Type `giw` to select the word at the active end of a PDF selection.

Press `↑` in an empty Flash field to recall the last accepted query in this
pane. Cancelling a new query leaves the previous one intact.

## Restore the previous selection

Select text with Flash or Visual mode and copy it with `y`. In Normal mode,
press `gv` to restore the range and its direction, then `zy` to highlight it
or `Space i r` to pin the region. Each pane remembers its own selection until
closed. If the original text cannot be verified, return to the page and wait
for the text layer to load before retrying.

## Copy or translate a passage

In PDF Visual mode, press `y` to copy selected text, `yy` to copy the whole
paragraph, or `#` to search for the selection in the PDF.

To translate, install and configure [Translate for Zotero](https://github.com/windingwind/zotero-pdf-translate)
with a version that provides its public translation API. Select text and press
`t`. This sends the selected text to the configured translation service.
A single word uses the dictionary when that option is enabled in Translate for
Zotero. In the popup, use `j` / `k` to scroll, `y` to copy the result, and
`Esc` to return to the selection.

## Underline and restyle annotations

In Visual mode, pause after `z` to see the
color shortcuts. Use a lowercase second key for a highlight or uppercase for
an underline. For example, `zy` makes a yellow highlight and `zY` a yellow
underline.

To select an on-screen annotation directly, press `f` in Normal mode and
type its hint.
With a highlight or underline selected, use the same color chords to change
its color or switch between highlight and underline. Press `Esc` to clear
the annotation selection.
