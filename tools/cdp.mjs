import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width, height, port = 9336 }) {
  const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    `--remote-debugging-port=${port}`, `--window-size=${width + 40},${height + 140}`, '--no-first-run', '--no-default-browser-check', '--enable-unsafe-webgpu',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'boomtown-trailer-'))}`, 'about:blank'], { stdio: 'ignore' });
  let tabs = [];
  for (let i = 0; i < 50 && !tabs.length; i++) { try { tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page'); } catch {} await sleep(200); }
  const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = {};
  const handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method) handlers[d.method]?.(d.params); else { pending[d.id]?.(d.result); delete pending[d.id]; } };
  const send = (method, params = {}) => new Promise((r) => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (file, format = 'png') => writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format })).data, 'base64'));
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });
  // The game is not ours to edit: rewrite its main.js in flight so ?world=<type> picks the showcase map and window.__g exposes sim/ui/renderer for scripted cameras.
  const patchGame = async () => {
    const edits = [
      ["type: 'river', name: STORE", "type: new URLSearchParams(location.search).get('world') || 'river', name: STORE"],
      ['const ui = new UI(sim, renderer, agents);', 'const ui = new UI(sim, renderer, agents); window.__g = { sim, ui, renderer, agents };'],
    ];
    handlers['Fetch.requestPaused'] = async ({ requestId, request, responseStatusCode }) => {
      if (!responseStatusCode) return void send('Fetch.continueRequest', { requestId });
      const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId });
      let text = base64Encoded ? Buffer.from(body, 'base64').toString() : body;
      for (const [a, b] of edits) { if (!text.includes(a)) throw new Error(`patch target missing: ${a}`); text = text.replace(a, b); }
      send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }], body: Buffer.from(text).toString('base64') });
    };
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/src/main.js*', requestStage: 'Response' }] });
  };
  const close = () => { ws.close(); chrome.kill(); };
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return { send, evaluate, shot, mouse, patchGame, on: (method, fn) => (handlers[method] = fn), close };
}
