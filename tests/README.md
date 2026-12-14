# Tests

    npm i tesseract.js pngjs                         # in a folder of your choice, e.g. /tmp/vr-deps
    python3 tests/gen_worksheets.py /tmp/vr-data     # makes calib/ and eval/ (126 PNGs, ~550 MB; not committed)
    VR_DEPS=/tmp/vr-deps/ node tests/run-node.mjs /tmp/vr-data calib /tmp/calib.json both
    VR_DATA=/tmp/vr-data node tests/calibrate.mjs /tmp/calib.json clean     # chooses thresholds on calib only
    # held-out run in the real app (serve repo, symlink data as ./_data):
    python3 tests/run-browser.py http://localhost:8765 _data eval /tmp/eval-clean.json clean
    python3 tests/run-browser.py http://localhost:8765 _data eval /tmp/eval-raw.json raw
    VR_DATA=/tmp/vr-data node tests/report.mjs /tmp/eval-clean.json /tmp/eval-raw.json report
    node tests/make-evidence.mjs                      # writes evidence.html and report/TEST-REPORT.md
    python3 tests/make_samples.py samples             # rebuilds the demo pages (seed 303)
