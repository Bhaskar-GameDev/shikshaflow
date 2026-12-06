// End-to-end harness for useVoice engine selection: real app (vite preview :4175), fake mic from a WAV file,
// all cloud endpoints intercepted with page.route / routeWebSocket. Usage: node voice-e2e.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const WAV = path.join(DIR, 'fake-mic.wav');
const BASE = 'http://localhost:4175/';

function makeWav() {
  const rate = 48000;
  const secs = 6;
  const n = rate * secs;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const s = t > 0.3 && t < 1.8 ? 0.4 * Math.sin(2 * Math.PI * 440 * t) : 0;
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(WAV, buf);
}

function parseWavHeader(b) {
  // find RIFF inside multipart body
  const i = b.indexOf(Buffer.from('RIFF'));
  if (i < 0) return null;
  return { rate: b.readUInt32LE(i + 24), ch: b.readUInt16LE(i + 22), bits: b.readUInt16LE(i + 34), dataBytes: b.readUInt32LE(i + 40), secs: b.readUInt32LE(i + 40) / 2 / b.readUInt32LE(i + 24) };
}

async function scenario(browser, name, { settings = {}, sarvam, groq, wispr, offline = false, taps = 1 }) {
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  const calls = [];
  await ctx.addInitScript((s) => {
    if (!sessionStorage.getItem('init')) {
      sessionStorage.setItem('init', '1');
      sessionStorage.setItem('shikshaflow.session.v1', 'u-lakshmi');
      const base = { groqKey: '', groqModel: 'llama-3.3-70b-versatile', muted: true, micLang: 'en-IN', smsLang: 'auto', online: true, noisy: false, autoRun: true, wisprKey: '', sarvamKey: '', geminiKey: '' };
      localStorage.setItem('shikshaflow.settings.v1', JSON.stringify({ ...base, ...s }));
    }
  }, settings);
  const page = await ctx.newPage();
  const consoleErrs = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 160)); });
  await page.route('**/sarvam-api/**', async (route) => {
    const req = route.request();
    calls.push({ to: 'sarvam', url: req.url(), keyHdr: req.headers()['api-subscription-key'], wav: parseWavHeader(req.postDataBuffer() || Buffer.alloc(0)) });
    const r = sarvam ? sarvam(calls.filter((c) => c.to === 'sarvam').length) : { status: 500, body: {} };
    await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  await page.route('https://api.sarvam.ai/**', async (route) => { calls.push({ to: 'sarvam-direct', url: route.request().url() }); await route.fulfill({ status: 500, body: '{}' }); });
  await page.route('https://api.groq.com/**', async (route) => {
    const req = route.request();
    calls.push({ to: 'groq', url: req.url(), auth: req.headers()['authorization'], wav: parseWavHeader(req.postDataBuffer() || Buffer.alloc(0)) });
    const r = groq ? groq() : { status: 500, body: {} };
    await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  await page.route('https://platform-api.wisprflow.ai/**', async (route) => {
    calls.push({ to: 'wispr-rest', url: route.request().url() });
    if (offline) return route.abort('internetdisconnected');
    const r = wispr ? wispr() : { status: 500, body: {} };
    await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  await page.routeWebSocket(/wisprflow/, (ws) => {
    calls.push({ to: 'wispr-ws', url: ws.url().replace(/api_key=[^&]+/, 'api_key=<redacted>') });
    if (offline) { ws.close(); return; }
    ws.onMessage((m) => { calls.push({ to: 'wispr-ws-msg', msg: String(m).slice(0, 80) }); if (String(m).includes('commit')) ws.send(JSON.stringify({ status: 'text', body: { text: 'Ravi absent' } })); });
  });
  await page.route('https://generativelanguage.googleapis.com/**', (r) => r.fulfill({ status: 500, body: '{}' }));

  await page.goto(BASE);
  await page.waitForSelector('text=Speak an update', { timeout: 15000 });
  if (offline) await ctx.setOffline(true);
  await page.waitForTimeout(300);
  const engineLabel = async () => {
    await page.locator('summary', { hasText: 'Demo and troubleshooting' }).click().catch(() => {});
    const t = await page.locator('text=Speech-to-text:').first().locator('..').innerText().catch(() => '?');
    await page.locator('summary', { hasText: 'Demo and troubleshooting' }).click().catch(() => {});
    return t.replace(/\s+/g, ' ');
  };
  const out = { name, steps: [] };
  for (let t = 0; t < taps; t++) {
    const before = await engineLabel();
    await page.getByRole('button', { name: 'Speak an update' }).click();
    await page.waitForTimeout(6500);
    const body = await page.locator('body').innerText();
    const said = (body.match(/You said: [^\n]*/) || [''])[0];
    const err = (await page.locator('[role=alert]').allTextContents()).join(' || ').slice(0, 400);
    out.steps.push({ tap: t + 1, engineBefore: before, said, msg: err });
  }
  out.engineAfter = await engineLabel();
  out.calls = calls;
  out.consoleErrs = consoleErrs.slice(0, 3);
  await ctx.close();
  return out;
}

(async () => {
  makeWav();
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`] });
  const ok = (t) => () => ({ status: 200, body: { transcript: t, text: t, segments: [{ avg_logprob: -0.1, no_speech_prob: 0.01 }] } });
  const results = [];
  const only = process.argv[2];
  const S = [
    ['A sarvam only ok', { settings: { sarvamKey: 'sk_A' }, sarvam: ok('Ravi absent') }],
    ['B sarvam 500 -> groq ok', { settings: { sarvamKey: 'sk_B', groqKey: 'gsk_B' }, sarvam: () => ({ status: 500, body: { message: 'boom' } }), groq: ok('Ravi absent') }],
    ['C sarvam 403 + groq 401, then retap', { settings: { sarvamKey: 'sk_C', groqKey: 'gsk_C' }, sarvam: () => ({ status: 403, body: { error: { message: 'Invalid key' } } }), groq: () => ({ status: 401, body: {} }), taps: 2 }],
    ['D groq only ok', { settings: { groqKey: 'gsk_D' }, groq: ok('Ravi absent') }],
    ['E wispr key, browser offline', { settings: { wisprKey: 'wk_E' }, offline: true, taps: 2 }],
    ['F wispr key, app online toggle off', { settings: { wisprKey: 'wk_F', online: false } }],
    ['G sarvam key, app online toggle off', { settings: { sarvamKey: 'sk_G', online: false } }],
    ['H wispr ok via ws', { settings: { wisprKey: 'wk_H' } }],
    ['I no keys', { settings: {} }],
    ['J sarvam 429 rate limit with groq', { settings: { sarvamKey: 'sk_J', groqKey: 'gsk_J' }, sarvam: () => ({ status: 429, body: {} }), groq: ok('Ravi absent'), taps: 2 }],
    ['K sarvam empty transcript with groq', { settings: { sarvamKey: 'sk_K', groqKey: 'gsk_K' }, sarvam: ok(''), groq: ok('Ravi absent') }],
    ['L hindi mic sarvam fail -> groq', { settings: { sarvamKey: 'sk_L', groqKey: 'gsk_L', micLang: 'hi-IN' }, sarvam: () => ({ status: 500, body: {} }), groq: ok('रवि नहीं आया') }],
    ['M sarvam 403 + groq ok, 2 taps', { settings: { sarvamKey: 'sk_M', groqKey: 'gsk_M' }, sarvam: () => ({ status: 403, body: {} }), groq: ok('Ravi absent'), taps: 2 }],
  ];
  for (const [name, opts] of S) {
    if (only && !name.startsWith(only)) continue;
    try { results.push(await scenario(browser, name, opts)); } catch (e) { results.push({ name, error: String(e).slice(0, 300) }); }
  }
  await browser.close();
  fs.writeFileSync(path.join(DIR, 'voice-e2e.out.json'), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1));
})();
