(function () {
'use strict';

const { Sim, mulberry32 } = window.SoftStones;

/* ------------------------------------------------------------------ */
/*  constants                                                          */
/* ------------------------------------------------------------------ */
const W = 760;
const H = 1100;
const TAU = Math.PI * 2;
const COLORS = 12;
const MONO = '"Cascadia Mono", "SF Mono", Consolas, monospace';
const SERIF = 'Georgia, "Times New Roman", serif';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

const baseSeed = 20260501;

const DROP_SPECS = [
  { r: 160, dx: 0, y: -160 },
  { r: 141, dx: -150, y: -160 },
  { r: 123, dx: 150, y: -160 },
  { r: 136, dx: -75, y: -160 },
  { r: 114, dx: 75, y: -160 }
];
const DROP_INTERVAL = 600;

/* ------------------------------------------------------------------ */
/*  dom                                                                */
/* ------------------------------------------------------------------ */
const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d', { alpha: false });
const panel = document.getElementById('panel');
const switchEl = document.getElementById('field-switch');
const fieldStateEl = document.getElementById('field-state');
const fieldDescEl = document.getElementById('field-desc');
const viscEl = document.getElementById('visc');
const viscOut = document.getElementById('visc-out');
const gravEl = document.getElementById('grav');
const gravOut = document.getElementById('grav-out');
const shapeEl = document.getElementById('shape');
const shapeOut = document.getElementById('shape-out');
const meshEl = document.getElementById('mesh');
const volRowsEl = document.getElementById('vol-rows');
const volTotalEl = document.getElementById('vol-total');
const footCountEl = document.getElementById('foot-count');
const hintEl = document.getElementById('hint');
const addBtn = document.getElementById('add');

/* ------------------------------------------------------------------ */
/*  state                                                              */
/* ------------------------------------------------------------------ */
const state = {
  fieldOn: false,
  viscosity: 0.62,
  gravity: 1,
  shapeMemory: 0.25,
  showMesh: false,
  introActive: true
};

let resetCount = 0;
let addReadyAt = 0;
let userTouchedField = false;
let autoArmed = false;
let dropIndex = 0;
let closeAt = 0;
let autoAt = 0;

const sim = new Sim(W, H, { seed: baseSeed, stones: 0, warmup: 0 });
sim.viscosity = state.viscosity;
sim.gravity = state.gravity;

/* ------------------------------------------------------------------ */
/*  canvas / view                                                      */
/* ------------------------------------------------------------------ */
let dpr = 1;
let vw = 0;
let vh = 0;
let view = { scale: 1, ox: 0, oy: 0 };
let bgCanvas = null;

function computeView() {
  const narrow = vw <= 940;
  const panelW = narrow ? 0 : 366;
  const reservedBottom = narrow ? Math.min(vh * 0.44, 380) : 0;
  const topPad = narrow ? 92 : 164;
  const availW = vw - panelW - (narrow ? 24 : 72);
  const availH = vh - topPad - reservedBottom - (narrow ? 12 : 54);
  const scale = Math.max(0.14, Math.min(availW / (W + 44), availH / (H + 44)));
  const ox = (narrow ? 12 : 36) + (availW - W * scale) / 2;
  const oy = topPad + (availH - H * scale) / 2;
  view = { scale, ox, oy };
  layoutShapeTray();
}

function layoutShapeTray() {
  const tray = document.getElementById('shape-tray');
  if (!tray) return;
  tray.style.left = (view.ox + W * view.scale * 0.5) + 'px';
  tray.style.top = Math.max(8, view.oy - 60) + 'px';
}

function screenToWorld(sx, sy) {
  const x = (sx - view.ox) / view.scale;
  const y = (sy - view.oy) / view.scale;
  if (x < -2 || x > W + 2 || y < -2 || y > H + 2) return null;
  return { x, y };
}

/* ------------------------------------------------------------------ */
/*  background cache                                                   */
/* ------------------------------------------------------------------ */
function makeGrainTile() {
  const c = document.createElement('canvas');
  c.width = 180;
  c.height = 180;
  const g = c.getContext('2d');
  const img = g.createImageData(180, 180);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 90 + Math.random() * 150;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = Math.random() * 15;
  }
  g.putImageData(img, 0, 0);
  return c;
}
const grainTile = makeGrainTile();

function buildBackground() {
  bgCanvas = document.createElement('canvas');
  bgCanvas.width = Math.round(vw * dpr);
  bgCanvas.height = Math.round(vh * dpr);
  const g = bgCanvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  const base = g.createRadialGradient(
    vw * 0.38, vh * 0.08, 0,
    vw * 0.38, vh * 0.08, Math.max(vw, vh) * 0.95
  );
  base.addColorStop(0, '#121920');
  base.addColorStop(0.42, '#0b1015');
  base.addColorStop(1, '#05070a');
  g.fillStyle = base;
  g.fillRect(0, 0, vw, vh);

  // warm accent lower left
  const warm = g.createRadialGradient(vw * 0.04, vh * 1.02, 0, vw * 0.04, vh * 1.02, vw * 0.62);
  warm.addColorStop(0, 'rgba(150, 96, 48, 0.10)');
  warm.addColorStop(0.5, 'rgba(120, 76, 38, 0.035)');
  warm.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = warm;
  g.fillRect(0, 0, vw, vh);

  // cool accent upper right
  const cool = g.createRadialGradient(vw * 0.98, vh * 0.02, 0, vw * 0.98, vh * 0.02, vw * 0.55);
  cool.addColorStop(0, 'rgba(48, 120, 128, 0.12)');
  cool.addColorStop(0.55, 'rgba(38, 92, 102, 0.035)');
  cool.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = cool;
  g.fillRect(0, 0, vw, vh);

  // grain
  const pat = g.createPattern(grainTile, 'repeat');
  if (pat) {
    g.globalAlpha = 0.5;
    g.fillStyle = pat;
    g.fillRect(0, 0, vw, vh);
    g.globalAlpha = 1;
  }

  // vignette
  const vig = g.createRadialGradient(
    vw * 0.5, vh * 0.46, Math.min(vw, vh) * 0.22,
    vw * 0.5, vh * 0.46, Math.max(vw, vh) * 0.78
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.62)');
  g.fillStyle = vig;
  g.fillRect(0, 0, vw, vh);

  // faint horizontal console lines
  g.globalAlpha = 0.05;
  g.strokeStyle = '#7fe8d8';
  g.lineWidth = 1;
  for (let y = vh * 0.5; y < vh; y += 4) {
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(vw, y + 0.5);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function resize() {
  dpr = Math.min(1.75, window.devicePixelRatio || 1);
  vw = window.innerWidth;
  vh = window.innerHeight;
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  canvas.style.width = vw + 'px';
  canvas.style.height = vh + 'px';
  computeView();
  buildBackground();
}
window.addEventListener('resize', resize);

/* ------------------------------------------------------------------ */
/*  helpers                                                            */
/* ------------------------------------------------------------------ */
function pathRoundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function smoothClosedPath(poly, M) {
  const p = new Path2D();
  p.moveTo(poly[0], poly[1]);
  for (let i = 1; i < M; i++) p.lineTo(poly[i * 2], poly[i * 2 + 1]);
  p.closePath();
  return p;
}

function polyInfo(poly, M) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < M; i++) {
    const x = poly[i * 2], y = poly[i * 2 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const j = (i + 1) % M;
    const x2 = poly[j * 2], y2 = poly[j * 2 + 1];
    const f = x * y2 - x2 * y;
    a += f;
    cx += (x + x2) * f;
    cy += (y + y2) * f;
  }
  a *= 0.5;
  if (Math.abs(a) > 1) {
    cx /= 6 * a;
    cy /= 6 * a;
  } else {
    cx = (minX + maxX) * 0.5;
    cy = (minY + maxY) * 0.5;
  }
  return {
    minX, minY, maxX, maxY,
    w: maxX - minX,
    h: maxY - minY,
    cx, cy, area: a
  };
}

function plural(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

/* ------------------------------------------------------------------ */
/*  body visual cache                                                  */
/* ------------------------------------------------------------------ */
function prepareBody(b) {
  b._M = b.N;
  b._poly = new Float32Array(b._M * 2);
  b._ring = new Float32Array(b._M * 4 * 2);
  b._buckets = Array.from({ length: COLORS }, () => []);
  b._colors = [];
  const p = b.palette;
  for (let i = 0; i < COLORS; i++) {
    const l = clamp(p.l - 15 + (i / (COLORS - 1)) * 30, 7, 91);
    b._colors.push('hsl(' + p.h + ', ' + p.s + '%, ' + l.toFixed(1) + '%)');
  }
  b._dot = 'hsl(' + p.h + ', ' + Math.max(20, p.s) + '%, ' + Math.min(70, p.l + 9) + '%)';
  const rnd = mulberry32((b.seed || 1) >>> 0);
  b._jit = new Float32Array(512);
  for (let i = 0; i < 512; i++) b._jit[i] = rnd() - 0.5;
  b._prepared = true;
  b._preparedN = b.N;
}

/* ------------------------------------------------------------------ */
/*  stone drawing                                                      */
/* ------------------------------------------------------------------ */
const LX = -0.55;
const LY = -0.835;

function hash2(x, y, s) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, s) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s);
  const b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s);
  const d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

