# Test report

Held-out set: 20 made-up worksheets × 6 conditions = 120 images (never used to choose settings). Settings: {"conf":80,"numberBoost":15,"dictBelow":96,"useMixed":true,"useDictionary":true}.
Run in Chromium with the real app code (`tests/run-browser.py`), scored by `tests/report.mjs`.

| | With the app | Plain OCR (no cleaning) |
|---|---|---|
| Words right | 96.7% | 69.9% |
| Wrong words marked unsure | 67.5% | 53.4% |
| Wrong and not marked | 120 (1.0% of words) | 1461 (12.1%) |
| Share of words marked | 6.6% | 19.7% |
| Precision of marks | 31.1% | 73.5% |
| Words dropped | 272 (2.3%) | 1791 (14.8%) |
| Headings found / correct | 82.2% / 99.3% | 41.4% / 82.3% |
| List items found / correct | 93.9% / 98.8% | 42.6% / 83.6% |
| Seconds per page (2-core cloud box) | 2.1 | 1.9 |

By condition (with the app):

| Condition | Words right | Wrong marked | Wrong not marked |
|---|---|---|---|
| Clean scan | 96.7% | 63.6% | 20 |
| Blur (light) | 96.8% | 49.1% | 27 |
| Blur (heavy) | 95.8% | 85.3% | 15 |
| Tilted, on a table | 96.7% | 56.9% | 22 |
| Dim, uneven light | 96.7% | 67.3% | 17 |
| Tiny, compressed | 97.4% | 66.1% | 19 |

By layout: one column 98.4% right, 97.6% of wrong marked, 2 unmarked; two columns 95.0% right, 58.9% of wrong marked, 118 unmarked.

## Known failures
- Digits read with high confidence are the main source of unmarked errors.
- 2 of 10 two-column pages (eval13, eval15) had their columns mixed; Tesseract then returns interleaved lines. The app does not detect this.
- Calibration set recall was 94.8%; on held-out pages it is 67.5%.
- Made-up English worksheets only; no screen-reader session or disabled learners yet.
