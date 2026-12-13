import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('./physics.js', import.meta.url), 'utf8');
vm.runInThisContext(src, { filename: 'physics.js' });
const { Sim } = globalThis.SoftStones;

const W = 1000, H = 680;

function summary(sim) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  const rows = [];
  for (const b of sim.bodies) {
    const bb = b.bbox();
    minX = Math.min(minX, bb.minX); maxX = Math.max(maxX, bb.maxX);
    minY = Math.min(minY, bb.minY); maxY = Math.max(maxY, bb.maxY);
    rows.push({
      w: Math.round(bb.w), h: Math.round(bb.h),
      a: +(100 * b.stats.areaNow / b.restTotalArea).toFixed(1),
      minA: +b.stats.minAreaRatio.toFixed(2),
      stretch: +b.stats.maxStretch.toFixed(2)
    });
  }
  return {
    pileW: Math.round(maxX - minX), pileH: Math.round(maxY - minY),
    top: Math.round(minY), rows
  };
}

const configs = [
  { name: 'base', p: {} },
  { name: 'soft-area.3', p: { areaK: 0.3 } },
  { name: 'soft-all', p: { areaK: 0.25, edgeFluid: 0.004, smoothFluid: 0.0 } },
  { name: 'very-soft', p: { areaK: 0.12, edgeFluid: 0.002, smoothFluid: 0.0 } },
  { name: 'base+vol', p: { globalVolume: true } },
  { name: 'soft+vol', p: { areaK: 0.3, globalVolume: true } },
  { name: 'very-soft+vol', p: { areaK: 0.12, edgeFluid: 0.002, smoothFluid: 0.0, globalVolume: true } },
  { name: 'no-smooth', p: { smoothFluid: 0, areaK: 0.3 } },
  { name: 'stiff-smooth', p: { smoothFluid: 0.05, areaK: 0.5 } }
];

for (const cfg of configs) {
  for (const visc of [0.45, 0.65, 0.85]) {
    const sim = new Sim(W, H, { seed: 20260501, stones: 3, warmup: 0, params: cfg.p });
    sim.viscosity = visc;
    sim.field = 1; sim.fieldTarget = 1;
    for (let s = 0; s < 10; s++) {
      for (let k = 0; k < 60; k++) sim.step(1 / 60, true);
      for (const b of sim.bodies) b.updateStats();
    }
    const r = summary(sim);
    console.log(
      cfg.name.padEnd(15), 'v=' + visc.toFixed(2),
      'pile', r.pileW + 'x' + r.pileH, 'top', r.top,
      r.rows.map(x => `${x.w}x${x.h} a${x.a} m${x.minA} s${x.stretch}`).join(' | ')
    );
  }
}
