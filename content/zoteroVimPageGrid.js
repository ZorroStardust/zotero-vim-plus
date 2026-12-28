/* global Zotero, Components, ZoteroVim */
/* eslint-disable no-unused-vars */

/** A pane-local page picker. Browsing thumbnails never navigates the underlying PDF. */
Object.assign(ZoteroVim, {
  _readerPageGridCurrent(popup) {
    try {
      return popup.state._outlinePicker === popup && !popup.state._disposed
        && popup.overlay.isConnected && this._reflowOutlinePickerCurrent(popup)
        && popup.tabID === popup.win?.Zotero_Tabs?.selectedID;
    } catch (_) { return false; }
  },

  _openReaderPageGrid(state, reader, pdfWin) {
    if (state._outlinePicker) return;
    const zh = this._isZhLocale();
    const app = pdfWin?.PDFViewerApplication;
    const pdfDoc = app?.pdfDocument;
    const viewer = app?.pdfViewer;
    if (!pdfDoc?.numPages || !viewer || this._isReadingModeDocument?.(pdfWin.document)) {
      this._showStatus(state, zh ? '请先打开原始 PDF 视图' : 'Open the original PDF view first');
      return;
    }
    this._stopSmoothHoldScroll(state, pdfWin);
    this._clearMarkKey(state);
    const win = reader._window || reader._iframe?.ownerDocument?.defaultView;
    const doc = pdfWin.document;
    const make = tag => doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
    const overlay = make('div');
    overlay.id = 'zv-page-grid';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;display:grid;place-items:center;'
      + 'background:rgba(0,0,0,.65);font:13px/1.4 sans-serif;color:var(--zv-theme-text,#cdd6f4);';
    const panel = make('div');
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', zh ? '页面缩略图' : 'Page thumbnails');
    panel.style.cssText = 'width:min(94vw,90vh);height:94vh;padding:12px;box-sizing:border-box;'
      + 'display:flex;flex-direction:column;gap:8px;border-radius:10px;outline:none;'
      + 'background:var(--zv-theme-surface,#1e1e2e);box-shadow:0 12px 42px #0008;';
    const heading = make('div');
    heading.setAttribute('aria-live', 'polite');
    heading.style.cssText = 'font-weight:600;font-variant-numeric:tabular-nums;';
    const grid = make('div');
    grid.style.cssText = 'flex:1;min-height:0;display:grid;gap:8px;'
      + 'grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(3,minmax(0,1fr));';
    const status = make('div');
    status.style.cssText = 'font-size:11px;color:var(--zv-theme-muted,#a6adc8);';
    status.textContent = zh
      ? 'hjkl 移动 · Ctrl+d/u 翻九页 · gg/G 首末页 · p 固定 · Enter 跳转 · Esc 取消'
      : 'hjkl move · Ctrl+d/u ±9 · gg/G first/last · p pin · Enter jump · Esc cancel';
    for (const node of [heading, grid, status]) panel.appendChild(node);
    overlay.appendChild(panel);
    const selected = Math.min(pdfDoc.numPages - 1, Math.max(0, (viewer.currentPageNumber || 1) - 1));
    // Share the picker's focus and keyboard guards, including native shortcut suppression.
    const popup = { state, reader, pdfWin, pdfDoc, doc, win, tabID: win?.Zotero_Tabs?.selectedID,
      overlay, grid, input: panel, heading, status, make, zh, selected, initial: selected,
      start: Math.max(0, Math.min(selected - 4, pdfDoc.numPages - 9)),
      cells: new Map(), cache: new Map(), pending: null };
    state._outlinePicker = popup;
    overlay.addEventListener('mousedown', event => {
      if (event.target === overlay && state._outlinePicker === popup) {
        this._closeReaderOutlinePicker(state);
      }
    });
    overlay.addEventListener('wheel', event => event.preventDefault(),
      Components.utils.cloneInto({ passive: false }, pdfWin));
    (doc.body || doc.documentElement).appendChild(overlay);
    panel.focus();
    this._renderReaderPageGrid(popup);
  },

  /** Keep the selection in a stable three-column window until it crosses an edge. */
  _onReaderPageGridKey(popup, key) {
    if (!this._readerPageGridCurrent(popup)) {
      this._closeReaderOutlinePicker(popup.state, false);
      return;
    }
    if (!key) return;
    if (key === 'p') {
      this._closeReaderOutlinePicker(popup.state);
      this._pinReaderTarget(popup.state, popup.pdfWin, popup.selected);
      return;
    }
    if (key === 'enter' || key === 'return') {
      this._jumpReaderPageGrid(popup);
      return;
    }
    const first = key === 'g' && popup.gPending;
    popup.gPending = key === 'g' && !first;
    const moves = { h: -1, l: 1, j: 3, k: -3, arrowleft: -1, arrowright: 1,
      arrowdown: 3, arrowup: -3, 'ctrl+d': 9, 'ctrl+u': -9, pagedown: 9, pageup: -9 };
    const last = popup.pdfDoc.numPages - 1;
    const delta = moves[key];
    if (!first && key !== 'G' && !Number.isInteger(delta)) return;
    const target = first ? 0 : key === 'G' ? last : popup.selected + delta;
    popup.selected = Math.max(0, Math.min(last, target));
    if (first || key === 'G' || Math.abs(delta) === 9) {
      popup.start = first ? 0 : key === 'G' ? last - 8 : popup.start + delta;
    } else if (popup.selected < popup.start) popup.start -= 3;
    else if (popup.selected >= popup.start + 9) popup.start += 3;
    popup.start = Math.max(0, Math.min(last - 8, popup.start));
    this._renderReaderPageGrid(popup);
  },

  _renderReaderPageGrid(popup) {
    const { selected, start, cells, grid, make, zh, pdfDoc, cache } = popup;
    popup.heading.textContent = (zh ? '页面缩略图   ' : 'Page thumbnails   ')
      + (selected + 1) + ' / ' + pdfDoc.numPages;
    if (cells.keys().next().value !== start) {
      const job = popup.pending;
      if (job && (job.index < start || job.index >= start + 9)) {
        popup.pending = null;
        try { job.task?.cancel(); } catch (_) {}
      }
      cells.clear();
      while (grid.firstChild) grid.removeChild(grid.firstChild);
      for (let index = start; index < Math.min(start + 9, pdfDoc.numPages); index++) {
        const cell = make('div');
        cell.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:3px;'
          + 'padding:4px;border:2px solid transparent;border-radius:6px;cursor:pointer;';
        const preview = make('div');
        preview.style.cssText = 'width:100%;min-height:0;flex:1;display:grid;place-items:center;'
          + 'grid-template: minmax(0,1fr) / minmax(0,1fr);overflow:hidden;';
        const label = make('div');
        label.style.cssText = 'font-size:11px;font-variant-numeric:tabular-nums;';
        label.textContent = (index === popup.initial ? '● ' : '') + (index + 1);
        if (cache.has(index)) {
          const canvas = cache.get(index);
          cache.delete(index);
          cache.set(index, canvas);
          preview.appendChild(canvas);
        } else preview.textContent = '…';
        cell.appendChild(preview);
        cell.appendChild(label);
        cell.addEventListener('click', () => {
          if (!this._readerPageGridCurrent(popup)) return;
          popup.selected = index;
          this._jumpReaderPageGrid(popup);
        });
        grid.appendChild(cell);
        cells.set(index, { cell, preview });
      }
    }
    for (const [index, { cell }] of cells) {
      cell.style.backgroundColor = index === selected
        ? 'var(--zv-theme-selected,#45475a)' : 'var(--zv-theme-control,#313244)';
      cell.style.borderColor = index === selected ? 'var(--zv-theme-accent,#89b4fa)' : 'transparent';
    }
    this._loadReaderPageThumbnail(popup);
  },

  /** Render one small page at a time, nearest first. Never touch Zotero's sidebar queue.
   * A changed window can keep an in-flight page if it still has a visible cell. */
  async _loadReaderPageThumbnail(popup) {
    if (popup.pending || !this._readerPageGridCurrent(popup)) return;
    const { cells, cache, selected, pdfDoc, pdfWin } = popup;
    const index = [...cells.keys()].filter(i => !cache.has(i) && !cells.get(i).failed)
      .sort((a, b) => Math.abs(a - selected) - Math.abs(b - selected))[0];
    if (index === undefined) return;
    const job = popup.pending = { index };
    const current = () => popup.pending === job && this._readerPageGridCurrent(popup);
    let canvas;
    try {
      const page = await this._readerPdfPage(pdfDoc, index);
      if (!current()) return;
      const cu = Components.utils;
      const rotation = ((page.rotate || 0)
        + (pdfWin.PDFViewerApplication.pdfViewer.pagesRotation || 0)) % 360;
      const viewportAt = scale => page.getViewport(cu.cloneInto({ scale, rotation }, pdfWin));
      const full = viewportAt(1);
      const viewport = viewportAt(420 / Math.max(full.width, full.height));
      canvas = popup.make('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;';
      // Keep PDF.js's PageViewport prototype and the canvas context in their original realm.
      const options = cu.cloneInto({}, pdfWin);
      const target = cu.waiveXrays?.(options) || options;
      target.viewport = viewport;
      target.canvasContext = canvas.getContext('2d');
      job.task = page.render(options);
      await job.task.promise;
      if (!current()) return;
      const { preview } = cells.get(index);
      preview.textContent = '';
      preview.appendChild(canvas);
      cache.set(index, canvas);
      if (cache.size > 18) {
        const oldest = cache.keys().next().value;
        cache.get(oldest).width = 0;
        cache.delete(oldest);
      }
    } catch (e) {
      if (current()) {
        Zotero.debug('[ZoteroVim] page thumbnail: ' + e);
        const cell = cells.get(index);
        cell.failed = true;
        cell.preview.textContent = popup.zh ? '无预览' : 'No preview';
      }
    } finally {
      if (canvas && cache.get(index) !== canvas) {
        try { canvas.width = 0; } catch (_) {} // The PDF iframe may already be gone.
      }
      if (popup.pending === job) {
        popup.pending = null;
        this._loadReaderPageThumbnail(popup);
      }
    }
  },

  _jumpReaderPageGrid(popup) {
    if (!this._readerPageGridCurrent(popup)) return;
    const viewer = popup.pdfWin.PDFViewerApplication.pdfViewer;
    const pageNumber = popup.selected + 1;
    try {
      if (viewer.scrollPageIntoView) {
        viewer.scrollPageIntoView(Components.utils.cloneInto({ pageNumber }, popup.pdfWin));
      } else viewer.currentPageNumber = pageNumber;
    } catch (e) {
      Zotero.debug('[ZoteroVim] page grid jump: ' + e);
      popup.status.textContent = popup.zh ? '跳转失败 · Esc 返回' : 'Jump failed · Esc back';
      return;
    }
    this._clearReaderJumpCue(popup.state, popup.pdfWin);
    this._completeReaderPickerJump(popup);
  },

  _disposeReaderPageGrid(popup) {
    const job = popup.pending;
    popup.pending = null;
    try { job?.task?.cancel(); } catch (_) {}
    for (const canvas of popup.cache.values()) {
      try { canvas.width = 0; } catch (_) {}
    }
    popup.cache.clear();
    popup.cells.clear();
  },
});
