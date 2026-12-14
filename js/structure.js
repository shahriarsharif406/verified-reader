// Turns raw Tesseract blocks into a reading-ordered document: headings, paragraphs, lists.
// Pure functions (no DOM) so the same code runs in the app and in the self-test.
//
// Steps: collect lines -> drop noise tokens -> reading order (XY-cut, handles columns)
//        -> group lines (list runs, paragraphs) -> detect headings -> join hyphenated words.

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const NOISE_ONLY = /^[_~|\\]+$/;
const DASH_RUN = /^[\-–—.·=]{3,}$/;

function usableWord(w) {
  const t = (w.text || "").trim();
  if (!t) return false;
  if (NOISE_ONLY.test(t) || DASH_RUN.test(t)) return false;
  return true;
}

// weak symbol-only tokens are kept while we look for list markers, then dropped from the words
const KEEP_SYMBOL = /^[+\-−–×÷=<>%$€£#&@/]$/;
function weakSymbol(w) {
  return !/[\p{L}\p{N}]/u.test(w.text) && w.conf < 60 && !KEEP_SYMBOL.test(w.text);
}

function unionBox(words) {
  return {
    x0: Math.min(...words.map((w) => w.bbox.x0)),
    y0: Math.min(...words.map((w) => w.bbox.y0)),
    x1: Math.max(...words.map((w) => w.bbox.x1)),
    y1: Math.max(...words.map((w) => w.bbox.y1)),
  };
}

function extractLines(blocks, region = 0) {
  const lines = [];
  (blocks || []).forEach((block, bi) => {
    (block.paragraphs || []).forEach((para, pi) => {
      (para.lines || []).forEach((line) => {
        const words = (line.words || []).filter(usableWord).map((w) => ({
          text: w.text.trim(),
          conf: Math.round(w.confidence),
          bbox: { ...w.bbox },
          choices: (w.choices || []).map((c) => ({ text: c.text, conf: Math.round(c.confidence) })),
        }));
        if (!words.length) return;
        words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
        const bbox = unionBox(words);
        lines.push({ words, bbox, h: bbox.y1 - bbox.y0, paraKey: region + ":" + bi + ":" + pi, region });
      });
    });
  });
  return lines;
}

function bodyHeight(lines) {
  const long = lines.filter((l) => l.words.length >= 4).map((l) => l.h);
  return median(long.length ? long : lines.map((l) => l.h)) || 1;
}

// ---- reading order: recursive XY-cut over line boxes -------------------------------
function xyCut(lines, Hb) {
  if (lines.length <= 1) return lines.slice();
  const gx = 1.1 * Hb;
  const gy = 0.45 * Hb;

  // 1) vertical whitespace channel (columns)
  const byX = [...lines].sort((a, b) => a.bbox.x0 - b.bbox.x0);
  let reach = byX[0].bbox.x1;
  let bestX = null;
  for (let i = 1; i < byX.length; i++) {
    const gap = byX[i].bbox.x0 - reach;
    if (gap >= gx && (!bestX || gap > bestX.gap)) bestX = { gap, at: reach + gap / 2 };
    reach = Math.max(reach, byX[i].bbox.x1);
  }
  if (bestX) {
    const left = lines.filter((l) => (l.bbox.x0 + l.bbox.x1) / 2 < bestX.at);
    const right = lines.filter((l) => (l.bbox.x0 + l.bbox.x1) / 2 >= bestX.at);
    if (left.length && right.length) return [...xyCut(left, Hb), ...xyCut(right, Hb)];
  }

  // 2) widest horizontal whitespace channel
  const byY = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0);
  reach = byY[0].bbox.y1;
  let bestY = null;
  for (let i = 1; i < byY.length; i++) {
    const gap = byY[i].bbox.y0 - reach;
    if (gap >= gy && (!bestY || gap > bestY.gap)) bestY = { gap, i };
    reach = Math.max(reach, byY[i].bbox.y1);
  }
  if (bestY) {
    const top = byY.slice(0, bestY.i);
    const bottom = byY.slice(bestY.i);
    return [...xyCut(top, Hb), ...xyCut(bottom, Hb)];
  }

  // 3) nothing to cut: top-to-bottom, left-to-right
  return byY.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
}

// ---- list markers ----------------------------------------------------------------
const SYMBOL_PREFIX = /^([•·●○◦▪■□▫‣⁃*+«»®©°]|[oOeE]\+)(?=\p{L})/u;

