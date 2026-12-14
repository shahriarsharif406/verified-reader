// Image clean-up and page layout analysis on plain grayscale arrays (no DOM).
// Used by the app (via canvas) and by the Node self-test (via a PNG decoder).
//
// A gray image is { w, h, data: Uint8ClampedArray } with 0 = black, 255 = white.

export function toGray(rgba, w, h) {
  const data = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { w, h, data };
}

export function toRGBA(g) {
  const out = new Uint8ClampedArray(g.w * g.h * 4);
  for (let i = 0, j = 0; i < g.data.length; i++, j += 4) {
    out[j] = out[j + 1] = out[j + 2] = g.data[i];
    out[j + 3] = 255;
  }
  return out;
}

// ---- resize ---------------------------------------------------------------------
export function resizeGray(g, W, H) {
  W = Math.max(1, Math.round(W));
  H = Math.max(1, Math.round(H));
  if (W === g.w && H === g.h) return g;
  const out = new Uint8ClampedArray(W * H);
  if (W <= g.w && H <= g.h) {
    // area average through an integral image
    const iw = g.w + 1;
    const I = new Float64Array(iw * (g.h + 1));
    for (let y = 0; y < g.h; y++) {
      let row = 0;
      for (let x = 0; x < g.w; x++) {
        row += g.data[y * g.w + x];
        I[(y + 1) * iw + x + 1] = I[y * iw + x + 1] + row;
      }
    }
    const sx = g.w / W, sy = g.h / H;
    for (let y = 0; y < H; y++) {
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(g.h, Math.floor((y + 1) * sy)));
      for (let x = 0; x < W; x++) {
        const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(g.w, Math.floor((x + 1) * sx)));
        const s = I[y1 * iw + x1] - I[y0 * iw + x1] - I[y1 * iw + x0] + I[y0 * iw + x0];
        out[y * W + x] = s / ((x1 - x0) * (y1 - y0));
      }
    }
  } else {
    const sx = (g.w - 1) / Math.max(1, W - 1), sy = (g.h - 1) / Math.max(1, H - 1);
    for (let y = 0; y < H; y++) {
      const fy = y * sy, y0 = Math.floor(fy), y1 = Math.min(g.h - 1, y0 + 1), wy = fy - y0;
      for (let x = 0; x < W; x++) {
        const fx = x * sx, x0 = Math.floor(fx), x1 = Math.min(g.w - 1, x0 + 1), wx = fx - x0;
        const a = g.data[y0 * g.w + x0], b = g.data[y0 * g.w + x1];
        const c = g.data[y1 * g.w + x0], d = g.data[y1 * g.w + x1];
        out[y * W + x] = a * (1 - wx) * (1 - wy) + b * wx * (1 - wy) + c * (1 - wx) * wy + d * wx * wy;
      }
    }
  }
  return { w: W, h: H, data: out };
}

// Keep the long side within [minSide, maxSide]: very large phone photos are slow, very small ones lose detail.
export function fitSize(g, minSide = 1800, maxSide = 2600) {
  const long = Math.max(g.w, g.h);
  if (long > maxSide) return resizeGray(g, (g.w * maxSide) / long, (g.h * maxSide) / long);
  if (long < minSide) return resizeGray(g, (g.w * minSide) / long, (g.h * minSide) / long);
  return g;
}

