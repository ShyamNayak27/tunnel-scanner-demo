// Unrolled wall: distance along the tunnel to the right, clock angle upwards, as seen from inside.
// Plan: section 8.5 program 8 / N7; strip layout: step2plus Q6 (row 0 = s1, column 0 = ceiling, columns clockwise).
import { GAP, loadBitmap } from './pano.js';

const HEIGHT = 360;      // one row per degree: bottom and top are the ceiling, the middle is the floor
const MAX_WIDTH = 4096;
const EPS = 1e-6;

export function wallRange(set) {
  const parts = [...set.strips, ...set.failed_sections];
  return { s0: Math.min(...parts.map(p => p.s0_mm)), s1: Math.max(...parts.map(p => p.s1_mm)) };
}

function read(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

// Strip indices [a, b) that the wall cell [lo, lo + 1) takes in, where index i spans wall [top - (i + 1) k, top - i k).
function span(top, k, lo, n) {
  const a = Math.max(0, Math.floor((top - lo - 1) / k + EPS)), b = Math.min(n, Math.ceil((top - lo) / k - EPS));
  return [a, Math.max(a, b)];
}

// One pass in JS over the strip pixels, then one putImageData; all strips load in parallel. No per-strip canvas
// transforms or per-pixel fillRect calls (the old way: ~20 s a strip in software-rendered headless Chrome).
// Everything starts as a gap; only covered strip pixels replace it. A wall pixel that takes in even one
// uncovered strip pixel stays a gap, so narrow gaps survive the reduction (N7). A wall column that is not
// fully on mapped strips (e.g. it reaches into a failed section) also stays a gap.
// Colour is the plain mean of the strip pixels a wall pixel takes in (box filter).
export async function drawWall(canvas, set) {
  const { s0, s1 } = wallRange(set);
  const width = canvas.width = Math.min(MAX_WIDTH, Math.max(1, Math.ceil(s1 - s0)));
  canvas.height = HEIGHT;
  const scale = width / (s1 - s0);
  const n = width * HEIGHT;
  const sum = new Float32Array(3 * n), count = new Uint32Array(n), gap = new Uint8Array(n);
  const inside = new Float64Array(width);       // how much of each wall column lies on strips, in px
  const loaded = await Promise.all(set.strips.map(strip => Promise.all([strip.file, strip.coverage_file]
    .map(name => loadBitmap(`./data/${encodeURI(name)}`)))));
  set.strips.forEach((strip, k) => {
    const [image, cover] = loaded[k];
    const rows = image.height, cols = image.width, pixels = read(image), covered = read(cover);
    // strip row r spans wall x [ex - (r + 1) px, ex - r px); column c spans wall y [HEIGHT - (c + 1) py, HEIGHT - c py)
    const ex = (strip.s1_mm - s0) * scale, px = strip.mm_per_px * scale, py = HEIGHT / cols;
    const ys = [];
    for (let y = 0; y < HEIGHT; y++) ys.push(span(HEIGHT, py, y, cols));
    const xa = Math.max(0, Math.floor(ex - rows * px + EPS)), xb = Math.min(width, Math.ceil(ex - EPS));
    for (let x = xa; x < xb; x++) {
      inside[x] += Math.max(0, Math.min(x + 1, ex) - Math.max(x, ex - rows * px));
      const [ra, rb] = span(ex, px, x, rows);
      for (let y = 0; y < HEIGHT; y++) {
        const i = y * width + x;
        if (gap[i]) continue;
        const [ca, cb] = ys[y];
        let r0 = 0, g0 = 0, b0 = 0, m = 0, hole = false;
        for (let r = ra; r < rb && !hole; r++) {
          for (let c = ca; c < cb; c++) {
            const j = 4 * (r * cols + c);
            if (covered[j] >= 128) { hole = true; break; }      // coverage 255 = no data
            r0 += pixels[j]; g0 += pixels[j + 1]; b0 += pixels[j + 2]; m++;
          }
        }
        if (hole) { gap[i] = 1; continue; }
        sum[3 * i] += r0; sum[3 * i + 1] += g0; sum[3 * i + 2] += b0; count[i] += m;
      }
    }
  });
  const out = new ImageData(width, HEIGHT), d = out.data, g = GAP.map(v => Math.round(v * 255));
  for (let i = 0; i < n; i++) {
    const x = i % width, o = 4 * i;
    if (gap[i] || !count[i] || inside[x] < 1 - EPS) { d[o] = g[0]; d[o + 1] = g[1]; d[o + 2] = g[2]; }
    else { d[o] = sum[3 * i] / count[i]; d[o + 1] = sum[3 * i + 1] / count[i]; d[o + 2] = sum[3 * i + 2] / count[i]; }
    d[o + 3] = 255;
  }
  canvas.getContext('2d').putImageData(out, 0, 0);
}
