/* =========================================================================
   SOFT STONES — physics core
   Boundary-only pressure soft bodies (position based dynamics).
   Each stone is a closed loop of connected particles with a global area
   (volume) constraint, weak cohesive edges and surface smoothing.
   ========================================================================= */
(function () {
'use strict';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- convex hull (monotone chain, CCW) ---------- */
function convexHull(points) {
  const p = points.slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

function polygonCentroid(pts) {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) return { x: 0, y: 0 };
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/* ---------- procedural stone outline (convex, boulder-like) ---------- */
/* Random convex stone with 3..8 visual corners.  The hull is stretched,
   rotated and then resampled along its edges to 96 simulation points, so
   the rendered shape has only the hull corners as visible vertices. */
function makeOutline(radius, rng, kind) {
  if (kind) return makeSimpleOutline(kind, radius);
  const aspect = 0.48 + rng() * 0.80;
  const rot = rng() * TAU;
  const target = 3 + Math.floor(rng() * 6); // 3..8
  let hull = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const pts = [];
    for (let k = 0; k < target; k++) {
      const a = (k / target) * TAU + (rng() - 0.5) * (TAU / target) * 0.65;
      const rr = radius * (0.72 + rng() * 0.46);
      pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr * aspect });
    }
    const h = convexHull(pts);
    if (h.length >= 3 && h.length <= 8) { hull = h; break; }
    if (!hull) hull = h;
  }
  if (!hull || hull.length < 3) {
    const a = rng() * TAU;
    hull = [
      { x: Math.cos(a) * radius, y: Math.sin(a) * radius * aspect },
      { x: Math.cos(a + 2.1) * radius, y: Math.sin(a + 2.1) * radius * aspect },
      { x: Math.cos(a + 4.2) * radius, y: Math.sin(a + 4.2) * radius * aspect }
    ];
  }
  let pts = subdividePolygon(hull, 96);
  const c = polygonCentroid(pts);
  const co = Math.cos(rot), si = Math.sin(rot);
  for (const p of pts) {
    const x = p.x - c.x, y = p.y - c.y;
    p.x = co * x - si * y;
    p.y = si * x + co * y;
  }
  if (polygonArea(pts) < 0) pts.reverse();
  return pts;
}

/* Explicit shapes for the clickable tray above the glass.  They keep
   their visible corners sharp; the extra points are subdivisions. */
function makeSimpleOutline(kind, radius) {
  let hull;
  const r = radius;
  if (kind === 'square') {
    const s = r * 1.7;
    hull = [{ x: -s / 2, y: -s / 2 }, { x: s / 2, y: -s / 2 },
            { x: s / 2, y: s / 2 }, { x: -s / 2, y: s / 2 }];
  } else if (kind === 'plank') {
    const w = r * 2.5, h = r * 0.8;
    hull = [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 },
            { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
  } else if (kind === 'triangle') {
    hull = [{ x: 0, y: -r }, { x: r * 0.95, y: r * 0.85 },
            { x: -r * 0.95, y: r * 0.85 }];
  } else if (kind === 'right') {
    hull = [{ x: -r * 0.95, y: -r * 0.8 }, { x: r * 0.95, y: -r * 0.8 },
            { x: -r * 0.95, y: r * 0.9 }];
  } else if (kind === 'G') {
    const w = r * 1.9, h = r * 1.9, t = r * 0.65;
    hull = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: t },
            { x: t, y: t }, { x: t, y: h }, { x: 0, y: h }];
  } else {
    const w = r * 2.1, h = r * 1.25;
    hull = [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 },
            { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
  }
  let pts = subdividePolygon(hull, 96);
  const c = polygonCentroid(pts);
  for (const p of pts) { p.x -= c.x; p.y -= c.y; }
  if (polygonArea(pts) < 0) pts.reverse();
  return pts;
}

function makeRectOutline(radius, rng) {
  const aspect = 0.78 + rng() * 0.38;
  const base = radius * (1.0 + rng() * 0.08);
  const a = base;
  const b = base * aspect;
  const power = 5.5 + rng() * 3.5;
  const rot = rng() * TAU;
  const co = Math.cos(rot), si = Math.sin(rot);
  const n = 96;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * TAU;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const ex = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / power);
    const ey = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / power);
    const x = ex * a, y = ey * b;
    pts.push({ x: co * x - si * y, y: si * x + co * y });
  }
  const c = polygonCentroid(pts);
  for (const p of pts) { p.x -= c.x; p.y -= c.y; }
  if (polygonArea(pts) < 0) pts.reverse();
  softenCorners(pts, 0.14, 0.6);
  return pts;
}

/* Small fillet at creation: sharp corners become slightly rounded. */
function softenCorners(points, amount, threshold) {
  const n = points.length;
  const out = points.map(p => ({ x: p.x, y: p.y }));
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const ux = points[i].x - points[a].x, uy = points[i].y - points[a].y;
    const vx = points[b].x - points[i].x, vy = points[b].y - points[i].y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-9 || lv < 1e-9) continue;
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
    const turn = Math.acos(dot);
    if (turn <= threshold) continue;
    const mx = (points[a].x + points[b].x) * 0.5;
    const my = (points[a].y + points[b].y) * 0.5;
    const w = amount * Math.min(1, (turn - threshold) / 0.9);
    out[i].x += (mx - points[i].x) * w;
    out[i].y += (my - points[i].y) * w;
  }
  for (let i = 0; i < n; i++) {
    points[i].x = out[i].x;
    points[i].y = out[i].y;
  }
}

/* Subdivide a polygon while keeping its corners as vertices. */
function subdividePolygon(points, targetN) {
  const n = points.length;
  const lens = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    lens[i] = Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y);
    total += lens[i];
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const count = Math.max(1, Math.round((lens[i] / total) * targetN));
    for (let k = 0; k < count; k++) {
      const t = k / count;
      out.push({
        x: points[i].x + (points[j].x - points[i].x) * t,
        y: points[i].y + (points[j].y - points[i].y) * t
      });
    }
  }
  return out;
}

/* Chaikin corner cutting: a small, explicit fillet for L-shaped stones. */
function roundPolygon(points, t, passes) {
  let pts = points;
  for (let pass = 0; pass < passes; pass++) {
    const n = pts.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      out.push({
        x: pts[i].x * (1 - t) + pts[j].x * t,
        y: pts[i].y * (1 - t) + pts[j].y * t
      });
      out.push({
        x: pts[i].x * t + pts[j].x * (1 - t),
        y: pts[i].y * t + pts[j].y * (1 - t)
      });
    }
    pts = out;
  }
  return pts;
}

/* Add boundary points where the base profile bends most, within a fixed
   budget (96 points per stone). */
function refineOutline(points, targetN = 96) {
  const n = points.length;
  if (n >= targetN) return points;
  const curv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const ux = points[i].x - points[a].x, uy = points[i].y - points[a].y;
    const vx = points[b].x - points[i].x, vy = points[b].y - points[i].y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-9 || lv < 1e-9) { curv[i] = 0; continue; }
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
    curv[i] = Math.acos(dot);
  }
  const w = new Float32Array(n), acc = new Float32Array(n + 1);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len = Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y);
    w[i] = len * (1 + 2.2 * Math.max(curv[i], curv[j]));
    acc[i] = total;
    total += w[i];
  }
  acc[n] = total;
  const out = new Array(targetN);
  let seg = 0;
  for (let k = 0; k < targetN; k++) {
    const s = (k / targetN) * total;
    while (seg < n - 1 && acc[seg + 1] <= s) seg++;
    const j = (seg + 1) % n;
    const t = w[seg] > 1e-9 ? Math.max(0, Math.min(1, (s - acc[seg]) / w[seg])) : 0;
    out[k] = {
      x: points[seg].x + (points[j].x - points[seg].x) * t,
      y: points[seg].y + (points[j].y - points[seg].y) * t
    };
  }
  return out;
}

