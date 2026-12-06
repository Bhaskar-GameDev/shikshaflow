const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext(); 
  await ctx.addInitScript(() => { sessionStorage.setItem('shikshaflow.session.v1', 'u-rao'); });
  const p = await ctx.newPage(); await p.goto('http://localhost:4175/'); await p.waitForTimeout(2500);
  await p.screenshot({ path: __dirname + '/shot.png' });
  try { await p.getByRole('button', { name: 'Speak an update' }).click({ timeout: 3000 }); } catch (e) { console.log(String(e).slice(0, 1500)); }
  await b.close();
})();
