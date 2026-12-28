/* global Zotero, Components, ZoteroVim */
/* eslint-disable no-unused-vars */

// The draft uses PDF points from the upper left of the unrotated crop box.
// Only the screen transform and the native reader callbacks cross coordinate systems.
(() => {
  const { min, max, ceil, floor, abs } = Math;
  const TYPES = { placeNote: 'note', placeArea: 'image', pinReaderRegion: 'image',
    placeText: 'text', composeText: 'text' };
  const GRID = 'qweasdzxc';
  const clamp = (n, lo, hi) => max(lo, min(n, hi));
  const box = (x, y, w, h) => ({ x, y, w, h });
  const corners = (a, b) => box(min(a[0], b[0]), min(a[1], b[1]),
    abs(a[0] - b[0]), abs(a[1] - b[1]));
  const nativeBox = (p, r) => box(r[0] - p.left, p.top - r[3], r[2] - r[0], r[3] - r[1]);
  const toPDF = (p, r) => [p.left + r.x, p.top - r.y - r.h, p.left + r.x + r.w, p.top - r.y];
  const fit = (p, r) => box(clamp(r.x, 0, p.w - r.w), clamp(r.y, 0, p.h - r.h), r.w, r.h);
  const local = (p, x, y) => {
    const [a, b] = p.page.viewport.convertToPdfPoint(x - p.ox, y - p.oy);
    return [a - p.left, p.top - b];
  };
  const nativeClone = (p, value) => Components.utils.cloneInto(value, p.reader._iframeWindow);
  const point = (p, x, y) => p.page.viewport.convertToViewportPoint(p.left + x, p.top - y);
  const element = (doc, tag, parent, css) => {
    const el = doc.createElement(tag);
    el.style.cssText = css;
    parent.appendChild(el);
    return el;
  };

  /** Resolve a visual selection before focus moves to the draft textarea. */
  function selection(z, state, win) {
    const sel = win.getSelection();
    const runs = z._orderedReaderVisual(state, win)?.runs
      || Array.from({ length: sel.rangeCount }, (_, i) => ({ range: sel.getRangeAt(i) }));
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const pages = new Set();
    for (const { range, page } of runs) {
      z._getRangeTextRects(range, win.document, (rect, node) => {
        const el = page || node.parentElement?.closest('.page[data-page-number]');
        pages.add(Number(el?.dataset.pageNumber) - 1);
        left = min(left, rect.left);
        right = max(right, rect.right);
        top = min(top, rect.top);
        bottom = max(bottom, rect.bottom);
      });
    }
    if (pages.size !== 1 || !Number.isInteger([...pages][0])) return null;
    return { index: [...pages][0], left, top, right, bottom };
  }

  function geometry(z, p) {
    const bounds = p.page.div.getBoundingClientRect();
    p.ox = bounds.left + (p.page.div.clientLeft || 0);
    p.oy = bounds.top + (p.page.div.clientTop || 0);
    const [x, y] = point(p, 0, 0);
    const [xx, xy] = point(p, 1, 0);
    const [yx, yy] = point(p, 0, 1);
    p.transform = [xx - x, xy - y, yx - x, yy - y];
    p.layer.style.transform = 'matrix(' + [...p.transform, x + p.ox, y + p.oy].join(',') + ')';
    const v = z._flashViewport(p.pdfWin);
    const clip = corners(local(p, v.left, v.top), local(p, v.right, v.bottom));
    const l = max(0, clip.x), t = max(0, clip.y);
    p.visible = box(l, t, min(p.w, clip.x + clip.w) - l, min(p.h, clip.y + clip.h) - t);
  }

  // Sample the rendered canvas once, never the full-resolution RGBA buffer.
  // Dominant colour works for sepia and dark pages as well as white ones.
  function raster(p, cells, cols, rows) {
    const source = p.page.div.querySelector('.canvasWrapper canvas');
    if (!source?.width || !source.height || p.page.renderingState !== 3) return false;
    const key = [source.width, source.height, cols, rows, p.page.viewport.rotation].join('/');
    const cache = p.state._placementRaster ||= new WeakMap();
    const old = cache.get(source);
    if (old?.key === key) {
      cells.set(old.cells);
      return true;
    }
    try {
      const sample = p.doc.createElement('canvas');
      sample.width = cols * 2;
      sample.height = rows * 2;
      const ctx = sample.getContext('2d');
      const [x, y] = point(p, 0, 0);
      const [a, b, c, d] = p.transform;
      const det = a * d - b * c;
      const sx = sample.width / p.w / det, sy = sample.height / p.h / det;
      ctx.setTransform(d * sx, -b * sy, -c * sx, a * sy, (c*y-d*x)*sx, (b*x-a*y)*sy);
      ctx.drawImage(source, 0, 0, p.page.viewport.width, p.page.viewport.height);
      const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
      const counts = new Uint32Array(4096);
      let mode = 0, peak = 0;
      for (let i = 0; i < data.length; i += 4) {
        const bucket = (data[i] >> 4) * 256 + (data[i+1] >> 4) * 16 + (data[i+2] >> 4);
        if (++counts[bucket] > peak) { mode = i; peak = counts[bucket]; }
      }
      if (!data[mode + 3] || peak < data.length / 16) return false;
      for (let i = 0; i < data.length; i += 4) {
        if (abs(data[i] - data[mode]) + abs(data[i+1] - data[mode+1])
            + abs(data[i+2] - data[mode+2]) > 28) {
          const pixel = i / 4;
          cells[floor(pixel / (cols * 4)) * cols + floor(pixel % (cols * 2) / 2)] = 1;
        }
      }
      cache.set(source, { key, cells: cells.slice() });
      return true;
    } catch (_) { return false; }
  }

  /** Rebuild mutable annotation obstacles separately from the cached page pixels.
   * A summed-area table makes every candidate query constant time.
   */
  function occupancy(p) {
    const step = max(4, p.w / 240, p.h / 280);
    const cols = ceil(p.w / step), rows = ceil(p.h / step);
    const cells = new Uint8Array(cols * rows);
    const sampled = raster(p, cells, cols, rows);
    const mark = r => {
      const x = clamp(floor(r.x / step), 0, cols);
      const end = clamp(ceil((r.x + r.w) / step), 0, cols);
      const bottom = min(rows, ceil((r.y + r.h) / step));
      for (let y = max(0, floor(r.y / step)); y < bottom; y++) {
        cells.fill(1, y * cols + x, y * cols + end);
      }
    };
    const chars = p.view._pdfPages?.[p.index]?.chars;
    const glyphCache = p.state._placementGlyphs ||= new WeakMap();
    const cached = glyphCache.get(chars);
    if (cached && cached.length === chars.length && cached.top === p.top && cached.left === p.left) {
      p.glyphs = cached.rects;
    } else {
      p.glyphs = [];
      for (const ch of chars || []) {
        const rect = ch.rect;
        p.glyphs.push(rect ? nativeBox(p, rect) : null);
      }
      if (chars) glyphCache.set(chars, { length: chars.length, top: p.top, left: p.left,
        rects: p.glyphs });
    }
    for (const r of p.glyphs) if (r) mark(r);
    if (p.selection) mark(p.anchor);
    // Include annotations hidden by the current sidebar filter.
    p.annotations = p.reader._internalReader._state?.annotations || p.view._annotations;
    for (const ann of p.annotations || []) {
      if (ann.id === p.id || !ann.position) continue;
      const pos = ann.position;
      if (pos.pageIndex + 1 === p.index) {
        for (const r of pos.nextPageRects || []) mark(nativeBox(p, r));
      }
      if (pos.pageIndex !== p.index) continue;
      for (const rect of pos.rects || []) {
        const r = nativeBox(p, rect);
        if (!pos.rotation) mark(r);
        else {
          const size = Math.hypot(r.w, r.h);
          mark(box(r.x + (r.w-size)/2, r.y + (r.h-size)/2, size, size));
        }
      }
      for (const path of pos.paths || []) {
        let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
        for (let i = 0; i < path.length; i += 2) {
          const x = path[i] - p.left, y = p.top - path[i+1];
          l = min(l, x); r = max(r, x);
          t = min(t, y); b = max(b, y);
        }
        const pad = pos.width || 2;
        mark(box(l-pad, t-pad, r-l+2*pad, b-t+2*pad));
      }
    }
    const stride = cols + 1;
    const sum = new Uint32Array(stride * (rows + 1));
    for (let y = 0; y < rows; y++) {
      let row = 0;
      for (let x = 0; x < cols; x++) {
        row += cells[y * cols + x];
        sum[(y+1)*stride+x+1] = sum[y*stride+x+1] + row;
      }
    }
    p.sampled = sampled;
    p.known = sampled || p.glyphs.some(Boolean);
    p.step = step;
    p.occupied = (l, t, r, b) =>
      sum[b*stride+r] - sum[t*stride+r] - sum[b*stride+l] + sum[t*stride+l] > 0;
    p.blocked = (x, y, w, h) => {
      const l = max(0, floor((x-2)/step)), r = min(cols, ceil((x+w+2)/step));
      const t = max(0, floor((y-2)/step)), b = min(rows, ceil((y+h+2)/step));
      return p.occupied(l, t, r, b);
    };
  }

  function position(p, r, size = p.size) {
    const pos = { pageIndex: p.index, rects: [toPDF(p, r)] };
    if (p.type === 'text') Object.assign(pos, { fontSize: size, rotation: 0 });
    return pos;
  }

  // Zotero measures an unscaled, padding-free textarea, but paints a scaled
  // .textAnnotation with native padding. Narrow CJK lines can wrap differently.
  function displayHeight(p, width, size) {
    const scale = p.page.viewport.scale;
    if (!(scale > 0)) return 0;
    const probe = p.doc.createElement('textarea');
    probe.className = 'textAnnotation';
    probe.dir = 'auto';
    probe.disabled = true;
    probe.value = p.text;
    probe.style.cssText = 'visibility:hidden;position:absolute;left:0;top:0;overflow:hidden;'
      + 'box-sizing:border-box;word-break:break-word;border:none;height:1px;'
      + 'width:' + width * scale + 'px;font-size:' + size * scale + 'px;';
    const family = p.reader._iframeWindow.computedFontFamily;
    if (family) probe.style.fontFamily = family;
    p.page.div.appendChild(probe);
    try {
      return ceil((probe.scrollHeight + 2) / scale);
    } finally {
      probe.remove();
    }
  }

  /** Read overflow from the selected native editor, including its actual font
   * and padding. Adding only overflow avoids growing a fitted box on every ze.
   */
  function liveHeight(p) {
    const r = p.rect;
    const nodes = p.page.div.querySelectorAll?.('.customAnnotationLayer textarea.textAnnotation');
    for (const node of nodes || []) {
      if (node.getAttribute('data-id') !== p.id || !node.clientHeight) continue;
      const overflow = node.scrollHeight - node.clientHeight;
      if (overflow > 0) return ceil(r.h + (overflow + 2) * r.h / node.clientHeight);
      return r.h;
    }
    return null;
  }

  /** Zotero mounts the native textarea asynchronously. Inspect only this new
   * annotation, and never overwrite edits or adjust an already fitted box.
   */
  function checkCreatedText(z, p, added) {
    const { state, pdfWin, view } = p;
    const saved = snapshot(added);
    p.id = added.id;
    state._pendingTextFit = p;
    let frames = 0;
    const inspect = () => {
      if (state._pendingTextFit !== p) return;
      let retry = false;
      try {
        if (!z._placementCurrent(p, '_pendingTextFit')) return;
        const current = original(p);
        if (current && snapshot(current) !== saved) return;
        const h = current && liveHeight(p);
        frames++;
        if ((h == null && frames < 12) || (h === p.rect.h && frames < 3)) {
          pdfWin.requestAnimationFrame(inspect);
          retry = true;
          return;
        }
        if (!(h > p.rect.h)) return;
        const { x, y, w } = p.rect;
        const extra = h - p.rect.h;
        // Prefer extending downwards. Keep the user's width and font.
        const top = [y, y - extra].find(t => t >= 0 && t + h <= p.h
          && !p.blocked(x, t === y ? y + p.rect.h : t, w, extra));
        if (top == null) {
          z._showStatus(state, p.zh ? '空间不足，可用 ze 调整' : 'Not enough space. Adjust with ze');
          return;
        }
        const rect = box(x, top, w, h);
        const sortIndex = placementSortIndex(p, rect);
        view._onUpdateAnnotations(nativeClone(p, [{ id: p.id, position: position(p, rect), sortIndex }]));
      } catch (err) {
        Zotero.debug('[ZoteroVim] Check new text height: ' + err);
      } finally {
        if (state._pendingTextFit === p && !retry) state._pendingTextFit = null;
      }
    };
    pdfWin.requestAnimationFrame(inspect);
  }

  /** Reserve the larger of the native and zoomed heights before testing free space. */
  function height(p, width, size = p.size) {
    if (!p.text) return ceil(size * 2.7);
    const key = p.page.viewport.scale + '/' + size + '/' + width;
    if (p.heights.has(key)) return p.heights.get(key);
    let h;
    if (typeof p.view.adjustTextAnnotationPosition === 'function') {
      const pos = position(p, box(5, 5, width, size * 2), size);
      const adjusted = p.view.adjustTextAnnotationPosition(nativeClone(p, {
        type: 'text', comment: p.text, position: pos,
      }));
      const rect = adjusted.rects[0];
      h = ceil(rect[3] - rect[1]);
    } else {
      const probe = element(p.doc, 'textarea', p.doc.body, 'position:fixed;visibility:hidden;'
        + 'padding:0;border:0;height:1px;overflow:hidden;word-break:break-word;font:'
        + size + 'px sans-serif;width:' + width + 'px');
      probe.value = p.text;
      h = probe.scrollHeight;
      probe.remove();
    }
    h = max(h, displayHeight(p, width, size));
    if (!(h > 0)) throw new Error('Invalid text metrics');
    p.heights.set(key, h);
    return h;
  }

  /** Measure only a bounded set of widths. Keep the best site on each side
   * of the selection, with the font size used to measure that exact site.
   */
  function candidates(p) {
    if (!p.known || p.type === 'image') return [];
    const v = p.visible, anchor = p.anchor;
    const cy = anchor.y + anchor.h / 2;
    const auto = p.type === 'text' && !p.id && !p.manualSize;
    // A zoomed PDF can have a perfectly usable margin outside the pane.
    // Stay in the current vertical reading band and reveal the chosen site.
    const fullWidth = auto && p.container?.scrollWidth > p.container?.clientWidth
      && !p.transform[1];
    const left = fullWidth ? 0 : v.x;
    const right = fullWidth ? p.w : v.x + v.w;
    const maxW = min(480, v.w - 10);
    const options = [];
    const step = p.step;
    const firstX = ceil((left + 3) / step);
    const firstY = ceil((v.y + 3) / step);
    const preferred = auto ? p.preferredSize : p.size;

    function scan(w, size) {
      if (w > maxW || (p.type === 'text' && w < size * 3)) return;
      const h = p.type === 'note' ? 22 : height(p, w, size);
      if (h > v.h - 10) return;
      const best = [];
      const cols = ceil((w + 4) / step), rows = ceil((h + 4) / step);
      const lastX = floor((right - w - 7) / step);
      const lastY = floor((v.y + v.h - h - 7) / step);
      // Short margin notes can be taller than wide. A full paragraph in a
      // narrow strip should rank behind a readable header or footer.
      const shape = h * 0.45 + w * 0.1 + max(0, h - w * 1.8)
        + 1.5 * max(0, h - max(160, w * 2));
      const shrink = (preferred - size) * 5;
      for (let j = firstY; j <= lastY; j++) {
        const y = j * step + 2;
        const dy = abs(y + h / 2 - cy);
        for (let i = firstX; i <= lastX; i++) {
          if (p.occupied(i, j, i + cols, j + rows)) continue;
          const x = i * step + 2;
          const dx = max(0, anchor.x - x - w, x - anchor.x - anchor.w);
          const sector = x >= anchor.x + anchor.w ? 0 : x + w <= anchor.x ? 1 : y < cy ? 2 : 3;
          const pan = max(0, v.x - x, x + w - v.x - v.w);
          const score = dx * 0.65 + dy * 1.3 + shape + shrink + pan * 0.12
            + (sector === 0 ? 0 : auto ? 65 : 14);
          if (!best[sector] || best[sector].score > score) {
            best[sector] = { x, y, w, h, size, score, sector, dy };
          }
        }
      }
      options.push(...best.filter(Boolean));
    }

    if (p.type === 'note') scan(22, preferred);
    else {
      for (const w of [48, 64, 84, 110, 144, 190, 250, 320]) scan(w, preferred);
      if (p.text && maxW > 350 && p.text.length * preferred > 1000) scan(floor(maxW), preferred);
      // Avoid extra native layout reads when the original size fits beside the text.
      const fitsRight = options.some(s => s.sector === 0 && s.dy < 32 && s.h <= s.w * 2);
      if (auto && !fitsRight) {
        for (const w of [84, 64, 48, 40, 36, 32, 28, 24]) {
          const size = min(preferred, max(8, min(10, floor(w / 4))));
          if (size !== preferred || w < 48) scan(w, size);
        }
      }
    }
    const sites = [];
    for (const r of options.sort((a, b) => a.score - b.score)) {
      if (!sites.some(s => s.x < r.x+r.w && r.x < s.x+s.w && s.y < r.y+r.h && r.y < s.y+s.h)) {
        sites.push(r);
      }
      if (sites.length === 3) break;
    }
    return sites;
  }

  function chooseSite(p, site) {
    p.rect = site;
    p.size = site.size;
    const v = p.visible;
    const dx = max(0, site.x + site.w - v.x - v.w) - max(0, v.x - site.x);
    if (dx && p.container && !p.transform[1]) {
      p.container.scrollLeft += (dx + Math.sign(dx) * 5) * p.transform[0];
    }
  }

  function panel(p) {
    const { doc } = p;
    p.layer = element(doc, 'div', doc.body, 'position:fixed;left:0;top:0;transform-origin:0 0;'
      + 'z-index:99996;pointer-events:none;user-select:none;');
    p.panel = element(doc, 'div', doc.body, 'position:fixed;left:50%;transform:translateX(-50%);'
      + 'bottom:26px;z-index:100002;max-width:92vw;width:max-content;box-sizing:border-box;'
      + 'background:var(--zv-theme-surface,#242933);color:var(--zv-theme-text,#f3f5f9);'
      + 'border:1px solid var(--zv-theme-border,#677488);border-radius:9px;padding:8px 12px;'
      + 'box-shadow:0 5px 22px #0003;font:12px/1.6 sans-serif;');
    p.input = element(doc, 'textarea', p.panel, 'width:min(410px,78vw);height:96px;'
      + 'font:15px/1.5 sans-serif;border:1px solid #829baf;border-radius:5px;'
      + 'padding:8px;resize:vertical;box-sizing:border-box;');
    p.input.hidden = true;
    p.input.placeholder = p.zh ? '输入批注内容' : 'Write annotation';
    p.input.setAttribute('aria-label', p.input.placeholder);
    p.status = element(doc, 'div', p.panel, 'white-space:pre-line');
    p.status.setAttribute('role', 'status');
  }

  function draw(p) {
    p.layer.textContent = '';
    const zh = p.zh;
    const r = p.rect;
    const frame = (b, css) => element(p.doc, 'div', p.layer,
      'position:absolute;box-sizing:border-box;left:' + b.x + 'px;top:' + b.y
      + 'px;width:' + b.w + 'px;height:' + b.h + 'px;' + css);
    if (p.grid) {
      const { x, y, w, h } = p.grid;
      for (let i = 0; i < 9; i++) {
        const tile = box(x + i%3*w/3, y + floor(i/3)*h/3, w/3, h/3);
        const cell = frame(tile, 'border:0.7px solid #377983;background:#a7dfdf55;'
          + 'display:grid;place-items:center;');
        element(p.doc, 'b', cell, 'font:bold 10px monospace;border-radius:2px;padding:2px 4px;'
          + 'background:#205967;color:white;').textContent = GRID[i].toUpperCase();
      }
      p.status.textContent = zh ? '选择网格 · 再按 g 细分 · Esc 返回' : 'Pick cell · g refine · Esc back';
      return;
    }
    if (!p.editing) {
      for (const [i, site] of p.sites.entries()) {
        if (site === r) continue;
        const other = frame(site, 'outline:1px dashed #457694;background:#9fc1d429;');
        element(p.doc, 'b', other, 'background:#385672;color:white;font:10px monospace;'
          + 'padding:1px 3px;').textContent = 'ASD'[i];
      }
      const preview = frame(r, 'outline:1px solid #147c76;box-shadow:0 0 0 2px #fff9;'
        + 'background:' + (p.type === 'image' ? '#72c9c532' : '#fffdf0df') + ';'
        + 'white-space:pre-wrap;overflow-wrap:anywhere;font:' + p.size + 'px sans-serif;'
        + 'color:' + p.color + ';');
      if (p.type === 'text') preview.textContent = p.text;
      if (p.type === 'note') preview.style.background = p.color;
      if (p.type === 'image') {
        const x = p.fixed ? p.cursor.x : r.x;
        const y = p.fixed ? p.cursor.y : r.y;
        frame(box(x-2, y-2, 4, 4), 'background:#176d68;outline:1px solid white;');
      }
      const index = p.sites.indexOf(r);
      if (index >= 0) {
        frame(box(r.x, max(0, r.y-13), 12, 12), 'background:#147c76;color:#fff;'
          + 'text-align:center;font:bold 10px/12px monospace;').textContent = 'ASD'[index];
      }
    }
    const name = p.pin ? (zh ? '固定区域' : 'Pin region')
      : { image: zh ? '区域' : 'Area', note: zh ? '笔记' : 'Note',
      text: (zh ? '文字 ' : 'Text ') + p.size + ' pt' }[p.type];
    const header = name + (p.type === 'note' ? '' : '   ' + Math.round(r.w)
      + ' × ' + Math.round(r.h) + ' pt');
    if (p.editing) {
      p.status.textContent = name + (zh ? '   Ctrl+Enter 预览 · Esc 取消'
        : '   Ctrl+Enter preview · Esc cancel');
      return;
    }
    const overlap = p.type !== 'image' && p.blocked?.(r.x, r.y, r.w, r.h);
    const warning = p.type === 'image' ? '' : !p.known
      ? (zh ? '无法确认空白，请手动定位' : 'Unverified space. Position manually')
      : p.noSpace ? (zh ? '未找到合适空白，请手动定位' : 'No free space found. Position manually')
      : overlap ? (zh ? '可能遮挡内容' : 'May cover content')
      : !p.sampled ? (zh ? '未检查图片' : 'Graphics unchecked') : '';
    const hint = p.first ? (zh ? 'Enter 定第一角' : 'Enter first corner')
      : p.pin ? (zh ? 'Enter 固定' : 'Enter pin')
      : p.type !== 'image' && !p.text ? (zh ? 'Enter 输入' : 'Enter write')
      : (zh ? 'Enter 保存' : 'Enter save');
    const tips = ['hjkl', zh ? 'g 网格' : 'g grid'];
    if (p.sites.length) tips.push('Tab / ' + 'ASD'.slice(0, p.sites.length));
    if (p.type === 'text') tips.push(zh ? 'HL 宽度 · ± 字号' : 'HL width · ± size');
    if (p.type === 'image' && !p.first) tips.push(zh ? 'o 对角 · HJKL 缩放' : 'o corner · HJKL size');
    if (p.type !== 'image') tips.push(zh ? 'i 编辑' : 'i edit');
    tips.push(hint, 'Esc');
    p.status.textContent = [header, warning, p.count].filter(Boolean).join('   ')
      + '\n' + tips.join(' · ');
    const [, y] = point(p, r.x + r.w/2, r.y + r.h/2);
    const high = p.oy + y > p.pdfWin.innerHeight * 0.65;
    p.panel.style.top = high ? '20px' : 'auto';
    p.panel.style.bottom = high ? 'auto' : '26px';
  }

  function edit(p) {
    p.editing = true;
    p.input.hidden = false;
    p.input.value = p.text;
    p.input.focus();
    draw(p);
  }

  function recommend(p) {
    if (!p.blocked) occupancy(p);
    p.sites = candidates(p);
    p.noSpace = !p.sites.length;
    if (p.sites.length) chooseSite(p, p.sites[0]);
    else if (!p.id && p.type === 'text') {
      const w = min(p.w, max(p.rect.w, min(250, p.visible.w - 12)));
      p.rect = fit(p, { ...p.rect, w, h: height(p, w) });
    }
  }

  function selectCorner(p, fixed, cursor) {
    p.first = false;
    p.fixed = fixed;
    p.cursor = { x: clamp(cursor.x, 0, p.w), y: clamp(cursor.y, 0, p.h) };
    p.rect = corners([fixed.x, fixed.y], [p.cursor.x, p.cursor.y]);
  }

  function placeAt(p, x, y) {
    p.noSpace = false;
    if (p.fixed) selectCorner(p, p.fixed, { x, y });
    else p.rect = fit(p, { ...p.rect, x, y });
  }

  function changeSize(p, key, count) {
    const r = p.rect;
    if (p.type === 'note' || p.first) return;
    p.noSpace = false;
    const delta = 4 * count;
    const w = clamp(r.w + (key === 'L' ? delta : key === 'H' ? -delta : 0), 10, p.w);
    let h = r.h;
    if (p.type === 'text') {
      if (key === '+' || key === '-') {
        p.manualSize = true;
        p.size = clamp(p.size + (key === '+' ? count : -count), 4, 96);
      }
      h = height(p, w);
      p.sites = [];
    } else {
      h = clamp(h + (key === 'J' ? delta : key === 'K' ? -delta : 0), 10, p.h);
      p.fixed = null;
    }
    p.rect = fit(p, { ...r, w, h });
  }

  function controls(p, key, count, reverse) {
    const r = p.rect;
    if (p.grid) {
      const i = GRID.indexOf(key.toLowerCase());
      if (i < 0) return;
      const { x, y, w, h } = p.grid;
      const tile = box(x + i%3*w/3, y + floor(i/3)*h/3, w/3, h/3);
      p.grid = null;
      placeAt(p, tile.x + tile.w/2, tile.y + tile.h/2);
      p.refine = tile;
      return;
    }
    if (key === 'g') {
      p.grid = p.refine || p.visible;
      return;
    }
    p.refine = null;
    if (key === 'o' && p.type === 'image' && !p.first) {
      if (p.fixed) selectCorner(p, p.cursor, p.fixed);
      else selectCorner(p, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y });
      return;
    }
    if (key === 'i' && p.type !== 'image') return edit(p);
    if (key === 'Tab' || /^[asd]$/i.test(key)) {
      if (!p.sites.length && key === 'Tab' && p.type !== 'image') recommend(p);
      if (!p.sites.length) return;
      const current = p.sites.indexOf(r);
      const i = key === 'Tab' ? (max(reverse ? 0 : -1, current)
        + (reverse ? -1 : 1) + p.sites.length) % p.sites.length : 'ASD'.indexOf(key.toUpperCase());
      if (p.sites[i]) chooseSite(p, p.sites[i]);
      return;
    }
    if (/^[HJKL]$/.test(key) && (p.type === 'note' || p.first)) {
      return controls(p, key.toLowerCase(), count * 5, reverse);
    }
    if (/^[HLJK+-]$/.test(key)) return changeSize(p, key, count);
    const dir = ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].indexOf(key);
    const i = dir < 0 ? 'hjkl'.indexOf(key) : dir;
    if (i < 0) return;
    const step = (dir < 0 ? 4 : 1) * count;
    const dx = [-1, 0, 0, 1][i] * step, dy = [0, 1, -1, 0][i] * step;
    const [a, b, c, d] = p.transform;
    const at = p.fixed ? p.cursor : r;
    placeAt(p, at.x + (Math.sign(a)*dx + Math.sign(b)*dy),
      at.y + (Math.sign(c)*dx + Math.sign(d)*dy));
  }

  function original(p) {
    const ids = p.reader._internalReader._state.selectedAnnotationIDs;
    if (ids?.length !== 1 || ids[0] !== p.id) return null;
    for (const a of p.view._annotations) {
      if (a.id === p.id && !a.readOnly && !a.isExternal) return a;
    }
    return null;
  }

  function snapshot(a) {
    return a && JSON.stringify([a.id, a.type, a.comment, a.position, a.dateModified]);
  }

  function placementSortIndex(p, r) {
    let offset = 0, nearest = Infinity, i = 0;
    const glyphs = p.glyphs || Array.from(p.view._pdfPages?.[p.index]?.chars || [],
      ch => ch.rect && nativeBox(p, ch.rect));
    for (const c of glyphs) {
      if (c) {
        const dx = max(0, r.x-c.x-c.w, c.x-r.x-r.w);
        const dy = max(0, r.y-c.y-c.h, c.y-r.y-r.h);
        const dist = dx*dx + dy*dy;
        if (dist < nearest) { nearest = dist; offset = i; }
        if (!dist) break;
      }
      i++;
    }
    return String(p.index).padStart(5, '0') + '|' + String(offset).padStart(6, '0')
      + '|' + String(floor(r.y)).padStart(5, '0');
  }

  /** One mutation via Zotero's own annotation manager, including history and rendering. */
  function save(z, p) {
    const { rect: r, view, state, reader, pdfWin } = p;
    if (r.w < 10 || r.h < 1 || r.h > p.h || r.w > p.w || (p.type === 'image' && r.h < 10)) {
      p.status.textContent = p.zh ? '尺寸不合适，请调整' : 'Adjust size to fit this page';
      return;
    }
    if (!z._placementCurrent(p) || (p.id && snapshot(original(p)) !== p.snapshot)) {
      z._closePlacement(state);
      z._showStatus(state, p.zh ? '目标已改变，未保存' : 'Target changed. Draft cancelled');
      return;
    }
    if (p.pin) {
      z._closePlacement(state);
      if (state.mode === 'visual') z._setMode(state, 'normal');
      z._pinReaderTarget(state, pdfWin, p.index, toPDF(p, r));
      return;
    }
    // A sync, undo or edit in another pane can invalidate the original free space.
    if (p.type !== 'image' && p.annotations !==
        (reader._internalReader._state?.annotations || view._annotations)) {
      occupancy(p);
      p.sites = [];
      draw(p);
      p.status.textContent = p.zh ? '批注已变化，请检查位置后再次确认'
        : 'Annotations changed. Check the position and confirm again.';
      return;
    }
    const sortIndex = placementSortIndex(p, r);
    const payload = { position: position(p, r), sortIndex };
    if (p.type !== 'image') payload.comment = p.text;
    let created;
    let id = p.id;
    if (id) {
      // Zotero measures changed text again. Its single-line heuristic otherwise
      // replaces a manually chosen width with the unwrapped string width.
      if (p.type === 'text' && p.text !== p.originalText && r.h < 2 * p.size
          && typeof view.adjustTextAnnotationPosition === 'function') {
        payload.position = position(p, { ...r, h: 2 * p.size });
      }
      view._onUpdateAnnotations(nativeClone(p, [{ id, ...payload }]));
    } else {
      const pageLabel = view._getPageLabel?.(p.index, true)
        || p.viewer._pageLabels?.[p.index] || String(p.index + 1);
      const added = view._onAddAnnotation(nativeClone(p, { ...payload,
        type: p.type, color: p.color, pageLabel }), true);
      if (!added?.id) throw new Error('Reader rejected annotation');
      id = added.id;
      if (p.type === 'text') created = added;
    }
    z._closePlacement(state);
    state.lastAnnotationKey = id;
    state.selectionParams = null;
    z._setMode(state, 'normal');
    pdfWin.getSelection()?.removeAllRanges();
    pdfWin.focus();
    z._showStatus(state, p.zh ? '✓ 批注已保存' : '✓ Annotation saved', 1100);
    if (created) checkCreatedText(z, p, created);
  }

  function fail(z, state, err) {
    z._closePlacement(state);
    Zotero.debug('[ZoteroVim] PDF placement: ' + err);
    z._showStatus(state, z._isZhLocale() ? '批注操作失败，请检查页面和权限'
      : 'Annotation failed. Check the page and permissions.', 2200);
  }

  Object.assign(ZoteroVim, {
    _placementCurrent(p, owner = '_placement') {
      try {
        return p.state[owner] === p && !p.pdfWin.closed && p.doc === p.pdfWin.document
          && p.page.div.isConnected && p.viewer.getPageView(p.index) === p.page
          && p.pdfDoc === p.pdfWin.PDFViewerApplication.pdfDocument
          && (!p.state.activePdfWin || p.state.activePdfWin === p.pdfWin)
          && this._readerSplitForWindow(p.reader, p.pdfWin)?.view === p.view
          && !p.win?.closed && p.win?.Zotero_Tabs?.selectedID === p.tabID
          && (p.pin || (!p.view._readOnly && !p.reader._internalReader._state?.readOnly));
      } catch (_) { return false; }
    },

    _closePlacement(state) {
      state._pendingTextFit = null;
      const p = state._placement;
      if (!p) return;
      state._placement = null;
      try { p.layer?.remove(); } catch (_) {}
      try { p.panel?.remove(); } catch (_) {}
    },

    _refreshPlacement(state, win) {
      const p = state._placement;
      if (!p || p.pdfWin !== win) return;
      if (!this._placementCurrent(p)) return this._closePlacement(state);
      geometry(this, p);
      p.grid = p.refine = null;
      if (!p.editing && !p.busy) draw(p);
    },

    /** Present the editor first. Defer the bounded page scan until the next frame. */
    _planPlacement(p, auto) {
      p.busy = true;
      p.status.textContent = p.zh ? '正在查找空白区域…' : 'Checking page space…';
      p.pdfWin.requestAnimationFrame(() => {
        if (p.state._placement !== p) return;
        if (!this._placementCurrent(p)) return this._closePlacement(p.state);
        try {
          occupancy(p);
          if (auto) recommend(p);
          p.busy = false;
          draw(p);
        } catch (err) { fail(this, p.state, err); }
      });
    },

    _startPlacement(state, reader, pdfWin, action) {
      this._closePlacement(state);
      const zh = this._isZhLocale();
      const warn = (en, cn) => this._showStatus(state, zh ? cn : en, 2200);
      const view = this._readerSplitForWindow(reader, pdfWin)?.view;
      const ir = reader._internalReader;
      const app = pdfWin.PDFViewerApplication;
      const viewer = app?.pdfViewer;
      if (!view || !viewer || !app.pdfDocument || this._isReadingModeDocument?.(pdfWin.document)) {
        return warn('Switch to the original PDF', '请切换到原始 PDF 视图');
      }
      const pin = action === 'pinReaderRegion';
      if (!pin && (view._readOnly || ir._state?.readOnly)) {
        return warn('Read-only PDF', '当前 PDF 只读');
      }
      try {
        const win = reader._window || reader._iframe?.ownerDocument?.defaultView;
        const p = { reader, state, view, pdfWin, viewer, pin, pdfDoc: app.pdfDocument, win,
          tabID: win?.Zotero_Tabs?.selectedID, doc: pdfWin.document, zh, type: TYPES[action],
          sites: [], heights: new Map(), count: '', text: '' };
        let ann;
        if (action === 'adjustAnnotation') {
          p.id = ir._state?.selectedAnnotationIDs?.[0];
          ann = p.id && original(p);
          if (!ann || !['note', 'image', 'text'].includes(ann.type)
              || ann.position.rotation || typeof view._onUpdateAnnotations !== 'function') {
            return warn('Select an editable unrotated note, text or area',
              '请选中一个可编辑、未旋转的笔记、文字或区域批注');
          }
          p.snapshot = snapshot(ann);
          p.type = ann.type;
          p.originalText = p.text = ann.comment || '';
        } else if (!pin && typeof view._onAddAnnotation !== 'function') {
          return warn('Native PDF annotations unavailable', '原生 PDF 批注不可用');
        }
        if (state.mode === 'visual') {
          p.ordered = this._orderedReaderVisual(state, pdfWin);
          const sel = pdfWin.getSelection();
          if (sel?.anchorNode) p.saved = { anchor: sel.anchorNode, from: sel.anchorOffset,
            focus: sel.focusNode, to: sel.focusOffset };
          p.selection = selection(this, state, pdfWin);
          if (!p.selection) return warn('Select text on one page', '请在单页内选择文字');
        }
        p.index = ann?.position.pageIndex ?? p.selection?.index ?? (viewer.currentPageNumber - 1);
        p.page = viewer.getPageView(p.index);
        if (!p.page?.div?.isConnected) return warn('Page unavailable', '页面未加载');
        const [left, bottom, right, top] = p.page.viewport.viewBox;
        Object.assign(p, { left, top, w: right-left, h: top-bottom });
        const tool = view._tools?.[p.type] || ir._state?.tools?.[p.type];
        p.size = ann?.position.fontSize || tool?.size || 10;
        p.preferredSize = p.size;
        p.container = this._getScrollContainer(pdfWin);
        p.color = ann?.color || tool?.color || (p.type === 'text' ? '#2ea8e5' : '#ffd400');
        this._stopSmoothHoldScroll(state, pdfWin);
        state._placement = p;
        panel(p);
        geometry(this, p);
        const v = p.visible;
        if (v.w < 10 || v.h < 10) {
          this._closePlacement(state);
          return warn('Bring this page into view', '请滚动到目标页面');
        }
        const s = p.selection;
        p.anchor = s ? corners(local(p, s.left, s.top), local(p, s.right, s.bottom))
          : box(v.x + v.w/2, v.y + v.h/2, 0, 0);
        const a = p.anchor;
        if (ann) {
          p.rect = p.anchor = nativeBox(p, ann.position.rects[0]);
          if (p.type === 'text' && p.text) {
            const h = liveHeight(p) ?? max(p.rect.h, height(p, p.rect.w));
            p.rect = fit(p, { ...p.rect, h });
          }
        } else if (p.type === 'image') {
          p.first = !s;
          p.rect = s ? fit(p, box(a.x-3, a.y-3, max(10, a.w+6), max(10, a.h+6)))
            : fit(p, box(a.x, a.y, 1, 1));
        } else {
          p.rect = fit(p, box(a.x + a.w, a.y, p.type === 'note' ? 22 : 120,
            p.type === 'note' ? 22 : p.size * 3));
        }
        if (action === 'composeText') {
          p.compose = true;
          edit(p);
        } else if (p.type === 'image') draw(p);
        else this._planPlacement(p, !ann);
      } catch (err) { fail(this, state, err); }
    },

    _placementKey(event, state) {
      const p = state._placement;
      event.stopImmediatePropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (!this._placementCurrent(p)) {
        event.preventDefault();
        return this._closePlacement(state);
      }
      const key = event.key;
      const enter = key === 'Enter' || key === 'Return';
      if (key === 'Escape') {
        event.preventDefault();
        if (p.grid) { p.grid = null; draw(p); return; }
        this._closePlacement(state);
        p.pdfWin.focus();
        if (p.ordered && this._orderedReaderVisual(state, p.pdfWin) === p.ordered) {
          this._paintOrderedReaderVisual(p.pdfWin, p.ordered);
        } else if (p.saved?.anchor.isConnected && p.saved.focus?.isConnected) {
          const s = p.saved;
          p.pdfWin.getSelection()?.setBaseAndExtent?.(s.anchor, s.from, s.focus, s.to);
        }
        return;
      }
      try {
        if (p.editing) {
          if (key === 'Tab') event.preventDefault();
          if (!enter || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          if (!p.input.value.trim() || event.repeat) return;
          p.text = p.input.value;
          p.heights.clear();
          p.input.hidden = true;
          p.input.blur();
          p.pdfWin.focus();
          p.editing = false;
          const automatic = p.sites.includes(p.rect);
          p.sites = [];
          const h = p.type === 'text' && !p.compose ? height(p, p.rect.w) : 0;
          if (p.compose || (automatic && p.type === 'text' && !p.id
              && (p.rect.y + h > p.visible.y + p.visible.h - 5
                || p.blocked(p.rect.x, p.rect.y, p.rect.w, h)))) {
            p.compose = false;
            return this._planPlacement(p, true);
          }
          if (p.type === 'text') p.rect = fit(p, { ...p.rect, h });
          draw(p);
          return;
        }
        event.preventDefault();
        if (p.busy || !key || key === 'Shift'
            || event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.repeat && (enter || key === 'i' || key === 'g' || key === 'o')) return;
        if (/^\d$/.test(key)) {
          p.count = (p.count + key).slice(-3);
          draw(p);
          return;
        }
        if (enter && !p.grid) {
          p.refine = null;
          if (p.first) {
            const { x, y } = p.rect;
            selectCorner(p, { x, y }, { x: x+30, y: y+30 });
          } else if (p.type !== 'image' && !p.text.trim()) return edit(p);
          else if (p.noSpace || (p.type !== 'image' && !p.known && !p.id)) {
            p.noSpace = false;
            if (!p.manualConfirmed) {
              p.manualConfirmed = true;
              p.status.textContent = p.zh ? '无法确认空白，按 Enter 使用当前位置或移动调整'
                : 'No verified space. Enter to use this position or move the box.';
              return;
            }
            return save(this, p);
          } else return save(this, p);
        } else {
          controls(p, key, Number(p.count) || 1, event.shiftKey);
        }
        p.count = '';
        draw(p);
      } catch (err) { fail(this, state, err); }
    },
  });
})();