function makeCircleOutline(radius, n = 64) {
  const outline = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    outline.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  return outline;
}

const PALETTES = [
  { name: 'Базальт',   h: 208, s: 13, l: 46, rim: '#bcc9d6' },
  { name: 'Песчаник',  h: 33,  s: 30, l: 54, rim: '#f1d8b6' },
  { name: 'Нефрит',    h: 158, s: 21, l: 42, rim: '#b8dfce' },
  { name: 'Гранит',    h: 348, s: 13, l: 51, rim: '#e3c5ca' },
  { name: 'Сланец',    h: 252, s: 18, l: 47, rim: '#c5bee2' },
  { name: 'Охра',      h: 22,  s: 38, l: 48, rim: '#f0c28f' }
];

/* =========================================================================
   Stone — closed boundary loop
   ========================================================================= */
class Stone {
  constructor(outline, cx, cy, palette, seed) {
    this.outline = outline;
    this.palette = palette;
    this.seed = seed;
    const N = outline.length;
    this.N = N;
    this.count = N;

    this.px = new Float32Array(N);
    this.py = new Float32Array(N);
    this.vx = new Float32Array(N);
    this.vy = new Float32Array(N);
    this.prevX = new Float32Array(N);
    this.prevY = new Float32Array(N);
    this.restX = new Float32Array(N);
    this.restY = new Float32Array(N);

    for (let i = 0; i < N; i++) {
      this.px[i] = cx + outline[i].x;
      this.py[i] = cy + outline[i].y;
    }

    this.boundary = new Int32Array(N);
    for (let i = 0; i < N; i++) this.boundary[i] = i;

    // cohesion edges along the loop
    this.edgeA = new Int32Array(N);
    this.edgeB = new Int32Array(N);
    this.edgeRest = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      this.edgeA[i] = i;
      this.edgeB[i] = j;
      this.edgeRest[i] = Math.hypot(this.px[j] - this.px[i], this.py[j] - this.py[i]);
    }
    this.edgeCount = N;

    // logical zero-mass center, connected to every boundary vertex
    this.spokeRest = new Float32Array(N);
    this.centerX = 0;
    this.centerY = 0;

    this.restTotalArea = this.computeArea();
    this.spacing = this.perimeter() / N;
    this.collisionRadius = this.spacing * 0.52;
    this.bakeRestShape();
    this.stats = { areaNow: this.restTotalArea, minEdge: 1, maxEdge: 1, minArea: 1 };
    this.collisionPoly = new Float32Array(2 * 32);
    this.collisionCount = 0;
    this.hull = null;
    this.hullN = 0;

