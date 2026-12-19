import { DEFAULT_PARAMS, loadDictionary, FLAG_REASON } from "./flagging.js";
import { analyzeGray } from "./pipeline.js";
import { recognizeGray, onOcrProgress, warmUp } from "./ocr.js";
import { fileToGrays } from "./input.js";
import { buildChunks, Reader } from "./speech.js";
import { renderDoc, refreshWord, exportHTML } from "./render.js";
import { plainText } from "./structure.js";

const $ = (id) => document.getElementById(id);
const state = { pages: [], cur: 0, dict: null, dictTried: false, busy: false, checking: null };
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- small helpers ----------
const say = (msg) => { $("status").textContent = msg; };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage may be blocked */ } },
};

function setProgress(pct, text) {
  $("progress-wrap").hidden = false;
  $("progress").value = pct;
  if (text !== undefined) $("progress-text").textContent = text;
}
function hideProgress() { $("progress-wrap").hidden = true; }

function lock(on) {
  state.busy = on;
  document.body.toggleAttribute("aria-busy", on);
  for (const id of ["in-photo", "in-file", "sample-pick", "btn-offline"]) $(id).disabled = on;
  $("lbl-photo").classList.toggle("disabled", on);
  $("lbl-file").classList.toggle("disabled", on);
}

async function ensureDict() {
  if (state.dict || state.dictTried) return;
  state.dictTried = true;
  try { state.dict = await loadDictionary(new URL("data/words.txt", document.baseURI).href); } catch { state.dict = null; }
}

// ---------- reading aloud ----------
let lastSpeaking = null;
let speakingWord = null;
function highlight(word) {
  speakingWord = word;
  drawPhoto();
  if (lastSpeaking) lastSpeaking.classList.remove("speaking");
  lastSpeaking = null;
  if (!word) return;
  const el = $("doc").querySelector(`[data-id="${word.id}"]`);
  if (!el) return;
  el.classList.add("speaking");
  lastSpeaking = el;
  el.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
}

const reader = new Reader({
  onWord: highlight,
  onState: (s) => {
    $("btn-play").textContent = s === "playing" ? "Pause" : s === "paused" ? "Continue" : "Listen";
  },
  onVoices: populateVoices,
  onError: () => say("Reading aloud stopped. Try another voice."),
});

function populateVoices(list) {
  const sel = $("sel-voice");
  const keep = sel.value;
  sel.textContent = "";
  list.forEach((v) => {
    const o = document.createElement("option");
    o.value = v.voiceURI;
    o.textContent = `${v.name} (${v.lang}) – ${v.localService ? "works offline" : "needs internet"}`;
    sel.appendChild(o);
  });
  if (keep && list.some((v) => v.voiceURI === keep)) sel.value = keep;
  reader.setVoice(sel.value);
  voiceNote(list);
}

function voiceNote(list = reader.voices()) {
  const note = $("voice-note");
  if (!reader.supported) note.textContent = "This browser cannot read aloud. You can still read, check and download the text.";
  else if (!list.length) note.textContent = "No English voice was found on this device. Reading aloud may not work.";
  else {
    const v = list.find((x) => x.voiceURI === $("sel-voice").value) || list[0];
    note.textContent = v.localService
      ? "This voice works without internet."
      : "This voice needs internet. Choose one marked “works offline” to listen without a connection.";
  }
}

function prepareReader() {
  const p = state.pages[state.cur];
  p.chunks = buildChunks(p.doc);
  reader.load(focusOn() ? partChunks(p.chunks) : p.chunks);
}

// ---------- showing a page ----------
function unsureCount(doc) { return doc.words.filter((w) => w.state === "unsure").length; }

function updateSummary() {
  const doc = state.pages[state.cur].doc;
  const n = unsureCount(doc);
  $("summary-text").textContent = !doc.words.length
    ? "No text was found. Try a closer, brighter, flatter photo."
    : n === 0
      ? `${doc.words.length} words. No doubtful words are left. It is still worth listening once.`
      : `${doc.words.length} words. ${n} to check: they are underlined in orange.`;
  $("btn-next").hidden = n === 0;
  $("summary").classList.toggle("clear", n === 0 && doc.words.length > 0);
}

