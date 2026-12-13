import fs from 'node:fs';

const [,, url, out, w = '1600', h = '1000', waitMs = '400', js = ''] = process.argv;
if (!url || !out) {
  console.error('usage: node cdp-shot.mjs <url> <out.png> [width] [height] [waitMs]');
  process.exit(1);
}

const base = 'http://127.0.0.1:9222';
const targets = await (await fetch(base + '/json/list')).json();
let page = targets.find((t) => t.type === 'page');
if (!page) {
  page = await (await fetch(base + '/json/new?about:blank', { method: 'PUT' })).json();
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id) {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else {
    events.push(msg);
  }
};

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: Number(w),
  height: Number(h),
  deviceScaleFactor: 1,
  mobile: false
});

events.length = 0;
const loaded = new Promise((resolve) => {
  const started = Date.now();
  const timer = setInterval(() => {
    if (events.some((e) => e.method === 'Page.loadEventFired') || Date.now() - started > 5000) {
      clearInterval(timer);
      resolve();
    }
  }, 20);
});

await send('Page.navigate', { url });
await loaded;
if (js) {
  await send('Runtime.evaluate', { expression: js, awaitPromise: false });
}
await new Promise((r) => setTimeout(r, Number(waitMs)));

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('saved', out, fs.statSync(out).size);
ws.close();
process.exit(0);
