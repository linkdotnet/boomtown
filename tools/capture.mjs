// Records site footage from the game's ?store showcase: node tools/capture.mjs [gameUrl] [shot names...]
// Tour: node tools/capture.mjs [gameUrl] tour [1920x1080] [2560x1440] renders ?store=tour frame by frame (window.storeTour(s)) into raw/tour[-<width>]/frames/%05d.png.
// Needs the game's `npm run dev` running. Chrome runs headed because headless WebGL is software-rendered and stutters; the tour needs its real GPU for WebGPU.
// Writes raw/<name>/{frames/*.jpg,frames.txt,start.jpg,end.jpg}; tools/encode.sh turns them into media/.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://localhost:5173/';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 1280, H = 720, SCALE = 1.5, CLIP_MS = 9000, PORT = +(process.env.CDP_PORT || 9335);
const TOUR = process.argv.includes('tour');
const TOUR_SIZES = process.argv.slice(3).filter((a) => /^\d+x\d+$/.test(a)).map((a) => a.split('x').map(Number));
const sizes = TOUR_SIZES.length ? TOUR_SIZES : [[1920, 1080]];
const [WIN_W, WIN_H] = TOUR ? [Math.max(...sizes.map((s) => s[0])), Math.max(...sizes.map((s) => s[1]))] : [W, H];
// store = ?store scene; drag = orbit px (sign = direction); zoom = wheel per step (negative = in);
// setup = JS run before recording; ui = keep the game UI and take a still only; still = hide the UI and take a still only; run = in-page promise that drives the camera instead of a drag, ms = its length.
const SHOTS = [
  { name: 'scene-1', store: 1, drag: 70, zoom: -0.6, setup: `dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))` }, // the open zones palette tints the terrain
  { name: 'scene-2', store: 2, drag: -60, zoom: -0.4 },
  { name: 'scene-3', store: 3, drag: 55, zoom: -0.3 },
  { name: 'scene-4', store: 4, drag: -45, zoom: 0 },
  { name: 'scene-5', store: 5, drag: 60, zoom: -0.5 },
  { name: 'grow', store: 'grow', run: 'storeGrow(24000)', ms: 24000 },
  // Gallery stills of the Meshy building street (?store=meshy): still = no clip, just start.jpg.
  { name: 'meshy-1', store: 'meshy', still: true, setup: `storeLook('coal', 15, 0.6)` },
  { name: 'meshy-2', store: 'meshy', still: true, setup: `storeLook('policehq', 13, -0.5)` },
  { name: 'meshy-3', store: 'meshy', still: true, setup: `storeLook('hotel', 15, 0.4)` },
  // A few months at top speed so the growth chart has data (the showcase city starts with an empty history).
  { name: 'people', store: 1, ui: true, setup: `new Promise((r) => { document.querySelector('#speed [data-s="4"]').click(); setTimeout(() => { document.querySelector('#speed [data-s="0"]').click(); document.querySelector('[data-open="stats"]').click(); document.querySelector('[data-tab="people"]').click(); r(); }, 45000); })` },
].filter((s) => process.argv.length < 4 || process.argv.slice(3).includes(s.name));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--window-size=${WIN_W + 40},${WIN_H + 140}`, '--no-first-run', '--no-default-browser-check', '--enable-unsafe-webgpu',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'boomtown-site-'))}`, 'about:blank'], { stdio: 'ignore' });
let tabs = [];
for (let i = 0; i < 50 && !tabs.length; i++) { try { tabs = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter((t) => t.type === 'page'); } catch {} await sleep(200); }
const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0, onFrame = null; const pending = {};
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.method === 'Page.screencastFrame') { send('Page.screencastFrameAck', { sessionId: d.params.sessionId }); onFrame?.(d.params); return; }
  pending[d.id]?.(d.result); delete pending[d.id];
};
const send = (method, params = {}) => new Promise((r) => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
const ready = async () => { for (let t = 0; t < 600; t++) { if (await evaluate('!!window.storeReady')) return; await sleep(250); } throw new Error('scene never became ready'); };
const still = async (file) => writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 })).data, 'base64'));
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });
// ?store forces the High preset; switch to Ultra through the Settings panel like a player would (closing it applies the change).
const ultra = async () => {
  await evaluate(`document.querySelector('[data-modal="settings"]').click(); document.querySelector('[data-preset="ultra"]').click(); dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  // Applying is async (shader rebuild); fx.apply() persists the settings once it runs.
  for (let t = 0; JSON.parse(await evaluate(`localStorage.getItem('metro:gfx')`)).preset !== 'ultra'; t++) { if (t > 80) throw new Error('Ultra preset not applied'); await sleep(250); }
};
// Hide every overlay (HUD, caption, toasts) so only the 3D view remains. Time stays paused: running the sim re-rolls the staged weather.
const hideUi = () => evaluate(`void document.head.appendChild(Object.assign(document.createElement('style'),{textContent:'body>:not(#view){display:none!important}'}))`);
// Frame-stepped: every frame is rendered on demand, so the encode gets exact 30 fps timing whatever the GPU's speed.
const TOUR_FPS = 30, TOUR_SECONDS = 70; // TOUR_LEN in the game's src/demo.js
async function tour([w, h]) {
  const dir = `raw/tour${w === 1920 ? '' : `-${w}`}/frames`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${BASE}?store=tour` });
  await ready(); await ultra(); await hideUi(); await sleep(4000);
  const frames = TOUR_SECONDS * TOUR_FPS;
  for (let i = 0; i < frames; i++) {
    await send('Runtime.evaluate', { expression: `window.storeTour(${i / TOUR_FPS}); dispatchEvent(new PointerEvent('pointermove')); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`, awaitPromise: true });
    writeFileSync(`${dir}/${String(i).padStart(5, '0')}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }
  console.log(`${dir}: ${frames} frames at ${TOUR_FPS} fps`);
}

// Slow right-drag orbit (MapControls damping smooths it) plus a gentle wheel dolly.
async function move(drag, zoom, ms) {
  const cx = W / 2, cy = H / 2, steps = Math.round(ms / 33);
  await mouse('mousePressed', cx, cy, { button: 'right', buttons: 2, clickCount: 1 });
  for (let s = 1; s <= steps; s++) {
    await mouse('mouseMoved', cx + (drag * s) / steps, cy, { button: 'right', buttons: 2 });
    if (zoom && s % 3 === 0) await mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: zoom });
    await sleep(33);
  }
  await mouse('mouseReleased', cx + drag, cy, { button: 'right', buttons: 0, clickCount: 1 });
}

try {
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
  if (TOUR) for (const size of sizes) await tour(size);
  else for (const { name, store, drag, zoom, setup, ui, still: only, run, ms = CLIP_MS } of SHOTS) {
    const dir = `raw/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(`${dir}/frames`, { recursive: true });
    await send('Page.navigate', { url: `${BASE}?store=${store}` });
    await ready();
    await ultra();
    if (setup) await evaluate(setup);
    if (ui) { await evaluate(`void document.head.appendChild(Object.assign(document.createElement('style'),{textContent:'#storecap{display:none!important}'}))`); await sleep(2500); await still(`${dir}/start.jpg`); console.log(`${dir}: still`); continue; }
    await hideUi();
    await sleep(4000);
    await still(`${dir}/start.jpg`);
    if (only) { console.log(`${dir}: still`); continue; }
    const frames = [];
    onFrame = (p) => { const f = `${dir}/frames/${String(frames.length).padStart(5, '0')}.jpg`; writeFileSync(f, Buffer.from(p.data, 'base64')); frames.push([f, p.metadata.timestamp]); };
    await send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W * SCALE, maxHeight: H * SCALE, everyNthFrame: 1 });
    if (run) await send('Runtime.evaluate', { expression: run, awaitPromise: true, timeout: ms + 30000 }); else await move(drag, zoom, ms);
    await send('Page.stopScreencast'); onFrame = null;
    await sleep(600);
    await still(`${dir}/end.jpg`);
    // ffmpeg concat list with real frame durations (screencast frames arrive irregularly).
    writeFileSync(`${dir}/frames.txt`, frames.map(([f, t], i) => `file 'frames/${f.split('/').pop()}'\nduration ${((frames[i + 1]?.[1] ?? t + 1 / 30) - t).toFixed(4)}`).join('\n') + '\n');
    console.log(`${dir}: ${frames.length} frames`);
  }
} finally { ws.close(); chrome.kill(); }
