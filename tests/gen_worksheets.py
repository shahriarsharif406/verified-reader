#!/usr/bin/env python3
"""
Synthetic worksheet generator for the Verified Reader self-test.

Everything here is invented text: no real student work, no personal data.
Output (per worksheet):  <id>_<condition>.png  and  <id>.json (ground truth).

Conditions (applied to the same clean page, fixed seeds, so runs are repeatable):
  clean  - the rendered page as is (A4, 200 DPI equivalent)
  blur   - Gaussian blur, sigma 1.8 px (out-of-focus phone shot) + light sensor noise
  blur2  - heavy blur, sigma 3.2 px + noise (still readable by a person)
  skew   - page rotated 5 degrees and keystoned ~3 percent on a table-coloured background
  dim    - dark, uneven lighting (left-to-right shadow, gamma) + noise
  lowres - shrunk to 40 percent, slight blur, JPEG quality 35 (small, heavily compressed photo)

History: the first round used only clean/blur/skew/dim. On the calibration pages every one of them
scored about 99 percent, which cannot test a warning system, so blur2 and lowres were added BEFORE the
evaluation set was ever run.

Usage:  python3 gen_worksheets.py <outdir>
Sets:   calib (6 pages, used ONLY to choose the flag threshold)
        eval  (20 pages, used ONLY to report results)
"""
import json, math, os, random, sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 1654, 2339  # A4 at 200 DPI
FONTS = {
    "sans": ("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
             "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
    "serif": ("/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
              "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf"),
    "carlito": ("/usr/share/fonts/truetype/crosextra/Carlito-Regular.ttf",
                "/usr/share/fonts/truetype/crosextra/Carlito-Bold.ttf"),
}

# ---------------------------------------------------------------- content bank
# (title, paragraph, keywords, comprehension question). All text written for this test.
PASSAGES = [
    ("The Water Cycle",
     "Water is always moving. The sun warms oceans and lakes, and some water rises into the air as vapor. High in the sky the vapor cools and forms clouds. When the drops grow heavy they fall as rain or snow, and the water runs back to rivers and the sea.",
     ["vapor", "cloud", "rainfall", "river"], "What makes water rise into the air as vapor?"),
    ("How Bees Help Plants",
     "Bees visit flowers to collect sweet nectar. While a bee feeds, tiny grains of pollen stick to its legs. When it flies to the next flower, some pollen rubs off, and the plant can make seeds. Many fruits and vegetables need this help from insects.",
     ["pollen", "nectar", "seed", "insect"], "Why do plants need bees?"),
    ("Inside a Volcano",
     "Deep under the ground, rock can melt into hot liquid called magma. Magma is lighter than the rock around it, so it slowly rises. When it reaches the surface through an opening, it is called lava. Cooled lava becomes new rock and can build mountains over many years.",
     ["magma", "lava", "crater", "ash"], "What is magma called after it reaches the surface?"),
    ("Simple Machines",
     "A lever, a wheel and a ramp are simple machines. They do not make work disappear, but they make a job easier to do. A long ramp lets you push a heavy box upward with less force, although you must move it a longer distance.",
     ["lever", "wheel", "ramp", "force"], "How does a ramp make lifting a box easier?"),
    ("The River Nile",
     "The Nile flows north through Egypt and into the Mediterranean Sea. Every year in the past it flooded and left rich soil on its banks. Farmers grew wheat and cotton in this soil, and towns grew along the water. Boats carried food and stones from place to place.",
     ["flood", "delta", "farmer", "boat"], "Why was the soil near the Nile good for farming?"),
    ("Roads of Ancient Rome",
     "The Romans built straight roads of stone to join their cities. Soldiers could march quickly, and traders carried goods to far markets. Builders dug a deep trench and filled it with layers of sand, gravel and large flat stones so that the road lasted for many years.",
     ["trench", "gravel", "soldier", "market"], "How did Roman builders make roads last a long time?"),
    ("The Printing Press",
     "Before the printing press, every book was copied by hand and few people owned one. Metal letters that could be moved and reused changed this. A printer arranged the letters, covered them with ink and pressed paper on top, so many copies could be made in a day.",
     ["letter", "ink", "paper", "copy"], "What did movable metal letters make possible?"),
    ("Fractions in the Kitchen",
     "Cooks use fractions every day. A recipe may ask for half a cup of milk or a quarter of a teaspoon of salt. If you want to make twice as much food, you must double each amount, so half a cup becomes one whole cup.",
     ["half", "quarter", "double", "recipe"], "What happens to half a cup when a recipe is doubled?"),
    ("Reading a Map",
     "A map shows a large place on a small sheet of paper. The scale tells how much real distance one centimeter stands for. The key explains the symbols, such as a blue line for a river or a green patch for a park. The compass rose shows north, south, east and west.",
     ["scale", "symbol", "compass", "route"], "What does the key on a map explain?"),
    ("Phases of the Moon",
     "The moon does not make its own light. We see it because it reflects sunlight. As the moon travels around Earth, we see different amounts of its bright side. This gives the shapes we call a crescent, a half moon and a full moon. The pattern repeats about every month.",
     ["crescent", "orbit", "reflect", "month"], "Why can we see the moon at night?"),
    ("Why We Recycle",
     "Many things we throw away can be made into something new. Glass bottles can be melted and shaped again, and old paper can become fresh paper. Recycling saves energy and leaves less rubbish in the ground. Sorting waste into the right bins is a good first step.",
     ["glass", "energy", "waste", "bin"], "What is a good first step in recycling?"),
    ("Energy from the Wind",
     "A wind turbine has long blades that turn when the wind blows. The blades spin a machine called a generator, and the generator makes electricity. Wind does not run out and does not make smoke, so many countries build wind farms on hills and near the sea.",
     ["turbine", "blade", "electricity", "generator"], "What do the turning blades of a turbine spin?"),
    ("Your Heart at Work",
     "The heart is a strong muscle about the size of a fist. It pushes blood around the body through tubes called vessels. Blood carries oxygen from the lungs to every part of you. When you run, your heart beats faster because your muscles need more oxygen.",
     ["muscle", "blood", "oxygen", "vessel"], "Why does your heart beat faster when you run?"),
    ("Layers of the Rainforest",
     "A rainforest has four main layers. The tallest trees make the emergent layer, where eagles nest. Below it the canopy forms a thick green roof. Shorter plants grow in the understory, and the dark floor is covered with fallen leaves that rot and feed the soil.",
     ["canopy", "understory", "emergent", "soil"], "Which layer forms a thick green roof?"),
    ("Birds on the Move",
     "Many birds travel long distances each year. In autumn some fly toward warmer places where food is easy to find, and in spring they return to nest. Birds may use the sun, the stars and even the shape of the land to find their way.",
     ["migrate", "nest", "journey", "flock"], "Why do some birds fly to warmer places in autumn?"),
    ("The Power of Magnets",
     "A magnet can pull on objects made of iron or steel. Every magnet has two ends called poles. Opposite poles attract each other, but two matching poles push apart. A compass needle is a small magnet that points toward the north because Earth acts like a giant magnet.",
     ["pole", "attract", "iron", "needle"], "What happens when two matching poles meet?"),
]
CALIB_PASSAGES = list(range(0, 6))       # used only for the calibration set
EVAL_PASSAGES = list(range(6, 16))       # used only for the evaluation set (10 passages x 2 pages)

NAMES = ["Mina", "Omar", "Lila", "Tariq", "Sana", "Jorge", "Anya", "Kofi", "Ravi", "Elena"]
THINGS = ["pencils", "stickers", "books", "marbles", "apples", "tickets", "stamps", "beads"]


def make_question(rng, kind):
    n = rng.choice(NAMES)
    t = rng.choice(THINGS)
    if kind == 0:
        a, b = rng.randint(6, 48), rng.randint(3, 12)
        return f"{n} has {a} {t} in each box. How many {t} are in {b} boxes?"
    if kind == 1:
        v = rng.randint(1000, 9999)
        return f"Round {v:,} to the nearest hundred."
    if kind == 2:
        a, b, c = rng.randint(100, 900), rng.randint(10, 99), rng.randint(5, 60)
        return f"Add {a} and {b}, then subtract {c}. What is the answer?"
    if kind == 3:
        x, y = rng.randint(10, 199), rng.randint(10, 199)
        return f"Which number is greater, {x} or {y}? Write it in the box."
    if kind == 4:
        h, m, k = rng.randint(1, 11), rng.choice([5, 10, 15, 20, 25, 40, 45, 50]), rng.choice([15, 30, 45, 55, 75])
        return f"A bus leaves at {h}:{m:02d} and the trip takes {k} minutes. When does it arrive?"
    d = rng.randint(2, 9)
    return f"Write {d}/10 as a decimal, then write 0.{rng.randint(1, 9)}5 as a fraction."


def wrap(draw, text, font, width):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if draw.textlength(trial, font=font) <= width:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def render(ws_id, passage_idx, rng, font_key, two_col):
    title, para, kw, comp = PASSAGES[passage_idx]
    reg, bold = FONTS[font_key]
    f_title = ImageFont.truetype(bold, 72)
    f_h2 = ImageFont.truetype(bold, 46)
    f_body = ImageFont.truetype(reg, 40)
    f_small = ImageFont.truetype(reg, 34)
    img = Image.new("RGB", (W, H), (252, 251, 247))
    d = ImageDraw.Draw(img)
    truth = []  # reading-order blocks: {kind, text}

    margin = 130
    y = 120
    d.text((margin, y), title, font=f_title, fill=(20, 20, 20))
    truth.append({"kind": "h1", "text": title})
    y += 120
    # name / date line
    d.text((margin, y), "Name", font=f_small, fill=(30, 30, 30))
    d.line((margin + 100, y + 38, margin + 640, y + 38), fill=(30, 30, 30), width=3)
    d.text((margin + 760, y), "Date", font=f_small, fill=(30, 30, 30))
    d.line((margin + 850, y + 38, W - margin, y + 38), fill=(30, 30, 30), width=3)
    truth.append({"kind": "p", "text": "Name Date"})
    y += 110

    q_kinds = rng.sample(range(6), 3)
    questions = [comp] + [make_question(rng, k) for k in q_kinds]

    def draw_para(x, y0, width, text, font, kind="p", leading=1.45):
        lines = wrap(d, text, font, width)
        for ln in lines:
            d.text((x, y0), ln, font=font, fill=(25, 25, 25))
            y0 += int(font.size * leading)
        truth.append({"kind": kind, "text": text})
        return y0

    def draw_list(x, y0, width, items, font, ordered):
        for i, it in enumerate(items, 1):
            marker = f"{i}." if ordered else "•"
            d.text((x, y0), marker, font=font, fill=(25, 25, 25))
            lines = wrap(d, it, font, width - 70)
            for ln in lines:
                d.text((x + 70, y0), ln, font=font, fill=(25, 25, 25))
                y0 += int(font.size * 1.45)
            y0 += 14
            truth.append({"kind": "li", "text": it})
        return y0

    if not two_col:
        cw = W - 2 * margin
        y = draw_para(margin, y, cw, para, f_body)
        y += 40
        d.text((margin, y), "Key words", font=f_h2, fill=(20, 20, 20))
        truth.append({"kind": "h2", "text": "Key words"})
        y += 80
        y = draw_list(margin, y, cw, kw, f_body, ordered=False)
        y += 40
        d.text((margin, y), "Questions", font=f_h2, fill=(20, 20, 20))
        truth.append({"kind": "h2", "text": "Questions"})
        y += 80
        y = draw_list(margin, y, cw, questions, f_body, ordered=True)
    else:
        gap = 90
        cw = (W - 2 * margin - gap) // 2
        xl, xr = margin, margin + cw + gap
        yl = draw_para(xl, y, cw, para, f_body)
        yl += 40
        d.text((xl, yl), "Key words", font=f_h2, fill=(20, 20, 20))
        truth.append({"kind": "h2", "text": "Key words"})
        yl += 80
        draw_list(xl, yl, cw, kw, f_body, ordered=False)
        yr = y
        d.text((xr, yr), "Questions", font=f_h2, fill=(20, 20, 20))
        truth.append({"kind": "h2", "text": "Questions"})
        yr += 80
        draw_list(xr, yr, cw, questions, f_body, ordered=True)

    return img, truth


def to_cv(img):
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)


