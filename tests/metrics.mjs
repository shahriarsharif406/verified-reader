// Scoring helpers for the self-test: align OCR words with the known text and count what the
// tool marked as "unsure". Pure JS, used from Node.
import { flagWords, core } from "../js/flagging.js";

const norm = (t) => core(t);

// The form labels "Name" and "Date" are left out of the word score on BOTH sides: where they fall in
// the reading order depends on the layout (one row, or split across two columns), not on reading quality.
const LABELS = new Set(["Name", "Date"]);

export function groundTruthTokens(truth) {
  const toks = [];
  for (const b of truth.blocks) for (const t of b.text.split(/\s+/)) { const c = norm(t); if (c && !LABELS.has(c)) toks.push(c); }
  return toks;
}

// word-level edit alignment. Returns a label per OCR word: "ok" | "sub" | "ins", plus the number of dropped words.
export function align(gt, ocr) {
  const n = gt.length, m = ocr.length;
  const D = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = 0; i <= n; i++) D[i][0] = i;
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const c = gt[i - 1] === ocr[j - 1] ? 0 : 1;
    D[i][j] = Math.min(D[i - 1][j - 1] + c, D[i - 1][j] + 1, D[i][j - 1] + 1);
  }
  const labels = new Array(m).fill("ins");
  let i = n, j = m, dropped = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (gt[i - 1] === ocr[j - 1] ? 0 : 1)) {
      labels[j - 1] = gt[i - 1] === ocr[j - 1] ? "ok" : "sub";
      i--; j--;
    } else if (j > 0 && D[i][j] === D[i][j - 1] + 1) { labels[j - 1] = "ins"; j--; }
    else { dropped++; i--; }
  }
  return { labels, dropped };
}

export function scoreDoc(rawDoc, truth, params, dict) {
  const words = rawDoc.words.map((w) => ({ ...w, state: "ok", flags: [] }));
  flagWords(words, params, dict);
  const ocr = [], keep = [];
  words.forEach((w, k) => { const c = norm(w.text); if (c && !LABELS.has(c)) { ocr.push(c); keep.push(k); } });
  const gt = groundTruthTokens(truth);
  const { labels, dropped } = align(gt, ocr);
  let ok = 0, wrong = 0, wrongFlagged = 0, flagged = 0;
  labels.forEach((lab, idx) => {
    const isFlagged = words[keep[idx]].state === "unsure";
    if (isFlagged) flagged++;
    if (lab === "ok") ok++;
    else { wrong++; if (isFlagged) wrongFlagged++; }
  });
  return { gt: gt.length, ocr: ocr.length, ok, wrong, wrongFlagged, flagged, dropped };
}

// ---- structure ---------------------------------------------------------------
const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
const sim = (a, b) => 1 - lev(a, b) / Math.max(1, a.length, b.length);
const flat = (ws) => ws.map((w) => w.text).join(" ").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

export function scoreStructure(rawDoc, truth) {
  const gtH = truth.blocks.filter((b) => b.kind === "h1" || b.kind === "h2").map((b) => flat([{ text: b.text }]));
  const gtL = truth.blocks.filter((b) => b.kind === "li").map((b) => flat([{ text: b.text }]));
  const detH = rawDoc.elements.filter((e) => e.type === "heading").map((e) => flat(e.words));
  const detL = rawDoc.elements.filter((e) => e.type === "list").flatMap((e) => e.items.map((it) => flat(it)));
  const near = (x, arr) => arr.some((y) => sim(x, y) >= 0.8);
  return {
    gtHeadings: gtH.length, detHeadings: detH.length,
    headingsFound: gtH.filter((h) => near(h, detH)).length,
    headingsCorrect: detH.filter((h) => near(h, gtH)).length,
    gtItems: gtL.length, detItems: detL.length,
    itemsFound: gtL.filter((h) => near(h, detL)).length,
    itemsCorrect: detL.filter((h) => near(h, gtL)).length,
  };
}
