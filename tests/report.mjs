// Scores the held-out evaluation run. No tuning happens here: thresholds are the calibrated DEFAULT_PARAMS.
// Usage: VR_DATA=/tmp/vr-data node tests/report.mjs <clean-docs.json> <raw-docs.json> <outdir>
import fs from "fs";
import { scoreDoc, scoreStructure } from "./metrics.mjs";
import { DEFAULT_PARAMS } from "../js/flagging.js";
const [cleanPath, rawPath, outDir] = process.argv.slice(2);
const root = new URL("..", import.meta.url).pathname;
const dict = new Set(fs.readFileSync(root + "data/words.txt", "utf8").split("\n"));
const docs = [...JSON.parse(fs.readFileSync(cleanPath)), ...JSON.parse(fs.readFileSync(rawPath))];
const truths = {};
for (const d of docs) truths[d.id] ??= JSON.parse(fs.readFileSync(`${process.env.VR_DATA}/eval/${d.id}.json`));
const z = () => ({ n: 0, gt: 0, ocr: 0, ok: 0, wrong: 0, wrongFlagged: 0, flagged: 0, dropped: 0, ms: 0, gtH: 0, hF: 0, detH: 0, hC: 0, gtI: 0, iF: 0, detI: 0, iC: 0 });
function add(t, d) {
  const s = scoreDoc(d, truths[d.id], DEFAULT_PARAMS, dict), st = scoreStructure(d, truths[d.id]);
  t.n++; t.ms += d.ms;
  for (const k of ["gt", "ocr", "ok", "wrong", "wrongFlagged", "flagged", "dropped"]) t[k] += s[k];
  t.gtH += st.gtHeadings; t.hF += st.headingsFound; t.detH += st.detHeadings; t.hC += st.headingsCorrect;
  t.gtI += st.gtItems; t.iF += st.itemsFound; t.detI += st.detItems; t.iC += st.itemsCorrect;
}
const fin = (t) => ({
  images: t.n, words: t.gt, accuracy: t.ok / t.gt, wrongWords: t.wrong, flaggedOfWrong: t.wrongFlagged / Math.max(1, t.wrong),
  silentWrong: t.wrong - t.wrongFlagged, silentWrongRate: (t.wrong - t.wrongFlagged) / t.gt,
  flagBurden: t.flagged / t.ocr, precision: t.wrongFlagged / Math.max(1, t.flagged), droppedWords: t.dropped, droppedRate: t.dropped / t.gt,
  headingRecall: t.hF / Math.max(1, t.gtH), headingPrecision: t.hC / Math.max(1, t.detH), listRecall: t.iF / Math.max(1, t.gtI), listPrecision: t.iC / Math.max(1, t.detI),
  avgSeconds: t.ms / t.n / 1000,
});
const conds = ["clean", "blur", "blur2", "skew", "dim", "lowres"];
const R = { params: DEFAULT_PARAMS, modes: {} };
for (const mode of ["raw", "clean"]) {
  const m = docs.filter((d) => d.mode === mode), all = z(), by = {}, lay = { "one column": z(), "two columns": z() };
  for (const d of m) { add(all, d); add(by[d.cond] ??= z(), d); add(lay[truths[d.id].two_column ? "two columns" : "one column"], d); }
  R.modes[mode] = { overall: fin(all), byCondition: Object.fromEntries(conds.map((c) => [c, fin(by[c])])), byLayout: Object.fromEntries(Object.entries(lay).map(([k, v]) => [k, fin(v)])) };
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outDir + "/results.json", JSON.stringify(R, null, 1));
const p = (x) => (100 * x).toFixed(1) + "%";
for (const mode of ["raw", "clean"]) {
  const o = R.modes[mode].overall;
  console.log(mode, "acc", p(o.accuracy), "wrong", o.wrongWords, "flagged of wrong", p(o.flaggedOfWrong), "silent", o.silentWrong, p(o.silentWrongRate), "burden", p(o.flagBurden), "prec", p(o.precision), "dropped", o.droppedWords, "head", p(o.headingRecall), p(o.headingPrecision), "list", p(o.listRecall), p(o.listPrecision), "s", o.avgSeconds.toFixed(1));
  for (const [c, v] of Object.entries(R.modes[mode].byCondition)) console.log("  ", c, p(v.accuracy), "flagged", p(v.flaggedOfWrong), "silent", v.silentWrong);
  for (const [c, v] of Object.entries(R.modes[mode].byLayout)) console.log("  ", c, p(v.accuracy), "flagged", p(v.flaggedOfWrong), "silent", v.silentWrong);
}
