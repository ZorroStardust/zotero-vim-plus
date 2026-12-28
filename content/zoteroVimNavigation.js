/* global Zotero, Components, ZoteroVim */
/* eslint-disable no-unused-vars */

// Temporary reading aids. No changes to the Zotero database.
Object.assign(ZoteroVim, {
  // ── Last Visual selection ────────────────────────────────────────────────

  /** Store page-local span numbers, not live ranges from a recycled text layer. */
  _rememberReaderVisual(state, pdfWin, keys = null) {
    if (state._disposed || state.mode !== 'visual' || state.hintMode || state.annotationRangeEdit
        || !pdfWin) return;
    try {
      const doc = pdfWin.document;
      const reflow = !!this._isReadingModeDocument?.(doc);
      if (!reflow && !pdfWin.PDFViewerApplication?.pdfViewer) return;
      const ordered = state._orderedVisual;
      if (ordered && (ordered.pdfWin !== pdfWin || ordered.remembered)) return;
      const visual = ordered || this._readerVisualEndpoints(state, pdfWin);
      if (!visual) return;
      const text = ordered?.text ?? this._readerSelectedText(state, pdfWin);
      if (!text.trim()) return;
      const spans = reflow ? this._reflowTextSpans(pdfWin) : null;
      if (!reflow) keys ||= this._readingOrderKeys(doc, state);
      const describe = ({ node, offset }) => {
        if (!node.isConnected || offset < 0 || offset > node.length) return null;
        const item = keys?.byNode.get(node);
        const index = spans ? spans.findIndex(s => s.textNode === node) : item?.domIndex;
        if (!Number.isInteger(index) || index < 0) return null;
        return { index, page: item?.pageIdx, offset, data: node.data };
      };
      const anchor = describe(visual.anchor);
      const focus = describe(visual.focus);
      if (!anchor || !focus) return;
      const word = visual.wordAnchor;
      const start = word && describe(word.start);
      const end = word && describe(word.end);
      (state._lastVisual ||= new WeakMap()).set(doc, {
        anchor, focus, text, reflow, start, end, body: !!state._readerBodyText,
        source: pdfWin.PDFViewerApplication?.pdfDocument,
      });
      if (ordered) ordered.remembered = true;
    } catch (e) { Zotero.debug('[ZoteroVim] remember selection: ' + e); }
  },

  /** Validate both endpoints and the complete text before changing the selection. */
  _restoreReaderVisual(state, pdfWin) {
    if (!this.isModeEnabled('visual') || state.mode !== 'normal') return;
    const doc = pdfWin.document;
    const last = state._lastVisual?.get(doc);
    const zh = this._isZhLocale();
    if (!last) {
      this._showStatus(state, zh ? '当前窗格没有上次选区' : 'No previous selection in this pane');
      return;
    }
    const fail = () => this._showStatus(state, zh
      ? '无法核对原文，请回到原页面再试' : 'Cannot verify selection. Return to the original page.');
    try {
      const { reflow, source } = last;
      if (reflow !== !!this._isReadingModeDocument?.(doc)
          || source !== pdfWin.PDFViewerApplication?.pdfDocument
          || last.body !== !!state._readerBodyText) return fail();
      const keys = reflow ? null : this._readingOrderKeys(doc, state);
      const spans = reflow ? this._reflowTextSpans(pdfWin) : null;
      const locate = point => {
        if (!point) return null;
        const node = reflow ? spans[point.index]?.textNode : keys.items.find(it =>
          it.pageIdx === point.page && it.domIndex === point.index)?.node;
        return node?.isConnected && node.data === point.data ? { node, offset: point.offset } : null;
      };
      const anchor = locate(last.anchor);
      const focus = locate(last.focus);
      if (!anchor || !focus) return fail();
      if (reflow) {
        const range = doc.createRange();
        const [a, b] = this._reflowComparePointers(anchor, focus) <= 0
          ? [anchor, focus] : [focus, anchor];
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
        if (range.toString() !== last.text) return fail();
      } else if (this._readerVisualRuns(doc, anchor, focus, keys)?.text !== last.text) return fail();
      const start = locate(last.start);
      const end = locate(last.end);
      const wordAnchor = start && end ? { start, end } : null;
      if (!this._applyReaderVisualSelection(state, pdfWin, anchor, focus, { keys, wordAnchor })) {
        return fail();
      }
      state.activePdfWin = pdfWin;
      this._setMode(state, 'visual');
      const el = focus.node.parentElement;
      const rect = el?.getBoundingClientRect?.();
      if (rect && (rect.top < 0 || rect.bottom > pdfWin.innerHeight
          || rect.left < 0 || rect.right > pdfWin.innerWidth)) {
        el.scrollIntoView(Components.utils.cloneInto({ block: 'center', inline: 'nearest' }, pdfWin));
      }
      this._updateVisualCursor(state, pdfWin);
    } catch (e) {
      Zotero.debug('[ZoteroVim] restore selection: ' + e);
      fail();
    }
  },

  // ── PDF preview rendering ────────────────────────────────────────────────

  _readerPreviewElements(doc) {
    return (tag, parent, css) => {
      const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
      node.style.cssText = css;
      parent.appendChild(node);
      return node;
    };
  },

  _cancelReaderPreview(owner) {
    const job = owner.previewJob;
    owner.previewJob = null;
    try { job?.task?.cancel(); } catch (_) {}
    try { if (owner.canvas) owner.canvas.width = 0; } catch (_) {}
    owner.canvas = null;
  },

  /**
   * Render a page or PDF-coordinate crop without scrolling. PDF.js receives
   * its own realm's viewport and canvas, even when previewing another tab.
   */
  async _renderReaderPreview(owner, sourceWin, index, rect, limit, current) {
    this._cancelReaderPreview(owner);
    const job = owner.previewJob = {};
    const valid = () => owner.previewJob === job && current();
    const { preview, zh, doc } = owner;
    preview.textContent = zh ? '正在载入…' : 'Loading…';
    let canvas;
    try {
      const app = sourceWin.PDFViewerApplication;
      const pdf = app.pdfDocument;
      const page = await this._readerPdfPage(pdf, index);
      if (!valid() || sourceWin.PDFViewerApplication.pdfDocument !== pdf) return;
      const clone = value => Components.utils.cloneInto(value, sourceWin);
      const rotation = ((page.rotate || 0) + (app.pdfViewer.pagesRotation || 0)) % 360;
      const viewportAt = scale => page.getViewport(clone({ scale, rotation }));
      const full = viewportAt(1);
      const [x1, y1, x2, y2] = rect ? full.convertToViewportRectangle(clone(rect))
        : [0, 0, full.width, full.height];
      const width = Math.abs(x2 - x1), height = Math.abs(y2 - y1);
      if (!(width > 0 && height > 0)) throw new Error('Empty PDF crop');
      const scale = Math.min(5, limit / Math.max(width, height));
      const viewport = viewportAt(scale);
      canvas = sourceWin.document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      const options = clone({});
      const target = Components.utils.waiveXrays?.(options) || options;
      target.viewport = viewport;
      target.canvasContext = canvas.getContext('2d');
      if (rect) target.transform = clone([1, 0, 0, 1, -Math.min(x1, x2) * scale,
        -Math.min(y1, y2) * scale]);
      job.task = page.render(options);
      await job.task.promise;
      if (!valid() || sourceWin.PDFViewerApplication.pdfDocument !== pdf) return;
      let display = canvas;
      if (doc !== sourceWin.document) {
        display = doc.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
        display.width = canvas.width;
        display.height = canvas.height;
        display.getContext('2d').drawImage(canvas, 0, 0);
      }
      display.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;';
      preview.textContent = '';
      preview.appendChild(display);
      owner.canvas = display;
      return viewport;
    } catch (e) {
      if (valid()) {
        preview.textContent = zh ? '预览不可用' : 'Preview unavailable';
        Zotero.debug('[ZoteroVim] PDF preview: ' + e);
      }
    } finally {
      if (canvas && canvas !== owner.canvas) {
        try { canvas.width = 0; } catch (_) {}
      }
      if (owner.previewJob === job) owner.previewJob = null;
    }
  },

  // ── Window-scoped PDF pins ───────────────────────────────────────────────

  _pinGroups: new WeakMap(),

  /** Keep completed snapshots in the host document, independent of PDF iframe lifetime. */
  _readerPins(state, create = false) {
    const reader = state.reader;
    const win = reader._window || reader._iframe?.ownerDocument?.defaultView || reader;
    let group = this._pinGroups.get(win);
    if (!group && create) {
      group = { win, items: [], corner: 0 };
      this._pinGroups.set(win, group);
    }
    return group;
  },

  _savePinPosition(pin) {
    if (!pin?.item || !pin.canvas || pin.panel.style.display === 'none') return;
    pin.item.left = pin.scroll.scrollLeft;
    pin.item.top = pin.scroll.scrollTop;
  },

  /** Detach only the visible surface. In-flight snapshots belong to their source reader. */
  _detachReaderPin(pin) {
    if (!pin) return;
    const { state, group } = pin;
    if (group.panel === pin) group.panel = null;
    state._readerPin = null;
    clearTimeout(pin.timer);
    this._cancelReaderPreview(pin.hd);
    try { this._savePinPosition(pin); } catch (_) {}
    try { pin.doc.removeEventListener('pointerdown', pin.outside, true); } catch (_) {}
    try { pin.panel.remove(); } catch (_) {}
    this._cancelReaderPreview(pin);
  },

  _clearReaderPin(state) {
    const group = state._readerPin?.group || this._readerPins(state);
    this._detachReaderPin(state._readerPin);
    if (!group) return;
    for (const item of [...group.items]) {
      if (item.loading === state) this._removePin(group, item);
    }
  },

  _removePin(group, item) {
    const index = group.items.indexOf(item);
    if (index < 0) return;
    group.items.splice(index, 1);
    group.confirm = 0;
    this._cancelReaderPreview(item);
    item.loading = null;
    if (group.active === item) group.active = group.items[index] || group.items.at(-1);
    if (!group.items.length) {
      this._detachReaderPin(group.panel);
      this._pinGroups.delete(group.win);
    } else if (group.panel) this._displayPin(group.panel);
  },

  _syncReaderPin(state) {
    const group = this._readerPins(state);
    if (!group?.active) return;
    const { reader } = state;
    const pin = state._readerPin;
    if (reader.tabID && group.win.Zotero_Tabs?.selectedID !== reader.tabID) {
      if (pin) this._detachReaderPin(pin);
      return;
    }
    if (pin) {
      try {
        const w = pin.pdfWin;
        if (pin.panel.isConnected && w.PDFViewerApplication.pdfDocument === pin.source
            && this._readerSplitForWindow(reader, w)?.view === pin.view) {
          if (pin.width !== w.innerWidth || pin.height !== w.innerHeight) this._layoutReaderPin(pin);
          return;
        }
      } catch (_) {}
      this._detachReaderPin(pin);
      return;
    }
    if (!group.hidden && !state._disposed) this._mountPin(state, state.activePdfWin, group);
  },

  /** Copy pixels into the selected pane. Never insert a host node into PDF content. */
  _paintPin(pin, bitmap) {
    const canvas = pin.canvas || pin.doc.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (bitmap.ownerDocument === pin.doc) {
      ctx.drawImage(bitmap, 0, 0);
    } else {
      // A content canvas cannot draw a privileged chrome canvas directly.
      const pixels = bitmap.getContext('2d').getImageData(0, 0, bitmap.width, bitmap.height);
      const local = ctx.createImageData(bitmap.width, bitmap.height);
      local.data.set(Components.utils.cloneInto(pixels.data, pin.pdfWin));
      ctx.putImageData(local, 0, 0);
    }
    if (!pin.canvas) {
      canvas.style.cssText = 'display:block;width:100%;height:100%;';
      pin.preview.textContent = '';
      pin.preview.appendChild(canvas);
      pin.canvas = canvas;
    }
  },

  _displayPin(pin) {
    const { group, tabs, zh } = pin;
    const item = group.active;
    this._savePinPosition(pin);
    if (pin.item !== item || !pin.canvas) {
      this._cancelReaderPreview(pin.hd);
      this._cancelReaderPreview(pin);
      pin.item = item;
      pin.index = item.index;
      pin.preview.textContent = zh ? '正在载入…' : 'Loading…';
      if (item.canvas) {
        try {
          this._paintPin(pin, item.canvas);
        } catch (e) {
          pin.preview.textContent = zh ? '预览不可用' : 'Preview unavailable';
          Zotero.debug('[ZoteroVim] display pin: ' + e);
        }
      }
    }
    const add = this._readerPreviewElements(pin.doc);
    tabs.textContent = '';
    tabs.style.display = group.items.length > 1 ? 'flex' : 'none';
    let selected;
    group.items.forEach((entry, i) => {
      const active = entry === item;
      const tab = add('div', tabs, 'flex:none;display:flex;align-items:center;'
        + 'border-bottom:2px solid ' + (active ? '#2cc6ae' : 'transparent') + ';'
        + (active ? 'background:#80808038;font-weight:bold;' : ''));
      const name = add('button', tab, 'font:inherit;padding:4px;max-width:145px;overflow:hidden;'
        + 'white-space:nowrap;text-overflow:ellipsis;background:none;color:inherit;border:0;cursor:pointer;');
      name.type = 'button';
      name.textContent = (i + 1) + ' · p.' + (entry.index + 1) + ' ' + (entry.name || entry.title);
      name.title = entry.title + ' · p.' + (entry.index + 1);
      name.setAttribute('aria-pressed', String(active));
      name.addEventListener('click', () => this._selectPin(pin, entry));
      const remove = add('button', tab, 'padding:3px;background:none;color:inherit;border:0;cursor:pointer;');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = (zh ? '移除 ' : 'Remove ') + name.title;
      remove.addEventListener('click', () => this._removePin(group, entry));
      if (active) selected = tab;
    });
    this._layoutReaderPin(pin);
    if (selected) tabs.scrollLeft = selected.offsetLeft - tabs.offsetLeft;
    pin.scroll.scrollLeft = item.left || 0;
    pin.scroll.scrollTop = item.top || 0;
  },

  _selectPin(pin, item) {
    if (!pin.group.items.includes(item)) return;
    pin.group.active = item;
    pin.group.confirm = 0;
    this._displayPin(pin);
  },

  _focusPin(pin, focused) {
    if (focused && (pin.state.mode !== 'normal' || pin.state._outlinePicker
        || pin.state._placement || pin.state._readerFlash)) return;
    if (focused) {
      this._stopSmoothHoldScroll(pin.state, pin.pdfWin);
      clearTimeout(pin.state.keyTimeout);
      pin.state.countBuffer = '';
      this._cancelSpacekeys(pin.state);
      pin.state.keyBuffer = '';
      pin.pdfWin.focus();
    }
    pin.focused = focused;
    pin.buffer = '';
    pin.group.confirm = 0;
    pin.panel.style.outline = focused ? '2px solid #2cc6ae' : '';
    this._pinTitle(pin);
  },

  _pinTitle(pin) {
    const { group, item, label, focused } = pin;
    label.textContent = (focused ? '● PIN ' : 'Pin ') + (group.items.indexOf(item) + 1)
      + '/' + group.items.length + ' · p.' + (item.index + 1) + ' · '
      + Math.round(item.zoom * 100) + '% · ' + (item.name || item.title);
    label.title = item.title + (pin.zh ? ' · 拖动以移动' : ' · Drag to move');
  },

  /** Keep the point under the mouse (or the viewport centre) fixed during zoom. */
  _layoutReaderPin(pin, anchor = null) {
    const { panel, preview, scroll, pdfWin, group, item } = pin;
    const width = pin.width = pdfWin.innerWidth || 800;
    const height = pin.height = pdfWin.innerHeight || 600;
    const w = Math.min(width - 12, group.max ? width : group.w || Math.min(440, width * .55));
    const h = Math.min(height - 12, group.max ? height : group.h || Math.max(170, height * .55));
    panel.style.width = w + 'px';
    panel.style.height = h + 'px';
    const x = group.x ?? ([0, 1].includes(group.corner) ? width - w - 16 : 16);
    const y = group.y ?? ([1, 2].includes(group.corner) ? height - h - 16 : 16);
    panel.style.left = Math.max(6, Math.min(x, width - w - 6)) + 'px';
    panel.style.top = Math.max(6, Math.min(y, height - h - 6)) + 'px';
    const cw = scroll.clientWidth || w - 14, ch = scroll.clientHeight || h - 44;
    const ratio = item.canvas ? item.canvas.width / item.canvas.height : 1;
    const fit = Math.min(cw, ch * ratio);
    if (item.fitWidth) item.zoom = cw / fit;
    pin.zoom = item.zoom;
    const pw = Math.round(fit * item.zoom), ph = Math.round(pw / ratio);
    preview.style.width = pw + 'px';
    preview.style.height = ph + 'px';
    preview.style.margin = Math.max(0, (ch - ph) / 2) + 'px auto 0';
    if (anchor && pin.pw && pin.ph) {
      const { x, y } = anchor;
      scroll.scrollLeft = ((scroll.scrollLeft || 0) + x - Math.max(0, (cw - pin.pw) / 2))
        * pw / pin.pw - x;
      scroll.scrollTop = ((scroll.scrollTop || 0) + y - Math.max(0, (ch - pin.ph) / 2))
        * ph / pin.ph - y;
    }
    pin.pw = pw;
    pin.ph = ph;
    this._pinTitle(pin);
    clearTimeout(pin.timer);
    const limit = Math.min(3200, Math.ceil(Math.max(pw, ph) * (pdfWin.devicePixelRatio || 1)));
    if (pin.canvas && limit > Math.max(pin.canvas.width, pin.canvas.height) * 1.1) {
      pin.timer = setTimeout(() => {
        this._sharpenPin(pin, item, limit).catch(e => Zotero.debug('[ZoteroVim] sharpen pin: ' + e));
      }, 160);
    }
  },

  _pinOrigin(group, item) {
    for (const state of this._readerState.values()) {
      if (state._disposed || this._readerPins(state) !== group
          || state.reader.itemID !== item.itemID) continue;
      const view = this._readerSplitView(state.reader, item.primary);
      const target = this._liveReaderView(view) ? view : state.reader._internalReader?._primaryView;
      if (target?._iframeWindow?.PDFViewerApplication?.pdfDocument) return { state, view: target };
    }
  },

  /** Only the visible panel needs a higher resolution than the bounded base snapshot. */
  async _sharpenPin(pin, item, limit) {
    const live = () => pin.group.panel === pin && pin.item === item && !pin.group.hidden;
    if (!live()) return;
    const win = this._pinOrigin(pin.group, item)?.view._iframeWindow;
    if (!win) return;
    const hd = pin.hd;
    const done = await this._renderReaderPreview(hd, win, item.index, item.rect, limit, live);
    if (done && live() && hd.canvas) {
      this._paintPin(pin, hd.canvas);
      this._cancelReaderPreview(hd);
    }
  },

  async _jumpPin(pin) {
    const { item, group } = pin;
    this._focusPin(pin, false);
    if (group.max) {
      group.max = false;
      this._layoutReaderPin(pin);
    }
    try {
      let origin = this._pinOrigin(group, item);
      if (!origin && group.win === Zotero.getMainWindow()) {
        await Zotero.Reader.open(item.itemID);
        for (let i = 0; !origin && i < 40; i++) {
          await new Promise(resolve => setTimeout(resolve, 100));
          origin = this._pinOrigin(group, item);
        }
      }
      if (!origin || group.active !== item) throw new Error('Source unavailable');
      const { state, view } = origin;
      const { reader } = state;
      const tabs = group.win.Zotero_Tabs;
      if (reader.tabID && tabs?.selectedID !== reader.tabID) await tabs.select(reader.tabID);
      if (state._disposed || group.active !== item || this._pinOrigin(group, item)?.view !== view
          || (reader.tabID && tabs?.selectedID !== reader.tabID)) return;
      const loc = item.rect ? { dest: [item.index, { name: 'XYZ' },
        Math.min(item.rect[0], item.rect[2]), Math.max(item.rect[1], item.rect[3]), null] }
        : { pageIndex: item.index };
      await view.navigate(Components.utils.cloneInto(loc, reader._iframeWindow));
      if (state._disposed || group.active !== item) return;
      state.activePdfWin = view._iframeWindow;
      state.activePdfWin.focus();
      if (item.rect) {
        const page = state.activePdfWin.PDFViewerApplication.pdfViewer.getPageView(item.index);
        if (page?.div) this._showReaderJumpCue(state, state.activePdfWin, page, item.rect);
      }
      this._trackReaderJump(reader, state, state.activePdfWin, true);
    } catch (e) {
      Zotero.debug('[ZoteroVim] pin source: ' + e);
      this._showStatus(group.panel?.state || pin.state, pin.zh ? '无法打开来源' : 'Source unavailable');
    }
  },

  /** Resolve the Pin table separately. Space can still start a Normal leader chord. */
  _readerPinKey(state, pdfWin, event) {
    const pin = state._readerPin;
    if (!pin?.focused) return false;
    if (pin.pdfWin !== pdfWin || state.mode !== 'normal') {
      this._focusPin(pin, false);
      return false;
    }
    const key = event.key === 'Tab' && event.shiftKey && !event.ctrlKey && !event.metaKey
      ? 'shift+tab' : this._keyString(event);
    if (!key) return false;
    const bindings = this.getBindings();
    const prefix = 'pin:' + (Date.now() < pin.until ? pin.buffer : '');
    const lookup = prefix + key;
    const action = bindings[lookup] || bindings['pin:' + key];
    const pending = !bindings[lookup] && Object.keys(bindings).some(k =>
      this._bindingMatchesPrefix(k, 'pin:', lookup.slice(4)));
    if (!action && (key === ' ' || /^(ctrl|alt)\+/.test(key))
        && !pending) {
      this._focusPin(pin, false);
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    pin.buffer = '';
    if (pending) {
      pin.buffer = lookup.slice(4);
      pin.until = Date.now() + 1200;
      return true;
    }
    if (event.repeat && !/^(scroll|halfPage|fullPage|zoom|pin(Narrow|Widen|Grow|Shorten))/.test(action)) {
      return true;
    }
    if (action !== 'clearAllReaderPins') pin.group.confirm = 0;
    if (action) this._readerPinCommand(state, pdfWin, action);
    else if (key === 'escape') this._focusPin(pin, false);
    return true;
  },

  _readerPinCommand(state, pdfWin, action, anchor = null) {
    if (action === 'pinReaderPage') {
      return this._pinReaderTarget(state, pdfWin, pdfWin.PDFViewerApplication?.pdfViewer
        ?.currentPageNumber - 1);
    }
    const group = this._readerPins(state);
    if (!group?.active) {
      this._showStatus(state, this._isZhLocale() ? '请先固定页面或区域' : 'Pin a page or region first');
      return;
    }
    if (action === 'readerPinPicker' || action === 'renameReaderPin') {
      return this._openReaderJumpPicker(state, state.reader, pdfWin, group, action === 'renameReaderPin');
    }
    const pin = this._mountPin(state, pdfWin, group);
    if (!pin) {
      this._showStatus(state, this._isZhLocale() ? '请先打开原始 PDF 视图' : 'Open the original PDF view first');
      return;
    }
    const { scroll, item, panel, zh } = pin;
    if (action !== 'clearAllReaderPins') group.confirm = 0;
    if (action === 'exitMode') return this._focusPin(pin, false);
    if (action === 'clearAllReaderPins') {
      if (!(Date.now() < group.confirm)) {
        group.confirm = Date.now() + 3000;
        this._showStatus(state, zh ? '再按一次清除全部固定内容' : 'Repeat to remove all pins', 3000);
        return;
      }
      this._detachReaderPin(pin);
      for (const entry of [...group.items]) this._removePin(group, entry);
      this._showStatus(state, zh ? '已清空' : 'Pins cleared');
      return;
    }
    if (action === 'clearReaderPin') return this._removePin(group, item);
    if (action === 'toggleReaderPin' && !group.hidden) {
      this._savePinPosition(pin);
      this._focusPin(pin, false);
      group.hidden = true;
      panel.style.display = 'none';
      return;
    }
    if (group.hidden) {
      group.hidden = false;
      panel.style.display = 'flex';
      this._displayPin(pin);
    }
    if (action === 'toggleReaderPin') return;
    if (action === 'focusReaderPin') return this._focusPin(pin, true);
    if (action === 'pinSource') return this._jumpPin(pin);
    const items = group.items;
    if (action.startsWith('pinSlot')) return this._selectPin(pin, items[Number(action.slice(7)) - 1]);
    if (action === 'prevReaderPin' || action === 'nextReaderPin') {
      const step = action === 'prevReaderPin' ? -1 : 1;
      return this._selectPin(pin, items[(items.indexOf(item) + step + items.length) % items.length]);
    }
    if (action.startsWith('zoom')) {
      if (!pin.focused) this._focusPin(pin, true);
      item.fitWidth = action === 'zoomFitWidth';
      const delta = action === 'zoomReaderPinIn' ? .5 : action === 'zoomReaderPinOut' ? -.5 : 0;
      item.zoom = delta ? Math.min(12, Math.max(1, item.zoom + delta)) : 1;
      this._layoutReaderPin(pin, delta ? anchor || {
        x: (scroll.clientWidth || 0) / 2, y: (scroll.clientHeight || 0) / 2,
      } : null);
      return;
    }
    const half = scroll.clientHeight / 2;
    switch (action) {
      case 'scrollLeft': scroll.scrollLeft -= 42; return;
      case 'scrollRight': scroll.scrollLeft += 42; return;
      case 'scrollUp': scroll.scrollTop -= 42; return;
      case 'scrollDown': scroll.scrollTop += 42; return;
      case 'halfPageDown': scroll.scrollTop += half; return;
      case 'halfPageUp': scroll.scrollTop -= half; return;
      case 'fullPageDown': scroll.scrollTop += half * 2; return;
      case 'fullPageUp': scroll.scrollTop -= half * 2; return;
      case 'pinTop': scroll.scrollTop = 0; return;
      case 'pinBottom': scroll.scrollTop = scroll.scrollHeight; return;
      case 'pinLeftEdge': scroll.scrollLeft = 0; return;
      case 'pinRightEdge': scroll.scrollLeft = scroll.scrollWidth; return;
      case 'pinMaximize': group.max = !group.max; break;
      case 'pinCorner':
        group.corner = (group.corner + 1) % 4;
        group.x = group.y = null;
        group.max = false;
        break;
      case 'pinNarrow': case 'pinWiden': case 'pinShorten': case 'pinGrow':
        return this._resizePin(pin, panel.offsetWidth + (action === 'pinNarrow' ? -32
          : action === 'pinWiden' ? 32 : 0), panel.offsetHeight + (action === 'pinShorten' ? -32
          : action === 'pinGrow' ? 32 : 0));
      default: return;
    }
    this._layoutReaderPin(pin);
  },

  _resizePin(pin, w, h) {
    const group = pin.group;
    group.max = false;
    group.w = Math.min(pin.width - 12, Math.max(208, w));
    group.h = Math.min(pin.height - 12, Math.max(124, h));
    this._layoutReaderPin(pin);
  },

  /** Pin a snapshot without touching annotations, text selection or jump history. */
  async _pinReaderTarget(state, pdfWin, index, rect = null) {
    const zh = this._isZhLocale();
    const source = pdfWin.PDFViewerApplication?.pdfDocument;
    const reader = state.reader;
    const split = this._readerSplitForWindow(reader, pdfWin);
    if (!source || !split?.view || !Number.isInteger(index) || index < 0 || index >= source.numPages
        || this._isReadingModeDocument?.(pdfWin.document)) {
      this._showStatus(state, zh ? '请先打开原始 PDF 视图' : 'Open the original PDF view first');
      return;
    }
    const group = this._readerPins(state, true);
    if (group.items.length >= 12) {
      this._showStatus(state, zh ? '已固定 12 项，请先移除一项' : '12 pins in use. Remove one first.');
      return;
    }
    const doc = group.win.document || pdfWin.document;
    const tab = reader.tabID && this._buildTabPickerItems(group.win).find(t => t.id === reader.tabID);
    const item = { doc, zh, index, rect: rect && Array.from(rect), zoom: 1,
      primary: split.primary, itemID: reader.itemID,
      title: tab?.title || reader._title || 'PDF', loading: state,
      preview: doc.createElementNS('http://www.w3.org/1999/xhtml', 'div') };
    group.items.push(item);
    group.active = item;
    group.confirm = 0;
    group.hidden = false;
    this._mountPin(state, pdfWin, group, true);
    const current = () => item.loading === state && !state._disposed;
    const ok = await this._renderReaderPreview(item, pdfWin, index, rect, 1600, current);
    if (!current()) return;
    item.loading = null;
    if (!ok) {
      this._removePin(group, item);
      this._showStatus(state, zh ? '固定失败' : 'Pin unavailable');
    } else if (group.active === item && group.panel) this._displayPin(group.panel);
  },

  _mountPin(state, pdfWin, group, refresh = false) {
    const source = pdfWin?.PDFViewerApplication?.pdfDocument;
    if (!source || this._isReadingModeDocument?.(pdfWin.document)) return;
    const view = this._readerSplitForWindow(state.reader, pdfWin)?.view;
    if (!view) return;
    const old = group.panel;
    if (old && old.pdfWin === pdfWin && old.source === source && old.panel.isConnected) {
      if (refresh) {
        old.panel.style.display = 'flex';
        this._displayPin(old);
      }
      return old;
    }
    this._detachReaderPin(old);
    const zh = this._isZhLocale();
    const doc = pdfWin.document;
    const add = this._readerPreviewElements(doc);
    const panel = add('div', doc.body, 'position:fixed;z-index:99991;box-sizing:border-box;'
      + 'display:flex;flex-direction:column;overflow:hidden;user-select:none;'
      + 'border-radius:9px;border:1px solid var(--zv-theme-border,#59617a);'
      + 'box-shadow:0 6px 25px #0005;background:var(--zv-theme-surface,#242933);'
      + 'color:var(--zv-theme-text,#eee);padding:0 5px 5px;font:12px/1.4 sans-serif;');
    panel.id = 'zv-reader-pin';
    const bar = add('div', panel, 'display:flex;align-items:center;gap:3px;height:32px;');
    const label = add('div', bar, 'flex:1;cursor:move;touch-action:none;font-weight:600;'
      + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:6px;');
    label.title = zh ? '拖动以移动浮窗' : 'Drag to move';
    const tabs = add('div', panel, 'flex:none;overflow-x:auto;scrollbar-width:thin;');
    const scroll = add('div', panel, 'flex:1;min-height:0;overflow:auto;overflow-anchor:none;'
      + 'overscroll-behavior:contain;scrollbar-gutter:stable;scrollbar-width:thin;');
    const preview = add('div', scroll, 'display:grid;place-items:center;grid-template:100% / 100%;');
    const hd = { doc, zh, preview: doc.createElementNS('http://www.w3.org/1999/xhtml', 'div') };
    const pin = group.panel = state._readerPin = { state, pdfWin, doc, view, source,
      panel, label, preview, scroll, tabs, group, hd, zh };
    for (const [symbol, title, action] of [
      ['−', zh ? '缩小' : 'Zoom out', 'zoomReaderPinOut'],
      ['+', zh ? '放大' : 'Zoom in', 'zoomReaderPinIn'],
      ['□', zh ? '最大化或还原' : 'Maximize or restore', 'pinMaximize'],
      ['×', zh ? '清除' : 'Remove pin', 'clearReaderPin'],
    ]) {
      const btn = add('button', bar, 'background:var(--zv-theme-control,#384056);'
        + 'color:inherit;border:none;border-radius:4px;font:16px sans-serif;'
        + 'cursor:pointer;width:24px;height:24px;padding:0;');
      btn.type = 'button';
      btn.textContent = symbol;
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.addEventListener('click', () => {
        if (state._readerPin === pin) this._readerPinCommand(state, pdfWin, action);
      });
    }
    panel.addEventListener('mousedown', event => event.preventDefault());
    for (const name of ['pointerdown', 'mousedown', 'click', 'wheel']) {
      panel.addEventListener(name, event => event.stopPropagation());
    }
    label.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      label.setPointerCapture(event.pointerId);
      const bounds = panel.getBoundingClientRect();
      pin.drag = { dx: event.clientX - bounds.left, dy: event.clientY - bounds.top };
    });
    label.addEventListener('pointermove', event => {
      if (!pin.drag || !label.hasPointerCapture(event.pointerId)) return;
      group.x = event.clientX - pin.drag.dx;
      group.y = event.clientY - pin.drag.dy;
      this._layoutReaderPin(pin);
    });
    label.addEventListener('lostpointercapture', () => { pin.drag = null; });
    pin.outside = event => {
      if (pin.focused && !panel.contains(event.target)) this._focusPin(pin, false);
    };
    doc.addEventListener('pointerdown', pin.outside, true);
    panel.addEventListener('pointerdown', () => this._focusPin(pin, true));
    scroll.addEventListener('wheel', event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = scroll.getBoundingClientRect();
      this._readerPinCommand(state, pdfWin, event.deltaY < 0 ? 'zoomReaderPinIn' : 'zoomReaderPinOut',
        { x: event.clientX - box.left, y: event.clientY - box.top });
    }, { passive: false });
    const grip = add('div', panel, 'position:absolute;bottom:0;right:0;width:15px;height:15px;'
      + 'cursor:nwse-resize;background:linear-gradient(135deg,transparent 55%,#888 55%);');
    grip.addEventListener('pointerdown', e => {
      const box = panel.getBoundingClientRect();
      group.x = box.left;
      group.y = box.top;
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', e => {
      if (grip.hasPointerCapture(e.pointerId)) {
        this._resizePin(pin, e.clientX - group.x, e.clientY - group.y);
      }
    });
    panel.style.display = group.hidden ? 'none' : 'flex';
    this._displayPin(pin);
    return pin;
  },

  // ── Jump history ──────────────────────────────────────────────────────────

  /** Read Zotero's native pane history without replaying it to build previews. */
  _nativeReaderJumpRows(view) {
    const history = view?._history;
    const viewer = view?._iframeWindow?.PDFViewerApplication?.pdfViewer;
    if (!viewer) return [];
    const rows = [];
    const append = (location, distance) => {
      const dest = location?.dest;
      const page = dest?.[0] ?? location?.pageIndex;
      if (!Number.isInteger(page) || page < 0 || page >= viewer.pagesCount) return;
      const point = { page, left: dest?.[2], top: dest?.[3] };
      rows.push({ point, location, distance, current: distance === 0 });
    };
    const forward = history?._forwardStack || [];
    const back = history?._backStack || [];
    for (let i = Math.min(100, forward.length); i > 0; i--) {
      append(forward[forward.length - i], i);
    }
    const loc = viewer._location;
    append({ dest: [(loc?.pageNumber || viewer.currentPageNumber) - 1, null, loc?.left, loc?.top] }, 0);
    for (let i = 1; i <= Math.min(100, back.length); i++) append(back[back.length - i], -i);
    return rows;
  },

  _openReaderJumpPicker(state, reader, pdfWin, pins = null, rename = false) {
    if (state._outlinePicker || state.mode !== 'normal') return;
    const doc = pdfWin.document;
    const pdfDoc = pdfWin.PDFViewerApplication?.pdfDocument;
    const view = this._readerSplitForWindow(reader, pdfWin)?.view;
    const zh = this._isZhLocale();
    if (!view || !pdfDoc || this._isReadingModeDocument?.(doc)) {
      this._showStatus(state, zh ? '请先打开原始 PDF 视图' : 'Open the original PDF view first');
      return;
    }
    if (!pins && state._readerHistoryPending) {
      this._showStatus(state, zh ? '正在记录跳转，请稍后重试' : 'Finishing the previous jump');
      return;
    }
    const win = reader._window || reader._iframe?.ownerDocument?.defaultView;
    const trail = pins ? null : this._trackReaderJump(reader, state, pdfWin);
    if (trail?.moving) return;
    const tabs = !pins && win?.Zotero_Tabs ? this._buildTabPickerItems(win) : [];
    const titles = new Map(tabs.map(tab => [tab.id, tab.title]));
    const entries = pins ? [] : trail ? trail.entries.map((point, i) => ({ point, i, current: i === trail.index }))
      .filter(row => this._readerJumpTarget(win, row.point)).reverse()
      : this._nativeReaderJumpRows(view);
    if (!pins && !entries.length) {
      this._showStatus(state, zh ? '没有可用的历史记录' : 'No reading history available');
      return;
    }
    for (const row of entries) {
      const tab = row.point.tab || reader.tabID;
      row.title = titles.get(tab) || (trail
        ? this._readerState.get(row.point.id)?.reader._title : reader._title) || 'PDF';
      row.page = 'p.' + (row.point.page + 1);
      row.search = (row.title + ' ' + row.page).toLowerCase();
    }
    this._stopSmoothHoldScroll(state, pdfWin);
    this._clearMarkKey(state);
    const add = this._readerPreviewElements(doc);
    const overlay = add('div', doc.body, 'position:fixed;inset:0;z-index:100000;display:grid;'
      + 'place-items:center;background:#0007;color:var(--zv-theme-text,#e3e8fa);'
      + 'font:13px/1.45 sans-serif;');
    overlay.id = pins ? 'zv-pin-picker' : 'zv-jump-history';
    const panel = add('div', overlay, 'display:flex;flex-direction:column;gap:10px;outline:none;'
      + 'width:min(92vw,830px);height:min(84vh,610px);box-sizing:border-box;padding:14px;'
      + 'background:var(--zv-theme-surface,#222738);box-shadow:0 14px 45px #0006;border-radius:10px;');
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    const title = add('strong', panel, 'font-size:14px;');
    title.textContent = (zh ? '跳转历史' : 'Jump history') + '  ·  '
      + (trail ? (zh ? '当前窗口' : 'This window') : (zh ? '当前窗格' : 'This pane'));
    if (pins) title.textContent = zh ? '固定页面和区域' : 'Pinned pages and regions';
    panel.setAttribute('aria-label', title.textContent);
    const input = add('input', panel, 'font:inherit;color:inherit;padding:7px 10px;'
      + 'border:1px solid var(--zv-theme-border,#58627a);border-radius:5px;'
      + 'background:var(--zv-theme-control,#30364b);');
    input.placeholder = zh ? '/ 搜索标题或页码' : '/ Search by title or page';
    if (pins) input.placeholder = zh ? '/ 搜索名称、论文标题或页码' : '/ Search by name, paper or page';
    input.setAttribute('aria-label', input.placeholder);
    const body = add('div', panel, 'display:grid;flex:1;min-height:0;gap:10px;'
      + 'grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:100%;');
    const list = add('div', body, 'overflow:auto;overscroll-behavior:contain;');
    list.setAttribute('role', 'listbox');
    const preview = add('div', body, 'display:grid;place-items:center;grid-template:100% / 100%;'
      + 'background:#0002;border-radius:6px;overflow:hidden;');
    const status = add('div', panel, 'color:var(--zv-theme-muted,#abb2ca);font-size:12px;');
    status.textContent = zh ? 'j/k 移动 · Ctrl+d/u 翻页 · gg/G 首末条 · / 搜索 · Enter 跳转 · Esc 返回'
      : 'j/k move · Ctrl+d/u page · gg/G first/last · / search · Enter jump · Esc back';
    if (pins) status.textContent = zh
      ? '/ 搜索 · j/k 移动 · Enter 选择 · r 重命名 · x 移除 · XX 清空全部'
      : '/ search · j/k move · Enter select · r rename · x remove · XX clear all';
    const resumePin = pins && state._readerPin?.focused ? state._readerPin : null;
    if (resumePin) this._focusPin(resumePin, false);
    const popup = state._outlinePicker = { state, reader, pdfWin, pdfDoc, doc, win, view,
      pins, resumePin, renameOnly: rename, help: status.textContent, placeholder: input.placeholder,
      tabID: win?.Zotero_Tabs?.selectedID, zh, overlay, panel, input, add, status, preview, list,
      trail: true, history: trail, entries, filtered: entries, searching: false };
    overlay.addEventListener('mousedown', event => {
      if (event.target === overlay && state._outlinePicker === popup) {
        this._closeReaderOutlinePicker(state);
      }
    });
    overlay.addEventListener('wheel', event => {
      if (!list.contains(event.target)) event.preventDefault();
    }, Components.utils.cloneInto({ passive: false }, pdfWin));
    input.addEventListener('focus', () => { popup.searching = true; });
    input.addEventListener('compositionstart', () => { popup.composing = true; });
    input.addEventListener('compositionend', () => { popup.composing = false; });
    input.addEventListener('input', () => {
      popup.confirm = 0;
      if (!popup.editing) this._filterReaderJumps(popup);
    });
    panel.focus();
    this._filterReaderJumps(popup);
    if (rename) this._editPinName(popup, pins.active);
    else if (resumePin) {
      popup.searching = true;
      input.focus();
    }
  },

  /** Edit the selected snapshot by identity, leaving its original title searchable. */
  _editPinName(popup, item) {
    if (!item || !popup.pins.items.includes(item)) return;
    const { input, zh } = popup;
    popup.editing = item;
    popup.query = input.value;
    input.value = item.name || '';
    input.maxLength = 80;
    input.placeholder = zh ? '输入名称，留空恢复原标题' : 'Name (leave empty to restore title)';
    input.setAttribute('aria-label', input.placeholder);
    popup.status.textContent = zh ? '重命名 · Enter 保存 · Esc 取消 · 留空恢复原标题'
      : 'Rename · Enter save · Esc cancel · Leave empty to restore title';
    input.focus();
    input.select?.();
  },

  _finishPinName(popup, save) {
    const { editing, pins, input } = popup;
    if (save && pins.items.includes(editing)) {
      editing.name = input.value.trim().slice(0, 80);
      if (pins.panel) this._displayPin(pins.panel);
    }
    if (popup.renameOnly) return this._closeReaderOutlinePicker(popup.state);
    popup.editing = null;
    input.removeAttribute?.('maxlength');
    input.value = popup.query;
    input.placeholder = popup.placeholder;
    input.setAttribute('aria-label', input.placeholder);
    popup.status.textContent = popup.help;
    popup.searching = false;
    popup.panel.focus();
    this._filterReaderJumps(popup, editing);
  },

  _pinPickerAction(popup, key) {
    const { pins, selected, filtered, zh } = popup;
    const item = filtered[selected]?.item;
    if (key === 'r') return this._editPinName(popup, item);
    if (key === 'X') {
      if (!(Date.now() < popup.confirm)) {
        popup.confirm = Date.now() + 3000;
        popup.status.textContent = zh ? '3 秒内再按 X 清空全部（含未匹配项）'
          : 'Press X again within 3s to remove all pins, including hidden results';
        return;
      }
      this._closeReaderOutlinePicker(popup.state);
      this._detachReaderPin(pins.panel);
      for (const entry of [...pins.items]) this._removePin(pins, entry);
      return;
    }
    if (!item) return;
    this._removePin(pins, item);
    if (!pins.items.length) return this._closeReaderOutlinePicker(popup.state);
    this._filterReaderJumps(popup, (filtered[selected + 1] || filtered[selected - 1])?.item);
  },

  _filterReaderJumps(popup, preferred = null) {
    if (!this._readerPageGridCurrent(popup)) return;
    const { list, input, pins, add, zh } = popup;
    if (pins) popup.entries = pins.items.map((item, i) => {
      const page = 'p.' + (item.index + 1);
      return { item, page, point: { page: item.index }, current: item === pins.active,
        title: (i + 1) + ' · ' + (item.name ? item.name + ' — ' : '') + item.title,
        search: [item.name, item.title, page].join(' ').toLowerCase() };
    });
    const entries = popup.entries;
    const terms = input.value.toLowerCase().trim().split(/\s+/);
    popup.filtered = entries.filter(row => terms.every(term => row.search.includes(term)));
    list.textContent = '';
    popup.rows = popup.filtered.map((row, i) => {
      const el = add('div', list, 'cursor:pointer;border-left:3px solid transparent;'
        + 'padding:8px 10px;border-radius:4px;margin-bottom:2px;');
      el.setAttribute('role', 'option');
      const line = add('div', el, 'overflow:hidden;white-space:nowrap;text-overflow:ellipsis;');
      line.textContent = row.title;
      line.title = row.title;
      const meta = add('div', el, 'color:var(--zv-theme-muted,#abb2ca);font-size:12px;');
      const page = zh ? '第 ' + (row.point.page + 1) + ' 页' : row.page;
      meta.textContent = page + (row.point.primary === false ? (zh ? ' · 副窗格' : ' · Split') : '')
        + (row.current ? (zh ? ' · ● 当前' : ' · ● Current') : '');
      el.addEventListener('mousedown', e => e.preventDefault());
      el.addEventListener('click', () => this._activateReaderJump(popup, i));
      return el;
    });
    const index = popup.filtered.findIndex(row => preferred ? row.item === preferred : row.current);
    this._selectReaderJump(popup, Math.max(0, index));
  },

  /** Only the selected row may finish rendering. Never select a background tab to preview it. */
  async _selectReaderJump(popup, index) {
    const { rows, filtered, history, preview, zh } = popup;
    popup.selected = Math.max(0, Math.min(index, rows.length - 1));
    this._updateReaderOutlinePickerSelection(popup);
    const row = filtered[popup.selected];
    const unavailable = () => {
      this._cancelReaderPreview(popup);
      preview.textContent = !row ? (zh ? '无匹配结果' : 'No matches')
        : (zh ? '目标已关闭' : 'Target closed');
    };
    if (!row) return unavailable();
    if (row.item) {
      if (!row.item.canvas) return unavailable();
      try {
        this._paintPin(popup, row.item.canvas);
        popup.canvas.style.objectFit = 'contain';
      } catch (_) { unavailable(); }
      return;
    }
    const resolve = () => history ? this._readerJumpTarget(popup.win, row.point)?.view : popup.view;
    const view = resolve();
    if (!view) return unavailable();
    const current = () => this._readerPageGridCurrent(popup)
      && popup.filtered[popup.selected] === row && resolve() === view;
    const { page, left, top } = row.point;
    const viewport = await this._renderReaderPreview(popup, view._iframeWindow,
      page, null, 780, current);
    if (!viewport || !current() || !Number.isFinite(top) || !Number.isFinite(left)
        || !viewport.convertToViewportPoint) return;
    const [x, y] = viewport.convertToViewportPoint(left, top);
    const ctx = popup.canvas.getContext('2d');
    ctx.fillStyle = '#007e97';
    ctx.fillRect(0, Math.max(0, Math.min(viewport.height - 4, y)), viewport.width, 4);
    ctx.fillRect(Math.max(0, x - 5), Math.max(0, y - 4), 10, 12);
  },

  _readerJumpPickerKey(popup, event, key) {
    if (!this._readerPageGridCurrent(popup)) {
      event.preventDefault();
      return this._closeReaderOutlinePicker(popup.state, false);
    }
    if (popup.editing) {
      if (['enter', 'return', 'escape', 'tab'].includes(key)) {
        event.preventDefault();
        if (!event.repeat && key !== 'tab') this._finishPinName(popup, key !== 'escape');
      }
      return;
    }
    if (popup.pins && key && key !== 'X') {
      popup.confirm = 0;
      popup.status.textContent = popup.help;
    }
    if (popup.pins && !popup.searching && ['r', 'x', 'X'].includes(key)) {
      event.preventDefault();
      if (!event.repeat) this._pinPickerAction(popup, key);
      return;
    }
    const first = !popup.searching && key === 'g' && popup.gPending;
    popup.gPending = !popup.searching && key === 'g' && !first;
    const step = Math.max(1, Math.floor((popup.list.clientHeight || 400) / 110));
    const moves = { arrowdown: 1, arrowup: -1, 'ctrl+j': 1, 'ctrl+k': -1,
      'ctrl+d': step, 'ctrl+u': -step };
    if (!popup.searching) Object.assign(moves, { j: 1, k: -1 });
    const delta = moves[key];
    const last = !popup.searching && key === 'G';
    if (popup.searching && !Number.isInteger(delta)
        && !['escape', 'enter', 'return', 'tab'].includes(key)) return;
    event.preventDefault();
    if (key === 'escape') {
      if (!popup.searching) return this._closeReaderOutlinePicker(popup.state);
      popup.searching = false;
      popup.panel.focus();
    } else if (key === '/' || key === 'tab') {
      popup.searching = true;
      popup.input.focus();
    } else if (key === 'enter' || key === 'return') {
      if (!event.repeat) this._activateReaderJump(popup, popup.selected);
    } else if (first || last || Number.isInteger(delta)) {
      this._selectReaderJump(popup, first ? 0 : last ? popup.rows.length - 1 : popup.selected + delta);
    }
  },

  _activateReaderJump(popup, index) {
    const { state, reader, pdfWin, history, win, zh } = popup;
    if (!this._readerPageGridCurrent(popup)) return this._closeReaderOutlinePicker(state, false);
    const row = popup.filtered[index];
    if (!row) return;
    if (popup.pins) {
      if (popup.editing || !popup.pins.items.includes(row.item)) return;
      this._closeReaderOutlinePicker(state);
      popup.pins.hidden = false;
      popup.pins.active = row.item;
      const pin = this._mountPin(state, pdfWin, popup.pins, true);
      if (pin) this._focusPin(pin, true);
      return;
    }
    if (row.current) return this._closeReaderOutlinePicker(state);
    const stale = () => {
      this._closeReaderOutlinePicker(state);
      this._showStatus(state, zh ? '历史已更新，请重新打开' : 'History changed. Reopen to refresh.');
    };
    if (state._readerHistoryPending || !!this._trackReaderJump(reader, state, pdfWin) !== !!history) {
      return stale();
    }
    if (history) {
      const target = this._readerJumpTarget(win, row.point);
      if (!target || history.entries[row.i] !== row.point
          || this._readerJumpLists.get(win) !== history) return stale();
      this._closeReaderOutlinePicker(state, false);
      return this._visitReaderJump(win, state, history, { ...target, i: row.i });
    }
    const view = this._readerSplitForWindow(reader, pdfWin)?.view;
    const stack = row.distance > 0 ? view?._history?._forwardStack : view?._history?._backStack;
    if (view !== popup.view || stack?.[stack.length - Math.abs(row.distance)] !== row.location) {
      return stale();
    }
    this._closeReaderOutlinePicker(state);
    this._navigateReaderHistory(reader, state, pdfWin, row.distance > 0, Math.abs(row.distance));
  },
});
