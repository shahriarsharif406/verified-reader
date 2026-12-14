#!/usr/bin/env python3
"""Runs the real app (Chromium, window.VR.analyze) over the eval worksheets and writes docs in run-node.mjs format.
Usage: python3 tests/run-browser.py <baseUrl> <relative data dir under baseUrl> <set> <out.json> [clean|raw] [workers]
The data folder must be reachable under the same origin as the app (symlink it into the repo, do not commit it)."""
import asyncio, json, sys, os
from playwright.async_api import async_playwright
base, rel, sset, out = sys.argv[1:5]
mode = sys.argv[5] if len(sys.argv) > 5 else "clean"
workers = int(sys.argv[6]) if len(sys.argv) > 6 else 2
datadir = os.path.join(os.environ.get("VR_DATA", "/tmp/vr-data"), sset)
files = sorted(f for f in os.listdir(datadir) if f.endswith(".png"))
results = []
async def work(b, q):
    pg = await b.new_page()
    await pg.goto(base + "/index.html")
    await pg.wait_for_function("window.VR")
    while q:
        f = q.pop(0)
        i, cond = f[:-4].split("_")
        r = await pg.evaluate("([u,c])=>window.VR.analyze(u,{clean:c})", [f"{base}/{rel}/{sset}/{f}", mode == "clean"])
        r.update(id=i, cond=cond, mode=mode)
        results.append(r)
        print(len(results), len(files), f, r["ms"], flush=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        q = list(files)
        await asyncio.gather(*[work(b, q) for _ in range(workers)])
        await b.close()
asyncio.run(main())
json.dump(results, open(out, "w"))