def cond_blur(bgr, rng):
    out = cv2.GaussianBlur(bgr, (0, 0), 1.8)
    noise = np.random.default_rng(rng.randint(0, 10**6)).normal(0, 4, out.shape)
    return np.clip(out.astype(np.float32) + noise, 0, 255).astype(np.uint8)


def cond_blur2(bgr, rng):
    out = cv2.GaussianBlur(bgr, (0, 0), 3.2)
    noise = np.random.default_rng(rng.randint(0, 10**6)).normal(0, 4, out.shape)
    return np.clip(out.astype(np.float32) + noise, 0, 255).astype(np.uint8)


def cond_lowres(bgr, rng):
    small = cv2.resize(bgr, None, fx=0.4, fy=0.4, interpolation=cv2.INTER_AREA)
    small = cv2.GaussianBlur(small, (0, 0), 0.8)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 35])
    return cv2.imdecode(buf, 1)


def cond_skew(bgr, rng):
    h, w = bgr.shape[:2]
    pad = 220
    canvas = np.full((h + 2 * pad, w + 2 * pad, 3), (198, 205, 210), np.uint8)  # table colour (BGR)
    canvas[pad:pad + h, pad:pad + w] = bgr
    ch, cw = canvas.shape[:2]
    ang = math.radians(5.0)
    c, s = math.cos(ang), math.sin(ang)
    cx, cy = cw / 2, ch / 2
    corners = np.float32([[0, 0], [cw, 0], [cw, ch], [0, ch]])
    rot = np.array([[(x - cx) * c - (y - cy) * s + cx, (x - cx) * s + (y - cy) * c + cy] for x, y in corners], np.float32)
    k = 0.03 * cw  # keystone: top edge narrower
    rot[0][0] += k; rot[1][0] -= k
    M = cv2.getPerspectiveTransform(corners, rot)
    out = cv2.warpPerspective(canvas, M, (cw, ch), borderValue=(198, 205, 210))
    return out