    // invisible base structure: follows the visible points and carries
    // per-vertex signed wedge areas (negative at reflex vertices)
    this.baseX = new Float32Array(N);
    this.baseY = new Float32Array(N);
    this.areaMass = new Float32Array(N);
    this.rawMass = new Float32Array(N);
    this.mass = new Float32Array(N);
    this.invMass = new Float32Array(N);
    this.baseCenterX = 0;
    this.baseCenterY = 0;
    this.rawMassTotal = 0;
    this.avgInvMass = 1;
    this._extContact = false;
    this._hadExtContact = false;
    this._freeVX = 0;
    this._freeVY = 0;
    this.maxN = 160;
    this.syncBase();
    this.recomputeRawMass();
    this.mass.fill(1);
    this.invMass.fill(1);
  }

  computeArea() {
    let a = 0;
    const p = this.px, q = this.py, n = this.N;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += p[i] * q[j] - p[j] * q[i];
    }
    return a * 0.5;
  }

  perimeter() {
    let s = 0;
    const p = this.px, q = this.py, n = this.N;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      s += Math.hypot(p[j] - p[i], q[j] - q[i]);
    }
    return s;
  }

  centroid() {
    let cx = 0, cy = 0;
    for (let i = 0; i < this.N; i++) { cx += this.px[i]; cy += this.py[i]; }
    return { x: cx / this.N, y: cy / this.N };
  }

  syncBase() {
    const n = this.N;
    this.baseX.set(this.px);
    this.baseY.set(this.py);
  }

  /* Insert one boundary point on edge (i, i+1).  The new point lies on
     the current, rest and base edges, so the shape and rest profile are
     unchanged until the solver moves it.  Used for adaptive gap filling. */
  insertBoundaryPoint(edgeIndex, t = 0.5) {
    const n = this.N, i = edgeIndex, j = (i + 1) % n, m = n + 1;
    const px = new Float32Array(m), py = new Float32Array(m);
    const vx = new Float32Array(m), vy = new Float32Array(m);
    const prevX = new Float32Array(m), prevY = new Float32Array(m);
    const restX = new Float32Array(m), restY = new Float32Array(m);
    const baseX = new Float32Array(m), baseY = new Float32Array(m);
    const mass = new Float32Array(m), invMass = new Float32Array(m);
    const areaMass = new Float32Array(m), rawMass = new Float32Array(m);
    const insert = (src, dst, value) => {
      for (let k = 0; k < m; k++) {
        if (k <= i) dst[k] = src[k];
        else if (k === i + 1) dst[k] = value;
        else dst[k] = src[k - 1];
      }
    };
    insert(this.px, px, this.px[i] + (this.px[j] - this.px[i]) * t);
    insert(this.py, py, this.py[i] + (this.py[j] - this.py[i]) * t);
    insert(this.vx, vx, this.vx[i] * (1 - t) + this.vx[j] * t);
    insert(this.vy, vy, this.vy[i] * (1 - t) + this.vy[j] * t);
    insert(this.prevX, prevX, this.prevX[i] * (1 - t) + this.prevX[j] * t);
    insert(this.prevY, prevY, this.prevY[i] * (1 - t) + this.prevY[j] * t);
    insert(this.restX, restX, this.restX[i] * (1 - t) + this.restX[j] * t);
    insert(this.restY, restY, this.restY[i] * (1 - t) + this.restY[j] * t);
    insert(this.baseX, baseX, this.baseX[i] * (1 - t) + this.baseX[j] * t);
    insert(this.baseY, baseY, this.baseY[i] * (1 - t) + this.baseY[j] * t);
    insert(this.mass, mass, 1);
    insert(this.invMass, invMass, 1);
    insert(this.areaMass, areaMass, 0);
    insert(this.rawMass, rawMass, 1e-4);
    this.px = px; this.py = py; this.vx = vx; this.vy = vy;
    this.prevX = prevX; this.prevY = prevY;
    this.restX = restX; this.restY = restY;
    this.baseX = baseX; this.baseY = baseY;
    this.mass = mass; this.invMass = invMass;
    this.areaMass = areaMass; this.rawMass = rawMass;
    this.N = m;
    this.count = m;
    this.boundary = new Int32Array(m);
    this.edgeA = new Int32Array(m);
    this.edgeB = new Int32Array(m);
    this.edgeRest = new Float32Array(m);
    this.edgeCount = m;
    this.spokeRest = new Float32Array(m);
    for (let k = 0; k < m; k++) {
      this.boundary[k] = k;
      this.edgeA[k] = k;
      this.edgeB[k] = (k + 1) % m;
      const l = (k + 1) % m;
      this.edgeRest[k] = Math.hypot(this.restX[l] - this.restX[k], this.restY[l] - this.restY[k]);
    }
    let cx = 0, cy = 0;
    for (let k = 0; k < m; k++) { cx += this.restX[k]; cy += this.restY[k]; }
    cx /= m; cy /= m;
    for (let k = 0; k < m; k++) {
      this.spokeRest[k] = Math.hypot(this.restX[k] - cx, this.restY[k] - cy);
    }
    this.spacing = this.perimeter() / m;
    this.collisionRadius = this.spacing * 0.52;
    this._gx = null; this._gy = null;
    this._prepared = false;
    this._topologyDirty = true;
  }

  /* Signed mass of each vertex = two triangles (center, prev, i) and
     (center, i, next).  Reflex vertices of concave polygons get a
     negative signed value; the signed sum equals the base polygon area. */
  recomputeRawMass() {
    const n = this.N, bx = this.baseX, by = this.baseY;
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += bx[i]; cy += by[i]; }
    cx /= n; cy /= n;
    this.baseCenterX = cx;
    this.baseCenterY = cy;
    let total = 0;
    let signed = 0;
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const t1 = 0.5 * ((bx[a] - cx) * (by[i] - cy) - (by[a] - cy) * (bx[i] - cx));
      const t2 = 0.5 * ((bx[i] - cx) * (by[b] - cy) - (by[i] - cy) * (bx[b] - cx));
      const w = t1 + t2;
      this.areaMass[i] = w;
      signed += w;
      const m = Math.max(1e-4, Math.abs(w));
      this.rawMass[i] = m;
      total += m;
    }
    this.rawMassTotal = total;
    this.baseSignedArea = signed;
  }

  applyMassNorm(norm) {
    const n = this.N;
    const scale = norm > 1e-9 ? 1 / norm : 1;
    let sumInv = 0;
    for (let i = 0; i < n; i++) {
      const m = Math.max(0.25, Math.min(4, this.rawMass[i] * scale));
      this.mass[i] = m;
      this.invMass[i] = 1 / m;
      sumInv += 1 / m;
    }
    this.avgInvMass = sumInv / n;
  }

  massCentroid() {
    let m = 0, cx = 0, cy = 0;
    for (let i = 0; i < this.N; i++) {
      const w = this.mass[i];
      m += w;
      cx += this.px[i] * w;
      cy += this.py[i] * w;
    }
    if (m < 1e-9) {
      const c = this.centroid();
      return c;
    }
    return { x: cx / m, y: cy / m };
  }

  massVelocity() {
    let m = 0, vx = 0, vy = 0;
    for (let i = 0; i < this.N; i++) {
      const w = this.mass[i];
      m += w;
      vx += this.vx[i] * w;
      vy += this.vy[i] * w;
    }
    if (m < 1e-9) {
      let sx = 0, sy = 0;
      for (let i = 0; i < this.N; i++) { sx += this.vx[i]; sy += this.vy[i]; }
      return { x: sx / this.N, y: sy / this.N };
    }
    return { x: vx / m, y: vy / m };
  }

  bakeRestShape() {
    const c = this.centroid();
    this.centerX = c.x;
    this.centerY = c.y;
    for (let i = 0; i < this.N; i++) {
      this.restX[i] = this.px[i] - c.x;
      this.restY[i] = this.py[i] - c.y;
      this.spokeRest[i] = Math.hypot(this.px[i] - c.x, this.py[i] - c.y);
    }
  }

  translate(dx, dy) {
    for (let i = 0; i < this.N; i++) { this.px[i] += dx; this.py[i] += dy; }
    this.bakeRestShape();
  }

  updateStats() {
    const p = this.px, q = this.py, n = this.N;
    let minE = Infinity, maxE = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const L = Math.hypot(p[j] - p[i], q[j] - q[i]);
      if (L < minE) minE = L;
      if (L > maxE) maxE = L;
    }
    this.stats.areaNow = this.computeArea();
    this.stats.minEdge = minE / this.spacing;
    this.stats.maxEdge = maxE / this.spacing;
    this.stats.minArea = this.stats.areaNow / this.restTotalArea;
  }

  bbox() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < this.N; i++) {
      const x = this.px[i], y = this.py[i];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  /* even resampling of the boundary, used both for collision and rendering */
  resample(M, out) {
    const n = this.N, p = this.px, q = this.py;
    const total = this.perimeter();
    const step = total / M;
    const res = out || new Float32Array(2 * M);
    let seg = 0;
    let segLen = Math.hypot(p[1 % n] - p[0], q[1 % n] - q[0]);
    let walk = 0;
    let target = 0;
    for (let k = 0; k < M; k++) {
      target = k * step;
      let guard = 0;
      while (walk + segLen < target && guard++ < n * 2) {
        walk += segLen;
        seg = (seg + 1) % n;
        const j = (seg + 1) % n;
        segLen = Math.hypot(p[j] - p[seg], q[j] - q[seg]);
      }
      const t = segLen > 1e-6 ? clamp((target - walk) / segLen, 0, 1) : 0;
      const j = (seg + 1) % n;
      res[k * 2] = p[seg] + (p[j] - p[seg]) * t;
      res[k * 2 + 1] = q[seg] + (q[j] - q[seg]) * t;
    }
    return res;
  }

  buildCollisionPoly(M) {
    const res = this.resample(M);
    this.collisionPoly = res;
    this.collisionCount = M;
  }

  buildHull() {
    const pts = new Array(this.N);
    for (let i = 0; i < this.N; i++) pts[i] = { x: this.px[i], y: this.py[i] };
    const h = convexHull(pts);
    this.hullN = h.length;
    if (!this.hull || this.hull.length < h.length * 2) {
      this.hull = new Float32Array(h.length * 2);
    }
    for (let i = 0; i < h.length; i++) {
      this.hull[i * 2] = h[i].x;
      this.hull[i * 2 + 1] = h[i].y;
    }
  }
}

function triArea(px, py, a, b, c) {
  return 0.5 * ((px[b] - px[a]) * (py[c] - py[a]) - (py[b] - py[a]) * (px[c] - px[a]));
}

/* =========================================================================
   Simulation
   ========================================================================= */
class Sim {
  constructor(w, h, opts = {}) {
    this.w = w;
    this.h = h;
    this.seed = opts.seed !== undefined ? opts.seed : 20260501;
    this.rng = mulberry32(this.seed);
    this.gravity = 1;
    this.viscosity = 0.6;
    this.field = 0;
    this.fieldTarget = 0;
    this.time = 0;
    this.bodies = [];
    this.paletteCursor = 0;
    this.substeps = opts.substeps || 5;
    this.iterations = opts.iterations || 3;
    this.maxBodies = 15;
    this.stoneSerial = 0;
    this.topOpen = false;
    this.contacts = { particles: 0, sdf: 0 };
    this.params = Object.assign({
      areaK: 0.55,
      edgeSolid: 0.85,
      edgeFluid: 0.01,
      smoothSolid: 0.0015,
      smoothFluid: 0.006,
      tangentSolid: 0,
      tangentFluid: 0.04,
      shapeSolid: 0.5,
      shapeFluid: 0.0015,
      spokeSolid: 0.03,
      spokeFluid: 0.006,
      spokePlasticity: 2,
      spokeMaxMove: 3,
      viscSolidMin: 18,
      viscSolidMax: 28,
      viscMin: 6,
      viscMax: 30,
      contactSkin: 1.0,
      contactK: 0.6,
      contactMax: 6,
      contactFriction: 0.25,
      curvatureFlow: 0.6,
      curvatureMax: 0.25,
      curvatureThreshold: 0.45,
      curvatureMinSpacing: 2.5,
      poreFill: 0,
      poreFillMax: 0,
      plasticity: 7,
      friction: 0.35,
      gravity: 1500,
      maxStretch: 1.6,
      selfContact: true,
      particleContacts: false
    }, opts.params || {});
    this.reset(
      opts.stones !== undefined ? opts.stones : 3,
      opts.warmup !== undefined ? opts.warmup : 0
    );
  }