// relaxed = a list run is already open, so we accept sloppier OCR of the next marker
function markerOf(line, Hb, relaxed = false) {
  const [a, b] = line.words;
  if (!b) return relaxed ? glued(a) : null;
  const gap = b.bbox.x0 - a.bbox.x1;
  const t = a.text;
  const numRe = relaxed ? /^\(?\d{1,2}[.),:;]$/ : /^\(?\d{1,2}[.)]$/;
  if (numRe.test(t) && gap >= 0.5 * Hb) return { kind: "number", strict: !relaxed };
  if (/^[•·●○◦▪■□▫‣⁃]{1,2}$/u.test(t) && gap >= 0.5 * Hb) return { kind: "bullet", strict: true };
  const narrow = a.bbox.x1 - a.bbox.x0 <= 1.1 * Hb;
  if (narrow && /^(?:[*+\-–—>~°«»®©]|[oOeE]{1,2}\+?)$/.test(t) && gap >= (relaxed ? 0.5 : 0.8) * Hb) return { kind: "bullet", strict: false };
  return relaxed ? glued(a) : null;
}

// marker glued to the first word ("«crater"): only trusted inside an open list
function glued(a) {
  const m = a && SYMBOL_PREFIX.exec(a.text);
  return m ? { kind: "bullet", strict: false, glued: m[1].length } : null;
}

function joinLines(lines, startAt = 0) {
  // merge lines into one word list; repair words split by a line-end hyphen
  const out = [];
  lines.forEach((line, li) => {
    const ws = line.words.slice(li === 0 ? startAt : 0).filter((w) => !weakSymbol(w)).map((w) => ({ ...w }));
    if (out.length && ws.length) {
      const prev = out[out.length - 1];
      if (/\p{L}-$/u.test(prev.text) && /^\p{Ll}/u.test(ws[0].text)) {
        prev.text = prev.text.slice(0, -1) + ws[0].text;
        prev.conf = Math.min(prev.conf, ws[0].conf);
        prev.bbox = { ...prev.bbox, x1: Math.max(prev.bbox.x1, ws[0].bbox.x1) };
        ws.shift();
      }
    }
    out.push(...ws);
  });
  return out;
}