// ---- illumination + contrast ---------------------------------------------------------
// Estimates the paper brightness (shadows, uneven light) and divides it out.
export function flatten(g) {
  const f = 16;
  const bw = Math.max(1, Math.floor(g.w / f)), bh = Math.max(1, Math.floor(g.h / f));
  const mean = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let s = 0;
      for (let y = by * f; y < by * f + f; y++) for (let x = bx * f; x < bx * f + f; x++) s += g.data[y * g.w + x];
      mean[by * bw + bx] = s / (f * f);
    }
  }
  // paper = brightest nearby block (removes text), then smooth
  const mx = new Float32Array(bw * bh);
  const R = 3;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let m = 0;
      for (let y = Math.max(0, by - R); y <= Math.min(bh - 1, by + R); y++)
        for (let x = Math.max(0, bx - R); x <= Math.min(bw - 1, bx + R); x++) m = Math.max(m, mean[y * bw + x]);
      mx[by * bw + bx] = m;
    }
  }
  const sm = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let s = 0, c = 0;
      for (let y = Math.max(0, by - 2); y <= Math.min(bh - 1, by + 2); y++)
        for (let x = Math.max(0, bx - 2); x <= Math.min(bw - 1, bx + 2); x++) { s += mx[y * bw + x]; c++; }
      sm[by * bw + bx] = s / c;
    }
  }
  const out = new Uint8ClampedArray(g.w * g.h);
  for (let y = 0; y < g.h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y - f / 2) / f)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < g.w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x - f / 2) / f)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), wx = fx - x0;
      const bgv = sm[y0 * bw + x0] * (1 - wx) * (1 - wy) + sm[y0 * bw + x1] * wx * (1 - wy) + sm[y1 * bw + x0] * (1 - wx) * wy + sm[y1 * bw + x1] * wx * wy;
      out[y * g.w + x] = (g.data[y * g.w + x] / Math.max(bgv, 24)) * 250;
    }
  }
  return { w: g.w, h: g.h, data: out };
}

export function otsu(g) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i += 3) hist[g.data[i]]++;
  let total = 0, sum = 0;
  for (let i = 0; i < 256; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

// ---- skew ------------------------------------------------------------------------
export function estimateSkew(g) {
  const s = resizeGray(g, Math.min(g.w, 700), (g.h * Math.min(g.w, 700)) / g.w);
  const thr = otsu(s);
  const pts = [];
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.data[y * s.w + x] < thr) pts.push(x, y);
  const n = pts.length / 2;
  if (n < 200) return 0;
  const step = Math.max(1, Math.floor(n / 60000));
  const score = (deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
    const bins = new Float64Array(s.h * 2 + 200);
    for (let i = 0; i < n; i += step) {
      const x = pts[2 * i], y = pts[2 * i + 1];
      const yr = Math.round(y * c - x * sn + s.w);
      if (yr >= 0 && yr < bins.length) bins[yr]++;
    }
    let sc = 0;
    for (let i = 0; i < bins.length; i++) sc += bins[i] * bins[i];
    return sc;
  };
  let best = 0, bestScore = score(0);
  const zero = bestScore;
  for (let d = -10; d <= 10.001; d += 0.5) { const v = score(d); if (v > bestScore) { bestScore = v; best = d; } }
  for (let d = best - 0.5; d <= best + 0.5001; d += 0.1) { const v = score(d); if (v > bestScore) { bestScore = v; best = d; } }
  if (bestScore < zero * 1.02 || Math.abs(best) < 0.3) return 0;
  return best;
}

// Rotates the image content by `deg` degrees (positive = clockwise) about its centre.
export function rotate(g, deg, fill = 250) {
  if (!deg) return g;
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cx = g.w / 2, cy = g.h / 2;
  const out = new Uint8ClampedArray(g.w * g.h);
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      // inverse mapping: where does this output pixel come from?
      const dx = x - cx, dy = y - cy;
      const sx = dx * c + dy * s + cx, sy = -dx * s + dy * c + cy;
      if (sx < 0 || sy < 0 || sx >= g.w - 1 || sy >= g.h - 1) { out[y * g.w + x] = fill; continue; }
      const x0 = sx | 0, y0 = sy | 0, wx = sx - x0, wy = sy - y0;
      const i = y0 * g.w + x0;
      out[y * g.w + x] = g.data[i] * (1 - wx) * (1 - wy) + g.data[i + 1] * wx * (1 - wy) + g.data[i + g.w] * (1 - wx) * wy + g.data[i + g.w + 1] * wx * wy;
    }
  }
  return { w: g.w, h: g.h, data: out };
}