  reset(nStones = 3, warmup = 0) {
    this.bodies = [];
    this.massNorm = 0;
    this._massDirty = true;
    this._gapRefineTimer = 0;
    this.paletteCursor = 0;
    this.time = 0;
    this.field = 0;
    this.fieldTarget = 0;
    this.stoneSerial = 0;
    this.rng = mulberry32(this.seed);
    const radii = [152, 122, 96, 172, 110, 134, 104];
    const offsets = [0, 0, 0, -20, 18, -5, 14];
    let baseY = this.h - 3;
    for (let i = 0; i < nStones; i++) {
      const radius = radii[i % radii.length];
      const outline = makeOutline(radius, this.rng);
      let minY = Infinity, maxY = -Infinity;
      for (const p of outline) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
      const x = this.w * 0.5 + offsets[i % offsets.length];
      const y = baseY - maxY;
      const stone = new Stone(outline, x, y, PALETTES[this.paletteCursor % PALETTES.length], this.seed + i * 977);
      this.paletteCursor++;
      this.bodies.push(stone);
      baseY = y + minY - 0.8;
    }
    if (warmup > 0) {
      const dt = 1 / 60;
      for (let i = 0; i < warmup; i++) this.step(dt, true);
      for (const b of this.bodies) b.updateStats();
    }
    this.field = 0;
    this.fieldTarget = 0;
    this._inactive = false;
    for (const b of this.bodies) b.updateStats();
  }

  safeYForOutline(outline, x, y) {
    let minY = Infinity, maxY = -Infinity;
    let minX = Infinity, maxX = -Infinity;
    for (const p of outline) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    let safe = y;
    const margin = 4;
    for (const b of this.bodies) {
      const bb = b.bbox();
      if (x + maxX < bb.minX + margin || x + minX > bb.maxX - margin) continue;
      const above = bb.minY - margin - maxY;
      if (above < safe) safe = above;
    }
    return safe;
  }

  spawnStoneAt(x, y, radius, kind) {
    const outline = makeOutline(radius, this.rng, kind);
    y = this.safeYForOutline(outline, x, y);
    const stone = new Stone(
      outline, x, y,
      PALETTES[this.paletteCursor % PALETTES.length],
      this.seed + (++this.stoneSerial) * 613
    );
    this.paletteCursor++;
    this.bodies.push(stone);
    this._massDirty = true;
    return stone;
  }

  spawnCircleAt(x, y, radius, paletteIndex = 0) {
    const outline = makeCircleOutline(radius, 64);
    y = this.safeYForOutline(outline, x, y);
    const stone = new Stone(
      outline, x, y,
      PALETTES[paletteIndex % PALETTES.length],
      this.seed + (++this.stoneSerial) * 613
    );
    this.bodies.push(stone);
    this._massDirty = true;
    return stone;
  }

  addStone() {
    if (this.bodies.length >= this.maxBodies) return null;
    const radius = 88 + this.rng() * 44;
    const outline = makeOutline(radius, this.rng);
    let minY = Infinity, minLX = Infinity, maxLX = -Infinity;
    for (const p of outline) {
      if (p.y < minY) minY = p.y;
      if (p.x < minLX) minLX = p.x;
      if (p.x > maxLX) maxLX = p.x;
    }
    const lo = 6 - minLX, hi = this.w - 6 - maxLX;
    let bestX = (lo + hi) * 0.5, bestScore = -1;
    for (let k = 0; k < 18; k++) {
      const x = lo + this.rng() * (hi - lo);
      let score = 1e9;
      for (const b of this.bodies) {
        const bb = b.bbox();
        const cx = (bb.minX + bb.maxX) * 0.5;
        score = Math.min(score, Math.abs(x - cx));
      }
      if (score > bestScore) { bestScore = score; bestX = x; }
    }
    const y = this.safeYForOutline(outline, bestX, 8 - minY);
    const stone = new Stone(outline, bestX, y, PALETTES[this.paletteCursor % PALETTES.length], this.seed + (++this.stoneSerial) * 613);
    this.paletteCursor++;
    this.bodies.push(stone);
    this._massDirty = true;
    return stone;
  }

  removeStone() {
    if (this.bodies.length <= 1) return;
    this.bodies.pop();
    this._massDirty = true;
  }

  setField(on) {
    this.fieldTarget = on ? 1 : 0;
  }

  applyImpulse(x, y, radius, strength) {
    for (const b of this.bodies) {
      const r2 = radius * radius;
      for (let i = 0; i < b.N; i++) {
        const dx = b.px[i] - x, dy = b.py[i] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const d = Math.sqrt(d2) || 1e-4;
        const f = (1 - d / radius) * strength;
        b.vx[i] += (dx / d) * f;
        b.vy[i] += (dy / d) * f;
      }
    }
  }

  shake(strength = 320) {
    for (const b of this.bodies) {
      for (let i = 0; i < b.N; i++) {
        b.vx[i] += (this.rng() - 0.5) * strength * 2;
        b.vy[i] += (this.rng() - 0.5) * strength * 2;
      }
    }
  }

  /* One constant per scene: mean raw vertex mass over every stone. */
  recomputeMassNorm() {
    let total = 0, count = 0;
    for (const b of this.bodies) {
      b.recomputeRawMass();
      total += b.rawMassTotal;
      count += b.N;
    }
    this.massNorm = count > 0 ? total / count : 1;
    for (const b of this.bodies) b.applyMassNorm(this.massNorm);
    // after the stability clamp, restore the exact scene mean of 1
    let massSum = 0, massCount = 0;
    for (const b of this.bodies) {
      for (let i = 0; i < b.N; i++) { massSum += b.mass[i]; massCount++; }
    }
    const mean = massCount > 0 ? massSum / massCount : 1;
    if (mean > 1e-9) {
      for (const b of this.bodies) {
        let sumInv = 0;
        for (let i = 0; i < b.N; i++) {
          b.mass[i] /= mean;
          b.invMass[i] = 1 / b.mass[i];
          sumInv += b.invMass[i];
        }
        b.avgInvMass = sumInv / b.N;
      }
    }
    this._massDirty = false;
  }

  step(dt, silent) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    const target = this.fieldTarget;
    this.field += (target - this.field) * (1 - Math.exp(-dt * 7));
    if (Math.abs(target - this.field) < 0.0005) this.field = target;
    const field = this.field;
    const solid = 1 - field;
    const P = this.params;

    if (this._massDirty || !this.massNorm) this.recomputeMassNorm();

    const h = dt / this.substeps;
    const g = P.gravity * this.gravity;
    const viscK = solid > 0.01
      ? lerp(P.viscSolidMin, P.viscSolidMax, this.viscosity)
      : lerp(P.viscMin, P.viscMax, this.viscosity);

    const edgeK = lerp(P.edgeSolid, P.edgeFluid, field);
    const areaK = P.areaK;
    const smoothK = lerp(P.smoothSolid, P.smoothFluid, field);
    const tangentK = lerp(P.tangentSolid, P.tangentFluid, field);
    const shapeK = lerp(P.shapeSolid, P.shapeFluid, field);

