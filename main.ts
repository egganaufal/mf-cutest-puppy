// Draw the Cutest Puppy — a procedural puppy portrait, drawn entirely with code.
// Renders a 1024x1024 image with a small software rasterizer (supersampled 2x),
// then encodes it as PNG with a pure-TypeScript encoder (node:zlib for deflate).
// No network, no copied artwork, no external assets. Deterministic output.
//
// Run:  node main.ts        (Node 22+; writes /output/entry.png)

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// ---------------------------------------------------------------------------
// Canvas: a supersampled RGBA buffer with src-over compositing.
// ---------------------------------------------------------------------------

const W = 1024;
const H = 1024;
const SS = 2; // supersample factor for smooth edges
const BW = W * SS;
const BH = H * SS;

const buf = new Uint8Array(BW * BH * 4);

type RGB = [number, number, number];

function blendPixel(bx: number, by: number, r: number, g: number, b: number, a: number): void {
  if (bx < 0 || by < 0 || bx >= BW || by >= BH || a <= 0) return;
  const i = (by * BW + bx) * 4;
  if (a >= 1) {
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
    return;
  }
  const inv = 1 - a;
  buf[i] = Math.round(r * a + buf[i] * inv);
  buf[i + 1] = Math.round(g * a + buf[i + 1] * inv);
  buf[i + 2] = Math.round(b * a + buf[i + 2] * inv);
  buf[i + 3] = 255;
}

// Fill an axis-aligned or rotated ellipse. Coordinates are in 1024-space.
function ellipse(cx: number, cy: number, rx: number, ry: number, color: RGB, alpha = 1, rot = 0): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.max(rx, ry);
  const x0 = Math.max(0, Math.floor((cx - ext) * SS));
  const x1 = Math.min(BW - 1, Math.ceil((cx + ext) * SS));
  const y0 = Math.max(0, Math.floor((cy - ext) * SS));
  const y1 = Math.min(BH - 1, Math.ceil((cy + ext) * SS));
  const [r, g, b] = color;
  for (let by = y0; by <= y1; by++) {
    const py = by / SS;
    for (let bx = x0; bx <= x1; bx++) {
      const px = bx / SS;
      const dx = px - cx;
      const dy = py - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const t = (u / rx) * (u / rx) + (v / ry) * (v / ry);
      if (t <= 1) blendPixel(bx, by, r, g, b, alpha);
    }
  }
}

function circle(cx: number, cy: number, r: number, color: RGB, alpha = 1): void {
  ellipse(cx, cy, r, r, color, alpha);
}

// Scanline fill of a simple polygon (even-odd rule).
function poly(points: [number, number][], color: RGB, alpha = 1): void {
  const [r, g, b] = color;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of points) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.floor(minY * SS));
  const y1 = Math.min(BH - 1, Math.ceil(maxY * SS));
  const n = points.length;
  for (let by = y0; by <= y1; by++) {
    const y = by / SS;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const [x1, y1p] = points[i];
      const [x2, y2p] = points[(i + 1) % n];
      if ((y1p <= y && y2p > y) || (y2p <= y && y1p > y)) {
        xs.push(x1 + ((y - y1p) / (y2p - y1p)) * (x2 - x1));
      }
    }
    xs.sort((a, b2) => a - b2);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k] * SS));
      const xb = Math.min(BW - 1, Math.ceil(xs[k + 1] * SS));
      for (let bx = xa; bx <= xb; bx++) blendPixel(bx, by, r, g, b, alpha);
    }
  }
}

// Rounded rectangle, corners radius `rad`.
function roundRect(x: number, y: number, w: number, h: number, rad: number, color: RGB, alpha = 1): void {
  const pts: [number, number][] = [];
  // Corners in screen coords (y down), clockwise from top-right:
  // top-right arc sweeps up->right, bottom-right right->down, etc.
  const corners: [number, number, number][] = [
    [x + w - rad, y + rad, -Math.PI / 2],
    [x + w - rad, y + h - rad, 0],
    [x + rad, y + h - rad, Math.PI / 2],
    [x + rad, y + rad, Math.PI],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let s = 0; s <= 8; s++) {
      const a = a0 + (s / 8) * (Math.PI / 2);
      pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
  }
  poly(pts, color, alpha);
}

// Thick polyline with round caps/joins: stamp circles along the path.
function stroke(points: [number, number][], width: number, color: RGB, alpha = 1): void {
  const step = Math.max(1, width / 3);
  for (let i = 0; i + 1 < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(len / step));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, width / 2, color, alpha);
    }
  }
}

// Sample a quadratic bezier curve into points.
function quad(p0: [number, number], p1: [number, number], p2: [number, number], n = 24): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    pts.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}

