// Phase 3: demo stand-ins replaced (SF-24, SF-27).
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 } }); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:4175/');
  await p.getByRole('button', { name: /Lakshmi/ }).first().click();
  for (const d of '1111') await p.getByRole('button', { name: d, exact: true }).click();
  await p.waitForTimeout(800);
  // Old "noisy" setting saved on the device must not block typed commands.
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('shikshaflow.settings.v1') || '{}'); s.noisy = true; localStorage.setItem('shikshaflow.settings.v1', JSON.stringify(s)); });
  await p.reload(); await p.waitForTimeout(1500);
  await p.locator('textarea').fill('Arjun absent... Kiran absent...'); await p.waitForTimeout(1800);
  console.log('typed command with "..." and old noisy flag -> Save button:', await p.getByRole('button', { name: 'Save changes' }).count(), '| noise banner:', await p.locator('text=noise gate').count());
  await p.getByRole('button', { name: 'Save changes' }).click(); await p.waitForTimeout(800);
  // Noise meter text.
  const meter = await p.locator('text=Voice clarity').count();
  console.log('voice clarity meter present:', meter, '| "Simulate noisy" toggle:', await p.locator('text=Simulate noisy').count());
  // Reading check demo is not saved.
  const before = await p.evaluate(() => localStorage.getItem('shikshaflow.reading.6A.v1'));
  await p.locator('textarea').fill('Start reading check for Arjun level 1'); await p.waitForTimeout(400);
  await p.getByRole('button', { name: /Review changes/ }).click().catch(() => {}); await p.keyboard.press('Enter').catch(() => {});
  await p.waitForTimeout(1200);
  await p.getByRole('button', { name: /Demo: student reads/ }).click();
  await p.waitForTimeout(7000);
  const after = await p.evaluate(() => localStorage.getItem('shikshaflow.reading.6A.v1'));
  console.log('demo result note:', await p.locator('text=/Demo only|Saved to/').first().innerText().catch(() => 'n/a'), '| reading records unchanged:', before === after);
  console.log('errors:', errs); await b.close();
})();
