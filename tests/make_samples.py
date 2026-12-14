#!/usr/bin/env python3
"""Builds the four demo pages in samples/ (made-up worksheets, no real data). Seed 303."""
import os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import cv2
import gen_worksheets as G

out = sys.argv[1] if len(sys.argv) > 1 else "samples"
os.makedirs(out, exist_ok=True)
rng = random.Random(303)

def page(p, font, two):
    img, _ = G.render("sample", p, rng, font, two)
    return G.to_cv(img)

def save(name, bgr, q=78, long_side=1900):
    h, w = bgr.shape[:2]
    k = long_side / max(h, w)
    if k < 1:
        bgr = cv2.resize(bgr, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    cv2.imwrite(os.path.join(out, name), bgr, [cv2.IMWRITE_JPEG_QUALITY, q])

# 1) poor light, taken at an angle
a = page(11, "sans", False)
save("sample-phone-photo.jpg", G.cond_dim(G.cond_skew(a, rng), rng))
# 2) blurry copy
save("sample-blurry.jpg", G.cond_blur2(page(1, "serif", False), rng))
# 3) two columns
save("sample-two-columns.jpg", page(12, "carlito", True))
# 4) scanned PDF, 2 pages (image only, no text layer)
from PIL import Image
pages = []
for p, f, two in [(9, "sans", False), (14, "serif", True)]:
    b = G.cond_lowres(page(p, f, two), rng)
    b = cv2.resize(b, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)
    pages.append(Image.fromarray(cv2.cvtColor(b, cv2.COLOR_BGR2RGB)))
pages[0].save(os.path.join(out, "sample-scanned.pdf"), save_all=True, append_images=pages[1:], resolution=150.0, quality=70)
print("ok")
