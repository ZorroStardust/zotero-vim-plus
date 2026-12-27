/* global Zotero, Components, ZoteroVim */
/* eslint-disable no-unused-vars */

/** Visible PDF link and annotation hints, based on Zotero Neo's Reader Normal f action. */
Object.assign(ZoteroVim, {
  _readerLinkHintsCurrent(state, ui) {
    try {
      return state._readerLinkHints === ui && state.mode === 'normal'
        && !ui.pdfWin.closed && !ui.win?.closed && ui.pdfWin.document === ui.doc
        && (ui.root ? this._reflowRoot(ui.doc) === ui.root
          : ui.pdfWin.PDFViewerApplication?.pdfDocument === ui.pdfDoc)
        && this._readerSplitForWindow(ui.reader, ui.pdfWin)?.view === ui.view
        && ui.view._iframeWindow === ui.pdfWin && ui.tabID === ui.win?.Zotero_Tabs?.selectedID;
    } catch (_) { return false; }
  },

  _readerLinkPosition(position, pages) {
    const index = position?.pageIndex;
    if (!Number.isInteger(index) || index < 0 || index >= pages || !Array.isArray(position.rects)) {
      return null;
    }
    // Copy into this compartment before using callbacks on the coordinates.
    const rects = [];
    for (const rect of position.rects) {
      if (!Array.isArray(rect) || rect.length !== 4) continue;
      const values = Array.from(rect);
      if (values.every(Number.isFinite)) rects.push(values);
    }
    return rects.length ? { pageIndex: index, rects } : null;
  },

  _readerLinkURL(value) {
    // Match PDF.js's supported external protocols and retain the exact destination.
    return typeof value === 'string' && /^(?:https?|ftp|mailto|tel):/i.test(value) ? value : null;
  },

  /** Resolve the visible parts of a native link in this pane's current viewport. */
  _readerLinkRects(ui, source, visible) {
    // Cache only within one collection pass. Preview confirmation rechecks live geometry.
    let geometry = visible.linkPages?.get(source.pageIndex);
    if (!geometry) {
      const page = ui.viewer.getPageView?.(source.pageIndex);
      if (!page?.viewport || !page.div?.isConnected) return [];
      const bounds = page.div.getBoundingClientRect();
      geometry = { viewport: page.viewport, x: bounds.left + (page.div.clientLeft || 0),
        y: bounds.top + (page.div.clientTop || 0) };
      visible.linkPages?.set(source.pageIndex, geometry);
    }
    const { viewport, x, y } = geometry;
    const result = [];
    for (const rect of source.rects) {
      const [left, top, right, bottom] = this._readerJumpViewportRect(viewport, rect);
      const client = { left: x + left, top: y + top, right: x + right, bottom: y + bottom,
        width: right - left, height: bottom - top };
      if (this._flashRectVisible(client, visible)) result.push(client);
    }
    return result;
  },

  _readerVisibleLinkPages(ui, visible) {
    const displayed = ui.viewer._getVisiblePages?.()?.views;
    if (Array.isArray(displayed)) return Array.from(displayed, page => page.id - 1);
    return Array.from(ui.doc.querySelectorAll('.page[data-page-number]'))
      .filter(node => this._flashRectVisible(node.getBoundingClientRect(), visible))
      .map(node => Number(node.dataset.pageNumber) - 1);
  },

  _readerHintAnnotations(ui) {
    if (!ui.reader.itemID) return [];
    try {
      return Zotero.Items.get(ui.reader.itemID)?.getAnnotations() || [];
    } catch (e) {
      Zotero.debug('[ZoteroVim] read annotation hints: ' + e);
      return [];
    }
  },

  /** Resolve visible fragments of a Zotero annotation, including its continuation page. */
  _readerAnnotationHintRects(ui, annotation, visible, pages) {
    if (!annotation?.key || annotation.deleted) return [];
    let position;
    try { position = JSON.parse(annotation.annotationPosition); } catch (_) { return []; }
    if (!Number.isInteger(position?.pageIndex) || position.pageIndex < 0
        || position.pageIndex >= ui.pdfDoc.numPages) return [];
    const rects = [];
    for (const [pageIndex, pageRects] of [[position.pageIndex, position.rects],
      [position.pageIndex + 1, position.nextPageRects]]) {
      if (!pages.has(pageIndex)) continue;
      const source = this._readerLinkPosition({ pageIndex, rects: pageRects }, ui.pdfDoc.numPages);
      if (source) rects.push(...this._readerLinkRects(ui, source, visible));
    }
    return rects.sort((a, b) => a.top - b.top || a.left - b.left);
  },

  _readerAnnotationHintTargets(ui, pages, visible) {
    const pageSet = new Set(pages);
    const positioned = [];
    for (const annotation of this._readerHintAnnotations(ui)) {
      const rects = this._readerAnnotationHintRects(ui, annotation, visible, pageSet);
      if (rects.length) positioned.push({ target: { annotationKey: annotation.key }, rects });
    }
    return positioned;
  },

  _readerLinkPositionKey(position) {
    return position.pageIndex + ':' + position.rects
      .map(rect => rect.map(value => Math.round(value * 10)).join(',')).join(';');
  },

  /** A Zotero citation can point to several bibliography entries on the same page. */
  _readerCitationReferences(overlay, pages) {
    const references = [], seen = new Set();
    if (!Array.isArray(overlay.references)) return references;
    for (const reference of overlay.references) {
      const position = this._readerLinkPosition(reference?.position, pages);
      if (!position) continue;
      const key = this._readerLinkPositionKey(position);
      if (seen.has(key)) continue;
      seen.add(key);
      const raw = reference.text || Array.from(reference.chars || [], char => char?.ignorable
        ? '' : (char?.c || '') + (char?.spaceAfter || char?.lineBreakAfter ? ' ' : '')).join('');
      let text = String(raw).replace(/\s+/gu, ' ').trim();
      if (text && /^\d+$/u.test(reference.index) && !/^(?:\[\d+\]|\d+\.)/u.test(text)) {
        text = '[' + reference.index + '] ' + text;
      }
      references.push({ position, text, reference });
    }
    return references;
  },

  // ── Cited references ─────────────────────────────────────────────────────

  /** Invert citation groups by bibliography position. Never count a bibliography
   * overlay as a body occurrence, even if it carries the same references. */
  _readerCitedReferences(pages, numPages) {
    const entries = new Map();
    for (const index of Object.keys(pages || {})) {
      const overlays = pages[index]?.overlays;
      if (!Array.isArray(overlays)) continue;
      for (const overlay of overlays) {
        if (overlay?.type !== 'citation') continue;
        const source = this._readerLinkPosition(overlay.position, numPages);
        if (!source || source.pageIndex !== Number(index)) continue;
        const key = this._readerLinkPositionKey(source);
        for (const ref of this._readerCitationReferences(overlay, numPages)) {
          const id = this._readerLinkPositionKey(ref.position);
          if (!entries.has(id)) {
            entries.set(id, {
              title: ref.text, bibliography: ref.position, sources: new Map(),
              url: this._readerReferenceURL(ref.text, ref.reference),
            });
          }
          const entry = entries.get(id);
          if (ref.text.length > entry.title.length) {
            entry.title = ref.text;
            entry.url = this._readerReferenceURL(ref.text, ref.reference) || entry.url;
          }
          entry.sources.set(key, source);
        }
      }
    }
    return [...entries.values()].filter(entry => entry.title);
  },

  /**
   * Zotero 11 shares a sparse whole-document scan between PDF panes. _pdfPages
   * only retains loaded pages. Cache the completed scan, never a partial snapshot
   * of those pages or the choice of nearest occurrence.
   */
  async _readerReferenceItems(popup) {
    const { reader, state, pdfWin, pdfDoc, zh } = popup;
    const view = this._readerSplitForWindow(reader, pdfWin)?.view;
    const current = () => state._outlinePicker === popup && this._reflowOutlinePickerCurrent(popup);
    const cache = this._readerTargetCache(state, pdfWin);
    let pages = view?._documentData?._links;
    const scan = reader._internalReader?._pdfLinkScan?.promise;
    if (!pages && (scan || pdfDoc.getLegacyLinks)) {
      // The primary pane can be destroyed before Zotero resolves its shared scan.
      let timer;
      try {
        const stop = new Promise(resolve => {
          popup.cancelScan = () => resolve(null);
          timer = setTimeout(popup.cancelScan, 15000);
        });
        const result = await Promise.race([scan || pdfDoc.getLegacyLinks(), stop]);
        if (result) pages = Components.utils.waiveXrays?.(result) || result;
      } catch (e) {
        Zotero.debug('[ZoteroVim] PDF citation scan: ' + e);
      } finally {
        clearTimeout(timer);
        popup.cancelScan = null;
      }
      if (!current()) return [];
    }
    if (pages && cache.references?.pages !== pages) {
      cache.references = { pages, entries: this._readerCitedReferences(pages, pdfDoc.numPages) };
    }
    let entries = pages && cache.references?.entries;
    const partial = !entries?.length;
    if (partial) {
      entries = this._readerCitedReferences(view?._pdfPages, pdfDoc.numPages);
      if (!entries.length && typeof pdfDoc.getPage === 'function') {
        entries = cache.authoredReferences || await this._readerBibliographyLinks(popup, current);
        if (!current()) return [];
      }
    }
    popup.referenceHelp = (partial
      ? (zh ? '结果可能不完整 · ' : 'Results may be incomplete · ')
      : (zh ? '仅显示已识别引用 · ' : 'Detected citations only · '))
      + (zh ? 'Ctrl+j/k 选择 · Enter 最近引用 · Esc 返回\n'
        + 'Ctrl+b 文末条目 · Ctrl+y 复制 · Ctrl+o DOI 或网址 · Ctrl+s Google 学术'
        : 'Ctrl+j/k select · Enter nearest citation · Esc back\n'
        + 'Ctrl+b bibliography · Ctrl+y copy · Ctrl+o DOI or URL · Ctrl+s Google Scholar');
    popup.status.style.whiteSpace = 'pre-line';
    popup.status.textContent = popup.referenceHelp;
    return entries.map(({ title, sources, bibliography, dest, url }) => {
      const positions = [...sources.values()];
      const source = this._nearestReaderCitation(popup, positions);
      const pages = [...new Set(positions.map(p => p.pageIndex + 1))];
      const pageNumbers = pages.join(', ');
      const number = title.match(/^\[?(\d+)(?:\]|[.)])/u)?.[1];
      return {
        entry: { title, source, positions, bibliography, dest, url },
        breadcrumb: zh ? `识别到 ${positions.length} 处 · 第 ${pageNumbers} 页`
          : `${positions.length} detected · ${pages.length > 1 ? 'pp.' : 'p.'} ${pageNumbers}`,
        titleFields: [title, number].filter(Boolean).map(value => this._pickerSearchField(value)),
        pathFields: [],
      };
    });
  },

  /** Measure in page heights from the reading position captured before the picker took focus. */
  _nearestReaderCitation(popup, positions) {
    const reading = popup.readingPosition;
    const viewer = popup.pdfWin.PDFViewerApplication.pdfViewer;
    const offset = (viewport, x, y) => {
      if (viewport?.height > 0 && typeof viewport.convertToViewportPoint === 'function') {
        return viewport.convertToViewportPoint(x, y)[1] / viewport.height;
      }
      return null;
    };
    const origin = Number.isFinite(reading.top)
      ? offset(reading.viewport, reading.left || 0, reading.top) : null;
    let nearest, best = Infinity;
    for (const position of positions) {
      const { pageIndex, rects } = position;
      const [left, , , top] = rects[0];
      const delta = pageIndex - reading.pageIndex;
      const viewport = viewer.getPageView?.(pageIndex)?.viewport || reading.viewport;
      const y = offset(viewport, left, top);
      let distance = Math.abs(delta);
      if (origin !== null && y !== null) distance = Math.abs(delta + y - origin);
      else if (!delta && Number.isFinite(reading.top)) {
        const gap = Math.abs(reading.top - top);
        distance = gap / (1 + gap);
      }
      if (distance < best) {
        best = distance;
        nearest = position;
      }
    }
    return nearest;
  },

  _readerBibliographyDestination(dest) {
    return typeof dest === 'string' && /^(?:cite[.:_-]|bib(?:[.:_-]|\d))/iu.test(dest);
  },

  /** Older readers and long PDFs can still have explicit cite.* or bib.* destinations.
   * Scan link annotations on demand and read text only on bibliography pages. */
  async _readerBibliographyLinks(popup, current) {
    const { pdfDoc, pdfWin, state, zh } = popup;
    const cache = this._readerTargetCache(state, pdfWin);
    // Avoid requesting every page of a book with no named bibliography destinations.
    if (typeof pdfDoc.getDestinations === 'function') {
      try {
        const destinations = await pdfDoc.getDestinations();
        if (!current()) return [];
        if (destinations && !Object.keys(destinations)
          .some(d => this._readerBibliographyDestination(d))) {
          cache.authoredReferences = [];
          return [];
        }
      } catch (_) {} // A damaged name tree may still have usable link annotations.
    }
    const groups = new Map();
    let failed = false;
    for (let index = 0; index < pdfDoc.numPages; index++) {
      if (!current()) return [];
      if (index % 10 === 0) {
        popup.status.textContent = (zh ? '扫描文内链接 ' : 'Scanning PDF links ')
          + (index + 1) + '/' + pdfDoc.numPages + ' · Esc';
      }
      try {
        const links = await this._readerAuthoredLinkTargets(popup, index, true);
        for (const { dest, source } of links) {
          if (!groups.has(dest)) groups.set(dest, { title: dest, dest, sources: new Map() });
          groups.get(dest).sources.set(this._readerLinkPositionKey(source), source);
        }
      } catch (e) {
        failed = true;
        Zotero.debug('[ZoteroVim] read bibliography links: ' + e);
      }
    }
    const lines = new Map();
    for (const [dest, entry] of groups) {
      if (!current()) return [];
      try {
        const anchor = await this._readerOutlineHeadingPosition({ dest }, pdfDoc);
        if (!current()) return [];
        if (!Number.isInteger(anchor.pageIndex) || !Number.isFinite(anchor.top)) continue;
        if (!lines.has(anchor.pageIndex)) {
          const page = await this._readerPdfPage(pdfDoc, anchor.pageIndex);
          const data = await page.getTextContent();
          lines.set(anchor.pageIndex, this._readerPdfTextLines(data.items));
        }
        entry.title = this._readerCitationText(lines.get(anchor.pageIndex), anchor) || dest;
        entry.url = this._readerReferenceURL(entry.title);
      } catch (e) {
        failed = true;
        Zotero.debug('[ZoteroVim] read bibliography entry: ' + e);
      }
    }
    const entries = [...groups.values()];
    if (current() && !failed) cache.authoredReferences = entries;
    return entries;
  },

  /** Prefer DOI resolvers over publisher links. Some PDFs only link the printed glyphs. */
  _readerReferenceURL(text, reference) {
    const urls = new Set();
    for (const hit of this._readerTextIdentifiers(text)) urls.add(hit.url);
    if (reference?.doi) {
      for (const hit of this._readerTextIdentifiers(String(reference.doi))) urls.add(hit.url);
    }
    if (reference?.url) urls.add(reference.url);
    for (const char of reference?.chars || []) {
      if (char?.url) urls.add(char.url);
    }
    const links = [...urls].filter(url => typeof url === 'string'
      && /^https?:\/\/[^/?#\s]+[^\s]*$/iu.test(url));
    return links.find(url => /^https?:\/\/(?:dx\.)?doi\.org\//iu.test(url)) || links[0];
  },

  /** Only explicit picker shortcuts may copy text or open an external search. */
  _readerReferenceAction(popup, key) {
    const { zh, filtered, selected } = popup;
    const entry = filtered[selected]?.entry;
    if (!entry || popup.activating || !this._reflowOutlinePickerCurrent(popup)) return;
    if (key === 'ctrl+b') {
      this._activateReaderOutlinePicker(popup.state, true);
      return;
    }
    let message;
    try {
      if (entry.dest === entry.title && key !== 'ctrl+o') {
        message = zh ? '此链接没有可用的文献文本' : 'No reference text available for this link';
      } else if (key === 'ctrl+y') {
        Components.classes['@mozilla.org/widget/clipboardhelper;1']
          .getService(Components.interfaces.nsIClipboardHelper).copyString(entry.title);
        message = zh ? '已复制文献' : 'Reference copied';
      } else if (key === 'ctrl+s') {
        const query = entry.title.replace(/^(?:\[\d+\]|\d+[.)])\s*/u, '');
        Zotero.launchURL('https://scholar.google.com/scholar?q=' + encodeURIComponent(query));
      } else if (key === 'ctrl+o') {
        if (entry.url) Zotero.launchURL(entry.url);
        else message = zh ? '未找到 DOI 或网址' : 'No DOI or URL found';
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] reference action: ' + e);
      message = zh ? '操作失败' : 'Action failed';
    }
    popup.status.textContent = message ? message + '\n' + popup.referenceHelp : popup.referenceHelp;
  },

  /** Keep one selected work per pane. A bibliography jump starts outside the body cycle. */
  _rememberReaderCitation(popup, entry, bibliography) {
    const { state, pdfWin, pdfDoc } = popup;
    const cycles = state._citationCycles ||= new WeakMap();
    cycles.set(pdfWin, { pdfDoc, positions: entry.positions,
      index: bibliography ? -1 : entry.positions.indexOf(entry.source) });
  },

  async _cycleReaderCitation(state, reader, pdfWin, step) {
    const cycle = state._citationCycles?.get(pdfWin);
    const zh = this._isZhLocale();
    if (!cycle || cycle.pdfDoc !== pdfWin?.PDFViewerApplication?.pdfDocument) {
      this._showStatus(state, zh ? '请先在引用文献选择器中选择一条文献'
        : 'Choose a work in the cited references picker first', 1800);
      return;
    }
    const { positions, pdfDoc } = cycle;
    const count = positions.length;
    const start = cycle.index < 0 && step < 0 ? 0 : cycle.index;
    const index = ((start + step) % count + count) % count;
    const request = state._readerJumpRequest = {};
    const current = () => state._readerJumpRequest === request && !state._disposed
      && !pdfWin.closed && pdfWin.PDFViewerApplication?.pdfDocument === pdfDoc
      && this._readerSplitForWindow(reader, pdfWin)?.view?._iframeWindow === pdfWin;
    if (!current()) return;
    this._stopSmoothHoldScroll(state, pdfWin);
    const ok = await this._goToReaderCitation({ state, reader, pdfWin }, positions[index], current);
    if (!current()) return;
    if (!ok) {
      this._showStatus(state, zh ? '跳转失败' : 'Jump failed', 1500);
      return;
    }
    cycle.index = index;
    state.lastAnnotationKey = null;
    this._recordReaderHistoryPoint(reader, state, pdfWin);
    this._showStatus(state, (zh ? '引用 ' : 'Citation ') + (index + 1) + '/' + count, 1200);
  },

  /** Navigate to the body marker or bibliography position, then let the caller commit history. */
  async _goToReaderCitation(popup, position, current) {
    const { state, reader, pdfWin } = popup;
    const view = this._readerSplitForWindow(reader, pdfWin)?.view;
    const viewer = pdfWin.PDFViewerApplication.pdfViewer;
    const { pageIndex, rects } = position;
    try {
      if (typeof view?.navigate === 'function') {
        const outer = reader._iframeWindow;
        await view.navigate(Components.utils.cloneInto({ position }, outer),
          Components.utils.cloneInto({ behavior: 'instant', skipHistory: true }, outer));
      } else {
        const [left, , , top] = rects[0];
        viewer.scrollPageIntoView(Components.utils.cloneInto({
          pageNumber: pageIndex + 1, destArray: [null, { name: 'XYZ' }, left, top, null],
        }, pdfWin));
      }
      if (!current()) return false;
      this._showReaderJumpCue(state, pdfWin, viewer.getPageView?.(pageIndex),
        rects.reduce(this._readerUnionRects));
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] jump to citation: ' + e);
      return false;
    }
  },

  /** Read Gecko's wrapped character data once per page, then query only nearby rows. */
  _readerCitationRows(ui, index) {
    const chars = ui.view._pdfPages?.[index]?.chars;
    const cached = ui.citationRows?.get(chars);
    if (cached && cached.length === chars.length) return cached.rows;
    const rows = new Map();
    for (const char of chars || []) {
      const rect = char.rect;
      if (!rect || char.ignorable) continue;
      const x = (rect[0] + rect[2]) / 2;
      const y = (rect[1] + rect[3]) / 2;
      const band = Math.floor(y / 16);
      if (!rows.has(band)) rows.set(band, []);
      rows.get(band).push({ x, y, value: (char.c || '') + (char.spaceAfter ? ' ' : '') });
    }
    if (chars?.length) ui.citationRows?.set(chars, { length: chars.length, rows });
    return rows;
  },

  _readerCitationLabel(source, rows) {
    let before = '', label = '';
    const [left, bottom, , top] = source.rects[0];
    const bands = new Set();
    for (const [, low, , high] of source.rects) {
      if (high - low > 2048) return null;
      const first = Math.floor(low / 16);
      const last = Math.floor(high / 16);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
      for (let band = last; band >= first; band--) bands.add(band);
    }
    for (const band of bands) {
      for (const { x, y, value } of rows.get(band) || []) {
        if (source.rects.some(([l, b, r, t]) => x >= l && x <= r && y >= b && y <= t)) {
          label += value;
        } else if (y >= bottom && y <= top && x < left && x > left - 90) {
          before += value;
        }
      }
    }
    label = label.trim();
    if (/(?:\b(?:fig(?:ure)?s?|tables?|eq(?:uation)?s?|sections?|sec|chapters?|appendix|algorithms?|theorems?)\.?|图|表|式|§)\s*\(?$/iu.test(before)
        || /^(?:fig(?:ure)?s?|tables?|eq(?:uation)?s?|sections?|sec|appendix)\b/iu.test(label)) {
      return '';
    }
    if (/^(?:chapter|algorithm|theorem|proof|supplement|图|表|式)/iu.test(label)) return '';
    // An unreadable source can still be a citation. Only known cross-references jump directly.
    return label || null;
  },

  /** Prefer Zotero's overlay targets, including its inferred citation links. */
  _readerNativeLinkTargets(ui, index) {
    const overlays = ui.view._pdfPages?.[index]?.overlays;
    if (!Array.isArray(overlays)) return [];
    const result = [];
    for (const overlay of overlays) {
      const source = this._readerLinkPosition(overlay?.position, ui.pdfDoc.numPages);
      if (!source || source.pageIndex !== index) continue;
      if (overlay.type === 'external-link') {
        const url = this._readerLinkURL(overlay.url);
        if (url) result.push({ source, url, parsed: overlay.source === 'parsed' });
      } else if (overlay.type === 'citation') {
        const references = this._readerCitationReferences(overlay, ui.pdfDoc.numPages);
        if (references.length) result.push({ source, references });
      } else if (overlay.type === 'internal-link') {
        const position = this._readerLinkPosition(overlay.destinationPosition, ui.pdfDoc.numPages);
        if (position) result.push({ source, position });
      }
    }
    const groups = result.filter(target => target.references);
    const references = groups.flatMap(target => target.references);
    // Replace a PDF's whole-group link when Zotero knows its individual references.
    // A narrower authored link on one of the numbers still has its own target.
    const coversCitation = target => groups.some(group => {
      if (!group.references.some(ref => ref.position.pageIndex === target.position.pageIndex)) return false;
      const [left, bottom, right, top] = target.source.rects.reduce(this._readerUnionRects);
      return group.source.rects.every(([x1, y1, x2, y2]) => {
        const width = Math.max(0, Math.min(right, x2) - Math.max(left, x1));
        const height = Math.max(0, Math.min(top, y2) - Math.max(bottom, y1));
        return x2 > x1 && y2 > y1 && width * height >= (x2 - x1) * (y2 - y1) * 0.8;
      });
    });
    const other = result.filter(target => !target.references
      && (!target.position || !coversCitation(target)));
    let rows;
    const byPage = new Map();
    for (const target of other) {
      if (!target.position) continue;
      const page = target.position.pageIndex;
      if (!byPage.has(page)) {
        const nearby = references.filter(ref => ref.position.pageIndex === page);
        for (const overlay of ui.view._pdfPages?.[page]?.overlays || []) {
          if (overlay.type === 'reference') {
            nearby.push(...this._readerCitationReferences(overlay, ui.pdfDoc.numPages));
          }
        }
        byPage.set(page, nearby);
      }
      const ref = this._readerReferenceAt(target.position, byPage.get(page));
      if (ref) target.references = [ref];
      else {
        rows ||= this._readerCitationRows(ui, index);
        const label = this._readerCitationLabel(target.source, rows);
        target.citationLabel = label ?? (ui.zh ? '第 ' + (target.position.pageIndex + 1) + ' 页'
          : 'p. ' + (target.position.pageIndex + 1));
      }
    }
    return [...groups, ...other];
  },

  /** Match authored destinations to bibliography entries that Zotero has already resolved. */
  _readerReferenceAt(position, references) {
    const samePage = references.filter(ref => ref.position.pageIndex === position.pageIndex);
    const key = this._readerLinkPositionKey(position);
    return samePage.find(ref => this._readerLinkPositionKey(ref.position) === key)
      || samePage.find(ref => position.rects.some(([x1, y1, x2, y2]) =>
        ref.position.rects.some(([left, bottom, right, top]) =>
          x1 <= right && x2 >= left && y1 <= top && y2 >= bottom)));
  },

  /** Older views or pages whose overlay data is still loading can use authored PDF links. */
  async _readerAuthoredLinkTargets(ui, index, bibliographyOnly = false) {
    const page = await this._readerPdfPage(ui.pdfDoc, index);
    if (typeof page?.getAnnotations !== 'function') return [];
    const annotations = await page.getAnnotations(Components.utils.cloneInto({
      intent: 'display',
    }, ui.pdfWin));
    let rows;
    const result = [];
    for (const annotation of annotations || []) {
      if (annotation?.subtype !== 'Link' || annotation.hidden) continue;
      const source = this._readerLinkPosition({ pageIndex: index,
        rects: [annotation.rect] }, ui.pdfDoc.numPages);
      if (!source) continue;
      const dest = annotation.dest;
      const reference = this._readerBibliographyDestination(dest);
      if (bibliographyOnly) {
        if (reference) result.push({ source, dest });
        continue;
      }
      if ((typeof dest === 'string' && dest) || (Array.isArray(dest) && dest.length >= 2)) {
        // Explicit bibliography destinations can still be previewed before Zotero parses the page.
        rows ||= this._readerCitationRows(ui, index);
        const label = this._readerCitationLabel(source, rows);
        const crossReference = typeof dest === 'string'
          && /^(?:fig(?:ure)?|tab(?:le)?|eq(?:uation)?|sec(?:tion)?|chapter)[.:_-]/iu.test(dest);
        const fallback = typeof dest === 'string' ? dest : (ui.zh ? '文内链接' : 'Internal link');
        const citationLabel = reference ? label || dest : crossReference ? '' : label ?? fallback;
        result.push({ source, dest, citationLabel });
      } else {
        const url = this._readerLinkURL(annotation.url);
        if (url) result.push({ source, url });
      }
    }
    return result;
  },

  /** Keep balanced URL/DOI punctuation and remove sentence punctuation and outer wrappers. */
  _readerIdentifierEnd(text, start, end) {
    const brackets = { ')': '(', ']': '[', '}': '{', '>': '<', "'": "'" };
    let wordStart = start;
    while (wordStart > 0 && !/\s/u.test(text[wordStart - 1])) wordStart--;
    let prefix = text.slice(wordStart, start);
    while (end > start) {
      while (end > start && /[.,]/u.test(text[end - 1])) end--;
      const close = text[end - 1], open = brackets[close];
      if (!open) break;
      const wrapper = prefix.lastIndexOf(open);
      if (wrapper < 0 || (open !== close && wrapper < prefix.lastIndexOf(close))) break;
      if (open !== close) {
        let balance = 0;
        for (let i = start; i < end; i++) {
          if (text[i] === open) balance++;
          else if (text[i] === close) balance--;
        }
        if (balance >= 0) break;
      }
      prefix = prefix.slice(0, wrapper) + prefix.slice(wrapper + 1);
      end--;
    }
    return end;
  },

  /** Scan original UTF-16 offsets so a URL opens with exactly the spelling on the page. */
  *_readerTextIdentifiers(text) {
    // Consume full URI tokens first, including unsupported schemes, to shield embedded IDs.
    const pattern = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"“”‘’，。；、！？]+)|(10(?:\.\d{4,}(?:\.\d+)*)?\/[^\s"“”‘’，。；、！？]+)|((?:[A-Za-z][A-Za-z-]*(?:\.[A-Za-z]{2})?\/\d{2}(?:0[1-9]|1[0-2])\d{3}|\d{2}(?:0[1-9]|1[0-2])\.\d{4,5})(?:v\d+)?)/gu;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      if (start && /[\p{L}\p{N}_.\/@%+-]/u.test(text[start - 1])) continue;
      const end = this._readerIdentifierEnd(text, start, start + match[0].length);
      const raw = text.slice(start, end);
      if (match[1]) {
        if (/^https?:\/\/[^/?#]+/iu.test(raw)) yield { start, end, url: raw };
        continue;
      }
      const arxiv = !!match[3];
      if (arxiv && (/^[\p{L}\p{N}_\/-]/u.test(text.slice(end))
          || /^\.\d/u.test(text.slice(end)))) continue;
      if (!arxiv && !/\/[^\s]+$/u.test(raw)) continue;
      // A bare numeric fraction may resemble a shortDOI. A DOI label disambiguates it.
      if (raw.startsWith('10/') && !/^10\/\d*[a-z][a-z0-9]*$/iu.test(raw)
          && !/\bdoi\s*:?\s*$/iu.test(text.slice(0, start))) continue;
      const value = !arxiv && /%3c.*%3e/iu.test(raw)
        ? raw.replace(/%3c/giu, '<').replace(/%3e/giu, '>') : raw;
      try {
        const encoded = encodeURIComponent(value).replace(/%2f/giu, '/');
        const resolver = arxiv ? 'https://arxiv.org/abs/' : 'https://doi.org/';
        yield { start, end, url: resolver + encoded };
      } catch (_) {} // A malformed UTF-16 identifier has no usable destination.
    }
  },

  /** Assemble independent visual lines with exact source offsets across adjacent PDF spans. */
  *_readerTextLinkTargets(ui, pages, visible, readablePages) {
    for (const pageIndex of pages) {
      const layer = ui.viewer.getPageView?.(pageIndex)?.div?.querySelector('.textLayer');
      if (!layer?.isConnected || layer.hidden) continue;
      const bounds = layer.getBoundingClientRect();
      if (!this._flashRectVisible(bounds, visible)
          || ui.pdfWin.getComputedStyle?.(layer)?.visibility === 'hidden') continue;
      const { lines } = this._readerPageTextLayout(layer, bounds);
      const visualLines = new Set(lines.map(line => line.geometry || line));
      for (const line of visualLines) {
        if (line.bottom + bounds.top <= visible.top || line.top + bounds.top >= visible.bottom) continue;
        readablePages.add(pageIndex);
        let text = '', previous = null;
        const spans = [];
        for (const item of line.spans) {
          const { node, span, rect } = item;
          if (previous && (item.wordBreakBefore === previous.domIndex
              || this._pdfTextHasGap(previous.rect, rect)
              || rect.left < previous.rect.right - Math.min(1, rect.height * 0.1))) text += ' ';
          const value = node.data;
          spans.push({ node, span, value, start: text.length, end: text.length + value.length });
          text += value;
          previous = item;
        }
        for (const { start, end, url } of this._readerTextIdentifiers(text)) {
          const parts = spans.filter(span => span.start < end && span.end > start).map(span => ({
            node: span.node, span: span.span, value: span.value,
            start: Math.max(0, start - span.start), end: Math.min(span.end, end) - span.start,
          }));
          if (parts.length) yield { pageIndex, url, layer, parts, text: text.slice(start, end) };
        }
      }
    }
  },

  /** Recheck the text nodes and read only the exact link substring, even across styled spans. */
  _readerTextLinkRects(ui, target, visible) {
    try {
      if (!target.layer.isConnected || target.layer.hidden
          || ui.pdfWin.getComputedStyle?.(target.layer)?.visibility === 'hidden') return [];
      const rects = [];
      const range = ui.doc.createRange();
      for (const { node, span, value, start, end } of target.parts) {
        if (!node.isConnected || node.ownerDocument !== ui.doc || node.parentElement !== span
            || node.data !== value || !target.layer.contains(span)) return [];
        range.setStart(node, start);
        range.setEnd(node, end);
        for (const rect of range.getClientRects()) {
          if (this._flashRectVisible(rect, visible)) rects.push(rect);
        }
      }
      return rects;
    } catch (_) { return []; } // PDF.js can replace a text layer while it is being measured.
  },

  _readerLinkRectsOverlap(a, b) {
    const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return width > 0 && height > 0
      && width * height >= Math.min(a.width * a.height, b.width * b.height) * 0.5;
  },

  async _openReaderLinkHints(state, reader, pdfWin) {
    if (state.mode !== 'normal') return;
    this._closeReaderLinkHints(state);
    const app = pdfWin?.PDFViewerApplication;
    const view = this._readerSplitForWindow(reader, pdfWin)?.view;
    const root = this._reflowRoot?.(pdfWin.document);
    const zh = this._isZhLocale();
    if (!view || (!root && (!app?.pdfDocument || !app.pdfViewer))) {
      this._showStatus(state, zh ? '提示需要已加载的 PDF' : 'Hints need a loaded PDF');
      return;
    }
    const win = reader._window || reader._iframe?.ownerDocument?.defaultView;
    const ui = { reader, view, win, pdfWin, doc: pdfWin.document, root, viewer: app?.pdfViewer,
      pdfDoc: app?.pdfDocument, tabID: win?.Zotero_Tabs?.selectedID, badges: [], prefix: '', zh };
    state._citationRows ||= new WeakMap();
    ui.citationRows = state._citationRows;
    state._readerLinkHints = ui;
    try {
      this._stopSmoothHoldScroll(state, pdfWin);
      const visible = this._flashViewport(pdfWin);
      if (root) {
        this._renderReaderLinkHints(state, ui, this._reflowLinkTargets(ui, visible), visible);
        return;
      }
      const pages = [...new Set(this._readerVisibleLinkPages(ui, visible))].filter(index =>
        Number.isInteger(index) && index >= 0 && index < ui.pdfDoc.numPages);
      const targets = [], missing = [];
      for (const index of pages) {
        const native = this._readerNativeLinkTargets(ui, index);
        if (native.length) targets.push(...native);
        else missing.push(index);
      }
      if (missing.length && typeof ui.pdfDoc.getPage === 'function') {
        const fallback = await Promise.allSettled(missing.map(index =>
          this._readerAuthoredLinkTargets(ui, index)));
        for (const page of fallback) {
          if (page.status === 'fulfilled') targets.push(...page.value);
          else Zotero.debug('[ZoteroVim] read PDF links: ' + page.reason);
        }
      }
      if (!this._readerLinkHintsCurrent(state, ui)) {
        if (state._readerLinkHints === ui) this._closeReaderLinkHints(state);
        return;
      }
      const seen = new Set();
      const positioned = [];
      const viewport = this._flashViewport(pdfWin);
      viewport.linkPages = new Map();
      const readablePages = new Set();
      const textTargets = [...this._readerTextLinkTargets(ui, pages, viewport, readablePages)];
      for (const target of targets) {
        // On readable lines use the complete source text, including when it
        // rejects a fragment guessed by Zotero. Keep its wrapped-link fallback.
        if (target.parsed && target.source.rects.length === 1
            && readablePages.has(target.source.pageIndex)) continue;
        const rects = this._readerLinkRects(ui, target.source, viewport);
        if (!rects.length) continue;
        const key = this._readerLinkPositionKey(target.source);
        if (seen.has(key)) continue;
        seen.add(key);
        positioned.push({ target, rects });
      }
      // Overprinted text may expose both a URL and a shorter prefix at the same coordinates.
      textTargets.sort((a, b) => b.url.length - a.url.length);
      for (const target of textTargets) {
        const rects = this._readerTextLinkRects(ui, target, viewport);
        if (!rects.length) continue;
        const overlaps = item => (item.target.source?.pageIndex === target.pageIndex
          || (item.target.pageIndex === target.pageIndex && item.target.url.startsWith(target.url)))
          && rects.some(rect => item.rects.some(earlier => this._readerLinkRectsOverlap(rect, earlier)));
        if (positioned.some(overlaps)) continue;
        positioned.push({ target, rects });
      }
      // An annotation can cover a link; retain both as independently selectable targets.
      positioned.push(...this._readerAnnotationHintTargets(ui, pages, viewport));
      this._renderReaderLinkHints(state, ui, positioned, viewport);
    } catch (e) {
      if (state._readerLinkHints !== ui) return;
      this._closeReaderLinkHints(state);
      Zotero.debug('[ZoteroVim] open link hints: ' + e);
      this._showStatus(state, zh ? '无法读取链接或标注' : 'Could not read links or annotations');
    }
  },

  /** Collect visible native SDT anchors and the reader's rendered annotation overlays. */
  _reflowLinkTargets(ui, visible) {
    const positioned = [];
    const rectsFor = el => Array.from(el.getClientRects()).filter(rect =>
      this._flashRectVisible(rect, visible));
    for (const el of ui.root.querySelectorAll('a[href]')) {
      const rects = rectsFor(el);
      if (!rects.length) continue;
      const href = el.getAttribute('href');
      const url = this._readerLinkURL(href);
      const target = { el, href, url };
      if (!url) {
        if (!href.startsWith('#sdt-')) continue;
        const ids = el.dataset.refs?.split(/\s+/).map(ref => 'sdt-' + ref) || [href.slice(1)];
        const references = [];
        for (const id of ids) {
          const node = ui.doc.getElementById(id);
          const entry = node?.closest('.sdt-reference') || node;
          if (!entry) continue;
          references.push({ href: '#' + id, text: entry.textContent.trim() || el.textContent });
        }
        if (!references.length) continue;
        const node = ui.doc.getElementById(href.slice(1));
        if (references.length > 1 || node?.closest('.sdt-reference')
            || !node?.closest('figure,table,h1,h2,h3,h4,h5,h6')) {
          target.references = references;
        }
      }
      positioned.push({ target, rects });
    }
    const seen = new Set();
    const annotations = ui.view._annotationShadowRoot?.querySelectorAll('[data-annotation-id]');
    for (const el of annotations || []) {
      const annotationKey = el.getAttribute('data-annotation-id');
      if (!annotationKey || seen.has(annotationKey)) continue;
      const rects = rectsFor(el);
      if (!rects.length) continue;
      seen.add(annotationKey);
      positioned.push({ target: { el, annotationKey }, rects });
    }
    return positioned;
  },

  /** Split along the longer axis only when nearby labels would crowd each other. */
  _readerHintRegions(items, viewport) {
    const alphabet = this._hintAlphabet();
    if (items.length <= alphabet.length) return null;
    // Overlapping 112 x 88 windows catch runs straddling a cell boundary.
    // Eighteen typical 34 x 18 labels would already exceed the window area.
    const cells = new Map();
    const dense = items.some(({ rects: [rect] }) => {
      const x = Math.floor(rect.left / 56), y = Math.floor(rect.top / 44);
      for (const col of [x, x + 1]) {
        for (const row of [y, y + 1]) {
          const key = col + ',' + row;
          const count = (cells.get(key) || 0) + 1;
          if (count >= 18) return true;
          cells.set(key, count);
        }
      }
      return false;
    });
    const area = (viewport.right - viewport.left) * (viewport.bottom - viewport.top);
    if (!dense && items.length * 34 * 18 < area * 0.5) return null;

    const regions = [];
    const split = (group, count) => {
      let left = Infinity, top = Infinity, right = 0, bottom = 0;
      for (const item of group) {
        for (const rect of item.rects) {
          left = Math.min(left, rect.left);
          top = Math.min(top, rect.top);
          right = Math.max(right, rect.right);
          bottom = Math.max(bottom, rect.bottom);
        }
      }
      const width = right - left, height = bottom - top;
      if (count === 1) {
        regions.push({ group, label: alphabet[regions.length],
          rects: [{ left, top, right, bottom, width, height }] });
        return;
      }
      const axis = width > height ? 'left' : 'top';
      group.sort((a, b) => a.rects[0][axis] - b.rects[0][axis]);
      const half = Math.floor(count / 2);
      const mid = Math.floor(group.length * half / count);
      split(group.slice(0, mid), half);
      split(group.slice(mid), count - half);
    };
    // Keep the first key within the existing label budget, even past 26² targets.
    split(items, Math.min(alphabet.length, Math.ceil(items.length / 20)));
    return regions;
  },

  /** Index source fragments and occupied slots separately from DOM layout. */
  _placeReaderHints(ui, badges, parent) {
    const { left, top, right, bottom } = ui.viewport;
    const grid = new Map();
    const visit = (box, fn) => {
      for (let x = Math.floor(box.left / 48); x <= Math.floor(box.right / 48); x++) {
        for (let y = Math.floor(box.top / 48); y <= Math.floor(box.bottom / 48); y++) {
          if (fn(x * 65536 + y)) return true;
        }
      }
      return false;
    };
    const add = box => visit(box, key => {
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(box);
    });
    for (const badge of badges) {
      if (!badge.group) for (const rect of badge.rects) add(rect);
    }
    // Read all dimensions before writing positions. Prefix filtering never measures again.
    const sizes = badges.map(b => b.el.getBoundingClientRect?.());
    for (const [i, badge] of badges.entries()) {
      const rect = badge.rects[0];
      const w = Math.ceil(sizes[i]?.width || badge.restEl.textContent.length * 6 + 8);
      const h = Math.ceil(sizes[i]?.height || 16);
      const x = badge.group ? rect.left + (rect.width - w) / 2 : rect.left;
      const y = badge.group ? rect.top + (rect.height - h) / 2 : rect.top - h - 2;
      let slot, fallback;
      const tryAt = (cx, cy) => {
        const l = Math.max(left, Math.min(cx, right - w));
        const t = Math.max(top, Math.min(cy, bottom - h));
        const box = { left: l, top: t, right: l + w, bottom: t + h, occupied: true };
        let coversText = false;
        const taken = visit({ left: l - 2, top: t - 2, right: l + w + 2, bottom: t + h + 2 },
          key => grid.get(key)?.some(other => {
            if (l >= other.right + 2 || l + w + 2 <= other.left
                || t >= other.bottom + 2 || t + h + 2 <= other.top) return false;
            if (other.occupied) return true;
            coversText = true;
            return false;
          }));
        if (taken) return;
        if (!coversText) slot = box;
        fallback ||= box;
      };
      for (const row of [y, rect.bottom + 2, y - h - 2, rect.bottom + h + 4]) {
        for (const dx of [0, -w / 2, w / 2, -w - 2, w + 2]) {
          tryAt(x + dx, row);
          if (slot) break;
        }
        if (slot) break;
      }
      // Expand outward for coincident anchors. Prefer covering text to hiding a key.
      for (let r = 2; !slot && !fallback && r <= 8; r++) {
        for (let k = -r; k <= r && !slot; k++) {
          for (const [a, b] of [[k, -r], [k, r], [-r, k], [r, k]]) {
            tryAt(x + a * (w + 2), y + b * (h + 2));
            if (slot) break;
          }
        }
      }
      // A narrow split pane may only have space farther down the same column.
      if (!slot && !fallback) {
        for (let row = top; row + h <= bottom && !slot && !fallback; row += h + 2) {
          for (let col = left; col + w <= right && !slot; col += w + 2) tryAt(col, row);
        }
      }
      slot ||= fallback || { left, top, right: left + w, bottom: top + h, occupied: true };
      add(slot);
      badge.el.style.left = slot.left + 'px';
      badge.el.style.top = slot.top + 'px';
      if (badge.group) continue;
      const sx = slot.left + w / 2, sy = slot.top + h / 2;
      const dx = Math.max(rect.left, Math.min(sx, rect.right)) - sx;
      const dy = Math.max(rect.top, Math.min(sy, rect.bottom)) - sy;
      const length = Math.hypot(dx, dy);
      if (length < 22) continue;
      const line = ui.doc.createElement('div');
      line.style.cssText = 'position:fixed;pointer-events:none;z-index:99998;height:1px;' +
        'transform-origin:0 50%;opacity:.75;background:' + badge.el.style.borderColor +
        ';left:' + sx + 'px;top:' + sy + 'px;width:' + length + 'px;transform:rotate(' +
        Math.atan2(dy, dx) + 'rad);';
      parent.appendChild(line);
      badge.parts.push(line);
    }
  },

  /** Build one layer at a time, with one non-interactive tint per visible fragment. */
  _drawReaderHints(ui, items) {
    const { doc } = ui;
    const parent = doc.createDocumentFragment?.() || doc.body;
    const link = { background: '#f3ce8b', color: '#482d09', borderColor: '#aa7934' };
    const citation = { background: '#afd6c9', color: '#10382f', borderColor: '#568579' };
    const annotation = { background: '#b6cdef', color: '#162f54', borderColor: '#627fa9' };
    const region = { background: '#e0d6f4', color: '#382653', borderColor: '#866ca8' };
    for (const { target, rects, group, label } of items) {
      const badge = this._createHintBadge(doc, label, null, 0, rects[0], parent);
      Object.assign(badge, { target, rects, group, parts: [badge.el] });
      ui.badges.push(badge);
      badge.el.setAttribute('data-zv-link-hint', '');
      let palette = link;
      if (group) {
        palette = region;
        badge.el.style.fontSize = '13px';
      } else if (target.annotationKey) {
        palette = annotation;
        badge.el.setAttribute('data-zv-annotation-hint', '');
      } else if (this._readerLinkHasPreview(target)) {
        if (target.references || target.citationLabel) palette = citation;
        badge.restEl.textContent += ' ›';
      }
      Object.assign(badge.el.style, palette);
      badge.prefixEl.style.color = palette.color;
      badge.prefixEl.style.opacity = '0.55';
      for (const rect of rects) {
        const mark = doc.createElement('div');
        mark.setAttribute('data-zv-link-highlight', label);
        mark.style.cssText = 'position:fixed;pointer-events:none;z-index:99997;border-radius:3px;' +
          'left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' +
          rect.height + 'px;background:' + palette.borderColor + (group ? '12' : '36') +
          (group ? ';box-shadow:inset 0 0 0 1px ' + palette.borderColor + '99' : '');
        parent.appendChild(mark);
        badge.parts.push(mark);
      }
    }
    if (parent !== doc.body) doc.body.appendChild(parent);
    const lines = doc.createDocumentFragment?.() || doc.body;
    this._placeReaderHints(ui, ui.badges, lines);
    if (lines !== doc.body && lines.firstChild) doc.body.appendChild(lines);
  },

  _setReaderHintHidden(badge, hidden) {
    for (const part of badge.parts) part.hidden = hidden;
  },

  _restoreReaderRegions(ui) {
    if (!ui.regions || ui.badges === ui.regions) return;
    for (const badge of ui.badges) for (const part of badge.parts) part.remove();
    ui.badges = ui.regions;
    for (const badge of ui.badges) this._setReaderHintHidden(badge, false);
  },

  _renderReaderLinkHints(state, ui, positioned, viewport) {
    const { zh } = ui;
    if (!positioned.length) {
      this._closeReaderLinkHints(state);
      this._showStatus(state, zh ? '当前窗格没有可见链接或标注' : 'No visible links or annotations');
      return;
    }
    ui.viewport = { left: viewport.left, top: viewport.top,
      right: viewport.right, bottom: viewport.bottom };
    for (const item of positioned) {
      item.rects = item.rects.map(rect => {
        const left = Math.max(rect.left, viewport.left), top = Math.max(rect.top, viewport.top);
        const right = Math.min(rect.right, viewport.right);
        const bottom = Math.min(rect.bottom, viewport.bottom);
        return { left, top, right, bottom, width: right - left, height: bottom - top };
      });
    }
    positioned.sort((a, b) => a.rects[0].top - b.rects[0].top || a.rects[0].left - b.rects[0].left);
    const regions = this._readerHintRegions(positioned, viewport);
    if (regions) {
      this._drawReaderHints(ui, regions);
      ui.regions = ui.badges;
      this._showStatus(state, zh ? '输入首字母展开分区 · Esc 取消' : 'Type first key to expand · Esc cancels');
    } else {
      const labels = this._flashLabels(positioned.length, new Set());
      positioned.forEach((item, i) => { item.label = labels[i]; });
      this._drawReaderHints(ui, positioned);
      this._showStatus(state, zh ? '输入标签（青绿：引文 · 蓝：标注 · 金：链接） · Esc 取消'
        : 'Type a label (teal: citation · blue: annotation · gold: link) · Esc cancels');
    }
    ui.statusTimer = state._statusTimer;
  },

  _readerLinkHintOwnsKey(state, key, pdfWin) {
    const ui = state._readerLinkHints;
    return ui && (!pdfWin || ui.pdfWin === pdfWin)
      && (/^[a-z]$/i.test(key) || ['escape', 'backspace', 'enter', 'return'].includes(key)
        || (ui.linkPreview?.choices.length > 1
          && (key === ' ' || this._readerLinkPreviewMove(key) !== 0)));
  },

  _readerLinkPreviewMove(key) {
    if (['ctrl+j', 'ctrl+\n', 'arrowdown'].includes(key)) return 1;
    if (['ctrl+k', 'ctrl+\v', 'arrowup'].includes(key)) return -1;
    return 0;
  },

  _readerLinkHasPreview(target) {
    return !!(target.references || target.url || target.text || target.citationLabel);
  },

  _readerLinkSourceVisible(ui, target) {
    const visible = this._flashViewport(ui.pdfWin);
    if (ui.root) {
      return target.el.isConnected && (target.annotationKey
        ? target.el.getAttribute('data-annotation-id') === target.annotationKey
        : target.el.getAttribute('href') === target.href)
        && Array.from(target.el.getClientRects()).some(rect => this._flashRectVisible(rect, visible));
    }
    const rects = target.source ? this._readerLinkRects(ui, target.source, visible)
      : this._readerTextLinkRects(ui, target, visible);
    return rects.length > 0;
  },

  _onReaderLinkHintKeyDown(event, state, pdfWin) {
    const ui = state._readerLinkHints;
    if (!ui) return false;
    if (ui.pdfWin !== pdfWin || !this._readerLinkHintsCurrent(state, ui)
        || this._isEditableElement(event.target)) {
      this._closeReaderLinkHints(state);
      return false;
    }
    if (event.isComposing || event.keyCode === 229) return false;
    const key = this._keyString(event);
    if (!key) return false;
    if (!this._readerLinkHintOwnsKey(state, key, pdfWin)) {
      this._closeReaderLinkHints(state);
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const preview = ui.linkPreview;
    if (key === 'escape') {
      if (event.repeat) return true;
      if (preview?.marked.size) {
        preview.marked.clear();
        preview.message = '';
        preview.copying = false;
        ui.prefix = '';
        this._refreshReaderLinkChoices(ui, preview.choices);
      } else {
        this._closeReaderLinkHints(state);
      }
      return true;
    }
    const choices = preview?.choices || ui.badges;
    const direction = preview && this._readerLinkPreviewMove(key);
    if (preview && !event.repeat) preview.message = '';
    if (key === 'backspace') {
      if (ui.prefix) {
        ui.prefix = ui.prefix.slice(0, -1);
        if (preview) preview.selected = null;
      } else if (preview?.copying) {
        preview.copying = false;
      } else if (preview) {
        preview.el.remove();
        ui.prefix = preview.sourcePrefix;
        ui.linkPreview = null;
        this._refreshReaderLinkChoices(ui, ui.badges);
        return true;
      }
    } else if (direction) {
      const visible = choices.filter(choice => !choice.el.hidden);
      const index = visible.indexOf(preview.selected);
      const next = index < 0 ? (direction > 0 ? 0 : visible.length - 1)
        : Math.max(0, Math.min(index + direction, visible.length - 1));
      preview.selected = visible[next] || null;
      preview.selected?.el.scrollIntoView(Components.utils.cloneInto({ block: 'nearest' }, ui.pdfWin));
    } else if (preview && key === ' ' && !event.repeat) {
      const selected = preview.selected || choices.find(choice => !choice.el.hidden);
      if (selected) {
        preview.selected = selected;
        if (preview.marked.has(selected)) preview.marked.delete(selected);
        else preview.marked.add(selected);
        preview.copying = false;
        ui.prefix = '';
      }
    } else if (preview && !preview.copying && !event.repeat && (key === 'enter' || key === 'return')) {
      const selected = choices.length === 1 ? choices[0] : preview.selected;
      if (selected) void this._followReaderLinkHint(state, ui, selected.target);
      if (state._readerLinkHints !== ui) return true;
    } else if (preview && !event.repeat && !ui.prefix && key.toLowerCase() === 'y') {
      if (preview.marked.size) {
        this._copyReaderLinkChoices(state, ui, choices.filter(choice => preview.marked.has(choice)));
      } else if (choices.length === 1 || preview.copying) {
        this._copyReaderLinkChoices(state, ui, choices);
      } else {
        preview.copying = true;
      }
      if (state._readerLinkHints !== ui) return true;
    } else if (!event.repeat && /^[a-z]$/i.test(key)) {
      const next = ui.prefix + key.toUpperCase();
      const exact = choices.find(choice => choice.label === next);
      if (exact) {
        if (exact.group) {
          const labels = this._flashLabels(exact.group.length, new Set());
          exact.group.forEach((item, i) => { item.label = next + labels[i]; });
          for (const badge of ui.regions) this._setReaderHintHidden(badge, true);
          ui.prefix = next;
          ui.badges = [];
          try {
            this._drawReaderHints(ui, exact.group);
            this._refreshReaderLinkChoices(ui, ui.badges);
          } catch (e) {
            this._closeReaderLinkHints(state);
            Zotero.debug('[ZoteroVim] expand link hints: ' + e);
          }
        } else if (preview?.copying) {
          this._copyReaderLinkChoices(state, ui, [exact]);
          if (state._readerLinkHints === ui) this._refreshReaderLinkChoices(ui, choices);
        } else if (!preview && this._readerLinkHasPreview(exact.target)) {
          this._openReaderLinkPreview(state, ui, exact.target);
        } else {
          void this._followReaderLinkHint(state, ui, exact.target);
        }
        return true;
      }
      ui.prefix = choices.some(choice => choice.label.startsWith(next)) ? next : '';
      if (preview) preview.selected = null;
    }
    this._refreshReaderLinkChoices(ui, choices);
    return true;
  },

  _refreshReaderLinkChoices(ui, choices) {
    const preview = ui.linkPreview;
    if (!preview && ui.regions && !ui.prefix) {
      this._restoreReaderRegions(ui);
      return;
    }
    for (const choice of choices) {
      const hidden = !choice.label.startsWith(ui.prefix);
      if (preview) choice.el.hidden = hidden;
      else this._setReaderHintHidden(choice, hidden);
      if (!preview && (hidden || choice.group)) continue;
      choice.prefixEl.textContent = ui.prefix;
      choice.restEl.textContent = choice.label.slice(ui.prefix.length)
        + (!preview && this._readerLinkHasPreview(choice.target) ? ' ›' : '');
      if (preview) {
        choice.el.style.background = preview.selected === choice ? 'var(--zv-theme-control, #313244)' : '';
        choice.el.style.boxShadow = preview.marked.has(choice) ? 'inset 3px 0 var(--zv-theme-success, #a6e3a1)' : '';
      }
    }
    if (preview) this._updateReaderLinkPreviewFooter(ui);
  },

  /** Preview a URL or reference without leaving the current reading position. */
  _openReaderLinkPreview(state, ui, target) {
    if (!this._readerLinkHintsCurrent(state, ui)) return;
    try {
      if (!this._readerLinkSourceVisible(ui, target)) {
        this._closeReaderLinkHints(state);
        return;
      }
      const { doc, zh } = ui;
      const el = doc.createElement('div');
      const titleText = target.url ? (zh ? '链接' : 'Link') : (zh ? '参考文献' : 'References');
      el.setAttribute('data-zv-link-preview', '');
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', titleText);
      el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:100001;'
        + 'width:min(540px,calc(100vw - 28px));box-sizing:border-box;'
        + 'padding:10px;border:1px solid var(--zv-theme-border, #585b70);border-radius:8px;background:var(--zv-theme-surface, #1e1e2e);'
        + 'color:var(--zv-theme-text, #cdd6f4);box-shadow:0 3px 16px #0006;font:13px/1.45 sans-serif;pointer-events:none;';
      const title = doc.createElement('div');
      title.textContent = titleText;
      title.style.cssText = 'font-weight:bold;margin-bottom:6px;';
      const list = doc.createElement('div');
      list.style.cssText = 'max-height:40vh;overflow:auto;color-scheme:dark;'
        + 'scrollbar-width:thin;scrollbar-color:var(--zv-theme-border, #585b70) transparent;';
      const entries = target.references?.map(ref => ({ text: ref.text,
        target: ui.root ? { ...target, destination: ref.href }
          : { source: target.source, position: ref.position } }))
        || [{ text: target.text || target.url || target.citationLabel, target }];
      // Reserve Y as an initial key so yy cannot collide with an entry label.
      const labels = entries.length > 1 ? this._flashLabels(entries.length, new Set(['Y'])) : [''];
      const choices = entries.map((entry, i) => {
        const row = doc.createElement('div');
        row.style.cssText = 'padding:5px;border-radius:4px;overflow-wrap:anywhere;';
        const badge = doc.createElement('kbd');
        badge.style.cssText = 'color:var(--zv-theme-hint-text, #f9e2af);font-weight:bold;margin-right:8px;';
        const prefixEl = doc.createElement('span');
        prefixEl.style.opacity = '0.48';
        const restEl = doc.createElement('span');
        restEl.textContent = labels[i];
        badge.appendChild(prefixEl);
        badge.appendChild(restEl);
        const text = doc.createElement('span');
        const page = entry.target.position?.pageIndex + 1;
        text.textContent = entry.text || (zh ? '第 ' + page + ' 页' : 'p. ' + page);
        if (labels[i]) row.appendChild(badge);
        row.appendChild(text);
        list.appendChild(row);
        return { ...entry, label: labels[i], el: row, prefixEl, restEl, textEl: text };
      });
      const footer = doc.createElement('div');
      footer.setAttribute('aria-live', 'polite');
      footer.style.cssText = 'margin-top:6px;color:var(--zv-theme-muted, #a6adc8);font-size:11px;';
      el.appendChild(title);
      el.appendChild(list);
      el.appendChild(footer);
      doc.body.appendChild(el);
      const sourcePrefix = ui.prefix;
      ui.prefix = '';
      ui.linkPreview = { el, sourcePrefix, choices, footer, target, selected: null, marked: new Set() };
      if (target.citationLabel) {
        this._loadReaderCitationPreview(state, ui, ui.linkPreview);
      }
      this._updateReaderLinkPreviewFooter(ui);
      for (const badge of ui.badges) this._setReaderHintHidden(badge, true);
    } catch (e) {
      this._closeReaderLinkHints(state);
      Zotero.debug('[ZoteroVim] open link preview: ' + e);
    }
  },

  /** Fetch only the selected destination, leaving the original link intact for Enter. */
  async _loadReaderCitationPreview(state, ui, preview) {
    try {
      const { target } = preview;
      const position = target.position;
      const anchor = position
        ? { pageIndex: position.pageIndex, left: position.rects[0][0], top: position.rects[0][3] }
        : await this._readerOutlineHeadingPosition(target, ui.pdfDoc);
      if (!Number.isInteger(anchor.pageIndex) || !Number.isFinite(anchor.top)) return;
      const page = await this._readerPdfPage(ui.pdfDoc, anchor.pageIndex);
      const data = await page.getTextContent();
      if (ui.linkPreview !== preview || !this._readerLinkHintsCurrent(state, ui)) return;
      const text = this._readerCitationText(this._readerPdfTextLines(data.items), anchor);
      if (!text) return;
      const choice = preview.choices[0];
      choice.text = text;
      choice.textEl.textContent = choice.text;
    } catch (e) {
      Zotero.debug('[ZoteroVim] citation preview: ' + e);
    }
  },

  _readerCitationText(lines, anchor) {
    let first, distance = Infinity;
    for (const line of lines) {
      const dx = Number.isFinite(anchor.left) ? Math.abs(line.x - anchor.left) : 0;
      const dy = Math.abs(line.y + line.height - anchor.top);
      if (dy > 3 * line.height || dy + dx * 0.2 >= distance) continue;
      first = line;
      distance = dy + dx * 0.2;
    }
    if (!first) return;
    const parts = [first.text];
    let previous = first;
    for (const line of lines.slice(lines.indexOf(first) + 1)) {
      if (Math.abs(line.x - first.x) > first.height * 4 || line.y >= previous.y) continue;
      if (previous.y - line.y > first.height * 1.8 || parts.length >= 8
          || /^(?:\[\d+\]|\d+[.)]\s)/u.test(line.text)) break;
      parts.push(line.text);
      previous = line;
    }
    return parts.join(' ');
  },

  _updateReaderLinkPreviewFooter(ui) {
    const { zh, linkPreview: preview } = ui;
    const count = preview.marked.size;
    let help;
    if (preview.choices.length === 1) {
      help = zh ? 'Enter 打开 · y 复制' : 'Enter open · y copy';
    } else if (count) {
      help = zh ? `Ctrl+j/k 移动 · 空格切换标记 · y 复制已标记（${count} 条）`
        : `Ctrl+j/k move · Space toggle mark · y copy marked (${count})`;
    } else if (preview.copying) {
      help = zh ? '输入标签复制一条 · y 复制全部 · Ctrl+j/k 移动'
        : 'Type a label to copy one · y copy all · Ctrl+j/k move';
    } else {
      help = zh ? '标签或 Ctrl+j/k + Enter 跳转 · y + 标签复制一条 · yy 复制全部 · 空格标记'
        : 'Label or Ctrl+j/k + Enter jump · y + label copy one · yy copy all · Space mark';
    }
    const escape = count ? (zh ? 'Esc 清除标记' : 'Esc clear marks')
      : (zh ? 'Esc 关闭' : 'Esc close');
    preview.footer.textContent = (preview.message ? preview.message + ' · ' : '')
      + help + (zh ? ' · Backspace 返回 · ' : ' · Backspace back · ') + escape;
  },

  _copyReaderLinkChoices(state, ui, choices) {
    const { linkPreview: preview, zh } = ui;
    if (!this._readerLinkSourceVisible(ui, preview.target)) {
      this._closeReaderLinkHints(state);
      return;
    }
    ui.prefix = '';
    preview.copying = false;
    const texts = choices.map(choice => choice.text).filter(Boolean);
    if (!texts.length) {
      preview.message = zh ? '没有可复制的文字' : 'No text to copy';
      return;
    }
    try {
      Components.classes['@mozilla.org/widget/clipboardhelper;1']
        .getService(Components.interfaces.nsIClipboardHelper).copyString(texts.join('\n'));
      preview.message = zh ? '已复制 ' + texts.length + ' 条' : 'Copied ' + texts.length;
    } catch (e) {
      Zotero.debug('[ZoteroVim] copy link preview: ' + e);
      preview.message = zh ? '复制失败' : 'Copy failed';
    }
  },

  _closeReaderLinkHints(state, pdfWin = null) {
    const ui = state._readerLinkHints;
    if (!ui || (pdfWin && ui.pdfWin !== pdfWin)) return;
    state._readerLinkHints = null;
    if (ui.statusTimer && ui.statusTimer === state._statusTimer) {
      clearTimeout(ui.statusTimer);
      state._statusTimer = null;
      state._statusActive = false;
      this._updateIndicator(state);
    }
    try { ui.linkPreview?.el.remove(); } catch (_) {}
    for (const badge of new Set([...ui.badges, ...(ui.regions || [])])) {
      for (const part of badge.parts) {
        try { part.remove(); } catch (_) {}
      }
    }
  },

  async _followReaderLinkHint(state, ui, target) {
    if (!this._readerLinkHintsCurrent(state, ui)) return;
    this._closeReaderLinkHints(state);
    const { reader, view, pdfWin } = ui;
    const request = {};
    state._readerJumpRequest = request;
    const current = () => state._readerJumpRequest === request && !pdfWin.closed
      && pdfWin.PDFViewerApplication?.pdfDocument === ui.pdfDoc
      && [reader._internalReader?._primaryView, reader._internalReader?._secondaryView].includes(view)
      && ui.tabID === ui.win?.Zotero_Tabs?.selectedID;
    try {
      if (target.annotationKey) {
        // Recheck the item and its visibility: it may have been edited or deleted
        // while hints were open. Use the same selection path as [a / ]a.
        const annotation = this._readerHintAnnotations(ui)
          .find(item => item.key === target.annotationKey);
        const visible = this._flashViewport(pdfWin);
        if (!annotation) return;
        if (ui.root) {
          if (!this._readerLinkSourceVisible(ui, target)) return;
        } else {
          const pages = new Set(this._readerVisibleLinkPages(ui, visible));
          if (!this._readerAnnotationHintRects(ui, annotation, visible, pages).length) return;
        }
        this._clearReaderJumpCue(state, pdfWin);
        if (this._navigateToAnnotationKey(state, reader, annotation, pdfWin)) {
          state.lastAnnotationKey = annotation.key;
          state._readerAnnotationJumpWin = pdfWin;
        }
        return;
      }
      if (!this._readerLinkSourceVisible(ui, target)) return;
      if (target.url) {
        if (typeof view._onOpenLink === 'function') await view._onOpenLink(target.url);
        else Zotero.launchURL(target.url);
        return;
      }
      this._clearReaderJumpCue(state, pdfWin);
      if (ui.root) {
        const href = target.destination || target.href;
        if (await this._reflowOutlineJump(reader, pdfWin, { href })) {
          state.lastAnnotationKey = null;
          this._recordReaderHistoryPoint(reader, state, pdfWin);
        }
        return;
      }
      if (target.position) {
        const outer = reader._iframeWindow;
        await view.navigate(Components.utils.cloneInto({ position: target.position }, outer),
          Components.utils.cloneInto({ behavior: 'instant' }, outer));
        if (!current()) return;
        const { pageIndex, rects } = target.position;
        const page = ui.viewer.getPageView?.(pageIndex);
        this._showReaderJumpCue(state, pdfWin, page, rects.reduce(this._readerUnionRects));
      } else {
        const linkService = pdfWin.PDFViewerApplication.pdfLinkService;
        const dest = typeof target.dest === 'string'
          ? target.dest : Components.utils.cloneInto(target.dest, pdfWin);
        await this._recordReaderHistoryPoint(reader, state, pdfWin, linkService.goToDestination(dest));
        if (!current()) return;
        const position = await this._readerOutlineHeadingPosition({ dest: target.dest }, ui.pdfDoc);
        if (!current() || !Number.isInteger(position.pageIndex)) return;
        const page = ui.viewer.getPageView?.(position.pageIndex);
        const region = this._readerJumpAnchorRect(page, position);
        if (region) this._showReaderJumpCue(state, pdfWin, page, region);
      }
      if (current()) state.lastAnnotationKey = null;
    } catch (e) {
      Zotero.debug('[ZoteroVim] follow PDF link: ' + e);
      if (current()) this._showStatus(state, ui.zh ? '无法打开链接或标注'
        : 'Could not open link or annotation');
    }
  },
});
