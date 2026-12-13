import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('./physics.js', import.meta.url), 'utf8');
vm.runInThisContext(src, { filename: 'physics.js' });
const { Sim } = globalThis.SoftStones;

const W = 1000, H = 680;
const specs = [
  { r: 146, dx: 0, y: -160 },
  { r: 128, dx: -150, y: -160 },
  { r: 112, dx: 150, y: -160 },
  { r: 124, dx: -75, y: -160 },
  { r: 104, dx: 75, y: -160 }
];

const sim = new Sim(W, H, { seed: 20260501, stones: 0, warmup: 0 });
sim.topOpen = true;
sim.viscosity = 0.62;
sim.gravity = 1;
sim.field = 0;
sim.fieldTarget = 0;

let spawned = 0;
let topClosed = false;
let viscOn = false;
let viscOff = false;
let viscOn2 = false;
const dt = 1 / 60;

function snap(label) {
  for (const b of sim.bodies) b.updateStats();
  let minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9;
  let vmax = 0;
  let nan = false;
  const rows = sim.bodies.map((b) => {
    const bb = b.bbox();
    minY = Math.min(minY, bb.minY); maxY = Math.max(maxY, bb.maxY);
    minX = Math.min(minX, bb.minX); maxX = Math.max(maxX, bb.maxX);
    for (let k = 0; k < b.N; k++) {
      vmax = Math.max(vmax, Math.hypot(b.vx[k], b.vy[k]));
      if (!Number.isFinite(b.px[k]) || !Number.isFinite(b.py[k])) nan = true;
    }
    return `${Math.round(bb.w)}x${Math.round(bb.h)}@${Math.round((bb.minX + bb.maxX) / 2)},${Math.round((bb.minY + bb.maxY) / 2)} a${(100 * b.stats.areaNow / b.restTotalArea).toFixed(1)}`;
  });
  console.log(label.padEnd(7), 'n=' + sim.bodies.length,
    'pile', Math.round(maxX - minX) + 'x' + Math.round(maxY - minY),
    'top', Math.round(minY), 'vmax', vmax.toFixed(0),
    nan ? 'NaN!' : '', '|', rows.join(' | '));
}

const printAt = [3.0, 4.4, 5.6, 6.5, 8.0, 9.9, 10.8, 12.2, 14, 17];
for (let frame = 0; frame <= 60 * 18; frame++) {
  const t = frame * dt;
  if (spawned < specs.length && t >= spawned * 0.6 - 1e-9) {
    const s = specs[spawned++];
    sim.spawnStoneAt(W * 0.5 + s.dx, s.y, s.r);
  }
  if (!topClosed && t >= 4.2) { topClosed = true; sim.topOpen = false; }
  if (!viscOn && t >= 6.4) { viscOn = true; sim.setField(true); }
  if (!viscOff && t >= 10.0) { viscOff = true; sim.setField(false); }
  if (!viscOn2 && t >= 12.0) { viscOn2 = true; sim.setField(true); }
  sim.step(dt, true);
  if (printAt.some((p) => Math.abs(t - p) < dt / 2)) snap('t=' + t.toFixed(1));
}
snap('t=18');
