// Turns a chosen file (photo or PDF) into one or more grayscale pages.
import { toGray } from "./image.js";

const MAX_PDF_PAGES = 15;

function canvasToGray(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return toGray(data, canvas.width, canvas.height);
}

async function imageFileToGray(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (e) {
    throw new Error("This picture could not be opened. JPG, PNG and WebP photos work; HEIC from some iPhones does not.");
  }
  const long = Math.max(bmp.width, bmp.height);
  const k = long > 4200 ? 4200 / long : 1; // very large photos are shrunk early to save memory
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  return canvasToGray(c);
}

async function pdfToGrays(file, onPage) {
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const total = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const pages = [];
  for (let i = 1; i <= total; i++) {
    onPage && onPage(i, total);
    const page = await pdf.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 2000 / Math.max(v1.width, v1.height));
    const viewport = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport }).promise;
    pages.push(canvasToGray(c));
  }
  return { pages, truncated: pdf.numPages > total, total: pdf.numPages };
}

/** @returns {Promise<{grays: Array, note?: string}>} */
export async function fileToGrays(file, onPage) {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (isPdf) {
    const { pages, truncated, total } = await pdfToGrays(file, onPage);
    return { grays: pages, note: truncated ? `Only the first ${MAX_PDF_PAGES} of ${total} pages were read.` : "" };
  }
  return { grays: [await imageFileToGray(file)] };
}