// A little heart: two circles plus a downward triangle.
function heart(cx: number, cy: number, s: number, color: RGB, alpha = 1): void {
  circle(cx - s * 0.32, cy - s * 0.18, s * 0.38, color, alpha);
  circle(cx + s * 0.32, cy - s * 0.18, s * 0.38, color, alpha);
  poly(
    [
      [cx - s * 0.66, cy - s * 0.05],
      [cx + s * 0.66, cy - s * 0.05],
      [cx, cy + s * 0.72],
    ],
    color,
    alpha,
  );
}

// Four-point sparkle.
function sparkle(cx: number, cy: number, s: number, color: RGB, alpha = 1): void {
  poly(
    [
      [cx, cy - s],
      [cx + s * 0.22, cy - s * 0.22],
      [cx + s, cy],
      [cx + s * 0.22, cy + s * 0.22],
      [cx, cy + s],
      [cx - s * 0.22, cy + s * 0.22],
      [cx - s, cy],
      [cx - s * 0.22, cy - s * 0.22],
    ],
    color,
    alpha,
  );
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const CREAM: RGB = [246, 224, 184]; // main fur
const CREAM_LIGHT: RGB = [253, 243, 223]; // muzzle / belly
const CARAMEL: RGB = [201, 138, 75]; // patch + ears
const EAR_DARK: RGB = [168, 104, 52]; // ear inner
const NOSE: RGB = [58, 35, 26];
const EYE: RGB = [43, 27, 18];
const TONGUE: RGB = [242, 139, 176];
const TONGUE_LINE: RGB = [214, 96, 138];
const BLUSH: RGB = [245, 163, 183];
const COLLAR: RGB = [228, 87, 78];
const GOLD: RGB = [242, 193, 78];
const BOW: RGB = [242, 125, 157];
const WHITE: RGB = [255, 255, 255];
const HEART_PINK: RGB = [244, 140, 170];

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

function draw(): void {
  // Background: warm vertical gradient, cream -> peach -> soft pink.
  const top: RGB = [255, 246, 232];
  const mid: RGB = [255, 228, 214];
  const bot: RGB = [255, 217, 230];
  for (let by = 0; by < BH; by++) {
    const t = by / BH;
    const c1 = t < 0.55 ? top : mid;
    const c2 = t < 0.55 ? mid : bot;
    const u = t < 0.55 ? t / 0.55 : (t - 0.55) / 0.45;
    const r = Math.round(c1[0] + (c2[0] - c1[0]) * u);
    const g = Math.round(c1[1] + (c2[1] - c1[1]) * u);
    const b = Math.round(c1[2] + (c2[2] - c1[2]) * u);
    const row = by * BW * 4;
    for (let bx = 0; bx < BW; bx++) {
      const i = row + bx * 4;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
    }
  }

  // Faint polka dots.
  for (let gy = 0; gy < 9; gy++) {
    for (let gx = 0; gx < 9; gx++) {
      const x = 64 + gx * 128 + (gy % 2 === 0 ? 0 : 64);
      const y = 64 + gy * 128;
      if (x > 960 || y > 960) continue;
      circle(x, y, 9, WHITE, 0.30);
    }
  }

  // Ground shadow.
  ellipse(512, 958, 300, 34, [120, 70, 60], 0.10);

  // ---- Tail: curled wagging tail on the right side ----
  const tailPts = quad([716, 838], [806, 800], [812, 700], 20);
  stroke(tailPts, 52, CARAMEL);
  circle(812, 692, 40, CARAMEL); // fluffy tuft
  circle(804, 698, 13, CREAM_LIGHT, 0.7); // tuft highlight

  // ---- Body ----
  ellipse(512, 812, 238, 178, CREAM); // torso
  ellipse(512, 852, 152, 112, CREAM_LIGHT); // belly patch

  // Hind paws at the sides.
  ellipse(296, 908, 78, 46, CREAM);
  ellipse(728, 908, 78, 46, CREAM);
  stroke([[296, 892], [296, 922]], 5, [190, 150, 105]);
  stroke([[728, 892], [728, 922]], 5, [190, 150, 105]);

  // ---- Floppy ears (behind the head) ----
  // Slightly larger darker silhouette for a soft outline.
  ellipse(268, 478, 100, 196, [150, 92, 46], 1, 0.30);
  ellipse(756, 478, 100, 196, [150, 92, 46], 1, -0.30);
  ellipse(268, 478, 92, 186, CARAMEL, 1, 0.30);
  ellipse(756, 478, 92, 186, CARAMEL, 1, -0.30);
  ellipse(282, 490, 52, 128, EAR_DARK, 0.85, 0.30); // inner ear
  ellipse(742, 490, 52, 128, EAR_DARK, 0.85, -0.30);

  // ---- Head ----
  ellipse(512, 440, 255, 226, CREAM);
  // Forehead tuft: three soft bumps.
  circle(472, 224, 30, CREAM);
  circle(512, 212, 34, CREAM);
  circle(552, 224, 30, CREAM);

  // Caramel patch over the left eye (viewer's left).
  ellipse(392, 386, 118, 128, CARAMEL, 1, -0.28);

  // ---- Eyes: huge, glossy ----
  for (const ex of [415, 609]) {
    circle(ex, 420, 54, EYE);
    circle(ex - 16, 398, 19, WHITE); // main sparkle
    circle(ex + 20, 442, 9, WHITE, 0.9); // secondary glint
  }
  // Tiny happy eyebrow arcs above the eyes.
  stroke(quad([372, 342], [415, 326], [458, 342], 12), 7, CARAMEL);
  stroke(quad([566, 342], [609, 326], [652, 342], 12), 7, CARAMEL);

  // ---- Blush cheeks ----
  ellipse(352, 542, 50, 30, BLUSH, 0.55);
  ellipse(672, 542, 50, 30, BLUSH, 0.55);

  // ---- Muzzle, nose, mouth, tongue ----
  ellipse(512, 548, 136, 88, CREAM_LIGHT);
  // Tongue (drawn before the mouth strokes so the mouth sits on top).
  roundRect(474, 566, 76, 92, 34, TONGUE);
  stroke([[512, 596], [512, 646]], 5, TONGUE_LINE);
  // Nose: soft rounded triangle.
  poly(
    [
      [466, 486],
      [558, 486],
      [540, 528],
      [512, 538],
      [484, 528],
    ],
    NOSE,
  );
  circle(496, 494, 12, WHITE, 0.75); // nose shine
  // Philtrum + smile.
  stroke([[512, 538], [512, 566]], 7, NOSE);
  stroke(quad([512, 566], [478, 590], [452, 566], 14), 7, NOSE);
  stroke(quad([512, 566], [546, 590], [572, 566], 14), 7, NOSE);

  // ---- Collar with a golden heart tag ----
  // Sits just below the chin, across the chest where head meets body.
  roundRect(384, 662, 256, 34, 17, COLLAR);
  circle(512, 716, 28, GOLD); // tag backing
  heart(512, 712, 32, [232, 74, 92], 1);

  // ---- Front paws ----
  ellipse(424, 908, 70, 58, CREAM);
  ellipse(600, 908, 70, 58, CREAM);
  stroke([[404, 884], [404, 920]], 5, [190, 150, 105]);
  stroke([[424, 888], [424, 924]], 5, [190, 150, 105]);
  stroke([[580, 888], [580, 924]], 5, [190, 150, 105]);
  stroke([[600, 884], [600, 920]], 5, [190, 150, 105]);

  // ---- Pink bow on the right ear ----
  poly([[742, 306], [700, 276], [700, 336]], BOW);
  poly([[742, 306], [784, 276], [784, 336]], BOW);
  circle(742, 306, 16, [214, 96, 138]);

  // ---- Floating hearts + sparkles ----
  heart(178, 252, 46, HEART_PINK, 0.85);
  heart(862, 296, 38, HEART_PINK, 0.8);
  heart(884, 640, 30, HEART_PINK, 0.7);
  heart(150, 640, 26, HEART_PINK, 0.65);
  sparkle(236, 150, 18, WHITE, 0.9);
  sparkle(806, 168, 14, WHITE, 0.85);
  sparkle(918, 470, 12, WHITE, 0.8);
  sparkle(110, 420, 12, WHITE, 0.8);

  // ---- Tiny daisies at the bottom corners ----
  for (const [fx, fy] of [[150, 946], [878, 940]] as [number, number][]) {
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 - Math.PI / 2;
      ellipse(fx + Math.cos(a) * 13, fy + Math.sin(a) * 13, 9, 13, WHITE, 1, a);
    }
    circle(fx, fy, 9, [242, 193, 78]);
  }
}

// ---------------------------------------------------------------------------
// PNG encoder: RGB, filter 0, zlib deflate. Pure TypeScript.
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc32(crcData));
  return out;
}

function encodePNG(): Uint8Array {
  // Downsample the supersampled buffer to 1024x1024 RGB.
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: None
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * BW + (x * SS + sx)) * 4;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const o = y * (1 + W * 3) + 1 + x * 3;
      const n = SS * SS;
      raw[o] = Math.round(r / n);
      raw[o + 1] = Math.round(g / n);
      raw[o + 2] = Math.round(b / n);
    }
  }
  const compressed = deflateSync(raw, { level: 9 });

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W);
  dv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

draw();
const png = encodePNG();
mkdirSync("/output", { recursive: true });
writeFileSync("/output/entry.png", png);
console.log(`wrote /output/entry.png (${png.length} bytes, ${W}x${H})`);