    for (let s = 0; s < this.substeps; s++) {
      for (const b of this.bodies) {
        const p = b.px, q = b.py, vx = b.vx, vy = b.vy;
        b.prevX.set(p); b.prevY.set(q);
        for (let i = 0; i < b.N; i++) {
          vy[i] += g * h;
          p[i] += vx[i] * h;
          q[i] += vy[i] * h;
        }
        const hold = b.massCentroid();
        b._holdCX = hold.x;
        b._holdCY = hold.y;
        b._holdVX = b._freeVX;
        b._holdVY = b._freeVY + g * h;
        b._hadExtContact = !!b._extContact;
        b._extContact = false;
      }

      for (let it = 0; it < this.iterations; it++) {
        for (const b of this.bodies) {
          this.solveEdges(b, edgeK);
          this.solveArea(b, areaK);
          if (shapeK > 0.001) this.solveShape(b, shapeK);
          this.smoothBoundary(b, smoothK, tangentK);
        }
      }

      // viscous creep: rest lengths follow the current shape, so the stone
      // keeps the deformation instead of springing back
      if (field > 0.001 && P.plasticity > 0) {
        const rate = Math.min(1, P.plasticity * field * h);
        for (const b of this.bodies) this.relaxEdges(b, rate);
      }
      if (field > 0.01) {
        for (const b of this.bodies) this.relaxCurvature(b);
      }
      for (const b of this.bodies) b._touching = false;
      if (P.selfContact) for (const b of this.bodies) this.solveSelfContact(b);

      // Internal forces may deform and rotate a free stone, but must not
      // translate its center of mass.  Gravity is the only translation.
      for (const b of this.bodies) {
        const c = b.massCentroid();
        const dx = b._holdCX - c.x;
        const dy = b._holdCY - c.y;
        if (Math.abs(dx) < 1e-7 && Math.abs(dy) < 1e-7) continue;
        for (let i = 0; i < b.N; i++) {
          b.px[i] += dx;
          b.py[i] += dy;
        }
      }

      for (const b of this.bodies) b.buildHull();
      if (P.particleContacts) this.solveParticleContacts();
      for (const b of this.bodies) b.buildCollisionPoly(b.N);
      this.solveBoundaryContacts();
      this.solveWalls();

      for (const b of this.bodies) {
        const p = b.px, q = b.py, vx = b.vx, vy = b.vy;
        for (let i = 0; i < b.N; i++) {
          vx[i] = (p[i] - b.prevX[i]) / h;
          vy[i] = (q[i] - b.prevY[i]) / h;
        }
        const com0 = b.massVelocity();
        const free = !b._hadExtContact && !b._extContact;
        const targetX = free ? b._holdVX : com0.x;
        let targetY = free ? b._holdVY : com0.y;
        // solid contacts must not throw the whole stone upward
        const clampUp = solid > 0.5 && b._touching && targetY < 0;
        if (clampUp) targetY = 0;
        const d = Math.exp(-viscK * h);
        const MAXV = 4000;
        for (let i = 0; i < b.N; i++) {
          vx[i] = targetX + (vx[i] - com0.x) * d;
          vy[i] = targetY + (vy[i] - com0.y) * d;
          if (vx[i] > MAXV) vx[i] = MAXV; else if (vx[i] < -MAXV) vx[i] = -MAXV;
          if (vy[i] > MAXV) vy[i] = MAXV; else if (vy[i] < -MAXV) vy[i] = -MAXV;
          // inelastic normal response at the container walls: no bounce
          if (q[i] > this.h - 1.5) {
            vy[i] = 0;
            vx[i] *= 0.975;
          } else if (!this.topOpen && q[i] < 1.5) {
            vy[i] = 0;
          }
          if (p[i] < 1.5 || p[i] > this.w - 1.5) {
            vx[i] = 0;
            vy[i] *= 0.99;
          }
        }
        if (free) {
          b._freeVX = b._holdVX;
          b._freeVY = b._holdVY;
        } else {
          const finalCom = b.massVelocity();
          b._freeVX = finalCom.x;
          b._freeVY = finalCom.y;
        }
      }
    }

