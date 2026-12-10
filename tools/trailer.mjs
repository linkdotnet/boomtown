// Worlds trailer: node tools/trailer.mjs [gameUrl] [still|capture|assemble] [segment names...]
// Needs the game's `npm run dev`. Frame-steps each world's flythrough (?store=1&world=<type>, patched in flight by cdp.mjs) and screencasts the real menu, world picker and in-game UI,
// then xfades everything into raw/trailer/trailer.mp4. tools/encode.sh turns it into media/trailer*.
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { launch, sleep } from './cdp.mjs';

const args = process.argv.slice(2);
const BASE = /^https?:/.test(args[0] || '') ? args.shift() : 'http://localhost:5173/';
const MODE = ['still', 'capture', 'assemble'].includes(args[0]) ? args.shift() : 'capture';
const ONLY = args;
const W = 1920, H = 1080, FPS = 30, OUT = 'raw/trailer', XFADE = 0.7;
const ff = (...a) => { const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', ...a], { stdio: 'inherit' }); if (r.status) throw new Error('ffmpeg failed'); };

// Camera specs in tile coordinates [x, z, height above ground]. The showcase city: downtown (34,44), park (24,49), Ferris wheel (46,52), industry (42,58), farms (8,39).
// orbit: c = centre, r/el/az = [from, to] radius, elevation and azimuth; fly: from/to = camera, look = [from, to] target.
const SHOTS = {
  river:   { world: 'river',   secs: 5, tod: [0.28, 0.36], weather: { season: 2, snow: 0, sky: 'sunny', temp: 18 }, orbit: { c: [34, 44, 2], r: [40, 30], el: [0.5, 0.42], az: [0.2, 1.1] } },
  lakes:   { world: 'lakes',   secs: 4, tod: [0.42, 0.46], weather: { season: 2, snow: 0, sky: 'sunny', temp: 24 }, fly: { from: [14, 48, 6], to: [38, 48, 7], look: [[34, 46, 1], [52, 46, 2]] } },
  coast:   { world: 'coast',   secs: 4, tod: [0.5, 0.52], weather: { season: 2, snow: 0, sky: 'sunny', temp: 26 }, orbit: { c: [26, 48, 1], r: [18, 40], el: [0.22, 0.75], az: [-0.6, -0.1] } },
  islands: { world: 'islands', secs: 4, tod: [0.68, 0.72], weather: { season: 2, snow: 0, sky: 'cloudy', temp: 22 }, orbit: { c: [34, 44, 2], r: [30, 30], el: [0.35, 0.35], az: [2.0, 2.9] } },
  desert:  { world: 'desert',  secs: 4, tod: [0.5, 0.52], weather: { season: 2, snow: 0, sky: 'sunny', temp: 39 }, fly: { from: [6, 40, 6], to: [30, 42, 7], look: [[28, 44, 1], [50, 46, 2]] } },
  azores:  { world: 'azores',  secs: 4, tod: [0.72, 0.77], weather: { season: 2, snow: 0, sky: 'sunny', temp: 21 }, orbit: { c: [46, 52, 1], r: [16, 12], el: [0.3, 0.38], az: [0.4, 1.2] } },
  amazon:  { world: 'amazon',  secs: 4, tod: [0.55, 0.58], weather: { season: 2, snow: 0, sky: 'rain', temp: 28 }, orbit: { c: [30, 48, 1], r: [20, 16], el: [0.28, 0.3], az: [0.9, 1.6] } },
  boreal:  { world: 'boreal',  secs: 4, tod: [0.66, 0.7], weather: { season: 0, snow: 0.9, sky: 'snow', temp: -6 }, fly: { from: [12, 52, 6], to: [36, 50, 6], look: [[34, 48, 1], [50, 46, 2]] } },
  alaska:  { world: 'alaska',  secs: 5, tod: [0.93, 0.97], weather: { season: 0, snow: 0.9, sky: 'sunny', temp: -12 }, wait: 9000, orbit: { c: [34, 44, 9], r: [42, 36], el: [0.17, 0.23], az: [-1.9, -1.3] } },
  outro:   { world: 'river',   secs: 5, tod: [0.72, 0.8], weather: { season: 2, snow: 0, sky: 'sunny', temp: 20 }, orbit: { c: [34, 44, 2], r: [34, 44], el: [0.4, 0.55], az: [1.4, 0.6] }, cap: 'outro' },
};
// Montage order with the transition into each segment.
const ORDER = [['menu'], ['river', 'circleopen'], ['lakes', 'slideleft'], ['coast', 'zoomin'], ['islands', 'wipeleft'], ['desert', 'pixelize'], ['azores', 'fadewhite'], ['amazon', 'smoothup'], ['boreal', 'radial'], ['alaska', 'dissolve'], ['ui', 'fadeblack'], ['outro', 'circleclose']];

const PAGE = `(async () => {
  const { N } = await import('/src/config.js');
  const { heightAt, WORLDS } = await import('/src/world.js');
  const { sim, renderer, agents } = window.__g, fx = renderer.fx, ctl = renderer.controls, cam = renderer.camera, V = cam.position.constructor;
  const lerp = (a, b, u) => a + (b - a) * u, L = (p, q, u) => p.map((v, i) => lerp(v, q[i], u));
  const at = ([x, z, h]) => { const wx = x - N / 2 + 0.5, wz = z - N / 2 + 0.5; return new V(wx, Math.max(heightAt(sim.w, wx, wz), 0) + h, wz); };
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = '#vcap{position:fixed;left:84px;bottom:76px;z-index:70;pointer-events:none;color:#fff;text-shadow:0 2px 24px rgba(0,0,0,.7),0 1px 3px rgba(0,0,0,.55);opacity:0}#vcap small{display:block;font:700 22px Inter;letter-spacing:.18em;text-transform:uppercase;color:#ffd66b;margin-bottom:6px}#vcap b{display:block;font:800 88px/1 Outfit}#vcap span{display:block;font:500 32px Inter;color:#e6eef8;margin-top:10px}#vend{position:fixed;inset:0;z-index:70;pointer-events:none;display:grid;place-content:center;justify-items:center;text-align:center;color:#fff;text-shadow:0 2px 30px rgba(0,0,0,.65);opacity:0;background:radial-gradient(ellipse at center,rgba(8,14,28,.55),rgba(8,14,28,.15) 70%)}#vend img{width:150px;border-radius:34px;box-shadow:0 12px 40px rgba(0,0,0,.45)}#vend b{font:800 120px/1.1 Outfit;letter-spacing:.08em;margin-top:22px}#vend span{font:500 38px Inter;color:#e6eef8}#vend small{font:700 24px Inter;letter-spacing:.2em;text-transform:uppercase;color:#ffd66b;margin-top:28px}';
  const cap = Object.assign(document.body.appendChild(document.createElement('div')), { id: 'vcap' });
  const end = Object.assign(document.body.appendChild(document.createElement('div')), { id: 'vend', innerHTML: '<img src="/icon.png"><b>BOOMTOWN</b><span>Build a living city through every season</span><small>iOS · iPadOS · Android</small>' });
  let spec, n = 0;
  const pose = (u) => {
    if (spec.orbit) {
      const o = spec.orbit, c = at(o.c), r = lerp(...o.r, u), e = lerp(...o.el, u), a = lerp(...o.az, u);
      const pos = c.clone().add(new V(r * Math.cos(e) * Math.sin(a), r * Math.sin(e), r * Math.cos(e) * Math.cos(a)));
      pos.y = Math.max(pos.y, at([o.c[0], o.c[1], 0]).y + 1.5);
      return { pos, tgt: c };
    }
    return { pos: at(L(spec.fly.from, spec.fly.to, u)), tgt: at(L(spec.fly.look[0], spec.fly.look[1], u)) };
  };
  const fade = (t, d) => Math.max(0, Math.min(1, t / 0.5, (d - t) / 0.5));
  window.__v = {
    setup(s, i, total) {
      spec = s; n = total;
      Object.assign(sim.weather, s.weather); renderer.lastSky = null;
      ctl.maxPolarAngle = 1.75;
      style.textContent += 'body>:not(#view):not(#vcap):not(#vend){display:none!important}';
      const w = WORLDS[s.world];
      cap.innerHTML = s.cap ? '' : '<small>World ' + (i + 1) + ' of ' + total + '</small><b>' + w.name + '</b><span>' + w.desc + '</span>';
      this.frame(0, 0);
    },
    frame(u, t) {
      const p = pose(u); ctl.target.copy(p.tgt); cam.position.copy(p.pos);
      fx.setTime((fx.g.timeOfDay = lerp(...spec.tod, u)));
      agents.update(1 / 30, 1);
      const d = spec.secs, o = fade(t, d);
      cap.style.opacity = o; cap.style.transform = 'translateY(' + (1 - o) * 14 + 'px)';
      end.style.opacity = spec.cap ? Math.max(0, Math.min(1, (t - 0.8) / 0.8)) : 0;
      dispatchEvent(new PointerEvent('pointermove'));
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    orbit(az0, speed, el, dist, c, t) {
      const cc = at(c), a = az0 + speed * t;
      ctl.target.copy(cc); cam.position.copy(cc).add(new V(dist * Math.cos(el) * Math.sin(a), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(a)));
      agents.update(1 / 30, 1); dispatchEvent(new PointerEvent('pointermove'));
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
  };
  return true;
})()`;

const ready = async (c) => { for (let t = 0; t < 600; t++) { if (await c.evaluate('!!window.storeReady')) return; await sleep(250); } throw new Error('scene never became ready'); };
// ?store forces the High preset; switch to Ultra through the Settings panel like a player would.
const ultra = async (c) => {
  await c.evaluate(`document.querySelector('[data-modal="settings"]').click(); document.querySelector('[data-preset="ultra"]').click(); dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  for (let t = 0; JSON.parse(await c.evaluate(`localStorage.getItem('metro:gfx')`)).preset !== 'ultra'; t++) { if (t > 80) throw new Error('Ultra preset not applied'); await sleep(250); }
};
const boot = async (c, query) => { await c.send('Page.navigate', { url: BASE + query }); await ready(c); await ultra(c); await c.evaluate(PAGE); await sleep(1500); };
const encode = (dir, name, ...input) => ff(...input, '-an', '-c:v', 'libx264', '-crf', '12', '-preset', 'fast', '-pix_fmt', 'yuv420p', `${OUT}/${name}.mp4`);

async function shoot(c, name, i, total) {
  const spec = SHOTS[name], dir = `${OUT}/${name}`;
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  await boot(c, `?store=1&world=${spec.world}`);
  // Scene 1 leaves the zones palette open, which tints the terrain.
  await c.evaluate(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); __v.setup(${JSON.stringify(spec)}, ${i}, ${total})`);
  await sleep(spec.wait ?? 3000);
  const frames = Math.round(spec.secs * FPS);
  if (MODE === 'still') { await c.evaluate(`__v.frame(0.5, ${spec.secs / 2})`); return void (await c.shot(`${OUT}/still-${name}.jpg`, 'jpeg', 92)); }
  for (let f = 0; f < frames; f++) {
    await c.evaluate(`__v.frame(${f / (frames - 1)}, ${f / FPS})`);
    await c.shot(`${dir}/${String(f).padStart(5, '0')}.jpg`, 'jpeg', 95);
  }
  encode(dir, name, '-framerate', String(FPS), '-i', `${dir}/%05d.jpg`);
  console.log(`${name}: ${frames} frames`);
}

// Real-time recording of the live UI: screencast frames keep their true timing, ffmpeg resamples to 30 fps.
async function record(c, name, ms, timeline) {
  const dir = `${OUT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const frames = [];
  c.on('Page.screencastFrame', (p) => { c.send('Page.screencastFrameAck', { sessionId: p.sessionId }); const f = `${dir}/${String(frames.length).padStart(5, '0')}.jpg`; writeFileSync(f, Buffer.from(p.data, 'base64')); frames.push([f, p.metadata.timestamp]); });
  await c.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  const t0 = Date.now();
  for (const [at, js] of timeline) { await sleep(Math.max(0, at - (Date.now() - t0))); await c.evaluate(js); }
  await sleep(Math.max(0, ms - (Date.now() - t0)));
  await c.send('Page.stopScreencast'); c.on('Page.screencastFrame', () => {});
  await sleep(300);
  writeFileSync(`${dir}/frames.txt`, frames.map(([f, t], i) => `file '${f.split('/').pop()}'\nduration ${((frames[i + 1]?.[1] ?? t + 1 / 30) - t).toFixed(4)}`).join('\n') + '\n');
  encode(dir, name, '-f', 'concat', '-safe', '0', '-i', `${dir}/frames.txt`, '-vf', `fps=${FPS},scale=${W}:${H}`);
  console.log(`${name}: ${frames.length} screencast frames`);
}

const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`;
async function menu(c) {
  await c.send('Page.navigate', { url: BASE });
  for (let t = 0; !(await c.evaluate(`!!document.querySelector('#t-new')`)); t++) { if (t > 200) throw new Error('menu never appeared'); await sleep(250); }
  const next = [0, 1, 2, 3, 4].map((k) => [6500 + k * 1700, click('.nav.next')]);
  await record(c, 'menu', 16000, [[4200, click('#t-new')], ...next]);
}
// Frame-stepped like the worlds (the 3D view is too heavy for a real-time screencast); panel animations play in real time between frames, so they snap in.
async function ui(c) {
  await boot(c, '?store=1&world=river');
  await c.evaluate(`(async () => { dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.querySelector('#storecap')?.remove(); document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '#vcap,#vend{display:none}' })); window.__idx = (await import('/src/world.js')).idx; return 0; })()`);
  const dir = `${OUT}/ui`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const g = (js) => `(() => { const { ui } = window.__g; ${js}; return 0; })()`;
  const timeline = [
    [0.5, g(`ui.openCat('health')`)],
    [3.6, g(`ui.select(__idx(16, 46))`)],
    [6.5, g(`ui.select(-1); ui.setOverlay('landValue'); ui.toggleLayers(true)`)],
    [9.5, g(`ui.setOverlay('traffic')`)],
    [12, g(`ui.setOverlay('none'); ui.toggleLayers(false)`)],
  ];
  const secs = 14, frames = secs * FPS;
  await sleep(1500);
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    while (timeline.length && timeline[0][0] <= t) { await c.evaluate(timeline.shift()[1]); await sleep(120); }
    await c.evaluate(`__v.orbit(0.5, 0.045, 0.5, 30, [34, 44, 2], ${t})`);
    await c.shot(`${dir}/${String(f).padStart(5, '0')}.jpg`, 'jpeg', 95);
  }
  encode(dir, 'ui', '-framerate', String(FPS), '-i', `${dir}/%05d.jpg`);
  console.log(`ui: ${frames} frames`);
}

function assemble() {
  const probe = (n) => +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `${OUT}/${n}.mp4`]).stdout.toString();
  const names = ORDER.map(([n]) => n), durs = names.map(probe);
  const inputs = names.flatMap((n) => ['-i', `${OUT}/${n}.mp4`]);
  let filter = '', len = durs[0];
  ORDER.slice(1).forEach(([, tr], k) => {
    filter += `[${k ? `v${k}` : '0'}][${k + 1}]xfade=transition=${tr}:duration=${XFADE}:offset=${(len - XFADE).toFixed(3)}[v${k + 1}];`;
    len += durs[k + 1] - XFADE;
  });
  ff(...inputs, '-filter_complex', filter.slice(0, -1), '-map', `[v${ORDER.length - 1}]`, '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', '-pix_fmt', 'yuv420p', `${OUT}/trailer.mp4`);
  console.log(`trailer.mp4: ${len.toFixed(1)} s`);
}

if (MODE === 'assemble') assemble();
else {
  mkdirSync(OUT, { recursive: true });
  const c = await launch({ width: W, height: H });
  try {
    await c.patchGame();
    await c.send('Page.enable');
    const worlds = ORDER.map(([n]) => n).filter((n) => SHOTS[n] && n !== 'outro');
    const want = (n) => !ONLY.length || ONLY.includes(n);
    if (MODE === 'capture' && want('menu')) await menu(c);
    for (const n of Object.keys(SHOTS)) if (want(n)) await shoot(c, n, Math.max(0, worlds.indexOf(n)), worlds.length);
    if (MODE === 'capture' && want('ui')) await ui(c);
    if (MODE === 'capture' && !ONLY.length) assemble();
  } finally { c.close(); }
}