function updatePagesNav() {
  const nav = $("pages-nav");
  nav.textContent = "";
  nav.hidden = state.pages.length < 2;
  state.pages.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = `Page ${i + 1}`;
    if (i === state.cur) b.setAttribute("aria-current", "page");
    b.addEventListener("click", () => showPage(i, true));
    nav.appendChild(b);
  });
}

function showPage(i, focusHeading = false) {
  reader.stop();
  state.cur = i;
  const p = state.pages[i];
  renderDoc($("doc"), p.doc, { headingBase: 3 });
  focusIdx = 0;
  applyFocus();
  prepareReader();
  preparePhoto();
  updateSummary();
  updatePagesNav();
  $("result").hidden = false;
  if (focusHeading) $("h-read").focus({ preventScroll: false });
}

// ---------- processing ----------
onOcrProgress((m) => {
  if (m.status === "recognizing text") setProgress(Math.round(m.progress * 100));
  else if (m.status && /loading|initializ/i.test(m.status)) setProgress(Math.round((m.progress || 0) * 100), "Getting the reading engine ready (first time only)…");
});

async function processFiles(files) {
  if (state.busy || !files.length) return;
  lock(true);
  const clean = $("opt-clean").checked;
  let note = "";
  try {
    await ensureDict();
    const pages = [];
    for (const file of files) {
      const name = file.name || "picture";
      setProgress(0, `Opening ${name}…`);
      const got = await fileToGrays(file, (i, t) => setProgress(0, `Opening page ${i} of ${t}…`));
      if (got.note) note = got.note;
      for (let k = 0; k < got.grays.length; k++) {
        const label = got.grays.length > 1 ? `${name}, page ${k + 1}` : name;
        const doc = await analyzeGray(got.grays[k], recognizeGray, {
          clean, params: DEFAULT_PARAMS, dict: state.dict,
          onStep: (msg) => setProgress(0, `${msg}${got.grays.length > 1 ? ` (page ${k + 1} of ${got.grays.length})` : ""}…`),
        });
        pages.push({ label, doc });
      }
    }
    state.pages = pages;
    showPage(0, true);
    const n = unsureCount(pages[0].doc);
    say(`Done. ${pages[0].doc.words.length} words read${n ? `, ${n} to check` : ", none doubtful"}.${note ? " " + note : ""}`);
  } catch (e) {
    say(`Sorry, this page could not be read. ${e.message || ""}`.trim());
  } finally {
    hideProgress();
    lock(false);
    for (const id of ["in-photo", "in-file"]) $(id).value = "";
    $("sample-pick").value = "";
  }
}

$("in-photo").addEventListener("change", (e) => processFiles(Array.from(e.target.files)));
$("in-file").addEventListener("change", (e) => processFiles(Array.from(e.target.files)));
$("sample-pick").addEventListener("change", async (e) => {
  const url = e.target.value;
  if (!url) return;
  try {
    const res = await fetch(new URL(url, document.baseURI).href);
    if (!res.ok) throw new Error("not available");
    const blob = await res.blob();
    await processFiles([new File([blob], url.split("/").pop(), { type: blob.type || (url.endsWith(".pdf") ? "application/pdf" : "image/jpeg") })]);
  } catch {
    say("That sample could not be loaded. If you are offline, save the app for offline use first.");
    $("sample-pick").value = "";
  }
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.files.length) processFiles(Array.from(e.dataTransfer.files));
});

// ---------- checking doubtful words ----------
const dlg = $("dlg");

function drawCrop(word, doc) {
  const canvas = $("dlg-crop");
  const g = doc.prepGray;
  if (!g || !word.bbox) { canvas.hidden = true; return; }
  const b = word.bbox;
  const h = Math.max(8, b.y1 - b.y0), padY = Math.round(h * 0.6), padX = Math.round(h * 1.2);
  const x0 = Math.max(0, b.x0 - padX), y0 = Math.max(0, b.y0 - padY);
  const x1 = Math.min(g.w, b.x1 + padX), y1 = Math.min(g.h, b.y1 + padY);
  const w = x1 - x0, hh = y1 - y0;
  const tmp = document.createElement("canvas");
  tmp.width = w; tmp.height = hh;
  const img = new ImageData(w, hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const v = g.data[(y0 + y) * g.w + x0 + x], j = (y * w + x) * 4;
    img.data[j] = img.data[j + 1] = img.data[j + 2] = v; img.data[j + 3] = 255;
  }
  tmp.getContext("2d").putImageData(img, 0, 0);
  const scale = Math.min(3, 520 / w, 120 / hh);
  canvas.width = Math.round(w * scale); canvas.height = Math.round(hh * scale);
  canvas.hidden = false;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
}

