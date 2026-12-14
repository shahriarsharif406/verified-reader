// In-browser OCR (Tesseract.js, WebAssembly). Everything it needs is served from this site's own
// /vendor folder, so after the first visit it works with no internet and nothing is ever uploaded.

import { toRGBA } from "./image.js";

let scriptPromise = null;
let workerPromise = null;
let progressHandler = () => {};

const abs = (p) => new URL(p, document.baseURI).href;

function loadScript(src) {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Could not load the reading engine."));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function onOcrProgress(fn) {
  progressHandler = fn || (() => {});
}

export function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      await loadScript(abs("vendor/tesseract/tesseract.min.js"));
      return window.Tesseract.createWorker("eng", 1, {
        workerPath: abs("vendor/tesseract/worker.min.js"),
        corePath: abs("vendor/tesseract/core"),
        langPath: abs("vendor/tesseract/lang"),
        gzip: true,
        logger: (m) => progressHandler(m),
      });
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

export function grayToCanvas(g) {
  const c = document.createElement("canvas");
  c.width = g.w;
  c.height = g.h;
  c.getContext("2d").putImageData(new ImageData(toRGBA(g), g.w, g.h), 0, 0);
  return c;
}

/** Recognise a gray image and return Tesseract's block tree. */
export async function recognizeGray(g) {
  const worker = await getWorker();
  const { data } = await worker.recognize(grayToCanvas(g), {}, { blocks: true });
  return data.blocks || [];
}

/** Loads engine + language data (and the right WASM build for this device) so later use is offline. */
export async function warmUp() {
  const worker = await getWorker();
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 64, 64);
  await worker.recognize(c, {}, { blocks: true });
}
