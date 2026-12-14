// Chooses the flag thresholds on the CALIBRATION set only.
// Rule fixed before looking at the evaluation set: maximise the share of wrong words that get flagged,
// as long as no more than 12% of all words are flagged (so people are not buried in warnings).
// Usage: node tests/calibrate.mjs <calib-docs.json> [mode]
import fs from "fs";
import { scoreDoc } from "./metrics.mjs";
import { DEFAULT_PARAMS } from "../js/flagging.js";

const [docsPath, mode = "clean"] = process.argv.slice(2);
const root = new URL("..", import.meta.url).pathname;
const docs = JSON.parse(fs.readFileSync(docsPath, "utf8")).filter((d) => d.mode === mode);
const dict = new Set(fs.readFileSync(root + "data/words.txt", "utf8").split("\n"));
const truthDir = process.env.VR_DATA + "/calib/";
const truths = Object.fromEntries(docs.map((d) => [d.id, JSON.parse(fs.readFileSync(truthDir + d.id + ".json", "utf8"))]));

function run(params) {
  const t = { gt: 0, ocr: 0, ok: 0, wrong: 0, wrongFlagged: 0, flagged: 0, dropped: 0 };
  for (const d of docs) { const s = scoreDoc(d, truths[d.id], params, dict); for (const k in t) t[k] += s[k]; }
  return { ...t, recall: t.wrongFlagged / Math.max(1, t.wrong), burden: t.flagged / t.ocr, precision: t.wrongFlagged / Math.max(1, t.flagged) };
}

const none = run({ conf: -1, numberBoost: 0, dictBelow: -1, useMixed: false, useDictionary: false });
console.log(`mode=${mode} docs=${docs.length}  words ok ${(100 * none.ok / none.gt).toFixed(1)}%  wrong OCR words ${none.wrong}  dropped ${none.dropped}`);

const rows = [];
for (const conf of [55, 60, 65, 70, 75, 80, 85, 90, 95])
  for (const numberBoost of [0, 5, 10, 15])
    for (const dictBelow of [90, 94, 96, 98, 101])
      for (const useMixed of [true, false])
        for (const useDictionary of [true, false]) {
          if (!useDictionary && dictBelow !== 96) continue;
          const p = { conf, numberBoost, dictBelow, useMixed, useDictionary };
          rows.push({ p, ...run(p) });
        }
const ok = rows.filter((r) => r.burden <= 0.12).sort((a, b) => b.recall - a.recall || a.burden - b.burden);
console.log("best 8 within the 12% burden limit:");
for (const r of ok.slice(0, 8)) console.log(JSON.stringify(r.p), `recall ${(100 * r.recall).toFixed(1)}%  burden ${(100 * r.burden).toFixed(1)}%  precision ${(100 * r.precision).toFixed(1)}%`);
const d = run(DEFAULT_PARAMS);
console.log("current defaults", JSON.stringify(DEFAULT_PARAMS), `recall ${(100 * d.recall).toFixed(1)}%  burden ${(100 * d.burden).toFixed(1)}%  precision ${(100 * d.precision).toFixed(1)}%`);
const noDict = ok.filter((r) => !r.p.useDictionary)[0];
const noMixed = ok.filter((r) => !r.p.useMixed)[0];
console.log("best without dictionary:", noDict && JSON.stringify(noDict.p), noDict && (100 * noDict.recall).toFixed(1) + "%");
console.log("best without mixed rule:", noMixed && JSON.stringify(noMixed.p), noMixed && (100 * noMixed.recall).toFixed(1) + "%");