function openCheck(word, trigger) {
  const doc = state.pages[state.cur].doc;
  state.checking = { word, trigger };
  $("dlg-why").textContent = `The reader marked this because ${word.flags.map((f) => FLAG_REASON[f]).join(", and ")}.`;
  drawCrop(word, doc);
  const input = $("dlg-input");
  input.value = word.text;
  const wrap = $("dlg-choices");
  wrap.textContent = "";
  const seen = new Set([word.text]);
  (word.choices || []).forEach((c) => {
    if (!c.text || seen.has(c.text) || seen.size > 4) return;
    seen.add(c.text);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = c.text;
    b.setAttribute("aria-label", `Use ${c.text} instead`);
    b.addEventListener("click", () => { input.value = c.text; input.focus(); });
    wrap.appendChild(b);
  });
  wrap.hidden = !wrap.children.length;
  dlg.showModal();
  input.select();
}

dlg.addEventListener("close", () => {
  const c = state.checking;
  state.checking = null;
  if (!c) return;
  const { word, trigger } = c;
  const root = $("doc");
  let announced = "";
  if (dlg.returnValue === "save" || dlg.returnValue === "ok") {
    if (dlg.returnValue === "save") {
      const v = $("dlg-input").value.trim();
      if (v) word.text = v;
      word.state = "fixed";
    } else word.state = "confirmed";
    word.flags = [];
    refreshWord(root, word);
    updateSummary();
    drawPhoto();
    announced = `Saved. ${unsureCount(state.pages[state.cur].doc)} left to check.`;
    say(announced);
    const node = root.querySelector(`[data-id="${word.id}"]`);
    if (node) { node.tabIndex = -1; node.focus(); }
  } else if (trigger && document.contains(trigger)) trigger.focus();
  dlg.returnValue = "";
});

$("doc").addEventListener("click", (e) => {
  const b = e.target.closest("button.unsure");
  if (!b) return;
  const word = state.pages[state.cur].doc.words.find((w) => String(w.id) === b.dataset.id);
  if (word) openCheck(word, b);
});