def cond_dim(bgr, rng):
    h, w = bgr.shape[:2]
    grad = np.linspace(0.30, 0.80, w, dtype=np.float32)[None, :, None]
    out = (bgr.astype(np.float32) / 255.0) ** 1.35 * grad
    noise = np.random.default_rng(rng.randint(0, 10**6)).normal(0, 0.025, out.shape)
    out = np.clip(out + noise, 0, 1)
    return (out * 255).astype(np.uint8)


def main():
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    plans = [("calib", 101, CALIB_PASSAGES, 1), ("eval", 202, EVAL_PASSAGES, 2)]
    for setname, seed, passages, reps in plans:
        rng = random.Random(seed)
        sdir = os.path.join(outdir, setname)
        os.makedirs(sdir, exist_ok=True)
        n = 0
        for rep in range(reps):
            for p in passages:
                n += 1
                ws_id = f"{setname}{n:02d}"
                font_key = rng.choice(list(FONTS))
                two_col = (rep == 1) if setname == "eval" else (n % 3 == 0)
                img, truth = render(ws_id, p, rng, font_key, two_col)
                bgr = to_cv(img)
                variants = {"clean": bgr, "blur": cond_blur(bgr, rng), "blur2": cond_blur2(bgr, rng), "skew": cond_skew(bgr, rng), "dim": cond_dim(bgr, rng), "lowres": cond_lowres(bgr, rng)}
                for cond, arr in variants.items():
                    cv2.imwrite(os.path.join(sdir, f"{ws_id}_{cond}.png"), arr)
                with open(os.path.join(sdir, f"{ws_id}.json"), "w") as f:
                    json.dump({"id": ws_id, "passage": PASSAGES[p][0], "font": font_key, "two_column": two_col, "blocks": truth}, f, indent=1)
        print(setname, n, "worksheets")


if __name__ == "__main__":
    main()
