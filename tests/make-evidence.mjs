// Turns report/results.json into evidence.html and report/TEST-REPORT.md. Usage: node tests/make-evidence.mjs
import fs from "fs";
const R = JSON.parse(fs.readFileSync("report/results.json"));
const p = (x) => (100 * x).toFixed(1) + "%";
const C = R.modes.clean, W = R.modes.raw;
const rows = (m) => Object.entries(m.byCondition).map(([k, v]) => [{ clean: "Clean scan", blur: "Blur (light)", blur2: "Blur (heavy)", skew: "Tilted, on a table", dim: "Dim, uneven light", lowres: "Tiny, compressed" }[k], p(v.accuracy), p(v.flaggedOfWrong), v.silentWrong]);
const lay = (m) => Object.entries(m.byLayout).map(([k, v]) => [k, p(v.accuracy), p(v.flaggedOfWrong), v.silentWrong]);
const th = ["", "Words right", "Wrong words that were marked", "Wrong and NOT marked"];
const table = (cap, data) => `<div class="tbl-wrap"><table class="data"><caption>${cap}</caption><thead><tr>${th.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${data.map((r) => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const o = C.overall, r = W.overall;
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test evidence – Verified Reader</title><link rel="stylesheet" href="css/style.css"></head>
<body><a class="skip" href="#main">Skip to the results</a>
<main id="main" tabindex="-1">
<section class="panel"><h1 style="margin-top:0">What the tests show</h1>
<p>120 made-up worksheet pictures (20 pages × 6 conditions, ${o.words / 6 | 0} words per condition-set) were never used to choose any setting. Every number is what the app produced in a real browser. The raw files are in the repository.</p>
<div class="big">
<div class="stat"><b>${p(o.accuracy)}</b>words read correctly with the app (plain OCR on the same pictures: ${p(r.accuracy)})</div>
<div class="stat"><b>${p(o.flaggedOfWrong)}</b>of the wrong words were marked “unsure” for the learner</div>
<div class="stat warn"><b>${o.silentWrong}</b>wrong words were NOT marked (${p(o.silentWrongRate)} of all words)</div>
<div class="stat"><b>${p(o.flagBurden)}</b>of words are marked, so the checking job stays small</div>
</div>
${table("With the app (cleaning on)", rows(C))}
<p></p>
${table("By page layout (cleaning on)", lay(C))}
</section>
<section class="panel soft"><h2>What it gets wrong</h2>
<ul>
<li><strong>Wrong words it does not mark.</strong> ${o.silentWrong} wrong words in ${o.words * 1} scored words slipped through unmarked. Most are digits read with high confidence (a 3 read as 8). <em>Numbers in a worksheet always need a human check.</em></li>
<li><strong>Two-column pages can fail.</strong> On 2 of 10 two-column test pages the columns were mixed together, so lines from the two columns interleave and about 15–20 words per page were lost or garbled. Marked words do not catch this. Reading order is the weakest part. Two-column accuracy is ${p(C.byLayout["two columns"].accuracy)}, one-column ${p(C.byLayout["one column"].accuracy)}.</li>
<li><strong>Precision is low (${p(o.precision)}).</strong> About two of three marked words were actually fine. That is the price of catching more mistakes.</li>
<li><strong>Calibration did not fully carry over.</strong> On the 36 pages used to choose the settings, 94.8% of wrong words were marked. On the new pages it is ${p(o.flaggedOfWrong)}. We report the lower number.</li>
<li><strong>Without the cleaning step</strong> the same engine gets ${p(r.accuracy)} of words right (dim light: ${p(W.byCondition.dim.accuracy)}), because it cannot cope with tilt, shadows or two columns.</li>
<li>Made-up English worksheets only. No handwriting, no equations, no other languages, no real students yet.</li>
</ul></section>
<section class="panel"><h2>Accessibility checks we ran</h2>
<ul>
<li>axe-core 4.14 on the start page, the results page and the open “check this word” dialog: no violations after fixes (the first run found 3, all fixed).</li>
<li>Keyboard only: choose a sample, jump to the next doubtful word, open the dialog, type a fix, save. Focus lands back on the corrected word and the status line announces how many are left.</li>
<li>Re-run after adding colour schemes, focus mode and the picture view: axe-core found no violations on the start page, results page, focus mode, and the black-on-yellow and white-on-black schemes.</li>
<li>Works offline after one “Save for offline use”: a two-column sample was read with the network switched off.</li>
<li>Not done: a session with a real screen reader (NVDA, VoiceOver, TalkBack) and with disabled learners. We do not claim it.</li>
</ul>
<p><a href="index.html">Back to the app</a></p></section>
</main></body></html>`;
fs.writeFileSync("evidence.html", html);
const md = `# Test report

Held-out set: 20 made-up worksheets × 6 conditions = 120 images (never used to choose settings). Settings: ${JSON.stringify(R.params)}.
Run in Chromium with the real app code (\`tests/run-browser.py\`), scored by \`tests/report.mjs\`.

| | With the app | Plain OCR (no cleaning) |
|---|---|---|
| Words right | ${p(o.accuracy)} | ${p(r.accuracy)} |
| Wrong words marked unsure | ${p(o.flaggedOfWrong)} | ${p(r.flaggedOfWrong)} |
| Wrong and not marked | ${o.silentWrong} (${p(o.silentWrongRate)} of words) | ${r.silentWrong} (${p(r.silentWrongRate)}) |
| Share of words marked | ${p(o.flagBurden)} | ${p(r.flagBurden)} |
| Precision of marks | ${p(o.precision)} | ${p(r.precision)} |
| Words dropped | ${o.droppedWords} (${p(o.droppedRate)}) | ${r.droppedWords} (${p(r.droppedRate)}) |
| Headings found / correct | ${p(o.headingRecall)} / ${p(o.headingPrecision)} | ${p(r.headingRecall)} / ${p(r.headingPrecision)} |
| List items found / correct | ${p(o.listRecall)} / ${p(o.listPrecision)} | ${p(r.listRecall)} / ${p(r.listPrecision)} |
| Seconds per page (2-core cloud box) | ${o.avgSeconds.toFixed(1)} | ${r.avgSeconds.toFixed(1)} |

By condition (with the app):

${["| Condition | Words right | Wrong marked | Wrong not marked |", "|---|---|---|---|", ...rows(C).map((x) => `| ${x.join(" | ")} |`)].join("\n")}

By layout: ${lay(C).map((x) => `${x[0]} ${x[1]} right, ${x[2]} of wrong marked, ${x[3]} unmarked`).join("; ")}.

## Known failures
- Digits read with high confidence are the main source of unmarked errors.
- 2 of 10 two-column pages (eval13, eval15) had their columns mixed; Tesseract then returns interleaved lines. The app does not detect this.
- Calibration set recall was 94.8%; on held-out pages it is ${p(o.flaggedOfWrong)}.
- Made-up English worksheets only; no screen-reader session or disabled learners yet.
`;
fs.writeFileSync("report/TEST-REPORT.md", md);