export function crop(g, x, y, w, h, pad = 12, fill = 250) {
  const W = w + 2 * pad, H = h + 2 * pad;
  const out = new Uint8ClampedArray(W * H).fill(fill);
  for (let yy = 0; yy < h; yy++) {
    const sy = y + yy;
    if (sy < 0 || sy >= g.h) continue;
    for (let xx = 0; xx < w; xx++) {
      const sx = x + xx;
      if (sx < 0 || sx >= g.w) continue;
      out[(yy + pad) * W + xx + pad] = g.data[sy * g.w + sx];
    }
  }
  return { w: W, h: H, data: out };
}

// ---- ink density (a bold heading has more ink per box than body text) -----------------
export function makeInkDensity(g) {
  const thr = Math.min(otsu(g), 200);
  return (b) => {
    const x0 = Math.max(0, b.x0), x1 = Math.min(g.w, b.x1), y0 = Math.max(0, b.y0), y1 = Math.min(g.h, b.y1);
    let ink = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (g.data[y * g.w + x] < thr) ink++;
    const area = Math.max(1, (x1 - x0) * (y1 - y0));
    return ink / area;
  };
}

// ---- column layout -----------------------------------------------------------------
// Finds a vertical white channel (gutter) between text columns and returns regions in reading
// order: optional full-width header, the columns, optional full-width footer.
// Returns [] when the page looks like a single column (then the whole page is read at once).
export function findRegions(g) {
  const W0 = 1000;
  const s = resizeGray(g, Math.min(g.w, W0), (g.h * Math.min(g.w, W0)) / g.w);
  const sc = g.w / s.w;
  const thr = otsu(s);
  const ink = (x, y) => s.data[y * s.w + x] < thr;

  // text bands (runs of rows that contain ink); thin rules (underlines) are ignored
  const rowHas = new Uint8Array(s.h);
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (ink(x, y)) { rowHas[y] = 1; break; }
  const bands = [];
  for (let y = 0; y < s.h; ) {
    if (!rowHas[y]) { y++; continue; }
    let e = y;
    while (e < s.h && rowHas[e]) e++;
    if (e - y >= 6) bands.push({ y0: y, y1: e });
    y = e;
  }
  if (bands.length < 8) return [];
  const Hb = bands.map((b) => b.y1 - b.y0).sort((a, b) => a - b)[bands.length >> 1];

  const cp = new Float32Array(s.w);
  const bandCols = bands.map((b) => {
    const has = new Uint8Array(s.w);
    for (let y = b.y0; y < b.y1; y++) for (let x = 0; x < s.w; x++) if (!has[x] && ink(x, y)) has[x] = 1;
    for (let x = 0; x < s.w; x++) cp[x] += has[x];
    return has;
  });
  const B = bands.length;
  let xMin = 0, xMax = s.w - 1;
  while (xMin < s.w && cp[xMin] < 0.03 * B) xMin++;
  while (xMax > 0 && cp[xMax] < 0.03 * B) xMax--;
  const span = xMax - xMin;
  if (span < 200) return [];
  const total = cp.reduce((a, b) => a + b, 0);

  // candidate gutters: runs where few bands have ink, wide enough, with real text on both sides
  const gutters = [];
  let x = Math.round(xMin + 0.18 * span);
  const xEnd = Math.round(xMax - 0.18 * span);
  while (x < xEnd) {
    if (cp[x] <= 0.18 * B) {
      let e = x;
      while (e < xEnd && cp[e] <= 0.18 * B) e++;
      if (e - x >= Math.max(10, 0.8 * Hb)) {
        let left = 0, right = 0;
        for (let i = xMin; i < x; i++) left += cp[i];
        for (let i = e; i <= xMax; i++) right += cp[i];
        if (left >= 0.2 * total && right >= 0.2 * total) {
          // tighten to the emptiest stretch: ragged text edges make the loose run lopsided
          let minCp = Infinity;
          for (let i = x; i < e; i++) minCp = Math.min(minCp, cp[i]);
          const lim = minCp + Math.max(1, 0.03 * B);
          let best = null, i = x;
          while (i < e) {
            if (cp[i] <= lim) { let k = i; while (k < e && cp[k] <= lim) k++; if (!best || k - i > best.x1 - best.x0) best = { x0: i, x1: k }; i = k; } else i++;
          }
          gutters.push(best || { x0: x, x1: e });
        }
      }
      x = e;
    } else x++;
  }
  if (!gutters.length) return [];

  // keep the widest gutter first; add more only if every column stays at least 18% of the text width
  gutters.sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0));
  const accepted = [];
  for (const cand of gutters) {
    const mids = [...accepted, cand].map((q) => (q.x0 + q.x1) / 2).sort((a, b) => a - b);
    const edges = [xMin, ...mids, xMax];
    const ok = edges.every((e, i) => i === 0 || e - edges[i - 1] >= 0.18 * span);
    if (ok) accepted.push(cand);
  }
  accepted.sort((a, b) => a.x0 - b.x0);
  gutters.length = 0;
  gutters.push(...accepted);
  if (!gutters.length) return [];

  // header / footer: bands that cross the first gutter
  const g0 = gutters[0];
  const crosses = bands.map((b, i) => {
    const mid = (g0.x0 + g0.x1) / 2, half = 0.2 * (g0.x1 - g0.x0); // only the core of the gutter counts
    for (let xx = Math.floor(mid - half); xx <= Math.ceil(mid + half); xx++) if (bandCols[i][xx]) return true;
    return false;
  });
  let firstClean = 0;
  while (firstClean < B) {
    let run = 0;
    while (firstClean + run < B && !crosses[firstClean + run]) run++;
    if (run >= 4) break;
    firstClean += Math.max(1, run);
    if (firstClean >= B) break;
  }
  let headerEnd = 0;
  if (firstClean > 0 && firstClean < B) headerEnd = bands[firstClean].y0;
  let lastClean = B - 1;
  while (lastClean >= 0) {
    let run = 0;
    while (lastClean - run >= 0 && !crosses[lastClean - run]) run++;
    if (run >= 4) break;
    lastClean -= Math.max(1, run);
  }
  let footerStart = s.h;
  if (lastClean >= 0 && lastClean < B - 1) footerStart = bands[lastClean].y1;
  if (headerEnd >= footerStart) return [];

  const regions = [];
  const R = (x, y, w, h) => ({ x: Math.max(0, Math.floor(x * sc)), y: Math.max(0, Math.floor(y * sc)), w: Math.ceil(w * sc), h: Math.ceil(h * sc) });
  if (headerEnd > 0) regions.push(R(0, 0, s.w, headerEnd));
  const cuts = [0, ...gutters.map((q) => Math.round((q.x0 + q.x1) / 2)), s.w];
  for (let i = 0; i + 1 < cuts.length; i++) regions.push(R(cuts[i], headerEnd, cuts[i + 1] - cuts[i], footerStart - headerEnd));
  if (footerStart < s.h) regions.push(R(0, footerStart, s.w, s.h - footerStart));
  return regions.map((r) => ({ ...r, w: Math.min(r.w, g.w - r.x), h: Math.min(r.h, g.h - r.y) }));
}

// ---- the whole clean-up in one call ---------------------------------------------------
export function prepare(gray, { clean = true } = {}) {
  let g = fitSize(gray);
  if (!clean) return { gray: g, angle: 0, regions: [] };
  g = flatten(g);
  const angle = estimateSkew(g);
  if (angle) g = rotate(g, -angle, 250);
  return { gray: g, angle, regions: findRegions(g) };
}
