// The whole "page image -> checked document" pipeline, independent of where OCR runs.
// The app passes a recognizer that talks to the in-browser Tesseract worker;
// the self-test passes one that talks to the same engine from Node.

import { prepare, crop, makeInkDensity } from "./image.js";
import { buildDocument } from "./structure.js";
import { flagWords, DEFAULT_PARAMS } from "./flagging.js";

function shift(blocks, dx, dy) {
  const mv = (b) => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });
  return (blocks || []).map((bl) => ({
    ...bl,
    bbox: mv(bl.bbox),
    paragraphs: (bl.paragraphs || []).map((p) => ({
      ...p,
      bbox: mv(p.bbox),
      lines: (p.lines || []).map((l) => ({
        ...l,
        bbox: mv(l.bbox),
        words: (l.words || []).map((w) => ({ ...w, bbox: mv(w.bbox), symbols: undefined })),
      })),
    })),
  }));
}

/**
 * @param {{w:number,h:number,data:Uint8ClampedArray}} gray  the page as grayscale
 * @param {(g:object)=>Promise<Array>} recognize  returns Tesseract `blocks` for a gray image
 * @param {object} o  { clean, params, dict, onStep }
 */
export async function analyzeGray(gray, recognize, o = {}) {
  const { clean = true, params = DEFAULT_PARAMS, dict = null, onStep = () => {} } = o;
  onStep("Cleaning the photo");
  const prep = prepare(gray, { clean });
  const sets = [];
  if (prep.regions.length) {
    let k = 0;
    for (const r of prep.regions) {
      onStep(`Reading part ${++k} of ${prep.regions.length}`);
      const pad = 16;
      const piece = crop(prep.gray, r.x, r.y, r.w, r.h, pad);
      sets.push(shift(await recognize(piece), r.x - pad, r.y - pad));
    }
  } else {
    onStep("Reading the page");
    sets.push(await recognize(prep.gray));
  }
  onStep("Checking the words");
  const doc = buildDocument(sets, { inkDensity: makeInkDensity(prep.gray) });
  flagWords(doc.words, params, dict);
  doc.meta = { angle: prep.angle, regions: prep.regions.length, size: [prep.gray.w, prep.gray.h], clean };
  // the cleaned page image, kept so the app can show the original look of a doubtful word (not serialised)
  Object.defineProperty(doc, "prepGray", { value: prep.gray, enumerable: false });
  return doc;
}
