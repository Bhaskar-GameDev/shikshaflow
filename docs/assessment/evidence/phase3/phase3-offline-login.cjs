// Phase 3: school-server phone goes offline: app opens, the teacher logs in offline, the roll call
// waits on the phone, then reaches the server after the next online login.
const { chromium } = require('playwright');
const URL = 'http://localhost:4175/';
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
const pinPad = async (p, pin) => { for (const d of pin) await p.getByRole('button', { name: d, exact: true }).click(); await p.waitForTimeout(1500); };
(async () => {
  const b = await chromium.launch();
  // The headteacher puts the classes on the server first.
  const hctx = await b.newContext(); const h = await hctx.newPage();
  await h.goto(URL); await h.getByRole('button', { name: /Rao/ }).click(); await pinPad(h, '9999'); await h.waitForTimeout(3000);
  const ctx = await b.newContext(); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await p.getByRole('button', { name: /Lakshmi/ }).click(); await pinPad(p, '1111'); await p.waitForTimeout(1500);
  // Close the tab (session gone), go offline, reopen.
  await p.getByRole('button', { name: 'Menu' }).click(); await p.getByRole('button', { name: /Log out|Switch user/ }).first().click(); await p.waitForTimeout(500);
  await p.getByRole('button', { name: /Discard/ }).click({ timeout: 800 }).catch(() => {});
  await ctx.setOffline(true);
  await p.reload(); await p.waitForTimeout(2500);
  console.log('offline banner:', await p.locator('text=/School server|This phone only/').first().innerText());
  await p.getByRole('button', { name: /Lakshmi/ }).click(); await pinPad(p, '0000');
  console.log('wrong PIN offline:', (await p.locator('[role=alert]').first().innerText()).trim());
  await pinPad(p, '1111');
  console.log('badge after offline login:', await p.locator('header [role=status]').first().getAttribute('aria-label'));
  await p.locator('textarea').fill('Kiran absent'); await p.waitForTimeout(1800);
  await p.getByRole('button', { name: 'Save changes' }).click(); await p.waitForTimeout(1200);
  const q = await p.evaluate(() => localStorage.getItem('shikshaflow.serverQueue.v1'));
  console.log('queued on phone:', q);
  // Back online: log out and in again; the queue is uploaded.
  await ctx.setOffline(false);
  await p.getByRole('button', { name: 'Menu' }).click(); await p.getByRole('button', { name: /Log out|Switch user/ }).first().click(); await p.waitForTimeout(500);
  await p.getByRole('button', { name: /Lakshmi/ }).click(); await pinPad(p, '1111'); await p.waitForTimeout(4000);
  const srv = await h.evaluate(async () => { const s = JSON.parse(sessionStorage.getItem('shikshaflow.serverSession.v1')); const r = await fetch('/api/classes/6A', { headers: { authorization: 'Bearer ' + s.token } }); return (await r.json()).class; });
  const kiran = Object.keys(srv.history[`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-${String(new Date().getDate()).padStart(2,'0')}`] || {}).find((n) => /Kiran/.test(n));
  console.log('server after online login: rev', srv.rev, '| updatedBy', srv.updatedBy, '| Kiran today:', kiran && srv.history[today][kiran]);
  console.log('queue now:', await p.evaluate(() => localStorage.getItem('shikshaflow.serverQueue.v1')), '| errors', errs);
  await b.close();
})();