function drawFloorShadow(b, info) {
  const gap = Math.max(0, H - info.maxY);
  const alpha = 0.42 * Math.exp(-gap / 130);
  if (alpha < 0.012) return;
  const rad = Math.max(24, info.w * 0.46);
  const y = H - 3;
  const g = ctx.createRadialGradient(info.cx, y, 0, info.cx, y, rad);
  g.addColorStop(0, 'rgba(0,0,0,' + alpha.toFixed(3) + ')');
  g.addColorStop(0.55, 'rgba(0,0,0,' + (alpha * 0.55).toFixed(3) + ')');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(info.cx, y, rad, 12 + gap * 0.05, 0, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

function drawStone(b, t) {
  if (!b._prepared || b._preparedN !== b.N) prepareBody(b);
  const M = b._M;
  const poly = b._poly;
  for (let i = 0; i < M; i++) {
    poly[i * 2] = b.px[i];
    poly[i * 2 + 1] = b.py[i];
  }
  const info = polyInfo(poly, M);
  const path = smoothClosedPath(poly, M);
  const field = sim.field;
  const meshPath = state.showMesh ? new Path2D() : null;

  // Smooth body fill: one radial gradient instead of per-triangle shading.
  const radius = Math.max(info.w, info.h) * 0.5;
  const gx = info.cx + LX * radius * 0.85;
  const gy = info.cy + LY * radius * 0.85;
  const fill = ctx.createRadialGradient(gx, gy, radius * 0.02, info.cx, info.cy, radius * 1.15);
  fill.addColorStop(0, b._colors[9]);
  fill.addColorStop(0.45, b._colors[6]);
  fill.addColorStop(1, b._colors[2]);

  // soft contact shadow + gradient fill
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.38)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = fill;
  ctx.fill(path);
  ctx.restore();

  // inner mesh geometry: four concentric rings, no single center point
  const rings = b._ring;
  const ts = [0.26, 0.5, 0.75, 1];
  for (let k = 0; k < 4; k++) {
    const tt = ts[k];
    for (let i = 0; i < M; i++) {
      const o = (k * M + i) * 2;
      rings[o] = info.cx + (poly[i * 2] - info.cx) * tt;
      rings[o + 1] = info.cy + (poly[i * 2 + 1] - info.cy) * tt;
    }
  }

  const addTri = (x1, y1, x2, y2, x3, y3) => {
    if (meshPath) {
      meshPath.moveTo(x1, y1);
      meshPath.lineTo(x2, y2);
      meshPath.lineTo(x3, y3);
      meshPath.closePath();
    }
  };

  // strips between the four rings
  for (let k = 0; k < 3; k++) {
    const offA = k * M;
    const offB = (k + 1) * M;
    for (let i = 0; i < M; i++) {
      const j = (i + 1) % M;
      const ax = rings[(offA + i) * 2], ay = rings[(offA + i) * 2 + 1];
      const bx = rings[(offA + j) * 2], by = rings[(offA + j) * 2 + 1];
      const dx = rings[(offB + i) * 2], dy = rings[(offB + i) * 2 + 1];
      const ex = rings[(offB + j) * 2], ey = rings[(offB + j) * 2 + 1];
      addTri(ax, ay, bx, by, dx, dy);
      addTri(bx, by, ex, ey, dx, dy);
    }
  }

  // facets, clipped to the body
  ctx.save();
  ctx.clip(path);

  if (meshPath) {
    meshPath.moveTo(rings[0], rings[1]);
    for (let i = 1; i < M; i++) meshPath.lineTo(rings[i * 2], rings[i * 2 + 1]);
    meshPath.closePath();
  }

  // rounded edge shading
  const vg = ctx.createRadialGradient(info.cx, info.cy, radius * 0.3, info.cx, info.cy, radius * 1.06);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.62, 'rgba(0,0,0,0.02)');
  vg.addColorStop(1, 'rgba(0,0,0,0.24)');
  ctx.fillStyle = vg;
  ctx.fillRect(info.minX - 4, info.minY - 4, info.w + 8, info.h + 8);

  // specular sheen
  const hx = info.cx - info.w * 0.2;
  const hy = info.minY + info.h * 0.2;
  const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, Math.max(info.w, info.h) * 0.78);
  hg.addColorStop(0, 'rgba(255,255,255,0.13)');
  hg.addColorStop(0.32, 'rgba(255,255,255,0.035)');
  hg.addColorStop(0.75, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(info.minX - 4, info.minY - 4, info.w + 8, info.h + 8);

  // bottom shading
  const bg = ctx.createLinearGradient(0, info.cy, 0, info.maxY);
  bg.addColorStop(0, 'rgba(0,0,0,0)');
  bg.addColorStop(0.65, 'rgba(0,0,0,0.05)');
  bg.addColorStop(1, 'rgba(0,0,0,0.30)');
  ctx.fillStyle = bg;
  ctx.fillRect(info.minX - 4, info.minY - 4, info.w + 8, info.h + 8);

  // interior mesh
  if (state.showMesh) {
    ctx.strokeStyle = 'rgba(255,255,255,0.030)';
    ctx.lineWidth = 0.5;
    ctx.stroke(meshPath);

    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < M; i++) {
        const o = (k * M + i) * 2;
        ctx.rect(rings[o] - 0.5, rings[o + 1] - 0.5, 1.0, 1.0);
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.11)';
    ctx.fill();
  }
  ctx.restore();

  // outline
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = 1.6;
  ctx.stroke(path);
  ctx.strokeStyle = 'rgba(255,255,255,0.075)';
  ctx.lineWidth = 0.9;
  ctx.stroke(path);
  ctx.strokeStyle = b.palette.rim;
  ctx.globalAlpha = 0.26;
  ctx.lineWidth = 0.6;
  ctx.stroke(path);
  ctx.restore();

  if (field > 0.02) {
    ctx.save();
    ctx.strokeStyle = 'rgba(130,240,224,' + (0.10 * field).toFixed(3) + ')';
    ctx.lineWidth = 5;
    ctx.shadowColor = 'rgba(110,231,215,0.8)';
    ctx.shadowBlur = 12 * field;
    ctx.stroke(path);
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ */
/*  box                                                               */
/* ------------------------------------------------------------------ */
function drawBoxBase(t) {
  const T = 18;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 80;
  ctx.shadowOffsetY = 40;
  pathRoundRect(ctx, -T, -T, W + T * 2, H + T * 2, 18);
  ctx.fillStyle = '#161b22';
  ctx.fill();
  ctx.restore();

  const fg = ctx.createLinearGradient(0, -T, 0, H + T);
  fg.addColorStop(0, '#54707a');
  fg.addColorStop(0.07, '#314b55');
  fg.addColorStop(0.5, '#1b2d35');
  fg.addColorStop(1, '#0b1419');
  pathRoundRect(ctx, -T, -T, W + T * 2, H + T * 2, 18);
  ctx.fillStyle = fg;
  ctx.fill();

  // top bevel highlight
  ctx.beginPath();
  ctx.moveTo(-T + 8, -T + 1.5);
  ctx.lineTo(W + T - 8, -T + 1.5);
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // glass rim and opening
  const rim = ctx.createLinearGradient(0, -T, 0, -T + 12);
  rim.addColorStop(0, 'rgba(220,255,250,0.48)');
  rim.addColorStop(0.45, 'rgba(120,230,215,0.12)');
  rim.addColorStop(1, 'rgba(120,230,215,0)');
  ctx.fillStyle = rim;
  ctx.fillRect(-T + 2, -T, W + 2 * T - 4, 12);
  ctx.beginPath();
  ctx.moveTo(0, 0.5);
  ctx.lineTo(W, 0.5);
  ctx.strokeStyle = 'rgba(200,255,248,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // interior
  const ig = ctx.createLinearGradient(0, 0, 0, H);
  ig.addColorStop(0, '#0f1b21');
  ig.addColorStop(0.55, '#0a1218');
  ig.addColorStop(1, '#060d11');
  ctx.fillStyle = ig;
  ctx.fillRect(0, 0, W, H);

  // blueprint grid
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(190,220,230,0.032)';
  ctx.beginPath();
  for (let x = 50; x < W; x += 50) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 50; y < H; y += 50) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(190,220,230,0.055)';
  ctx.beginPath();
  for (let x = 100; x < W; x += 100) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 100; y < H; y += 100) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();

  // glass wall highlights
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  const lh = ctx.createLinearGradient(0, 0, 46, 0);
  lh.addColorStop(0, 'rgba(190,255,245,0.11)');
  lh.addColorStop(0.45, 'rgba(190,255,245,0.025)');
  lh.addColorStop(1, 'rgba(190,255,245,0)');
  ctx.fillStyle = lh;
  ctx.fillRect(0, 0, 46, H);
  const rh = ctx.createLinearGradient(W, 0, W - 46, 0);
  rh.addColorStop(0, 'rgba(190,255,245,0.09)');
  rh.addColorStop(0.45, 'rgba(190,255,245,0.02)');
  rh.addColorStop(1, 'rgba(190,255,245,0)');
  ctx.fillStyle = rh;
  ctx.fillRect(W - 46, 0, 46, H);
  ctx.restore();

  // glass base
  const bg = ctx.createLinearGradient(0, H, 0, H + T);
  bg.addColorStop(0, 'rgba(120,220,205,0.18)');
  bg.addColorStop(0.35, 'rgba(15,30,36,0.9)');
  bg.addColorStop(1, 'rgba(5,12,15,0.95)');
  ctx.fillStyle = bg;
  ctx.fillRect(-T, H, W + 2 * T, T);
  ctx.beginPath();
  ctx.moveTo(-T + 4, H - 1.5);
  ctx.lineTo(W + T - 4, H - 1.5);
  ctx.strokeStyle = 'rgba(190,255,245,0.22)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // instrument labels
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.font = '600 8px ' + MONO;
  ctx.textAlign = 'left';
  ctx.fillText('SOFT-STONE / 05', 18, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fillText('VERTICAL GLASS  ·  ' + W + ' × ' + H, 18, 40);

  const field = sim.field;
  ctx.textAlign = 'right';
  ctx.fillStyle = field > 0.05
    ? 'rgba(150,255,238,' + (0.34 + 0.36 * field).toFixed(3) + ')'
    : 'rgba(255,255,255,0.16)';
  ctx.fillText(field > 0.05 ? 'VISCOUS · ON' : 'VISCOUS · OFF', W - 18, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillText('VISC ' + Math.round(state.viscosity * 100) + '  ·  G ' + state.gravity.toFixed(1), W - 18, 40);
  ctx.textAlign = 'left';
}

/* field haze and rising motes */
const motes = [];
for (let i = 0; i < 30; i++) {
  motes.push({
    x: Math.random() * W,
    y: Math.random() * H,
    sp: 9 + Math.random() * 22,
    ph: Math.random() * TAU,
    r: 0.6 + Math.random() * 1.5
  });
}
const glowSprite = (function () {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, 'rgba(210,255,248,1)');
  rg.addColorStop(0.28, 'rgba(120,240,220,0.55)');
  rg.addColorStop(1, 'rgba(90,220,200,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 64, 64);
  return c;
})();

function drawField(t) {
  const field = sim.field;
  if (field < 0.015) return;

  // ambient wash
  const g = ctx.createRadialGradient(W * 0.5, H * 0.12, 0, W * 0.5, H * 0.12, H * 1.15);
  g.addColorStop(0, 'rgba(70,210,195,' + (0.04 * field).toFixed(3) + ')');
  g.addColorStop(0.55, 'rgba(50,160,160,' + (0.018 * field).toFixed(3) + ')');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // edge glow
  const eg = 46;
  const sides = [
    [0, 0, W, eg, 0, 0, 0, eg],
    [0, H - eg, W, eg, 0, H, 0, H - eg],
    [0, 0, eg, H, 0, 0, eg, 0],
    [W - eg, 0, eg, H, W, 0, W - eg, 0]
  ];
  for (const s of sides) {
    const lg = ctx.createLinearGradient(s[4], s[5], s[6], s[7]);
    lg.addColorStop(0, 'rgba(110,231,215,' + (0.10 * field).toFixed(3) + ')');
    lg.addColorStop(1, 'rgba(110,231,215,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(s[0], s[1], s[2], s[3]);
  }

  // motes
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const m of motes) {
    const y = ((m.y - t * m.sp) % H + H) % H;
    const x = m.x + Math.sin(t * 0.45 + m.ph) * 12;
    const a = field * (0.13 + 0.11 * (0.5 + 0.5 * Math.sin(t * 1.7 + m.ph)));
    if (a <= 0.005) continue;
    const s = m.r * 9;
    ctx.globalAlpha = Math.min(0.28, a);
    ctx.drawImage(glowSprite, x - s, y - s, s * 2, s * 2);
  }
  ctx.restore();
}

function drawInnerShadow() {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  const d = 34;
  const top = ctx.createLinearGradient(0, 0, 0, d);
  top.addColorStop(0, 'rgba(0,0,0,0.48)');
  top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, d);
  const bot = ctx.createLinearGradient(0, H, 0, H - d);
  bot.addColorStop(0, 'rgba(0,0,0,0.5)');
  bot.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bot;
  ctx.fillRect(0, H - d, W, d);
  const left = ctx.createLinearGradient(0, 0, d, 0);
  left.addColorStop(0, 'rgba(0,0,0,0.44)');
  left.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, d, H);
  const right = ctx.createLinearGradient(W, 0, W - d, 0);
  right.addColorStop(0, 'rgba(0,0,0,0.44)');
  right.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = right;
  ctx.fillRect(W - d, 0, d, H);
  ctx.restore();
}

