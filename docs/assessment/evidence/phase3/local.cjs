const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const t0 = Date.now(); await p.goto('http://localhost:4175/');
  await p.getByRole('button', { name: /Lakshmi/ }).first().waitFor();
  console.log('first paint ms:', Date.now() - t0, '| banner:', await p.locator('text=/School server|This phone only/').first().innerText());
  await p.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await p.getByRole('button', { name: d, exact: true }).click();
  await p.waitForTimeout(800);
  await p.locator('textarea').fill('Arjun absent'); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: 'Save changes' }).click(); await p.waitForTimeout(1500);
  const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => /server|auditSent/.test(k)));
  console.log('server keys in local mode:', keys, '| sync badge present:', await p.locator('header button[role=status]').count());
  console.log('errors:', errs); await b.close();
})();