const endsSentence = (t) => /[.!?:]["”')\]]?$/.test(t);

/**
 * @param {Array} blocks   Tesseract `blocks` output
 * @param {object} [opts]  inkDensity(bbox) -> 0..1, optional, used to notice bold headings
 */
export function buildDocument(input, opts = {}) {
  // input: Tesseract blocks, or an array of such arrays (one per page region, already in reading order)
  const regionSets = Array.isArray(input) && Array.isArray(input[0]) ? input : [input];
  const perRegion = regionSets.map((b, r) => extractLines(b, r));
  const lines = perRegion.flat();
  if (!lines.length) return { elements: [], words: [], stats: { lines: 0, words: 0, headings: 0, lists: 0, paragraphs: 0 } };

  const Hb = bodyHeight(lines);
  const ordered = perRegion.flatMap((ls) => (ls.length ? xyCut(ls, Hb) : []));
  // typical gap between two lines of the same paragraph (line spacing), measured from the page itself
  const gaps = [];
  for (let k = 1; k < ordered.length; k++) {
    const g = ordered[k].bbox.y0 - ordered[k - 1].bbox.y1;
    if (ordered[k].region === ordered[k - 1].region && g >= -2 && g < 1.2 * Hb) gaps.push(Math.max(0, g));
  }
  const paraBreak = Math.max(0.3 * Hb, 1.6 * median(gaps));
  if (opts.inkDensity) ordered.forEach((l) => (l.ink = opts.inkDensity(l.bbox)));
  const inkBody = opts.inkDensity ? median(ordered.filter((l) => l.words.length >= 4 && l.ink > 0).map((l) => l.ink)) : 0;

  // group lines
  const groups = [];
  let i = 0;
  const n = ordered.length;
  while (i < n) {
    const ln = ordered[i];
    const mk = markerOf(ln, Hb);
    if (mk) {
      const run = [];
      let j = i;
      while (j < n) {
        const l = ordered[j];
        const m = markerOf(l, Hb, run.length > 0);
        if (!(m && m.kind === mk.kind && (!run.length || (l.region === run[0].line.region && Math.abs(l.bbox.x0 - run[0].line.bbox.x0) <= 1.5 * Hb)))) break;
        if (m.glued) l.words[0] = { ...l.words[0], text: l.words[0].text.slice(m.glued), conf: l.words[0].conf, __stripped: true };
        const item = { line: l, mark: m, cont: [] };
        run.push(item);
        j++;
        while (j < n) {
          const c = ordered[j];
          if (markerOf(c, Hb)) break;
          const prev = item.cont.length ? item.cont[item.cont.length - 1] : l;
          const textX = (l.words[1] || l.words[0]).bbox.x0;
          const gapY = c.bbox.y0 - prev.bbox.y1;
          if (c.region === l.region && gapY <= 0.9 * Hb && c.bbox.x0 >= textX - 1.2 * Hb && c.bbox.x0 <= textX + 2 * Hb) {
            item.cont.push(c);
            j++;
          } else break;
        }
      }
      if (run.length >= 2 || run[0].mark.strict) {
        groups.push({ type: "list", ordered: mk.kind === "number", run });
        i = j;
        continue;
      }
    }
    const para = [ln];
    let j = i + 1;
    while (j < n) {
      const c = ordered[j];
      const prev = para[para.length - 1];
      if (markerOf(c, Hb)) break;
      const gapY = c.bbox.y0 - prev.bbox.y1;
      const hRatio = Math.max(c.h, prev.h) / Math.max(1, Math.min(c.h, prev.h));
      // a single short, heavier line (bold heading) directly above body text stays on its own
      const headingAbove = para.length === 1 && prev.words.length <= 10 && !endsSentence(prev.words[prev.words.length - 1].text) && prev.ink && c.ink && prev.ink / c.ink >= 1.3 && c.words.length >= 2;
      if (headingAbove) break;
      if (c.region === prev.region && gapY <= paraBreak && hRatio <= 1.6 && Math.abs(c.bbox.x0 - para[0].bbox.x0) <= 2 * Hb) {
        para.push(c);
        j++;
      } else break;
    }
    groups.push({ type: "para", lines: para });
    i = j;
  }

  // build elements
  const elements = [];
  const headingCandidates = [];
  for (const g of groups) {
    if (g.type === "list") {
      const items = g.run.map((it) => joinLines([it.line, ...it.cont], it.mark.glued ? 0 : 1));
      elements.push({ type: "list", ordered: g.ordered, items: items.filter((w) => w.length) });
      continue;
    }
    const words = joinLines(g.lines);
    if (!words.length) continue;
    const el = { type: "paragraph", words };
    if (g.lines.length === 1) {
      const l = g.lines[0];
      const text = words.map((w) => w.text).join(" ");
      const hr = l.h / Hb;
      const br = inkBody && l.ink ? l.ink / inkBody : 1;
      el.hr = hr;
      el.br = br;
      const boldish = hr >= 0.85 && (words.length >= 2 ? br >= 1.25 : br >= 1.5);
      if (words.length <= 10 && !/[.!?,;]$/.test(text) && (hr >= 1.12 || boldish) && /^[\p{Lu}\p{N}]/u.test(text)) {
        el.type = "heading";
        headingCandidates.push(el);
      }
    }
    elements.push(el);
  }
  const maxHr = Math.max(0, ...headingCandidates.map((h) => h.hr));
  for (const h of headingCandidates) h.level = maxHr >= 1.45 && h.hr >= 0.85 * maxHr ? 1 : 2;

  // flat word list in reading order
  const all = [];
  let id = 0;
  const stamp = (arr) => {
    arr.forEach((w, k) => {
      w.id = id++;
      w.flags = [];
      w.state = "ok";
      w.startOfSentence = k === 0 || endsSentence(arr[k - 1].text);
      all.push(w);
    });
  };
  for (const el of elements) {
    if (el.type === "list") el.items.forEach(stamp);
    else stamp(el.words);
  }

  return {
    elements,
    words: all,
    stats: {
      lines: ordered.length,
      words: all.length,
      headings: elements.filter((e) => e.type === "heading").length,
      lists: elements.filter((e) => e.type === "list").length,
      paragraphs: elements.filter((e) => e.type === "paragraph").length,
    },
  };
}

export function plainText(doc) {
  const out = [];
  for (const el of doc.elements) {
    if (el.type === "list") {
      el.items.forEach((it, k) => out.push((el.ordered ? k + 1 + ". " : "• ") + it.map((w) => w.text).join(" ")));
    } else out.push(el.words.map((w) => w.text).join(" "));
  }
  return out.join("\n\n");
}