function drawBoxOverlay(t) {
  const field = sim.field;

  // bezel
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);

  if (field > 0.01) {
    ctx.save();
    ctx.strokeStyle = 'rgba(120,240,220,' + (0.22 * field).toFixed(3) + ')';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(110,231,215,0.8)';
    ctx.shadowBlur = 24 * field;
    ctx.strokeRect(1, 1, W - 2, H - 2);
    ctx.restore();
  }

  // glass rim glints
  ctx.strokeStyle = 'rgba(190,255,245,0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(2, 1.5);
  ctx.lineTo(W - 2, 1.5);
  ctx.stroke();
}

/* ------------------------------------------------------------------ */
/*  frame                                                             */
/* ------------------------------------------------------------------ */
function render(t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (bgCanvas) ctx.drawImage(bgCanvas, 0, 0);
  else {
    ctx.fillStyle = '#07090c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, view.ox * dpr, view.oy * dpr);

  drawBoxBase(t);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  drawInnerShadow();
  drawField(t);

  const order = sim.bodies.slice().sort((a, b) => b.restTotalArea - a.restTotalArea);
  for (const b of order) {
    if (!b._prepared || b._preparedN !== b.N) prepareBody(b);
    const info = polyInfo(b.resample(b._M, b._poly), b._M);
    drawFloorShadow(b, info);
  }
  for (const b of order) drawStone(b, t);
  ctx.restore();

  drawBoxOverlay(t);
}

/* ------------------------------------------------------------------ */
/*  HUD                                                               */
/* ------------------------------------------------------------------ */
function dotColor(b) {
  return 'hsl(' + b.palette.h + ', ' + Math.max(20, b.palette.s) + '%, ' + Math.min(70, b.palette.l + 9) + '%)';
}

function rebuildVolumes() {
  volRowsEl.textContent = '';
  sim.bodies.forEach((b, i) => {
    if (!b._prepared) prepareBody(b);
    const row = document.createElement('div');
    row.className = 'vol-row';
    const dot = document.createElement('span');
    dot.className = 'vol-dot';
    dot.style.background = dotColor(b);
    dot.style.color = dotColor(b);
    const name = document.createElement('span');
    name.className = 'vol-name';
    name.textContent = String(i + 1).padStart(2, '0') + ' · ' + b.palette.name;
    const pct = document.createElement('span');
    pct.className = 'vol-pct';
    pct.textContent = '100.0%';
    row.appendChild(dot);
    row.appendChild(name);
    row.appendChild(pct);
    volRowsEl.appendChild(row);
    b._volEl = pct;
  });
  updateVolumes();
  updateAddButton();
}

function updateVolumes() {
  let cur = 0;
  let rest = 0;
  for (const b of sim.bodies) {
    const pct = (100 * b.stats.areaNow) / b.restTotalArea;
    cur += b.stats.areaNow;
    rest += b.restTotalArea;
    if (b._volEl) {
      b._volEl.textContent = pct.toFixed(1) + '%';
      b._volEl.style.color = Math.abs(pct - 100) > 0.8 ? '#f1c27d' : '#e6edf4';
    }
  }
  const total = rest > 0 ? (100 * cur) / rest : 100;
  volTotalEl.textContent = total.toFixed(1) + '%';
  volTotalEl.style.color = Math.abs(total - 100) > 0.8 ? '#f1c27d' : '';
  const n = sim.bodies.length;
  footCountEl.textContent = n + ' ' + plural(n, 'камень', 'камня', 'камней') + ' · ' + sim.totalParticles() + ' вершин';
}

function updateAddButton() {
  addBtn.disabled = sim.bodies.length >= sim.maxBodies || performance.now() < addReadyAt;
}

/* ------------------------------------------------------------------ */
/*  field / ui                                                        */
/* ------------------------------------------------------------------ */
function setFieldUI() {
  switchEl.setAttribute('aria-checked', state.fieldOn ? 'true' : 'false');
  fieldStateEl.textContent = state.fieldOn ? 'включена' : 'выключена';
  fieldStateEl.classList.toggle('on', state.fieldOn);
  panel.classList.toggle('is-live', state.fieldOn);
  fieldDescEl.textContent = state.fieldOn
    ? 'Камни текут: вязкость гасит скорость, объём сохраняется.'
    : 'Пять разных камней. Включите вязкость — или дождитесь автоматического включения.';
  let hint;
  if (state.fieldOn) {
    hint = 'Двигайте курсором — <b>размешать</b> · клик — толчок';
  } else if (state.introActive) {
    hint = 'Камни падают · вязкость включится после остановки';
  } else if (autoArmed) {
    hint = 'Вязкость включится автоматически · <b>или переключателем</b>';
  } else {
    hint = 'Включите <b>вязкость</b>, чтобы камни потекли';
  }
  hintEl.innerHTML = hint;
}

function setField(on, byUser) {
  state.fieldOn = on;
  sim.setField(on);
  if (byUser) {
    userTouchedField = true;
    autoAt = 0;
    autoArmed = false;
  }
  setFieldUI();
}

switchEl.addEventListener('click', () => setField(!state.fieldOn, true));

/* ------------------------------------------------------------------ */
/*  controls                                                          */
/* ------------------------------------------------------------------ */
function sliderFill(el) {
  const pct = ((el.value - el.min) / (el.max - el.min)) * 100;
  el.style.setProperty('--fill', pct + '%');
}

viscEl.addEventListener('input', () => {
  state.viscosity = Number(viscEl.value) / 100;
  sim.viscosity = state.viscosity;
  viscOut.textContent = String(Math.round(state.viscosity * 100));
  sliderFill(viscEl);
});

gravEl.addEventListener('input', () => {
  state.gravity = Number(gravEl.value) / 100;
  sim.gravity = state.gravity;
  gravOut.textContent = state.gravity.toFixed(1) + ' g';
  sliderFill(gravEl);
});

shapeEl.addEventListener('input', () => {
  state.shapeMemory = Number(shapeEl.value) / 100;
  sim.params.shapeFluid = state.shapeMemory * 0.006;
  shapeOut.textContent = Math.round(state.shapeMemory * 100) + '%';
  sliderFill(shapeEl);
});

meshEl.addEventListener('change', () => {
  state.showMesh = meshEl.checked;
});

document.getElementById('reset').addEventListener('click', resetScene);
document.getElementById('shake').addEventListener('click', () => {
  sim.shake(460);
});
addBtn.addEventListener('click', () => {
  if (performance.now() < addReadyAt) return;
  if (sim.bodies.length >= sim.maxBodies) return;
  const b = sim.addStone();
  if (!b) return;
  addReadyAt = performance.now() + 700;
  prepareBody(b);
  rebuildVolumes();
  setTimeout(updateAddButton, 700);
});

const SHAPE_RADII = {
  rect: 104, square: 96, plank: 100,
  triangle: 106, right: 100, G: 100
};
const shapeTrayEl = document.getElementById('shape-tray');
shapeTrayEl.addEventListener('click', (e) => {
  const btn = e.target.closest ? e.target.closest('.shape-btn') : null;
  if (!btn) return;
  if (sim.bodies.length >= sim.maxBodies) return;
  const kind = btn.dataset.shape;
  const radius = SHAPE_RADII[kind] || 100;
  const x = W * 0.5 + (sim.rng() - 0.5) * W * 0.36;
  const b = sim.spawnStoneAt(x, -160, radius, kind);
  if (!b) return;
  prepareBody(b);
  rebuildVolumes();
  btn.blur();
});

function resetScene() {
  resetCount++;
  startIntro();
}

/* ------------------------------------------------------------------ */
/*  pointer                                                           */
/* ------------------------------------------------------------------ */
const pointer = { down: false, x: 0, y: 0, moved: 0 };

canvas.addEventListener('pointerdown', (e) => {
  const p = screenToWorld(e.clientX, e.clientY);
  if (!p) return;
  pointer.down = true;
  pointer.x = p.x;
  pointer.y = p.y;
  pointer.moved = 0;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
});

canvas.addEventListener('pointermove', (e) => {
  if (!pointer.down) return;
  const p = screenToWorld(e.clientX, e.clientY);
  if (!p) return;
  const dx = p.x - pointer.x;
  const dy = p.y - pointer.y;
  const dist = Math.hypot(dx, dy);
  pointer.moved += dist;
  if (dist > 1.2) {
    const len = Math.max(1e-4, dist);
    const power = Math.min(38, dist) * 5.2;
    const r = 92;
    for (const b of sim.bodies) {
      for (let i = 0; i < b.N; i++) {
        const ax = b.px[i] - p.x;
        const ay = b.py[i] - p.y;
        const d = Math.hypot(ax, ay);
        if (d >= r) continue;
        const f = (1 - d / r) * power;
        b.vx[i] += (dx / len) * f;
        b.vy[i] += (dy / len) * f;
      }
    }
  }
  pointer.x = p.x;
  pointer.y = p.y;
});

function endPointer(e) {
  if (!pointer.down) return;
  pointer.down = false;
  if (pointer.moved < 5) {
    sim.applyImpulse(pointer.x, pointer.y, 118, 300);
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', () => { pointer.down = false; });
canvas.addEventListener('pointerleave', () => { if (!pointer.down) return; });

/* ------------------------------------------------------------------ */
/*  original scene: five different stones fall, then viscosity        */
/* ------------------------------------------------------------------ */
function startIntro() {
  sim.seed = baseSeed + resetCount * 7919;
  sim.reset(0, 0);
  sim.topOpen = true;
  sim.viscosity = state.viscosity;
  sim.gravity = state.gravity;
  sim.field = 0;
  sim.fieldTarget = 0;
  state.fieldOn = false;
  state.introActive = true;
  userTouchedField = false;
  autoArmed = false;
  dropIndex = 0;
  closeAt = 0;
  autoAt = 0;
  rebuildVolumes();
  setFieldUI();
}

function updateIntro() {
  if (dropIndex < DROP_SPECS.length &&
      sim.time >= dropIndex * (DROP_INTERVAL / 1000) - 1e-9) {
    const spec = DROP_SPECS[dropIndex];
    dropIndex++;
    const stone = sim.spawnStoneAt(W * 0.5 + spec.dx, spec.y, spec.r);
    prepareBody(stone);
    rebuildVolumes();
    if (dropIndex === DROP_SPECS.length) {
      state.introActive = false;
      autoArmed = true;
      autoAt = sim.time + 5.0;
      setFieldUI();
    }
  }
  if (autoAt && sim.time >= autoAt) {
    autoAt = 0;
    if (!userTouchedField && !state.fieldOn) setField(true, false);
  }
}

/* ------------------------------------------------------------------ */
/*  boot                                                              */
/* ------------------------------------------------------------------ */
resize();
sliderFill(viscEl);
sliderFill(gravEl);
sliderFill(shapeEl);
meshEl.checked = state.showMesh;
viscOut.textContent = String(Math.round(state.viscosity * 100));
gravOut.textContent = state.gravity.toFixed(1) + ' g';
shapeOut.textContent = Math.round(state.shapeMemory * 100) + '%';
sim.params.shapeFluid = state.shapeMemory * 0.006;
startIntro();

let last = performance.now();
let accum = 0;
let hudStamp = 0;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  accum += dt;
  let guard = 0;
  while (accum >= 1 / 60 && guard < 4) {
    sim.step(1 / 60);
    accum -= 1 / 60;
    guard++;
  }
  if (guard === 4) accum = 0;

  let topologyChanged = false;
  for (const b of sim.bodies) {
    if (!b._prepared || b._preparedN !== b.N) {
      prepareBody(b);
      topologyChanged = true;
    }
  }
  if (topologyChanged) rebuildVolumes();

  updateIntro();
  render(now / 1000);

  if (now - hudStamp > 130) {
    hudStamp = now;
    updateVolumes();
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

})();
