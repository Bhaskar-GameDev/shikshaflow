// With the persisted "Simulate noisy classroom" toggle on, is a TYPED command rejected by the noise gate?
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext();
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i', '1'); sessionStorage.setItem('shikshaflow.session.v1', 'u-lakshmi');
    localStorage.setItem('shikshaflow.settings.v1', JSON.stringify({ groqKey: '', groqModel: 'llama-3.3-70b-versatile', muted: true, micLang: 'en-IN', smsLang: 'auto', online: true, noisy: true, autoRun: false, wisprKey: '', sarvamKey: '', geminiKey: '' })); } });
  const p = await ctx.newPage(); await p.goto('http://localhost:4175/');
  await p.waitForSelector('text=Speak an update');
  await p.locator('textarea').first().fill('Ravi absent');
  await p.getByRole('button', { name: /Review changes/ }).click();
  await p.waitForTimeout(1500);
  const body = await p.locator('body').innerText();
  console.log('noise-gate banner shown:', /rejected by the noise gate/i.test(body), '|', (body.match(/Audio rejected[^\n]*\n[^\n]*/) || [''])[0]);
  await p.reload(); await p.waitForTimeout(1000);
  console.log('noisy persisted after reload:', JSON.parse(await p.evaluate(() => localStorage.getItem('shikshaflow.settings.v1'))).noisy);
  await b.close();
})();
