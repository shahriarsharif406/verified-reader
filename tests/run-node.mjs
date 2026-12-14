// Runs the real pipeline over a folder of generated worksheets (Node + Tesseract.js WASM).
// Usage: node tests/run-node.mjs <dataDir> <set> <out.json> [clean|raw|both]
// Needs: npm i tesseract.js pngjs  (see tests/README.md)
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import { toGray } from "../js/image.js";
import { analyzeGray } from "../js/pipeline.js";

const require = createRequire(process.env.VR_DEPS || "/tmp/vr-deps/");
const { createWorker } = require("tesseract.js");
const { PNG } = require("pngjs");

const [dataDir, set, out, modeArg = "both"] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const worker = await createWorker("eng", 1, { langPath: path.join(root, "vendor/tesseract/lang"), gzip: true, cacheMethod: "none" });
const toPng = (g) => {
  const png = new PNG({ width: g.w, height: g.h });
  for (let i = 0, j = 0; i < g.data.length; i++, j += 4) { png.data[j] = png.data[j + 1] = png.data[j + 2] = g.data[i]; png.data[j + 3] = 255; }
  return PNG.sync.write(png);
};
const recognize = async (g) => (await worker.recognize(toPng(g), {}, { blocks: true })).data.blocks;

const files = fs.readdirSync(path.join(dataDir, set)).filter((f) => f.endsWith(".png")).sort();
const modes = modeArg === "both" ? ["raw", "clean"] : [modeArg];
const results = [];
for (const f of files) {
  const [id, cond] = f.replace(".png", "").split("_");
  const png = PNG.sync.read(fs.readFileSync(path.join(dataDir, set, f)));
  const gray = toGray(png.data, png.width, png.height);
  for (const mode of modes) {
    const t0 = Date.now();
    const doc = await analyzeGray(gray, recognize, { clean: mode === "clean" });
    const simple = (ws) => ws.map((w) => ({ text: w.text, conf: w.conf, startOfSentence: w.startOfSentence }));
    results.push({
      id, cond, mode, ms: Date.now() - t0, meta: doc.meta,
      words: simple(doc.words),
      elements: doc.elements.map((e) => e.type === "list" ? { type: "list", ordered: e.ordered, items: e.items.map(simple) } : { type: e.type, level: e.level, words: simple(e.words) }),
    });
  }
  process.stderr.write(".");
}
fs.writeFileSync(out, JSON.stringify(results));
await worker.terminate();
console.log("\nwrote", out, results.length, "documents");
