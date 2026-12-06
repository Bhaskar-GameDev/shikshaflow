// Recording starts on Sarvam; the browser goes offline mid-recording. What happens to the recording?
const { chromium } = require('playwright');
(async () => {
  const WAV = __dirname + '/fake-mic.wav';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`] });
  const ctx = await b.newContext({ permissions: ['microphone'] });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i', '1'); sessionStorage.setItem('shikshaflow.session.v1', 'u-lakshmi');
    localStorage.setItem('shikshaflow.settings.v1', JSON.stringify({ groqKey: '', groqModel: 'llama-3.3-70b-versatile', muted: true, micLang: 'en-IN', smsLang: 'auto', online: true, noisy: false, autoRun: true, wisprKey: '', sarvamKey: 'sk_M', geminiKey: '' })); } });
  const p = await ctx.newPage();
  const calls = [];
  await p.route('**/sarvam-api/**', (r) => { calls.push('sarvam'); r.fulfill({ status: 200, contentType: 'application/json', body: '{"transcript":"Ravi absent"}' }); });
  await p.route('https://platform-api.wisprflow.ai/**', (r) => { calls.push('wispr-rest ' + r.request().headers().authorization); r.abort(); });
  await p.routeWebSocket(/wisprflow/, (ws) => { calls.push('wispr-ws ' + ws.url()); ws.close(); });
  await p.goto('http://localhost:4175/');
  await p.getByRole('button', { name: 'Speak an update' }).click();
  await p.waitForTimeout(700);
  const btn1 = await p.locator('section[aria-label="Speak or type an update"] button').first().innerText();
  await ctx.setOffline(true);
  await p.waitForTimeout(6000);
  const alert = (await p.locator('[role=alert]').allTextContents()).join(' | ');
  console.log(JSON.stringify({ btnWhileRecording: btn1, calls, alert: alert.slice(0, 300) }, null, 1));
  await b.close();
})();
