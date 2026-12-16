/* global Zotero, Components, ZoteroVim */
/* eslint-disable no-unused-vars */

/**
 * Zotero 10 Reading Mode (SDT overlay) support. Reflowable HTML text has no
 * PDF.js text layer or page geometry, so motions and annotations use DOM
 * text spans, native Range geometry and the SDT view's source mapper.
 */
Object.assign(ZoteroVim, {
  _isReadingModeDocument(doc) {
    try { return !!doc?.getElementById?.('sdt-content'); } catch (_) { return false; }
  },

  _reflowRoot(doc) {
    try {
      const root = doc?.getElementById?.('sdt-content');
      return root?.id === 'sdt-content' ? root : root || null;
    } catch (_) { return null; }
  },

  _reflowTextSpans(pdfWin) {
    const doc = pdfWin?.document;
    const root = this._reflowRoot(doc);
    if (!root) return [];
    const spans = [];
    let range = null;
    const paragraphSelector = 'p,figcaption,li,td,th,pre,blockquote,h1,h2,h3,h4,h5,h6';
    let walker;
    try { walker = doc.createTreeWalker(root, 4); } catch (_) { return spans; }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const textNode = node;
      if (textNode.nodeType !== 3 || !textNode.length) continue;
      const parent = textNode.parentElement;
      if (!parent?.closest?.('[data-text-index]') || parent.closest?.('[hidden]')) continue;
      try {
        range ||= doc.createRange();
        range.selectNodeContents(textNode);
        const rect = range.getBoundingClientRect?.() || range.getClientRects?.()[0];
        if (!rect || !(rect.height > 0) || !Number.isFinite(rect.left)
            || !Number.isFinite(rect.top) || !Number.isFinite(rect.width)
            || !Number.isFinite(rect.height)) continue;
        spans.push({
          textNode,
          text: textNode.data || '',
          rect: { left: rect.left, right: rect.right, top: rect.top,
            bottom: rect.bottom, width: rect.width, height: rect.height },
          paragraph: parent.closest?.(paragraphSelector) || root,
          block: parent.closest?.('[data-ref-path]') || root,
        });
      } catch (_) {}
    }
    return spans;
  },

  _reflowValidRect(rect) {
    return !!rect && rect.height > 0 && Number.isFinite(rect.left)
      && Number.isFinite(rect.right) && Number.isFinite(rect.top)
      && Number.isFinite(rect.bottom) && Number.isFinite(rect.width)
      && Number.isFinite(rect.height);
  },

  _reflowBoundaryPosition(doc, node, offset, direction = 'forward') {
    const root = this._reflowRoot(doc);
    if (!root || !node) return null;
    if (node.nodeType === 3 && root.contains?.(node)) {
      return { node, offset: Math.max(0, Math.min(Number(offset) || 0, node.length)) };
    }
    let boundary;
    try {
      boundary = doc.createRange();
      boundary.setStart(node, offset);
      boundary.collapse(true);
    } catch (_) { return null; }
    const forward = direction === 'forward';
    let edge = null;
    for (const { textNode } of this._reflowTextSpans({ document: doc })) {
      if (textNode === node) {
        return { node: textNode, offset: Math.min(Number(offset) || 0, textNode.length) };
      }
      let compared;
      try { compared = boundary.comparePoint(textNode, forward ? 0 : textNode.length); }
      catch (_) { continue; }
      if (forward && compared >= 0) return { node: textNode, offset: 0 };
      if (!forward && compared > 0) {
        return edge ? { node: edge, offset: edge.length } : { node: textNode, offset: 0 };
      }
      edge = textNode;
    }
    return edge ? { node: edge, offset: edge.length } : null;
  },

  _reflowTextPoint(doc, node, offset, direction = 'forward') {
    const root = this._reflowRoot(doc);
    if (!node || !root) return null;
    if (node.nodeType === 3 && root.contains?.(node)) {
      return { node, offset: Math.max(0, Math.min(Number(offset) || 0, node.length)) };
    }
    return this._reflowBoundaryPosition(doc, node, offset, direction);
  },

  _reflowTextGeometry(doc, mode) {
    let range;
    return (textNode, offset) => {
      try {
        range ||= doc.createRange();
        const length = textNode.length;
        const start = Math.max(0, Math.min(offset, length));
        range.setStart(textNode, start);
        if (mode === 'glyph') range.setEnd(textNode, Math.min(length, start + 1));
        else range.collapse(true);
        const rect = range.getBoundingClientRect?.();
        if (this._reflowValidRect(rect)) return rect;
        if (mode === 'glyph') {
          const parent = textNode.parentElement?.getBoundingClientRect?.();
          if (this._reflowValidRect(parent)) return parent;
        }
      } catch (_) {}
      return null;
    };
  },

  _reflowSameVisualLine(left, right) {
    const height = Math.max(1, Math.min(left.height, right.height));
    const overlap = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
    return overlap >= height * 0.3
      || Math.abs((left.top + left.bottom) / 2 - (right.top + right.bottom) / 2)
        <= Math.max(2, height * 0.25);
  },

  _reflowTextLines(pdfWin, spans = null) {
    const doc = pdfWin?.document;
    const list = spans || this._reflowTextSpans(pdfWin);
    const lines = [];
    const append = (textNode, rect) => {
      const entry = { textNode, rect };
      const current = lines[lines.length - 1];
      if (current?.some(item => this._reflowSameVisualLine(item.rect, rect))) current.push(entry);
      else lines.push([entry]);
    };
    let range;
    for (const { textNode, rect } of list) {
      let rectangles = null;
      try {
        range ||= doc.createRange();
        range.selectNodeContents(textNode);
        rectangles = range.getClientRects?.();
      } catch (_) {}
      if (!rectangles?.length) {
        if (this._reflowValidRect(rect)) append(textNode, rect);
        continue;
      }
      for (let i = 0; i < rectangles.length; i++) {
        const r = rectangles[i];
        if (!this._reflowValidRect(r)) continue;
        append(textNode, { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          width: r.width, height: r.height });
      }
    }
    return lines;
  },

  _reflowPointAtViewportCenter(pdfWin) {
    const doc = pdfWin?.document;
    const root = this._reflowRoot(doc);
    if (!root) return null;
    const x = (pdfWin.innerWidth || 800) / 2;
    const y = (pdfWin.innerHeight || 800) / 2;
    try {
      const caret = doc.caretPositionFromPoint?.(x, y);
      const candidate = caret?.offsetNode;
      if (candidate && root.contains?.(candidate)) {
        if (candidate.nodeType === 3
            && candidate.parentElement?.closest?.('[data-text-index]')) {
          return { node: candidate, offset: Math.min(caret.offset || 0, candidate.length) };
        }
        const point = this._reflowBoundaryPosition(doc, candidate, caret.offset || 0, 'forward');
        if (point) return point;
      }
    } catch (_) {}
    const spans = this._reflowTextSpans(pdfWin);
    if (!spans.length) return null;
    const visible = spans.filter(span => span.rect.bottom > 0
      && span.rect.top < (pdfWin.innerHeight || 800));
    const pool = visible.length ? visible : spans;
    let best = null;
    let bestDistance = Infinity;
    for (const span of pool) {
      const r = span.rect;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) { bestDistance = distance; best = span; }
    }
    if (!best) return null;
    let offset = 0;
    try { offset = this._offsetAtX(doc, best.textNode, x) ?? 0; } catch (_) {}
    return { node: best.textNode, offset: Math.max(0, Math.min(offset, best.textNode.length)) };
  },

  _reflowCurrentLine(pdfWin, focusNode, focusOffset, spans = null) {
    const doc = pdfWin?.document;
    const list = spans || this._reflowTextSpans(pdfWin);
    if (!list.length) return null;
    const lines = this._reflowTextLines(pdfWin, list);
    const measure = this._reflowTextGeometry(doc, 'caret');
    const caret = focusNode?.nodeType === 3 ? measure(focusNode, focusOffset) : null;
    if (caret) {
      for (const line of lines) {
        if (line.some(({ textNode, rect }) => this._reflowSameNode(textNode, focusNode)
            && this._reflowSameVisualLine(caret, rect))) return line;
      }
    }
    return lines.find(line => line.some(({ textNode }) => this._reflowSameNode(textNode, focusNode))) || null;
  },

  _reflowCurrentLineTextNodes(pdfWin, focusNode, focusOffset) {
    const line = this._reflowCurrentLine(pdfWin, focusNode, focusOffset);
    if (!line) return focusNode?.nodeType === 3 ? [focusNode] : [];
    const nodes = [];
    for (const { textNode } of line) {
      if (!nodes.includes(textNode)) nodes.push(textNode);
    }
    return nodes;
  },

  _reflowLineBoundaryTarget(pdfWin, focusNode, focusOffset, toEnd) {
    const line = this._reflowCurrentLine(pdfWin, focusNode, focusOffset);
    if (!line?.length) return null;
    const doc = pdfWin.document;
    const measure = this._reflowTextGeometry(doc, 'caret');
    const ordered = toEnd ? line.slice().reverse() : line;
    for (const { textNode, rect } of ordered) {
      const length = textNode.length;
      if (toEnd) {
        for (let offset = length; offset >= 0; offset--) {
          const point = measure(textNode, offset);
          if (point && this._reflowSameVisualLine(point, rect)) return { node: textNode, offset };
        }
      } else {
        for (let offset = 0; offset <= length; offset++) {
          const point = measure(textNode, offset);
          if (point && this._reflowSameVisualLine(point, rect)) return { node: textNode, offset };
        }
      }
    }
    return null;
  },

  _reflowVerticalPosition(pdfWin, pointer, direction, preferredX = null, spans = null) {
    const doc = pdfWin?.document;
    const list = spans || this._reflowTextSpans(pdfWin);
    if (!list.length || !pointer?.node) return null;
    const lines = this._reflowTextLines(pdfWin, list);
    if (!lines.length) return null;
    const measure = this._reflowTextGeometry(doc, 'caret');
    const caret = measure(pointer.node, pointer.offset);
    let lineIndex = -1;
    let currentRect = caret;
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].find(({ textNode, rect }) => this._reflowSameNode(textNode, pointer.node)
        && (!caret || this._reflowSameVisualLine(caret, rect)));
      if (match) {
        lineIndex = i;
        if (!currentRect) currentRect = match.rect;
        break;
      }
    }
    if (lineIndex < 0 || !currentRect) {
      for (let i = 0; i < lines.length; i++) {
        const match = lines[i].find(({ textNode }) => this._reflowSameNode(textNode, pointer.node));
        if (match) { lineIndex = i; currentRect = match.rect; break; }
      }
    }
    if (lineIndex < 0 || !currentRect) return null;
    const sourceX = Number.isFinite(preferredX) ? preferredX : currentRect.left;
    const bounds = line => {
      let left = Infinity;
      let right = -Infinity;
      for (const { rect } of line) {
        left = Math.min(left, rect.left);
        right = Math.max(right, rect.right);
      }
      return { left, right };
    };
    const source = bounds(lines[lineIndex]);
    for (let i = lineIndex + direction; i >= 0 && i < lines.length; i += direction) {
      const line = lines[i];
      const target = bounds(line);
      const disjoint = target.left > source.right || source.left > target.right;
      const x = disjoint
        ? target.left + Math.min(
          Math.max(0, sourceX - source.left),
          Math.max(0, source.right - source.left),
          Math.max(0, target.right - target.left))
        : sourceX;
      let best = null;
      let nearest = Infinity;
      for (const { textNode, rect } of line) {
        for (let offset = 0; offset <= textNode.length; offset++) {
          const point = measure(textNode, offset);
          if (!point || !this._reflowSameVisualLine(point, rect)) continue;
          const distance = Math.abs(point.left - x);
          if (best && !(distance < nearest)) continue;
          nearest = distance;
          best = { node: textNode, offset };
        }
      }
      if (best) return { pointer: best, preferredX: x };
      return null;
    }
    return null;
  },

  _reflowSameNode(left, right) {
    if (left === right) return true;
    if (!left || !right || left.nodeType !== right.nodeType) return false;
    try { return left.compareDocumentPosition?.(right) === 0; }
    catch (_) { return false; }
  },

  _reflowComparePointers(left, right) {
    if (!left || !right || !left.node || !right.node) return Number.NaN;
    if (this._reflowSameNode(left.node, right.node)) return left.offset - right.offset;
    try {
      const relation = left.node.compareDocumentPosition?.(right.node);
      if (relation === undefined) return Number.NaN;
      if (relation === 0) return left.offset - right.offset;
      if (relation & 1) return Number.NaN;
      if (relation & 4) return -1;
      if (relation & 2) return 1;
    } catch (_) {}
    return Number.NaN;
  },

  _reflowSamePointer(left, right) {
    return !!left && !!right && left.node === right.node && left.offset === right.offset;
  },

  _reflowLivePointer(pointer, document) {
    return !!pointer?.node && !this._isDeadObject?.(pointer.node)
      && pointer.node.isConnected
      && pointer.node.ownerDocument === document
      && pointer.offset >= 0 && pointer.offset <= pointer.node.length;
  },

  _isDeadObject(value) {
    try { return !!Components.utils.isDeadWrapper?.(value); } catch (_) { return false; }
  },

  _reflowMappedRange(index, start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
    const first = index.pointers[start];
    const last = index.ends[end - 1];
    return first && last ? { start: first, end: last } : null;
  },

  _reflowBuildTextIndex(segments) {
    const nodes = [];
    const texts = [];
    for (const segment of segments) {
      const node = segment.node || segment.textNode;
      const text = segment.text ?? node?.data ?? '';
      if (!node) continue;
      nodes.push(node);
      texts.push(text);
    }
    if (!nodes.length) return { text: '', pointers: [], ends: [] };
    const source = texts.join('');
    let segmentIndex = 0;
    let segmentStart = 0;
    const sourcePointer = (offset, after) => {
      let segment = texts[segmentIndex] ?? '';
      while (offset >= segmentStart + segment.length && segmentIndex < texts.length - 1) {
        segmentStart += segment.length;
        segmentIndex++;
        segment = texts[segmentIndex] ?? '';
      }
      return { node: nodes[segmentIndex], offset: offset - segmentStart + after };
    };
    const output = [];
    const pointers = [];
    const ends = [];
    let pendingWhitespace = null;
    const emit = (value, start, end) => {
      output.push(value);
      for (let i = 0; i < value.length; i++) { pointers.push(start); ends.push(end); }
    };
    const graphemes = typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)
      : Array.from(source.matchAll(/[\s\S]\p{M}*/gu), match => ({
        index: match.index, segment: match[0] }));
    for (const grapheme of graphemes) {
      const start = sourcePointer(grapheme.index, 0);
      const end = sourcePointer(grapheme.index + grapheme.segment.length - 1, 1);
      for (const character of grapheme.segment.normalize('NFKC')) {
        if (/^\s$/u.test(character)) {
          if (output.length) {
            if (!pendingWhitespace) pendingWhitespace = { start, end };
            else pendingWhitespace.end = end;
          }
          continue;
        }
        if (pendingWhitespace) {
          emit(' ', pendingWhitespace.start, pendingWhitespace.end);
          pendingWhitespace = null;
        }
        emit(character, start, end);
      }
    }
    return { text: output.join(''), pointers, ends };
  },

  _reflowTokensFromSegments(segments, bigWord = false) {
    const index = this._reflowBuildTextIndex(segments);
    if (!index.text) return [];
    const tokens = [];
    const add = (start, end) => {
      const range = this._reflowMappedRange(index, start, end);
      if (!range) return;
      const previous = tokens[tokens.length - 1];
      if (previous && this._reflowSamePointer(previous.start, range.start)
          && this._reflowSamePointer(previous.end, range.end)) return;
      tokens.push(range);
    };
    if (bigWord) {
      const re = /\S+/gu;
      let match;
      while ((match = re.exec(index.text)) !== null) add(match.index, match.index + match[0].length);
      return tokens;
    }
    if (typeof Intl.Segmenter === 'function') {
      const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
      const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      for (const part of wordSegmenter.segment(index.text)) {
        if (part.isWordLike) {
          add(part.index, part.index + part.segment.length);
        } else if (!/^\s+$/u.test(part.segment)) {
          for (const piece of graphemeSegmenter.segment(part.segment)) {
            if (/^\s+$/u.test(piece.segment)) continue;
            const start = part.index + piece.index;
            add(start, start + piece.segment.length);
          }
        }
      }
      return tokens;
    }
    const fallback = /[\p{L}\p{M}\p{N}_]+|[^\s]/gu;
    let match;
    while ((match = fallback.exec(index.text)) !== null) add(match.index, match.index + match[0].length);
    return tokens;
  },

  _reflowParagraphGroups(pdfWin, spans = null) {
    const list = spans || this._reflowTextSpans(pdfWin);
    const groups = [];
    let current = null;
    for (const span of list) {
      if (current && current.paragraph === span.paragraph) current.spans.push(span);
      else {
        current = { paragraph: span.paragraph, spans: [span] };
        groups.push(current);
      }
    }
    return groups;
  },

  _reflowTokens(pdfWin, relevant = [], radius = 1, spans = null, bigWord = false) {
    const list = spans || this._reflowTextSpans(pdfWin);
    if (!list.length) return [];
    let chosen = list;
    if (relevant.length && list.every(span => span.paragraph)) {
      const paragraphOrder = [];
      const seen = new Set();
      for (const span of list) {
        if (!seen.has(span.paragraph)) { seen.add(span.paragraph); paragraphOrder.push(span.paragraph); }
      }
      const selected = new Set();
      for (const pointer of relevant) {
        const node = pointer?.node || pointer?.textNode;
        const span = list.find(candidate => this._reflowSameNode(candidate.textNode, node));
        if (!span) return this._reflowTokensFromSegments(list, bigWord);
        const index = paragraphOrder.indexOf(span.paragraph);
        if (index < 0) return this._reflowTokensFromSegments(list, bigWord);
        for (let at = Math.max(0, index - radius);
          at <= Math.min(paragraphOrder.length - 1, index + radius); at++) {
          selected.add(paragraphOrder[at]);
        }
      }
      chosen = list.filter(span => selected.has(span.paragraph));
    }
    const tokens = [];
    let parts = [];
    let paragraph;
    const flush = () => {
      if (parts.length) tokens.push(...this._reflowTokensFromSegments(parts, bigWord));
      parts = [];
    };
    for (const span of chosen) {
      if (parts.length && span.paragraph !== paragraph) flush();
      parts.push(span);
      paragraph = span.paragraph;
    }
    flush();
    return tokens;
  },

  _reflowTokenAtPointer(tokens, pointer, edge) {
    let previous = null;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      const start = this._reflowComparePointers(pointer, token.start);
      const end = this._reflowComparePointers(pointer, token.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      if (edge === 'start' ? start >= 0 && end < 0 : start > 0 && end <= 0) return index;
      if (start < 0 || (start === 0 && edge === 'end')) {
        return edge === 'start' ? index : (previous === null ? index : previous);
      }
      previous = index;
    }
    return previous;
  },

  _reflowTokenUsesStart(token, anchor, forward) {
    return this._reflowComparePointers(token.end, anchor) <= 0
      || (!forward && this._reflowComparePointers(token.start, anchor) < 0);
  },

  _reflowTokenSelectionResolver(tokens, anchor, comparison) {
    if (!Number.isFinite(comparison)) return null;
    const forward = comparison <= 0;
    const found = this._reflowTokenAtPointer(tokens, anchor, forward ? 'start' : 'end');
    const anchorIndex = found === null ? -1 : found;
    const candidate = tokens[anchorIndex];
    const intact = candidate
      && this._reflowSamePointer(anchor, forward ? candidate.start : candidate.end)
      ? candidate : null;
    return targetIndex => {
      const target = tokens[targetIndex];
      if (!target) return null;
      const backward = intact
        ? targetIndex < anchorIndex || (targetIndex === anchorIndex && !forward)
        : this._reflowTokenUsesStart(target, anchor, forward);
      return {
        anchor: intact ? (backward ? intact.end : intact.start) : anchor,
        focus: backward ? target.start : target.end,
      };
    };
  },

  _reflowSelectionToToken(tokens, anchor, focus, targetIndex) {
    const resolve = this._reflowTokenSelectionResolver(tokens, anchor,
      this._reflowComparePointers(anchor, focus));
    return resolve ? resolve(targetIndex) : null;
  },

  _reflowHorizontalTokenSelection(tokens, anchor, focus, direction) {
    const comparison = this._reflowComparePointers(anchor, focus);
    if (comparison === 0) {
      const found = this._reflowTokenAtPointer(tokens, focus, direction < 0 ? 'end' : 'start');
      const token = found === null ? null : tokens[found];
      if (!token) return null;
      return direction < 0
        ? { anchor: token.end, focus: token.start }
        : { anchor: token.start, focus: token.end };
    }
    if (!Number.isFinite(comparison)) return null;
    const active = this._reflowTokenAtPointer(tokens, focus,
      comparison < 0 ? 'end' : 'start');
    if (active === null) return null;
    const resolve = this._reflowTokenSelectionResolver(tokens, anchor, comparison);
    return resolve ? resolve(active + direction) : null;
  },

  _reflowSentenceStarts(index) {
    const text = index.text;
    const starts = [];
    if (!text) return starts;
    const segments = [];
    if (typeof Intl.Segmenter === 'function') {
      const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
      let current = null;
      for (const segment of segmenter.segment(text)) {
        const raw = segment.segment;
        if (!raw.trim()) {
          if (current) current.text += raw;
          continue;
        }
        if (current && /\b(?:(?:Fig|Figs|Eq|Eqs|Sec|Secs|Tab|Ref|Refs|Dr|Prof|Mr|Mrs|Ms)\.|e\.g\.|i\.e\.)$/iu
          .test(current.text.trimEnd())) {
          current.text += raw;
        } else {
          current = { index: segment.index, text: raw };
          segments.push(current);
        }
      }
    } else {
      const re = /[.!?]['")\]]*(?:\s+|$)/gu;
      let last = 0;
      let match;
      while ((match = re.exec(text)) !== null) {
        if (match.index + match[0].length <= last) continue;
        segments.push({ index: last, text: text.slice(last, match.index + match[0].length) });
        last = match.index + match[0].length;
      }
      if (last < text.length) segments.push({ index: last, text: text.slice(last) });
    }
    for (const segment of segments) {
      const raw = segment.text;
      const lead = raw.length - raw.trimStart().length;
      const start = segment.index + lead;
      if (start >= text.length || !text.slice(start).trim()) continue;
      const pointer = index.pointers[start];
      if (pointer && !starts.some(existing => this._reflowSamePointer(existing, pointer))) {
        starts.push(pointer);
      }
    }
    return starts;
  },

  _reflowStructuralPoints(pdfWin, granularity, spans = null) {
    const groups = this._reflowParagraphGroups(pdfWin, spans || this._reflowTextSpans(pdfWin));
    const points = [];
    for (const group of groups) {
      const index = this._reflowBuildTextIndex(group.spans);
      if (!index.text) continue;
      if (granularity === 'paragraph') {
        if (index.pointers[0]) points.push(index.pointers[0]);
      } else {
        points.push(...this._reflowSentenceStarts(index));
      }
    }
    return points;
  },

  _reflowParagraphAt(pdfWin, pointer, spans = null) {
    const groups = this._reflowParagraphGroups(pdfWin, spans || this._reflowTextSpans(pdfWin));
    const group = groups.find(candidate =>
      candidate.spans.some(span => this._reflowSameNode(span.textNode, pointer?.node)));
    return group || null;
  },

  _reflowParagraphBounds(group) {
    if (!group?.spans?.length) return null;
    const first = group.spans[0];
    const last = group.spans[group.spans.length - 1];
    return {
      start: { node: first.textNode, offset: Math.max(0, first.textNode.data.search(/\S/)) },
      end: { node: last.textNode, offset: last.textNode.length },
    };
  },

  _reflowParagraphText(pdfWin, pointer) {
    const group = this._reflowParagraphAt(pdfWin, pointer);
    if (!group) return '';
    return group.spans.map(span => span.text).join('');
  },

  _reflowApplyReaderVisualSelection(state, pdfWin, anchor, focus, options = {}) {
    const doc = pdfWin?.document;
    const root = this._reflowRoot(doc);
    if (!root || !anchor?.node?.isConnected || !focus?.node?.isConnected
        || anchor.node.nodeType !== 3 || focus.node.nodeType !== 3
        || !root.contains(anchor.node) || !root.contains(focus.node)
        || anchor.node.ownerDocument !== doc || focus.node.ownerDocument !== doc
        || anchor.offset < 0 || anchor.offset > anchor.node.length
        || focus.offset < 0 || focus.offset > focus.node.length) return false;
    if (state._orderedVisual) this._clearOrderedReaderVisual(state);
    const selection = pdfWin.getSelection?.();
    if (!selection) return false;
    try {
      if (typeof selection.setBaseAndExtent === 'function') {
        selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
      } else {
        const range = doc.createRange();
        range.setStart(anchor.node, anchor.offset);
        range.setEnd(focus.node, focus.offset);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch (_) { return false; }
    state.visualCursor = { textNode: anchor.node, offset: anchor.offset };
    state.selectionParams = null;
    if (options.updatePreferredX !== false) {
      state.visualPreferredX = this._cursorCurrentX(doc,
        { focusNode: focus.node, focusOffset: focus.offset }, state.visualPreferredX);
    }
    this._updateVisualCursor(state, pdfWin);
    if (state.mode === 'visual') this._updateIndicator(state);
    return true;
  },

  _reflowExtendByLine(state, pdfWin, direction, count = 1) {
    try {
      pdfWin.focus();
      const endpoints = this._readerVisualEndpoints(state, pdfWin);
      if (!endpoints) return;
      const spans = this._reflowTextSpans(pdfWin);
      let focus = { node: endpoints.focus.node, offset: endpoints.focus.offset };
      let moved = false;
      for (let step = 0; step < Math.max(1, count || 1); step++) {
        const target = this._reflowVerticalPosition(pdfWin, focus, direction,
          state.visualPreferredX, spans);
        if (!target?.pointer) break;
        focus = target.pointer;
        state.visualPreferredX = target.preferredX;
        moved = true;
      }
      if (moved) {
        this._reflowApplyReaderVisualSelection(state, pdfWin, endpoints.anchor, focus,
          { updatePreferredX: false });
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _extendByLine(reflow) error: ' + e);
    }
  },

  _reflowExtendByChar(state, pdfWin, direction, count = 1) {
    try {
      pdfWin.focus();
      const endpoints = this._readerVisualEndpoints(state, pdfWin);
      if (!endpoints) return;
      const nodes = this._cursorOrderedTextNodes(pdfWin.document, state);
      if (!nodes.length) return;
      const index = this._cursorNodeIndex(nodes, endpoints.focus.node);
      if (index < 0) return;
      let position = { idx: index,
        off: Math.max(0, Math.min(endpoints.focus.offset, nodes[index].length)) };
      for (let step = 0; step < Math.max(1, count || 1); step++) {
        position = direction > 0
          ? this._cursorAdvancePos(nodes, position)
          : this._cursorRetreatPos(nodes, position);
      }
      const targetNode = nodes[Math.max(0, Math.min(position.idx, nodes.length - 1))];
      this._reflowApplyReaderVisualSelection(state, pdfWin, endpoints.anchor,
        { node: targetNode, offset: Math.max(0, Math.min(position.off, targetNode.length)) });
    } catch (e) {
      Zotero.debug('[ZoteroVim] _extendByChar(reflow) error: ' + e);
    }
  },

  _reflowExtendByWord(state, pdfWin, direction, count = 1) {
    try {
      pdfWin.focus();
      const endpoints = this._readerVisualEndpoints(state, pdfWin);
      if (!endpoints) return;
      let current = { anchor: endpoints.anchor, focus: endpoints.focus };
      let moved = false;
      const stepDirection = direction === 'forward' || direction > 0 ? 1 : -1;
      for (let step = 0; step < Math.max(1, count || 1); step++) {
        const tokens = this._reflowTokens(pdfWin,
          [current.anchor, current.focus], 1 + Math.min(step, 2));
        if (!tokens.length) break;
        const next = this._reflowHorizontalTokenSelection(tokens,
          current.anchor, current.focus, stepDirection);
        if (!next) break;
        current = next;
        moved = true;
      }
      if (moved) {
        this._reflowApplyReaderVisualSelection(state, pdfWin, current.anchor, current.focus);
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _extendByWord(reflow) error: ' + e);
    }
  },

  _reflowExtendStructural(state, pdfWin, direction, count, granularity) {
    try {
      pdfWin.focus();
      const endpoints = this._readerVisualEndpoints(state, pdfWin);
      if (!endpoints) return;
      const spans = this._reflowTextSpans(pdfWin);
      if (!spans.length) return;
      const forward = direction > 0;
      let focus = { node: endpoints.focus.node, offset: endpoints.focus.offset };
      const initial = { node: focus.node, offset: focus.offset };
      const steps = Math.max(1, count || 1);
      const groups = granularity === 'paragraph'
        ? this._reflowParagraphGroups(pdfWin, spans) : null;
      const points = granularity === 'sentence'
        ? this._reflowStructuralPoints(pdfWin, 'sentence', spans) : null;
      for (let step = 0; step < steps; step++) {
        let target = null;
        if (granularity === 'paragraph') {
          let index = groups.findIndex(group =>
            group.spans.some(span => this._reflowSameNode(span.textNode, focus.node)));
          if (index < 0) break;
          let bounds = this._reflowParagraphBounds(groups[index]);
          target = forward ? bounds?.end : bounds?.start;
          if (target && this._reflowSamePointer(target, focus)) {
            index += forward ? 1 : -1;
            if (index < 0 || index >= groups.length) { target = null; break; }
            bounds = this._reflowParagraphBounds(groups[index]);
            target = forward ? bounds?.end : bounds?.start;
          }
        } else if (points?.length) {
          if (forward) {
            target = points.find(point => this._reflowComparePointers(point, focus) > 0) || null;
          } else {
            const candidate = points.filter(point =>
              this._reflowComparePointers(point, focus) < 0);
            target = candidate.length ? candidate[candidate.length - 1] : null;
          }
        }
        if (!target || this._reflowSamePointer(target, focus)) break;
        focus = target;
      }
      if (!this._reflowSamePointer(focus, initial)) {
        this._reflowApplyReaderVisualSelection(state, pdfWin, endpoints.anchor, focus);
      }
    } catch (e) {
      Zotero.debug('[ZoteroVim] _reflowExtendStructural error: ' + e);
    }
  },

  _reflowSetCaret(pdfWin, pointer) {
    const doc = pdfWin?.document;
    if (!doc || !pointer?.node?.isConnected || pointer.node.nodeType !== 3) return false;
    const selection = pdfWin.getSelection?.();
    if (!selection) return false;
    try {
      const range = doc.createRange();
      const offset = Math.max(0, Math.min(pointer.offset, pointer.node.length));
      range.setStart(pointer.node, offset);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    } catch (_) { return false; }
  },

  _reflowMoveLineOnce(state, pdfWin, direction) {
    const selection = pdfWin.getSelection?.();
    if (!selection?.focusNode || selection.focusNode.nodeType !== 3) return false;
    const focus = { node: selection.focusNode, offset: selection.focusOffset || 0 };
    const target = this._reflowVerticalPosition(pdfWin, focus, direction,
      state.cursorPreferredX);
    if (!target?.pointer) return false;
    if (!this._reflowSetCaret(pdfWin, target.pointer)) return false;
    state.cursorPreferredX = target.preferredX;
    state.visualCursor = { textNode: target.pointer.node, offset: target.pointer.offset };
    return true;
  },

  _reflowMoveWord(state, pdfWin, direction, bigWord, count) {
    const selection = pdfWin.getSelection?.();
    if (!selection?.focusNode || selection.focusNode.nodeType !== 3) return;
    let focus = { node: selection.focusNode, offset: selection.focusOffset || 0 };
    const forward = direction === 'forward' || direction > 0;
    for (let step = 0; step < Math.max(1, count || 1); step++) {
      const tokens = this._reflowTokens(pdfWin, [focus], 1, null, bigWord);
      if (!tokens.length) break;
      let target = null;
      if (forward) {
        target = tokens.find(token => this._reflowComparePointers(token.start, focus) > 0);
      } else {
        const candidates = tokens.filter(token =>
          this._reflowComparePointers(token.start, focus) < 0);
        target = candidates.length ? candidates[candidates.length - 1] : null;
      }
      if (!target) break;
      focus = { node: target.start.node, offset: target.start.offset };
    }
    if (this._reflowSamePointer(focus,
      { node: selection.focusNode, offset: selection.focusOffset || 0 })) return;
    if (!this._reflowSetCaret(pdfWin, focus)) return;
    state.visualCursor = { textNode: focus.node, offset: focus.offset };
  },

  _reflowEnsureCaret(state, pdfWin) {
    try {
      const doc = pdfWin.document;
      const root = this._reflowRoot(doc);
      if (!root) return false;
      const selection = pdfWin.getSelection?.();
      if (!selection) return false;
      if (!selection.isCollapsed && selection.rangeCount) {
        const range = selection.getRangeAt(0);
        const end = { node: range.endContainer, offset: range.endOffset };
        if (end.node?.nodeType === 3) {
          this._reflowSetCaret(pdfWin, end);
          state.visualCursor = { textNode: end.node, offset: end.offset };
          return true;
        }
      }
      if (selection.focusNode?.nodeType === 3 && root.contains(selection.focusNode)) {
        state.visualCursor = { textNode: selection.focusNode, offset: selection.focusOffset || 0 };
        return true;
      }
      if (state.visualCursor?.textNode?.isConnected
          && root.contains(state.visualCursor.textNode)) {
        return this._reflowSetCaret(pdfWin, {
          node: state.visualCursor.textNode, offset: state.visualCursor.offset,
        });
      }
      const point = this._reflowPointAtViewportCenter(pdfWin);
      if (!point) return false;
      if (!this._reflowSetCaret(pdfWin, point)) return false;
      state.visualCursor = { textNode: point.node, offset: point.offset };
      return true;
    } catch (_) { return false; }
  },

  _reflowRangeText(doc, start, end) {
    try {
      const range = doc.createRange();
      const forward = this._reflowComparePointers(start, end) <= 0;
      const from = forward ? start : end;
      const to = forward ? end : start;
      range.setStart(from.node, Math.max(0, Math.min(from.offset, from.node.length)));
      range.setEnd(to.node, Math.max(0, Math.min(to.offset, to.node.length)));
      return String(range.toString?.() || '');
    } catch (_) { return ''; }
  },

  _reflowWordTokenAt(pdfWin, pointer) {
    const tokens = this._reflowTokens(pdfWin, [pointer], 1);
    if (!tokens.length) return null;
    let index = this._reflowTokenAtPointer(tokens, pointer, 'start');
    if (index === null) index = this._reflowTokenAtPointer(tokens, pointer, 'end');
    return index === null ? null : tokens[index];
  },

  _reflowSentenceHintStarts(pdfWin) {
    const spans = this._reflowTextSpans(pdfWin);
    if (!spans.length) return [];
    const viewH = pdfWin.innerHeight || 600;
    const visible = span => span.rect.bottom > 4 && span.rect.top < viewH - 4;
    const groups = this._reflowParagraphGroups(pdfWin, spans);
    const results = [];
    for (const group of groups) {
      if (!group.spans.some(visible)) continue;
      const index = this._reflowBuildTextIndex(group.spans);
      if (!index.text) continue;
      for (const pointer of this._reflowSentenceStarts(index)) {
        const span = group.spans.find(candidate =>
          this._reflowSameNode(candidate.textNode, pointer.node));
        if (!span || !visible(span)) continue;
        results.push({ textNode: pointer.node, offset: pointer.offset });
        if (results.length >= 400) return results;
      }
    }
    return results;
  },

  _reflowWordStartsInSentence(pdfWin, coarseBadge, nextStart = null) {
    const spans = this._reflowTextSpans(pdfWin);
    const startIndex = spans.findIndex(span =>
      this._reflowSameNode(span.textNode, coarseBadge.textNode));
    if (startIndex < 0) return [{ textNode: coarseBadge.textNode, offset: coarseBadge.offset }];
    const startSpan = spans[startIndex];
    const results = [];
    let prevWasSpace = true;
    let started = false;
    for (let i = startIndex; i < spans.length; i++) {
      const span = spans[i];
      const text = span.text;
      if (i > startIndex && nextStart) {
        const relation = this._reflowComparePointers(
          { node: span.textNode, offset: 0 },
          { node: nextStart.textNode, offset: nextStart.offset });
        if (Number.isFinite(relation) && relation > 0) break;
      }
      if (!nextStart && i > startIndex && span.paragraph !== startSpan.paragraph) break;
      let from = i === startIndex ? Math.max(0, Math.min(coarseBadge.offset, text.length)) : 0;
      let to = text.length;
      if (nextStart && this._reflowSameNode(span.textNode, nextStart.textNode)) {
        const cut = Math.max(0, Math.min(nextStart.offset, text.length));
        if (cut <= from) break;
        to = cut;
      }
      for (let offset = from; offset < to; offset++) {
        const character = text.charAt(offset);
        if (/\s/u.test(character)) {
          prevWasSpace = true;
          continue;
        }
        if (prevWasSpace || (!started && offset === from)) {
          results.push({ textNode: span.textNode, offset });
          started = true;
          if (results.length >= 650) return results;
        }
        prevWasSpace = false;
      }
      if (to > from) started = true;
      if (nextStart && this._reflowSameNode(span.textNode, nextStart.textNode)) break;
    }
    return results;
  },

  _reflowMarkLocation(reader, pdfWin, mark) {
    if (mark?.pageIndex === null || mark?.pageIndex === undefined) return mark;
    try {
      const view = this._readerSplitForWindow(reader, pdfWin)?.view;
      const container = this._getScrollContainer(pdfWin);
      const maxScroll = Math.max(1, (container?.scrollHeight || 0)
        - (container?.clientHeight || 0));
      const startEl = view?._getPageStartElement?.(mark.pageIndex);
      if (!startEl?.getBoundingClientRect || !container) return null;
      const scrollTop = container.scrollTop || 0;
      const start = startEl.getBoundingClientRect().top + scrollTop;
      const pagesCount = Number(view._pagesCount);
      const nextEl = Number.isInteger(pagesCount) && mark.pageIndex + 1 < pagesCount
        ? view._getPageStartElement(mark.pageIndex + 1) : null;
      const end = nextEl?.getBoundingClientRect
        ? nextEl.getBoundingClientRect().top + scrollTop
        : (container.scrollHeight || start + 1);
      const target = start + (end - start) * Math.max(0, Math.min(1, mark.ratio || 0));
      return { pageIndex: null, ratio: Math.max(0, Math.min(1, target / maxScroll)) };
    } catch (_) { return null; }
  },

  async _reflowBookmarkTargets(state, reader, pdfWin) {
    const targets = [];
    for (const [key, mark] of Object.entries(state.marks || {})) {
      let location = mark;
      if (mark?.pageIndex !== null && mark?.pageIndex !== undefined) {
        const mapped = this._reflowMarkLocation(reader, pdfWin, mark);
        if (!mapped) continue;
        location = mapped;
      }
      targets.push({ key, mark, location,
        position: Number.isFinite(location.ratio) ? location.ratio : 0 });
    }
    return targets.sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
  },

  async _reflowTraverseBookmarks(state, reader, pdfWin, direction) {
    const targets = await this._reflowBookmarkTargets(state, reader, pdfWin);
    const zh = this._isZhLocale();
    if (!targets.length) {
      this._showStatus(state, zh ? '未找到书签' : 'No bookmarks found', 1500);
      return false;
    }
    const current = this._markPosition(pdfWin).ratio || 0;
    const epsilon = 0.002;
    let target = null;
    if (direction > 0) {
      target = targets.find(entry => entry.position > current + epsilon) || targets[0];
    } else {
      const before = targets.filter(entry => entry.position < current - epsilon);
      target = before.length ? before[before.length - 1] : targets[targets.length - 1];
    }
    if (!target) return false;
    return this._jumpMark(state, reader, pdfWin, target.key, target.location);
  },

  _reflowCaptionElement(pdfWin, entry) {
    const doc = pdfWin?.document;
    if (!doc) return null;
    if (Number.isInteger(entry?.blockIndex)) {
      const byId = doc.getElementById?.('sdt-' + entry.blockIndex);
      if (byId?.isConnected) return byId;
      const byPath = doc.querySelector?.(`[data-ref-path="${entry.blockIndex}"]`);
      if (byPath?.isConnected) return byPath;
    }
    if (entry?.refPath) {
      const byPath = doc.querySelector?.(`[data-ref-path="${entry.refPath}"]`);
      if (byPath?.isConnected) return byPath;
      const byId = doc.getElementById?.('sdt-' + entry.refPath);
      if (byId?.isConnected) return byId;
    }
    return null;
  },

  _reflowScanCaptions(pdfWin, existing = []) {
    const doc = pdfWin?.document;
    const root = this._reflowRoot(doc);
    if (!root || typeof this._readerCaptionLabel !== 'function') return [];
    const spans = this._reflowTextSpans(pdfWin);
    const groups = this._reflowParagraphGroups(pdfWin, spans);
    const results = [];
    const seen = new Set(existing.map(entry =>
      (entry.refPath || '') + ':' + entry.kind + ':' + String(entry.label).toLowerCase()));
    for (const group of groups) {
      const text = group.spans.map(span => span.text).join('')
        .replace(/\s+/gu, ' ').trim();
      if (!text) continue;
      const label = this._readerCaptionLabel(text);
      if (!label) continue;
      const suffix = text.slice(label.end);
      if (/^\s+(?:(?:also|clearly)\s+)?(?:shows?|illustrates?|presents?|summari[sz]es?|compares?|depicts?|reports?|lists?|demonstrates?|displays?|contains?|is|are)\b/iu
        .test(suffix) || /^(?:所示|显示|展示|给出|说明|中[的可])/u.test(suffix.trimStart())) continue;
      const first = group.spans[0];
      const block = first.block && first.block !== root ? first.block : null;
      const element = block || first.textNode.parentElement?.closest?.('[data-ref-path]');
      if (!element?.isConnected) continue;
      const refPath = element.dataset?.refPath || null;
      const key = (refPath || '') + ':' + label.kind + ':' + label.label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        kind: label.kind,
        label: label.label,
        title: text,
        pageIndex: null,
        element,
        refPath,
      });
    }
    return results;
  },

  _reflowCaptionTargets(state, reader, pdfWin) {
    const existing = state._reflowCaptionsCache;
    if (existing && existing.pdfWin === pdfWin && existing.doc === pdfWin.document
        && existing.reader === reader && existing.itemID === reader?.itemID) {
      return existing.promise;
    }
    const request = { pdfWin, doc: pdfWin.document, reader, itemID: reader?.itemID };
    state._reflowCaptionsCache = request;
    const isCurrent = () => state._reflowCaptionsCache === request
      && pdfWin?.document === request.doc && !pdfWin?.closed
      && !!this._isReadingModeDocument?.(request.doc)
      && this._readerSplitForWindow(reader, pdfWin)?.view?._iframeWindow === pdfWin;
    request.promise = (async () => {
      const entries = [];
      try {
        const native = await this._readerStructuredCaptions(reader?.itemID, isCurrent, {});
        if (!isCurrent()) return [];
        for (const caption of native || []) {
          const element = this._reflowCaptionElement(pdfWin, caption);
          if (!element?.isConnected) continue;
          entries.push({ ...caption, element,
            refPath: element.dataset?.refPath || null });
        }
      } catch (e) {
        Zotero.debug('[ZoteroVim] reflow structured captions: ' + e);
      }
      if (!isCurrent()) return [];
      entries.push(...this._reflowScanCaptions(pdfWin, entries));
      entries.sort((a, b) => {
        if (a.element === b.element) return 0;
        const relation = a.element.compareDocumentPosition?.(b.element);
        if (relation === undefined) return 0;
        if (relation & 4) return -1;
        if (relation & 2) return 1;
        return 0;
      });
      return entries;
    })();
    request.promise.catch(() => {
      if (state._reflowCaptionsCache === request) delete state._reflowCaptionsCache;
    });
    return request.promise;
  },

  _reflowScrollToElement(pdfWin, element) {
    const container = this._getScrollContainer(pdfWin);
    if (!container || !element?.getBoundingClientRect) return null;
    const doc = pdfWin.document;
    const documentScroller = container === doc.scrollingElement
      || container === doc.documentElement || container === doc.body;
    const containerRect = container.getBoundingClientRect?.()
      || { top: 0, bottom: pdfWin.innerHeight || 600 };
    const containerTop = documentScroller ? 0 : containerRect.top;
    const rect = element.getBoundingClientRect();
    const viewH = container.clientHeight || pdfWin.innerHeight || 600;
    const start = Number.isFinite(container.scrollTop) ? container.scrollTop
      : (pdfWin.scrollY || 0);
    const top = Math.max(0, start + (rect.top - containerTop)
      - Math.max(0, (viewH - rect.height) / 2));
    this._scrollContainerTo(container, top);
    return { start, target: top };
  },

  _reflowGoToCaption(state, reader, pdfWin, entry, isCurrent = () => true) {
    if (!isCurrent()) return false;
    const element = entry?.element?.isConnected ? entry.element
      : this._reflowCaptionElement(pdfWin, entry);
    if (!element?.isConnected) return false;
    const scroll = this._reflowScrollToElement(pdfWin, element);
    if (!scroll) return false;
    state._reflowCaptionJump = {
      kind: entry.kind,
      element,
      startScrollTop: scroll.start,
      targetScrollTop: scroll.target,
    };
    this._showReflowJumpCue(state, pdfWin, this._reflowCaptionCueElements(entry));
    this._showStatus(state, '→ ' + String(entry.title || entry.label || '').slice(0, 85), 1200);
    return true;
  },

  async _reflowTraverseCaptions(state, reader, pdfWin, kind, direction) {
    try {
      const all = await this._reflowCaptionTargets(state, reader, pdfWin);
      const entries = all.filter(entry => entry.kind === kind && entry.element?.isConnected);
      const zh = this._isZhLocale();
      const name = kind === 'table'
        ? (zh ? '表题注' : 'table captions')
        : (zh ? '图题注' : 'figure captions');
      if (!entries.length) {
        this._showStatus(state, (zh ? '未找到' : 'No ') + name
          + (zh ? '' : ' found'), 1500);
        return false;
      }
      const last = state._reflowCaptionJump;
      let index = -1;
      if (last?.kind === kind && last.element?.isConnected
          && this._reflowElementVisible(pdfWin, last.element)) {
        const lastIndex = entries.findIndex(entry => entry.element === last.element);
        if (lastIndex >= 0) index = (lastIndex + direction + entries.length) % entries.length;
      }
      if (index < 0) {
        const line = (pdfWin.innerHeight || 800) * 0.18;
        const tops = entries.map(entry => entry.element.getBoundingClientRect?.().top ?? NaN);
        if (direction > 0) {
          index = tops.findIndex(top => Number.isFinite(top) && top > line + 1);
          if (index < 0) index = 0;
        } else {
          for (let i = entries.length - 1; i >= 0; i--) {
            if (Number.isFinite(tops[i]) && tops[i] < line - 1) { index = i; break; }
          }
          if (index < 0) index = entries.length - 1;
        }
      }
      const target = entries[index];
      const scroll = this._reflowScrollToElement(pdfWin, target.element);
      if (!scroll) {
        this._showStatus(state, zh ? '跳转失败' : 'Jump failed', 1500);
        return false;
      }
      state._reflowCaptionJump = {
        kind,
        element: target.element,
        startScrollTop: scroll.start,
        targetScrollTop: scroll.target,
      };
      this._showReflowJumpCue(state, pdfWin, this._reflowCaptionCueElements(target));
      state.lastAnnotationKey = null;
      this._showStatus(state, '→ ' + String(target.title || target.label || '').slice(0, 85), 1200);
      this._recordReaderHistoryPoint(reader, state, pdfWin);
      return true;
    } catch (e) {
      Zotero.debug('[ZoteroVim] Reading Mode caption jump: ' + e);
      this._showStatus(state, this._isZhLocale() ? '无法加载题注' : 'Could not load captions', 1500);
      return false;
    }
  },

  _reflowFlashItems(pdfWin) {
    return this._reflowTextSpans(pdfWin).map((span, index) => ({
      node: span.textNode,
      rect: span.rect,
      pageIdx: 0,
      colIdx: 0,
      line: { block: span.paragraph },
      domIndex: index,
    }));
  },

  _reflowValidAnnotationPosition(position) {
    if (!position || typeof position !== 'object') return false;
    const pageIndex = position.pageIndex;
    if (!Number.isInteger(pageIndex) || pageIndex < 0) return false;
    const validRects = rects => Array.isArray(rects) && rects.length
      && rects.every(rect => Array.isArray(rect) && rect.length >= 4
        && rect.slice(0, 4).every(Number.isFinite)
        && rect[2] > rect[0] && rect[3] > rect[1]);
    if (!validRects(position.rects)) return false;
    if (position.nextPageRects !== undefined && !validRects(position.nextPageRects)) return false;
    return true;
  },

  _reflowSelectionAnnotation(reader, pdfWin, selection) {
    const split = this._readerSplitForWindow(reader, pdfWin);
    const view = split?.view;
    if (!view || typeof view.getAnnotationFromRange !== 'function'
        || !selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!range || range.collapsed) return null;
    const text = String(range.toString?.() || '');
    if (!text.trim()) return null;
    let annotation;
    try { annotation = view.getAnnotationFromRange(range, 'highlight'); }
    catch (e) {
      Zotero.debug('[ZoteroVim] Reading Mode annotation mapping: ' + e);
      return null;
    }
    if (!annotation) return null;
    let position;
    try { position = JSON.parse(JSON.stringify(annotation.position)); }
    catch (_) { return null; }
    if (!this._reflowValidAnnotationPosition(position)) return null;
    return {
      text,
      sortIndex: annotation.sortIndex,
      pageLabel: annotation.pageLabel,
      position,
    };
  },

  async _createAnnotationFromReadingSelection(state, reader, pdfWin, type, color, opts = null) {
    try {
      const selection = pdfWin.getSelection?.();
      const computed = this._reflowSelectionAnnotation(reader, pdfWin, selection);
      if (!computed) {
        this._showStatus(state, this._isZhLocale()
          ? '✗ 无法为该选区创建标注，仍可复制'
          : '✗ Cannot annotate this selection. You can still copy it.', 2200);
        return;
      }
      await this._createAnnotationFromParams(state, reader, pdfWin, computed, type, color, opts);
    } catch (e) {
      Zotero.debug('[ZoteroVim] Reading Mode annotation error: ' + e);
      this._showStatus(state, '✗ ' + String(e?.message || e).slice(0, 40), 4000);
    }
  },

  _reflowOutlineEntries(reader, pdfWin) {
    try {
      const outline = reader?._internalReader?._state?.outline;
      return Array.isArray(outline) ? outline : [];
    } catch (_) { return []; }
  },

  _reflowOutlineHref(entry) {
    const href = entry?.href || entry?.location?.href || entry?.url;
    return typeof href === 'string' && href.startsWith('#sdt-') ? href : null;
  },

  _reflowOutlineElement(pdfWin, entry) {
    const href = this._reflowOutlineHref(entry);
    if (!href) return null;
    try { return pdfWin.document.getElementById(href.slice(1)); } catch (_) { return null; }
  },

  _reflowOutlineReadingIndex(entries, pdfWin) {
    if (!entries?.length) return 0;
    const line = (pdfWin.innerHeight || 800) * 0.18;
    let selected = -1;
    let lastBefore = -1;
    entries.forEach((entry, index) => {
      const element = this._reflowOutlineElement(pdfWin, entry);
      if (!element?.getBoundingClientRect) return;
      const rect = element.getBoundingClientRect();
      if (!Number.isFinite(rect.top)) return;
      if (rect.top <= line) lastBefore = index;
      else if (selected < 0) selected = index;
    });
    if (lastBefore >= 0) return lastBefore;
    return selected >= 0 ? selected : 0;
  },

  _reflowOutlineJump(reader, pdfWin, entry) {
    const element = this._reflowOutlineElement(pdfWin, entry);
    if (element?.isConnected) {
      return Promise.resolve(!!this._reflowScrollToElement(pdfWin, element));
    }
    const split = this._readerSplitForWindow(reader, pdfWin);
    const view = split?.view;
    const href = this._reflowOutlineHref(entry);
    if (!view || typeof view.navigate !== 'function' || !href) return Promise.resolve(false);
    try {
      const owner = reader?._iframeWindow || pdfWin;
      const location = Components.utils.cloneInto({ href }, owner);
      const options = Components.utils.cloneInto({ behavior: 'smooth', block: 'center' }, owner);
      return Promise.resolve(view.navigate(location, options)).then(() => true, error => {
        Zotero.debug('[ZoteroVim] Reading Mode outline jump: ' + error);
        return false;
      });
    } catch (e) {
      Zotero.debug('[ZoteroVim] Reading Mode outline jump: ' + e);
      return Promise.resolve(false);
    }
  },

  _reflowHeadingTargets(reader, pdfWin) {
    const outline = this._reflowOutlineEntries(reader, pdfWin).flatMap(entry =>
      this._flattenReflowOutline(entry));
    const usable = [];
    for (const entry of outline) {
      const element = this._reflowOutlineElement(pdfWin, entry);
      if (element?.isConnected) usable.push({ ...entry, element });
    }
    if (usable.length) return usable;
    const doc = pdfWin?.document;
    const root = this._reflowRoot(doc);
    if (!root?.querySelectorAll) return [];
    try {
      for (const element of Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
        if (!element.isConnected) continue;
        const title = String(element.textContent || '').replace(/\s+/g, ' ').trim();
        if (!title) continue;
        usable.push({
          id: 'reflow-heading-' + usable.length,
          title,
          href: element.id ? '#' + element.id : null,
          element,
          refPath: element.dataset?.refPath || null,
          pageIndex: null,
          expanded: true,
          children: [],
        });
      }
    } catch (_) {}
    return usable;
  },

  _reflowElementVisible(pdfWin, element) {
    if (!element?.isConnected || !element.getBoundingClientRect) return false;
    try {
      const rect = element.getBoundingClientRect();
      const viewH = pdfWin.innerHeight || 800;
      return (rect.width > 0 || rect.height > 0) && rect.bottom > 0 && rect.top < viewH;
    } catch (_) { return false; }
  },

  _reflowCaptionCueElements(entry) {
    const element = entry?.element;
    if (!element?.isConnected) return [];
    const elements = [];
    const add = node => {
      if (node?.isConnected && node.nodeType === 1 && !elements.includes(node)) elements.push(node);
    };
    try {
      const figure = element.closest?.('figure');
      if (figure && figure !== element) add(figure);
    } catch (_) {}
    add(element);
    const visual = node => node?.nodeType === 1
      && (node.matches?.('figure, table, .sdt-image, .sdt-source-crop')
        || node.querySelector?.('figure, table, .sdt-image, .sdt-source-crop'));
    try {
      const next = element.nextElementSibling;
      if (visual(next)) add(next);
      else if (visual(element.previousElementSibling)) add(element.previousElementSibling);
    } catch (_) {}
    return elements;
  },

  _showReflowJumpCue(state, pdfWin, elements) {
    this._clearReflowJumpCue(state, pdfWin);
    const doc = pdfWin?.document;
    const list = (elements || []).filter(el => el?.isConnected && el.getBoundingClientRect);
    if (!doc?.body || !list.length) return;
    const cue = { pdfWin, doc, items: [], frame: null, timer: null };
    for (const el of list) {
      const box = doc.createElement('div');
      box.setAttribute('data-zv-reflow-jump-cue', '1');
      box.style.cssText = 'position:fixed;pointer-events:none;z-index:99997;box-sizing:border-box;'
        + 'border:2px solid var(--zv-theme-accent, #208d86);border-radius:7px;'
        + 'background:var(--zv-theme-accent-faint, rgba(68,196,185,.08));'
        + 'box-shadow:0 0 0 4px var(--zv-theme-control, rgba(247,255,254,.78));'
        + 'animation:zv-jump-cue-fade 1.4s ease-out both;';
      doc.body.appendChild(box);
      cue.items.push({ el, box });
    }
    if (!cue.items.length) return;
    const update = () => {
      if (state._reflowJumpCue !== cue) return;
      for (const { el, box } of cue.items) {
        try {
          const rect = el.getBoundingClientRect();
          const viewH = pdfWin.innerHeight || 800;
          const visible = (rect.width > 0 || rect.height > 0)
            && rect.bottom > 0 && rect.top < viewH;
          box.style.display = visible ? '' : 'none';
          if (!visible) continue;
          box.style.left = rect.left + 'px';
          box.style.top = rect.top + 'px';
          box.style.width = rect.width + 'px';
          box.style.height = rect.height + 'px';
        } catch (_) {}
      }
      cue.frame = typeof pdfWin.requestAnimationFrame === 'function'
        ? pdfWin.requestAnimationFrame(update) : null;
    };
    state._reflowJumpCue = cue;
    update();
    cue.timer = setTimeout(() => this._clearReflowJumpCue(state, pdfWin), 1450);
  },

  _clearReflowJumpCue(state, pdfWin = null) {
    const cue = state?._reflowJumpCue;
    if (!cue || (pdfWin && cue.pdfWin !== pdfWin)) return;
    state._reflowJumpCue = null;
    if (cue.frame != null) {
      try { cue.pdfWin.cancelAnimationFrame?.(cue.frame); } catch (_) {}
    }
    clearTimeout(cue.timer);
    for (const { box } of cue.items) {
      try { box.remove(); } catch (_) {}
    }
  },

  async _reflowTraverseHeadings(state, reader, pdfWin, direction) {
    const entries = this._reflowHeadingTargets(reader, pdfWin);
    const zh = this._isZhLocale();
    if (!entries.length) {
      this._showStatus(state, zh ? '未找到 PDF 目录标题' : 'No headings found', 1500);
      return false;
    }
    const last = state._reflowHeadingJump;
    let index = -1;
    if (last?.element && this._reflowElementVisible(pdfWin, last.element)) {
      const lastIndex = entries.findIndex(entry => entry.element === last.element);
      if (lastIndex >= 0) index = (lastIndex + direction + entries.length) % entries.length;
    }
    if (index < 0) {
      const line = (pdfWin.innerHeight || 800) * 0.18;
      const tops = entries.map(entry => entry.element.getBoundingClientRect?.().top ?? NaN);
      if (direction > 0) {
        index = tops.findIndex(top => Number.isFinite(top) && top > line + 1);
        if (index < 0) index = 0;
      } else {
        for (let i = entries.length - 1; i >= 0; i--) {
          if (Number.isFinite(tops[i]) && tops[i] < line - 1) { index = i; break; }
        }
        if (index < 0) index = entries.length - 1;
      }
    }
    const target = entries[index];
    const scroll = this._reflowScrollToElement(pdfWin, target.element);
    if (!scroll) {
      this._showStatus(state, zh ? '跳转失败' : 'Jump failed', 1500);
      return false;
    }
    state._reflowHeadingJump = {
      element: target.element,
      startScrollTop: scroll.start,
      targetScrollTop: scroll.target,
    };
    this._showReflowJumpCue(state, pdfWin, [target.element]);
    state.lastAnnotationKey = null;
    this._recordReaderHistoryPoint(reader, state, pdfWin);
    this._showStatus(state, '→ ' + String(target.title || '').slice(0, 85), 1200);
    return true;
  },

  _flattenReflowOutline(node, depth = 0, parentID = null, out = []) {
    if (!node) return out;
    const item = {
      id: 'reflow-outline-' + out.length,
      parentID,
      depth,
      title: String(node.title || node.label || '(untitled)').replace(/\s+/g, ' ').trim() || '(untitled)',
      href: node.href || node.location?.href || null,
      location: node.location || null,
      url: node.location?.href || node.url || null,
      dest: null,
      pageIndex: null,
      expanded: depth === 0,
      children: [],
      hint: '',
    };
    out.push(item);
    for (const child of node.items || node.children || []) {
      this._flattenReflowOutline(child, depth + 1, item.id, out);
    }
    return out;
  },
});