$("btn-next").addEventListener("click", () => {
  const all = Array.from($("doc").querySelectorAll("button.unsure"));
  if (!all.length) return;
  const active = document.activeElement;
  let next = all[0];
  if (active && all.includes(active)) next = all[(all.indexOf(active) + 1) % all.length];
  else if (active && $("doc").contains(active)) next = all.find((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) || all[0];
  next.focus();
  next.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
});

// ---------- listen controls ----------
$("btn-play").addEventListener("click", () => {
  if (!reader.supported) return voiceNote();
  if (reader.state === "playing") reader.pause();
  else reader.play();
});
$("btn-stop").addEventListener("click", () => reader.stop());
$("btn-back").addEventListener("click", () => reader.jump(-1));
$("btn-fwd").addEventListener("click", () => reader.jump(1));
$("sel-rate").addEventListener("change", (e) => { reader.setRate(parseFloat(e.target.value)); if (reader.state === "playing") reader.play(); });
$("sel-voice").addEventListener("change", (e) => { reader.setVoice(e.target.value); voiceNote(); if (reader.state === "playing") reader.play(); });
$("opt-unsure").addEventListener("change", (e) => reader.setSayUnsure(e.target.checked));
// doubtful words are spoken with "unsure" only while they are still unchecked (state is read at speak time)


// ---------- reading comfort: colours, letters, ruler ----------
const TINTS = {
  cream: ["#fffdf4", "#1e1a2b"], peach: ["#ffe8dc", "#2a1710"], mint: ["#dcf7e8", "#10281d"],
  sky: ["#dbeeff", "#0f2238"], "yellow-black": ["#ffe94d", "#000000"], "white-black": ["#000000", "#ffffff"],
};
const FONTS = {
  atkinson: '"Atkinson Hyperlegible", Verdana, sans-serif', verdana: "Verdana, Geneva, sans-serif", system: "system-ui, sans-serif",
};
function applyComfort() {
  const t = TINTS[$("sel-tint").value] || TINTS.cream;
  const root = document.documentElement.style;
  root.setProperty("--doc-bg", t[0]);
  root.setProperty("--doc-ink", t[1]);
  root.setProperty("--doc-font", FONTS[$("sel-font").value] || FONTS.atkinson);
  $("doc").classList.toggle("dark", $("sel-tint").value === "white-black");
  store.set("vr-tint", $("sel-tint").value);
  store.set("vr-font", $("sel-font").value);
  drawPhoto();
}
$("sel-tint").value = TINTS[store.get("vr-tint", "cream")] ? store.get("vr-tint", "cream") : "cream";
$("sel-font").value = FONTS[store.get("vr-font", "atkinson")] ? store.get("vr-font", "atkinson") : "atkinson";
$("sel-tint").addEventListener("change", applyComfort);
$("sel-font").addEventListener("change", applyComfort);

const ruler = document.createElement("div");
ruler.id = "ruler";
ruler.setAttribute("aria-hidden", "true");
ruler.hidden = true;
document.body.appendChild(ruler);
function moveRuler(y) { ruler.style.top = Math.round(y - 28) + "px"; }
$("opt-ruler").addEventListener("change", (e) => { ruler.hidden = !e.target.checked; if (e.target.checked) moveRuler(innerHeight / 2); });
$("doc").addEventListener("pointermove", (e) => { if (!ruler.hidden) moveRuler(e.clientY); });
$("doc").addEventListener("focusin", (e) => { if (!ruler.hidden) moveRuler(e.target.getBoundingClientRect().top + e.target.getBoundingClientRect().height / 2); });

// ---------- focus mode: one part at a time ----------
let focusIdx = 0;
const focusOn = () => $("opt-focus").checked;
function units() {
  const out = [];
  for (const el of $("doc").children) {
    if (el.tagName === "UL" || el.tagName === "OL") out.push(...Array.from(el.children));
    else out.push(el);
  }
  return out;
}
function unitIds(u) { return new Set(Array.from(u.querySelectorAll("[data-id]")).map((n) => n.dataset.id)); }
function partChunks(chunks) {
  const u = units()[focusIdx];
  if (!u) return chunks;
  const ids = unitIds(u);
  return chunks.filter((c) => c.words.every((w) => ids.has(String(w.id))));
}
function applyFocus() {
  const on = focusOn();
  $("focus-bar").hidden = !on || !state.pages.length;
  $("doc").classList.toggle("focus", on);
  const us = units();
  for (const el of $("doc").children) {
    el.classList.remove("focus-hide");
    if (el.tagName === "OL") el.removeAttribute("start");
  }
  us.forEach((u) => u.classList.remove("focus-hide"));
  if (!on || !us.length) return;
  focusIdx = Math.max(0, Math.min(us.length - 1, focusIdx));
  us.forEach((u, i) => {
    const hide = i !== focusIdx;
    u.classList.toggle("focus-hide", hide);
    if (u.tagName === "LI" && !hide && u.parentElement.tagName === "OL") u.parentElement.start = Array.from(u.parentElement.children).indexOf(u) + 1;
  });
  // hide a list wrapper that has no visible item
  for (const l of $("doc").querySelectorAll("ul, ol")) l.classList.toggle("focus-hide", Array.from(l.children).every((c) => c.classList.contains("focus-hide")));
  $("focus-count").textContent = `Part ${focusIdx + 1} of ${us.length}`;
  $("focus-prev").disabled = focusIdx === 0;
  $("focus-next").disabled = focusIdx === us.length - 1;
}
function focusGo(d) {
  reader.stop();
  focusIdx += d;
  applyFocus();
  prepareReader();
  const b = d > 0 ? $("focus-next") : $("focus-prev");
  (b.disabled ? $("focus-listen") : b).focus();
  say(`Part ${focusIdx + 1} of ${units().length}.`);
}
$("opt-focus").addEventListener("change", () => { reader.stop(); applyFocus(); if (state.pages.length) prepareReader(); say(focusOn() ? "Focus mode on. One part is shown at a time." : "Focus mode off. The whole page is shown."); });
$("focus-prev").addEventListener("click", () => focusGo(-1));
$("focus-next").addEventListener("click", () => focusGo(1));
$("focus-listen").addEventListener("click", () => { if (reader.supported) reader.play(); });

// ---------- the page picture with boxes ----------
const photo = { img: null, scale: 1 };
function preparePhoto() {
  const g = state.pages[state.cur]?.doc.prepGray;
  if (!g) { photo.img = null; return; }
  const c = document.createElement("canvas");
  c.width = g.w; c.height = g.h;
  const id = new ImageData(g.w, g.h);
  for (let i = 0, j = 0; i < g.data.length; i++, j += 4) { id.data[j] = id.data[j + 1] = id.data[j + 2] = g.data[i]; id.data[j + 3] = 255; }
  c.getContext("2d").putImageData(id, 0, 0);
  photo.img = c;
  drawPhoto();
}
function drawPhoto() {
  const cv = $("photo-canvas");
  const doc = state.pages[state.cur]?.doc;
  if (!photo.img || !doc) { cv.width = cv.height = 1; return; }
  const W = Math.min(900, photo.img.width);
  const k = W / photo.img.width;
  cv.width = W; cv.height = Math.round(photo.img.height * k);
  photo.scale = k;
  const ctx = cv.getContext("2d");
  ctx.drawImage(photo.img, 0, 0, cv.width, cv.height);
  const box = (w, color, lw, fill) => {
    if (!w.bbox) return;
    const b = w.bbox, pad = 3;
    ctx.lineWidth = lw; ctx.strokeStyle = color;
    if (fill) { ctx.fillStyle = fill; ctx.fillRect(b.x0 * k - pad, b.y0 * k - pad, (b.x1 - b.x0) * k + 2 * pad, (b.y1 - b.y0) * k + 2 * pad); }
    ctx.strokeRect(b.x0 * k - pad, b.y0 * k - pad, (b.x1 - b.x0) * k + 2 * pad, (b.y1 - b.y0) * k + 2 * pad);
  };
  for (const w of doc.words) {
    if (w.state === "unsure") box(w, "#ff5e3a", 3, "rgba(255,94,58,.18)");
    else if (w.state === "fixed" || w.state === "confirmed") box(w, "#14a37f", 2);
  }
  if (speakingWord) box(speakingWord, "#1e1a2b", 4, "rgba(255,225,77,.6)");
}
$("photo-canvas").addEventListener("click", (e) => {
  const doc = state.pages[state.cur]?.doc;
  if (!doc) return;
  const r = e.target.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * e.target.width / photo.scale, y = ((e.clientY - r.top) / r.height) * e.target.height / photo.scale;
  const hit = doc.words.find((w) => w.state === "unsure" && w.bbox && x >= w.bbox.x0 - 6 && x <= w.bbox.x1 + 6 && y >= w.bbox.y0 - 6 && y <= w.bbox.y1 + 6);
  if (hit) openCheck(hit, document.querySelector(`[data-id="${hit.id}"]`));
});
$("photo-canvas").style.cursor = "pointer";

// ---------- one-click sample cards ----------
document.querySelectorAll(".sample-card").forEach((b) => b.addEventListener("click", () => {
  if (state.busy) return;
  const sel = $("sample-pick");
  sel.value = b.dataset.sample;
  sel.dispatchEvent(new Event("change"));
}));

// ---------- reading comfort ----------
const sizes = [1.1, 1.25, 1.4, 1.6, 1.85, 2.1];
let sizeIdx = Math.min(sizes.length - 1, Math.max(0, parseInt(store.get("vr-size", "1"), 10) || 1));
function applySize() {
  document.documentElement.style.setProperty("--read-size", sizes[sizeIdx] + "rem");
  $("size-down").disabled = sizeIdx === 0;
  $("size-up").disabled = sizeIdx === sizes.length - 1;
  store.set("vr-size", String(sizeIdx));
}
$("size-down").addEventListener("click", () => { sizeIdx = Math.max(0, sizeIdx - 1); applySize(); });
$("size-up").addEventListener("click", () => { sizeIdx = Math.min(sizes.length - 1, sizeIdx + 1); applySize(); });
$("opt-space").checked = store.get("vr-space", "0") === "1";
$("doc").classList.toggle("roomy", $("opt-space").checked);
$("opt-space").addEventListener("change", (e) => { $("doc").classList.toggle("roomy", e.target.checked); store.set("vr-space", e.target.checked ? "1" : "0"); });
applySize();

// ---------- export ----------
$("btn-copy").addEventListener("click", async () => {
  const text = plainText(state.pages[state.cur].doc);
  try { await navigator.clipboard.writeText(text); say("Text copied."); } catch { say("Copying is not allowed here. Select the text and copy it yourself."); }
});
$("btn-download").addEventListener("click", () => {
  const html = exportHTML(state.pages[state.cur].doc);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = `verified-reader-page-${state.cur + 1}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say("Download started.");
});

// ---------- offline ----------
const OFFLINE_KEYS = ["vendor/tesseract/lang/eng.traineddata.gz", "data/words.txt"];
async function offlineReady() {
  if (!("caches" in window)) return false;
  const hits = await Promise.all(OFFLINE_KEYS.map((k) => caches.match(new URL(k, document.baseURI).href)));
  return hits.every(Boolean);
}
async function refreshOfflineState() {
  const pill = $("offline-state");
  if (!("serviceWorker" in navigator) || !("caches" in window)) { pill.textContent = "Offline saving is not available in this browser."; $("btn-offline").disabled = true; return; }
  pill.textContent = (await offlineReady()) ? "Ready for offline use ✓" : "Not saved yet";
  pill.classList.toggle("ok", pill.textContent.includes("✓"));
}
$("btn-offline").addEventListener("click", async () => {
  if (state.busy) return;
  lock(true);
  try {
    setProgress(10, "Saving the reading engine…");
    await warmUp();
    setProgress(60, "Saving the word list…");
    await ensureDict();
    setProgress(80, "Saving PDF support and samples…");
    const extra = ["vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "samples/sample-phone-photo.jpg", "samples/sample-blurry.jpg", "samples/sample-two-columns.jpg", "samples/sample-scanned.pdf"];
    await Promise.all(extra.map((u) => fetch(new URL(u, document.baseURI).href).then((r) => r.arrayBuffer()).catch(() => null)));
    say("Saved. You can now use Verified Reader with no internet.");
  } catch {
    say("Could not save everything. Check your connection and try again.");
  } finally {
    hideProgress();
    lock(false);
    refreshOfflineState();
  }
});
window.addEventListener("offline", () => say("You are offline. Everything that is saved still works."));
window.addEventListener("online", () => say("You are back online."));

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("sw.js").then(() => refreshOfflineState()).catch(() => refreshOfflineState());
} else refreshOfflineState();

applyComfort();
populateVoices(reader.voices());
if (!reader.supported) { $("btn-play").disabled = $("btn-stop").disabled = $("btn-back").disabled = $("btn-fwd").disabled = true; voiceNote(); }

// ---------- hook for the automated self-test (not used by people) ----------
window.VR = {
  params: DEFAULT_PARAMS,
  async analyze(url, { clean = true } = {}) {
    const res = await fetch(url);
    const blob = await res.blob();
    const file = new File([blob], url.split("/").pop(), { type: blob.type });
    const { grays } = await fileToGrays(file);
    const t0 = performance.now();
    const doc = await analyzeGray(grays[0], recognizeGray, { clean, params: DEFAULT_PARAMS, dict: null });
    const simple = (ws) => ws.map((w) => ({ text: w.text, conf: w.conf, startOfSentence: w.startOfSentence }));
    return {
      ms: Math.round(performance.now() - t0), meta: doc.meta, words: simple(doc.words),
      elements: doc.elements.map((e) => e.type === "list" ? { type: "list", ordered: e.ordered, items: e.items.map(simple) } : { type: e.type, level: e.level, words: simple(e.words) }),
    };
  },
};