    if (!silent) for (const b of this.bodies) b.updateStats();
  }

  relaxEdges(b, rate) {
    const p = b.px, q = b.py, A = b.edgeA, B = b.edgeB, R = b.edgeRest;
    for (let e = 0; e < b.edgeCount; e++) {
      const i = A[e], j = B[e];
      const len = Math.hypot(p[j] - p[i], q[j] - q[i]);
      R[e] += (len - R[e]) * rate;
    }
  }

  relaxSpokes(b, rate) {
    const p = b.px, q = b.py, n = b.N;
    const c = b.centroid();
    b.centerX = c.x;
    b.centerY = c.y;
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(p[i] - c.x, q[i] - c.y);
      b.spokeRest[i] += (len - b.spokeRest[i]) * rate;
    }
  }

  solveEdges(b, k) {    const p = b.px, q = b.py, A = b.edgeA, B = b.edgeB, R = b.edgeRest;
    for (let e = 0; e < b.edgeCount; e++) {
      const i = A[e], j = B[e];
      let dx = p[j] - p[i], dy = q[j] - q[i];
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) continue;
      let C = len - R[e];
      // strongly resist only extreme stretching; shrinking is free for a fluid
      if (C > 0) {
        const maxL = R[e] * this.params.maxStretch;
        if (len < maxL) C *= 0.35;
      }
      const wi = b.invMass[i], wj = b.invMass[j];
      const ws = wi + wj;
      if (ws < 1e-9) continue;
      const corr = (-k * C) / ws;
      const ux = dx / len, uy = dy / len;
      p[i] -= corr * wi * ux;
      q[i] -= corr * wi * uy;
      p[j] += corr * wj * ux;
      q[j] += corr * wj * uy;
    }
  }

  /* global area (volume) constraint: pressure acting on the boundary */
  solveArea(b, k) {
    const p = b.px, q = b.py, n = b.N;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area += p[i] * q[j] - p[j] * q[i];
    }
    area *= 0.5;
    const C = area - b.restTotalArea;
    if (Math.abs(C) < 0.02) return;

    let denom = 0;
    if (!b._gx) { b._gx = new Float32Array(n); b._gy = new Float32Array(n); }
    const gx = b._gx, gy = b._gy;
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n, next = (i + 1) % n;
      gx[i] = 0.5 * (q[next] - q[prev]);
      gy[i] = 0.5 * (p[prev] - p[next]);
      denom += b.invMass[i] * (gx[i] * gx[i] + gy[i] * gy[i]);
    }
    if (denom < 1e-9) return;
    let lambda = (-k * C) / denom;
    const maxMove = 6;
    for (let i = 0; i < n; i++) {
      const mx = lambda * b.invMass[i] * gx[i], my = lambda * b.invMass[i] * gy[i];
      const m = Math.hypot(mx, my);
      if (m > maxMove) {
        p[i] += mx * maxMove / m;
        q[i] += my * maxMove / m;
      } else {
        p[i] += mx; q[i] += my;
      }
    }
  }

  /* logical zero-mass center: pulls each boundary vertex to its rest radius */
  solveCenter(b, k) {
    const p = b.px, q = b.py, n = b.N, R = b.spokeRest;
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += p[i]; cy += q[i]; }
    cx /= n; cy /= n;
    b.centerX = cx;
    b.centerY = cy;
    const maxMove = this.params.spokeMaxMove;
    for (let i = 0; i < n; i++) {
      const dx = p[i] - cx, dy = q[i] - cy;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const C = len - R[i];
      if (Math.abs(C) < 0.01) continue;
      let s = -k * C;
      if (s > maxMove) s = maxMove; else if (s < -maxMove) s = -maxMove;
      p[i] += (dx / len) * s;
      q[i] += (dy / len) * s;
    }
  }

  solveShape(b, k) {
    const p = b.px, q = b.py, rx = b.restX, ry = b.restY;
    const n = b.N;
    const mc = b.massCentroid();
    const cx = mc.x, cy = mc.y;
    let dot = 0, crs = 0;
    for (let i = 0; i < n; i++) {
      const ddx = p[i] - cx, ddy = q[i] - cy;
      const w = b.mass[i];
      dot += w * (rx[i] * ddx + ry[i] * ddy);
      crs += w * (rx[i] * ddy - ry[i] * ddx);
    }
    const theta = Math.atan2(crs, dot);
    const co = Math.cos(theta), si = Math.sin(theta);
    for (let i = 0; i < n; i++) {
      const tx = cx + co * rx[i] - si * ry[i];
      const ty = cy + si * rx[i] + co * ry[i];
      p[i] += (tx - p[i]) * k;
      q[i] += (ty - q[i]) * k;
    }
  }

  /* Move boundary points up the curvature gradient: points slide toward
     sharp bends (contacts), but are clamped so they cannot all collapse
     into one spot. */
  relaxCurvature(b) {
    const p = b.px, q = b.py, n = b.N, P = this.params;
    if (!b._curv) b._curv = new Float32Array(n);
    if (!b._curvDx) { b._curvDx = new Float32Array(n); b._curvDy = new Float32Array(n); }
    const c = b._curv, dxs = b._curvDx, dys = b._curvDy;
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, d = (i + 1) % n;
      const ux = p[i] - p[a], uy = q[i] - q[a];
      const vx = p[d] - p[i], vy = q[d] - q[i];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1e-6 || lv < 1e-6) { c[i] = 0; continue; }
      const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
      c[i] = Math.acos(dot);
    }
    const flow = P.curvatureFlow, maxMove = P.curvatureMax;
    const minSp = P.curvatureMinSpacing, thr = P.curvatureThreshold;
    if (flow <= 0 || maxMove <= 0) return;
    let ccx = 0, ccy = 0;
    for (let i = 0; i < n; i++) { ccx += p[i]; ccy += q[i]; }
    ccx /= n; ccy /= n;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, d = (i + 1) % n;
      dxs[i] = 0; dys[i] = 0;
      const stress = c[i] - thr;
      if (stress <= 0) continue;
      const mx = (p[a] + p[d]) * 0.5 - p[i];
      const my = (q[a] + q[d]) * 0.5 - q[i];
      const len = Math.hypot(mx, my);
      if (len < 0.02) continue;
      const da = Math.hypot(p[i] - p[a], q[i] - q[a]);
      const dd = Math.hypot(p[i] - p[d], q[i] - q[d]);
      let step = Math.min(maxMove, stress * flow, len * 0.5);
      if (da <= minSp + step || dd <= minSp + step) continue;
      if (step <= 0) continue;
      dxs[i] = (mx / len) * step;
      dys[i] = (my / len) * step;
      if (P.poreFill > 0) {
        const ox = p[i] - ccx, oy = q[i] - ccy;
        const ol = Math.hypot(ox, oy);
        if (ol > 1e-6) {
          const fill = Math.min(P.poreFillMax, stress * P.poreFill);
          dxs[i] += (ox / ol) * fill;
          dys[i] += (oy / ol) * fill;
        }
      }
      sx += dxs[i]; sy += dys[i];
    }
    sx /= n; sy /= n;
    for (let i = 0; i < n; i++) {
      p[i] += dxs[i] - sx;
      q[i] += dys[i] - sy;
    }
  }

  smoothBoundary(b, k, tangentK) {
    const p = b.px, q = b.py, n = b.N;
    if (!b._tanX) { b._tanX = new Float32Array(n); b._tanY = new Float32Array(n); }
    const tx = b._tanX, ty = b._tanY;
    let meanX = 0, meanY = 0;
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, c = (i + 1) % n;
      const mx = (p[a] + p[c]) * 0.5 - p[i];
      const my = (q[a] + q[c]) * 0.5 - q[i];
      // tiny normal smoothing keeps the outline clean (centroid preserving)
      p[i] += mx * k;
      q[i] += my * k;
      // tangential part redistributes vertices without shrinking the shape
      let dx = p[c] - p[a], dy = q[c] - q[a];
      const tl = Math.hypot(dx, dy);
      if (tl > 1e-6) {
        dx /= tl; dy /= tl;
        const along = mx * dx + my * dy;
        tx[i] = dx * along * tangentK;
        ty[i] = dy * along * tangentK;
        meanX += tx[i];
        meanY += ty[i];
      } else {
        tx[i] = 0; ty[i] = 0;
      }
    }
    meanX /= n;
    meanY /= n;
    for (let i = 0; i < n; i++) {
      p[i] += tx[i] - meanX;
      q[i] += ty[i] - meanY;
    }
  }

  solveSelfContact(b) {
    const p = b.px, q = b.py, n = b.N;
    const r = b.spacing * 0.45;
    const r2 = (2 * r) * (2 * r);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (j === i + 1 || (i === 0 && j === n - 1)) continue;
        let dx = p[j] - p[i], dy = q[j] - q[i];
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2 || d2 < 1e-9) continue;
        const d = Math.sqrt(d2);
        const push = (2 * r - d) * 0.5;
        dx /= d; dy /= d;
        p[i] -= dx * push; q[i] -= dy * push;
        p[j] += dx * push; q[j] += dy * push;
      }
    }
  }

  /*
    Convex-hull contact plane.  For every overlapping pair we find the
    minimum-overlap separating axis (SAT), then flatten both boundaries
    against a common plane.  This is what creates the straight contact
    line between two pressed stones instead of one wrapping into the other.
  */
  solveContactPlanes() {
    const bodies = this.bodies;
    if (bodies.length < 2) return;
    const P = this.params;
    const skin = P.contactSkin;
    const k = P.contactK;
    const maxC = P.contactMax;
    const fric = P.contactFriction;
    let hits = 0;

    for (let ai = 0; ai < bodies.length; ai++) {
      const A = bodies[ai];
      const bbA = A.bbox();
      for (let bi = ai + 1; bi < bodies.length; bi++) {
        const B = bodies[bi];
        const bbB = B.bbox();
        if (bbA.maxX < bbB.minX - skin || bbA.minX > bbB.maxX + skin ||
            bbA.maxY < bbB.minY - skin || bbA.minY > bbB.maxY + skin) continue;
        const nA = A.hullN, nB = B.hullN;
        if (nA < 3 || nB < 3) continue;

        let minOverlap = Infinity;
        let nx = 0, ny = 0;
        let separated = false;

        const axis = (ax, ay) => {
          const l = Math.hypot(ax, ay);
          if (l < 1e-9) return true;
          ax /= l; ay /= l;
          let aMin = Infinity, aMax = -Infinity;
          let bMin = Infinity, bMax = -Infinity;
          for (let i = 0; i < nA; i++) {
            const pr = A.hull[i * 2] * ax + A.hull[i * 2 + 1] * ay;
            if (pr < aMin) aMin = pr;
            if (pr > aMax) aMax = pr;
          }
          for (let i = 0; i < nB; i++) {
            const pr = B.hull[i * 2] * ax + B.hull[i * 2 + 1] * ay;
            if (pr < bMin) bMin = pr;
            if (pr > bMax) bMax = pr;
          }
          const ov = Math.min(aMax, bMax) - Math.max(aMin, bMin);
          if (ov <= 0) {
            separated = true;
            return false;
          }
          if (ov < minOverlap) {
            minOverlap = ov;
            nx = ax; ny = ay;
          }
          return true;
        };

        for (let i = 0; i < nA && !separated; i++) {
          const j = (i + 1) % nA;
          const ex = A.hull[j * 2] - A.hull[i * 2];
          const ey = A.hull[j * 2 + 1] - A.hull[i * 2 + 1];
          axis(-ey, ex);
        }
        if (separated) continue;
        for (let i = 0; i < nB && !separated; i++) {
          const j = (i + 1) % nB;
          const ex = B.hull[j * 2] - B.hull[i * 2];
          const ey = B.hull[j * 2 + 1] - B.hull[i * 2 + 1];
          axis(-ey, ex);
        }
        if (separated || minOverlap === Infinity) continue;

        // orient the normal so that A is on its positive side
        const cA = A.centroid(), cB = B.centroid();
        if ((cA.x - cB.x) * nx + (cA.y - cB.y) * ny < 0) {
          nx = -nx; ny = -ny;
        }

        let aMin = Infinity, bMax = -Infinity;
        for (let i = 0; i < nA; i++) {
          const pr = A.hull[i * 2] * nx + A.hull[i * 2 + 1] * ny;
          if (pr < aMin) aMin = pr;
        }
        for (let i = 0; i < nB; i++) {
          const pr = B.hull[i * 2] * nx + B.hull[i * 2 + 1] * ny;
          if (pr > bMax) bMax = pr;
        }
        const overlap = bMax - aMin;
        if (overlap <= 0) continue;

        const plane = (aMin + bMax) * 0.5;
        const half = skin * 0.5;
        A._touching = true;
        B._touching = true;
        hits++;

        const tx = -ny, ty = nx;
        for (let i = 0; i < A.N; i++) {
          const pr = A.px[i] * nx + A.py[i] * ny;
          const target = plane + half;
          if (pr >= target) continue;
          let d = (target - pr) * k;
          if (d > maxC) d = maxC;
          A.px[i] += nx * d;
          A.py[i] += ny * d;
          const slip = (A.px[i] - A.prevX[i]) * tx + (A.py[i] - A.prevY[i]) * ty;
          A.px[i] -= tx * slip * fric;
          A.py[i] -= ty * slip * fric;
        }
        for (let i = 0; i < B.N; i++) {
          const pr = B.px[i] * nx + B.py[i] * ny;
          const target = plane - half;
          if (pr <= target) continue;
          let d = (pr - target) * k;
          if (d > maxC) d = maxC;
          B.px[i] -= nx * d;
          B.py[i] -= ny * d;
          const slip = (B.px[i] - B.prevX[i]) * tx + (B.py[i] - B.prevY[i]) * ty;
          B.px[i] -= tx * slip * fric;
          B.py[i] -= ty * slip * fric;
        }
      }
    }
    this.contacts.sdf = hits;
  }

  /* local convex-hull contact: no wrapping into concavities, straight faces */
  solveContactHulls() {
    const bodies = this.bodies;
    if (bodies.length < 2) return;
    const P = this.params;
    const skin = P.contactSkin;
    const cf = P.contactK;
    const maxC = P.contactMax;
    const fric = P.contactFriction;
    let checks = 0;

    for (let ai = 0; ai < bodies.length; ai++) {
      const A = bodies[ai];
      const bbA = A.bbox();
      for (let bi = 0; bi < bodies.length; bi++) {
        if (ai === bi) continue;
        const B = bodies[bi];
        const bbB = B.bbox();
        if (bbA.maxX < bbB.minX - skin || bbA.minX > bbB.maxX + skin ||
            bbA.maxY < bbB.minY - skin || bbA.minY > bbB.maxY + skin) continue;
        const hp = B.hull, M = B.hullN;
        if (M < 3) continue;

        let hx = 0, hy = 0, hnx = 0, hny = 0;
        const testPoint = (x, y) => {
          let bestD2 = Infinity, bestX = 0, bestY = 0, inside = false;
          for (let i = 0, j = M - 1; i < M; j = i++) {
            const xi = hp[i * 2], yi = hp[i * 2 + 1];
            const xj = hp[j * 2], yj = hp[j * 2 + 1];
            if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
            const ex = xj - xi, ey = yj - yi;
            const len2 = ex * ex + ey * ey;
            let t = len2 > 1e-9 ? ((x - xi) * ex + (y - yi) * ey) / len2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const cx = xi + ex * t, cy = yi + ey * t;
            const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
            if (d2 < bestD2) { bestD2 = d2; bestX = cx; bestY = cy; }
          }
          if (!inside && bestD2 > skin * skin) return false;
          const d = Math.sqrt(bestD2);
          let nx, ny;
          if (d > 1e-4) { nx = (x - bestX) / d; ny = (y - bestY) / d; }
          else {
            const c = B.centroid();
            const ddx = x - c.x, ddy = y - c.y, dl = Math.hypot(ddx, ddy) || 1;
            nx = ddx / dl; ny = ddy / dl;
          }
          let dx = bestX + nx * skin - x;
          let dy = bestY + ny * skin - y;
          const dl = Math.hypot(dx, dy);
          if (dl > maxC) { dx *= maxC / dl; dy *= maxC / dl; }
          hx = dx; hy = dy; hnx = nx; hny = ny;
          return true;
        };

        for (let k = 0; k < A.N; k++) {
          const x = A.px[k], y = A.py[k];
          if (x < bbB.minX - skin || x > bbB.maxX + skin ||
              y < bbB.minY - skin || y > bbB.maxY + skin) continue;
          checks++;
          if (!testPoint(x, y)) continue;
          A._touching = true;
          B._touching = true;
          A._extContact = true;
          B._extContact = true;
          A.px[k] += hx * cf;
          A.py[k] += hy * cf;
          const tx = -hny, ty = hnx;
          const slip = (A.px[k] - A.prevX[k]) * tx + (A.py[k] - A.prevY[k]) * ty;
          A.px[k] -= tx * slip * fric;
          A.py[k] -= ty * slip * fric;
        }

        for (let i = 0; i < A.N; i++) {
          const j = (i + 1) % A.N;
          const mx = (A.px[i] + A.px[j]) * 0.5;
          const my = (A.py[i] + A.py[j]) * 0.5;
          if (mx < bbB.minX - skin || mx > bbB.maxX + skin ||
              my < bbB.minY - skin || my > bbB.maxY + skin) continue;
          checks++;
          if (!testPoint(mx, my)) continue;
          A._touching = true;
          B._touching = true;
          A._extContact = true;
          B._extContact = true;
          A.px[i] += hx * 0.35;
          A.py[i] += hy * 0.35;
          A.px[j] += hx * 0.35;
          A.py[j] += hy * 0.35;
        }
      }
    }
    this.contacts.sdf = checks;
  }

  solveWalls() {
    const w = this.w, h = this.h;
    const fric = this.params.friction;
    const openTop = this.topOpen;
    for (const b of this.bodies) {
      const p = b.px, q = b.py, rvx = b.prevX, rvy = b.prevY;
      for (let i = 0; i < b.N; i++) {
        if (q[i] > h - 1) {
          q[i] = h - 1;
          p[i] -= (p[i] - rvx[i]) * fric;
          b._touching = true;
          b._extContact = true;
        } else if (!openTop && q[i] < 1) {
          q[i] = 1;
          p[i] -= (p[i] - rvx[i]) * fric;
          b._touching = true;
          b._extContact = true;
        }
        if (p[i] < 1) {
          p[i] = 1;
          q[i] -= (q[i] - rvy[i]) * fric;
          b._touching = true;
          b._extContact = true;
        } else if (p[i] > w - 1) {
          p[i] = w - 1;
          q[i] -= (q[i] - rvy[i]) * fric;
          b._touching = true;
          b._extContact = true;
        }
      }
    }
  }

  solveParticleContacts() {
    const bodies = this.bodies;
    if (bodies.length < 2) return;
    const cell = 30;
    const cols = Math.ceil(this.w / cell) + 2;
    const rows = Math.ceil(this.h / cell) + 2;
    const ncells = cols * rows;
    if (!this._grid || this._grid.length < ncells) this._grid = new Int32Array(ncells);
    if (!this._next || this._next.length < 512) this._next = new Int32Array(512);
    const grid = this._grid;
    grid.fill(-1, 0, ncells);
    let total = 0;
    for (const b of bodies) total += b.N;
    if (this._next.length < total) { this._next = new Int32Array(total * 2); }
    if (!this._bi || this._bi.length < total) this._bi = new Int16Array(total);
    if (!this._ii || this._ii.length < total) this._ii = new Int32Array(total);
    const next = this._next;
    let ptr = 0;
    for (let bi = 0; bi < bodies.length; bi++) {
      const b = bodies[bi];
      for (let i = 0; i < b.N; i++) {
        const ci = clamp(((b.px[i] / cell) | 0) + 1, 0, cols - 1);
        const cj = clamp(((b.py[i] / cell) | 0) + 1, 0, rows - 1);
        const c = cj * cols + ci;
        this._bi[ptr] = bi; this._ii[ptr] = i;
        next[ptr] = grid[c]; grid[c] = ptr;
        ptr++;
      }
    }
    let checks = 0;
    for (let c = 0; c < ncells; c++) {
      let a = grid[c];
      while (a !== -1) {
        const ba = bodies[this._bi[a]], ia = this._ii[a];
        const ax = ba.px[ia], ay = ba.py[ia], ra = ba.collisionRadius;
        const ci = c % cols, cj = (c / cols) | 0;
        for (let dj = -1; dj <= 1; dj++) {
          const nj = cj + dj;
          if (nj < 0 || nj >= rows) continue;
          for (let di = -1; di <= 1; di++) {
            const ni = ci + di;
            if (ni < 0 || ni >= cols) continue;
            let bnode = grid[nj * cols + ni];
            while (bnode !== -1) {
              if (bnode > a) {
                const bi = this._bi[bnode];
                if (bi !== this._bi[a]) {
                  checks++;
                  const bb = bodies[bi], ib = this._ii[bnode];
                  let dx = bb.px[ib] - ax, dy = bb.py[ib] - ay;
                  const minD = ra + bb.collisionRadius;
                  const d2 = dx * dx + dy * dy;
                  if (d2 < minD * minD && d2 > 1e-9) {
                    const d = Math.sqrt(d2);
                    const push = (minD - d) * 0.5;
                    dx /= d; dy /= d;
                    ba.px[ia] -= dx * push;
                    ba.py[ia] -= dy * push;
                    bb.px[ib] += dx * push;
                    bb.py[ib] += dy * push;
                  }
                }
              }
              bnode = next[bnode];
            }
          }
        }
        a = next[a];
      }
    }
    this.contacts.particles = checks;
  }

  solveBoundaryContacts() {
    const bodies = this.bodies;
    if (bodies.length < 2) return;
    const skin = 4.0;
    const fric = this.params.friction;
    let checks = 0;
    for (let ai = 0; ai < bodies.length; ai++) {
      const A = bodies[ai];
      const bbA = A.bbox();
      for (let bi = 0; bi < bodies.length; bi++) {
        if (ai === bi) continue;
        const B = bodies[bi];
        const bbB = B.bbox();
        if (bbA.maxX < bbB.minX - 6 || bbA.minX > bbB.maxX + 6 ||
            bbA.maxY < bbB.minY - 6 || bbA.minY > bbB.maxY + 6) continue;
        const poly = B.collisionPoly, M = B.collisionCount;
        for (let k = 0; k < A.N; k++) {
          const x = A.px[k], y = A.py[k];
          if (x < bbB.minX - 3 || x > bbB.maxX + 3 || y < bbB.minY - 3 || y > bbB.maxY + 3) continue;
          checks++;
          let bestD2 = Infinity, bestX = 0, bestY = 0, inside = false;
          for (let i = 0, j = M - 1; i < M; j = i++) {
            const xi = poly[i * 2], yi = poly[i * 2 + 1];
            const xj = poly[j * 2], yj = poly[j * 2 + 1];
            if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
            const ex = xj - xi, ey = yj - yi;
            const len2 = ex * ex + ey * ey;
            let t = len2 > 1e-9 ? ((x - xi) * ex + (y - yi) * ey) / len2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const cx = xi + ex * t, cy = yi + ey * t;
            const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
            if (d2 < bestD2) { bestD2 = d2; bestX = cx; bestY = cy; }
          }
          if (!inside && bestD2 > skin * skin) continue;
          A._touching = true;
          B._touching = true;
          A._extContact = true;
          B._extContact = true;
          const d = Math.sqrt(bestD2);
          let nx, ny;
          if (d > 1e-4) { nx = (x - bestX) / d; ny = (y - bestY) / d; }
          else {
            const c = B.centroid();
            const ddx = x - c.x, ddy = y - c.y, dl = Math.hypot(ddx, ddy) || 1;
            nx = ddx / dl; ny = ddy / dl;
          }
          let dx = bestX + nx * skin - x;
          let dy = bestY + ny * skin - y;
          const dl = Math.hypot(dx, dy);
          if (dl > 5) { dx *= 5 / dl; dy *= 5 / dl; }
          A.px[k] += dx * 0.6;
          A.py[k] += dy * 0.6;

          // position based friction: cancel a part of the tangential slip
          const tx = -ny, ty = nx;
          const sx = A.px[k] - A.prevX[k];
          const sy = A.py[k] - A.prevY[k];
          const slip = sx * tx + sy * ty;
          A.px[k] -= tx * slip * fric;
          A.py[k] -= ty * slip * fric;
        }
      }
    }
    this.contacts.sdf = checks;
  }

  /* Adaptive mesh rule: add points to the LOWER stone on edges that face
     empty space near another stone.  This is gap-driven, not curvature-
     driven.  Existing projected images remain; the new vertices give the
     solver enough resolution to move material into the empty pocket. */
  refineGapPoints() {
    const bodies = this.bodies;
    if (bodies.length < 2) return;
    let budget = 3;
    const minGap = 2.5, maxGap = 36;
    for (const A of bodies) {
      if (budget <= 0) break;
      if (A.N >= A.maxN) continue;
      A.buildCollisionPoly(A.N);
      const ca = A.centroid();
      let bestEdge = -1, bestD2 = Infinity;
      for (let e = 0; e < A.N; e++) {
        const i = e, j = (e + 1) % A.N;
        const mx = (A.px[i] + A.px[j]) * 0.5;
        const my = (A.py[i] + A.py[j]) * 0.5;
        if (Math.hypot(A.px[j] - A.px[i], A.py[j] - A.py[i]) < Math.max(5, A.spacing * 1.15)) continue;
        for (const B of bodies) {
          if (B === A) continue;
          const cb = B.centroid();
          if (ca.y <= cb.y + 3) continue; // A is the lower stone
          const bb = B.bbox();
          if (mx < bb.minX - maxGap || mx > bb.maxX + maxGap ||
              my < bb.minY - maxGap || my > bb.maxY + maxGap) continue;
          const poly = B.collisionPoly, M = B.collisionCount;
          if (!M) continue;
          let inside = false;
          let d2 = Infinity;
          for (let k = 0, p = M - 1; k < M; p = k++) {
            const xi = poly[k * 2], yi = poly[k * 2 + 1];
            const xj = poly[p * 2], yj = poly[p * 2 + 1];
            if (((yi > my) !== (yj > my)) &&
                (mx < ((xj - xi) * (my - yi)) / (yj - yi) + xi)) inside = !inside;
            const ex = xj - xi, ey = yj - yi;
            const l2 = ex * ex + ey * ey;
            let t = l2 > 1e-9 ? ((mx - xi) * ex + (my - yi) * ey) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const cx = xi + ex * t, cy = yi + ey * t;
            const dd = (mx - cx) * (mx - cx) + (my - cy) * (my - cy);
            if (dd < d2) d2 = dd;
          }
          if (inside) continue;
          if (d2 >= minGap * minGap && d2 <= maxGap * maxGap && d2 < bestD2) {
            bestD2 = d2;
            bestEdge = e;
          }
        }
      }
      if (bestEdge >= 0) {
        A.insertBoundaryPoint(bestEdge, 0.5);
        this._massDirty = true;
        budget--;
      }
    }
  }

  totalParticles() {
    let n = 0;
    for (const b of this.bodies) n += b.N;
    return n;
  }
}

const api = { Sim, Stone, PALETTES, makeOutline, convexHull, triArea, mulberry32 };
if (typeof window !== 'undefined') window.SoftStones = api;
else globalThis.SoftStones = api;

})();
