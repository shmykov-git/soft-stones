import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('./physics.js', import.meta.url), 'utf8');
vm.runInThisContext(src, { filename: 'physics.js' });
const { Sim } = globalThis.SoftStones;

const W = 1000, H = 680;
const sim = new Sim(W, H, { seed: 20260501, stones: 3, warmup: 0 });

function metrics() {
  return sim.bodies.map((b, i) => {
    const bb = b.bbox();
    let vmax = 0, nan = false;
    for (let k = 0; k < b.N; k++) {
      vmax = Math.max(vmax, Math.hypot(b.vx[k], b.vy[k]));
      if (!Number.isFinite(b.px[k]) || !Number.isFinite(b.py[k])) nan = true;
    }
    return {
      i,
      areaPct: +(100 * b.stats.areaNow / b.restTotalArea).toFixed(2),
      minEdge: +b.stats.minEdge.toFixed(2),
      maxEdge: +b.stats.maxEdge.toFixed(2),
      w: Math.round(bb.w), h: Math.round(bb.h),
      cx: Math.round((bb.minX + bb.maxX) / 2), cy: Math.round((bb.minY + bb.maxY) / 2),
      vmax: Math.round(vmax), nan
    };
  });
}

function pile() {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const b of sim.bodies) {
    const bb = b.bbox();
    minX = Math.min(minX, bb.minX); maxX = Math.max(maxX, bb.maxX);
    minY = Math.min(minY, bb.minY); maxY = Math.max(maxY, bb.maxY);
  }
  return `${Math.round(maxX - minX)}x${Math.round(maxY - minY)} top=${Math.round(minY)}`;
}

function ascii() {
  const cols = 84, rows = 30;
  const chars = ['.', '#', 'O', 'X', 'A', 'B', 'C'];
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(' '));
  const inside = (x, y, b) => {
    let ins = false;
    const N = b.N, p = b.px, q = b.py;
    for (let i = 0, j = N - 1; i < N; j = i++) {
      const xi = p[i], yi = q[i], xj = p[j], yj = q[j];
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * W / cols, y = (r + 0.5) * H / rows;
      let ch = ' ';
      for (let bi = sim.bodies.length - 1; bi >= 0; bi--) {
        if (inside(x, y, sim.bodies[bi])) { ch = chars[bi + 1]; break; }
      }
      grid[r][c] = ch;
    }
  }
  return grid.map(row => '|' + row.join('') + '|').join('\n');
}

console.log('initial:', JSON.stringify(metrics()), 'pile', pile());
console.log('particles', sim.totalParticles());
console.log(ascii());

sim.field = 1; sim.fieldTarget = 1;
const t0 = performance.now();
const dt = 1 / 60;
let steps = 0;
for (let sec = 0; sec <= 12; sec += 1) {
  if (sec > 0) {
    for (let k = 0; k < 60; k++) { sim.step(dt, true); steps++; }
    for (const b of sim.bodies) b.updateStats();
    console.log(`t=${sec}s`, JSON.stringify(metrics()), 'pile', pile(), 'contacts', JSON.stringify(sim.contacts));
    if (sec === 2 || sec === 6 || sec === 12) console.log(ascii());
  }
}
console.log(`ms/frame ${((performance.now() - t0) / steps).toFixed(2)}`);

// freeze
sim.setField(false);
for (let k = 0; k < 300; k++) sim.step(dt, true);
for (const b of sim.bodies) b.updateStats();
const f1 = metrics();
for (let k = 0; k < 300; k++) sim.step(dt, true);
for (const b of sim.bodies) b.updateStats();
console.log('frozen@5s', JSON.stringify(f1));
console.log('frozen@10s', JSON.stringify(metrics()));
console.log(ascii());
