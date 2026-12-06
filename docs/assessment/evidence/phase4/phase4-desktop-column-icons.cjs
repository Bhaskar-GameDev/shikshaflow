const { chromium } = require('/opt/node-tools/node_modules/playwright');
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await (await b.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
  await p.goto('http://localhost:5199/');
  await p.getByRole('button', { name: /Rao Sir/ }).first().click();
  for (const d of '9999') await p.getByRole('button', { name: d, exact: true }).click();
  await p.waitForTimeout(700);
  await p.keyboard.press('Escape');
  const reg = p.locator('section[aria-label="Live register"]');
  const wrap = reg.locator('thead th').nth(5).locator('span.inline-flex').first();
  console.log('desktop idle opacity', await wrap.evaluate((el) => getComputedStyle(el).opacity));
  await reg.getByRole('button', { name: 'Rename Last_Updated' }).focus();
  await p.waitForTimeout(300);
  console.log('desktop focused opacity', await wrap.evaluate((el) => getComputedStyle(el).opacity), 'cls', await wrap.getAttribute('class'), 'active', await p.evaluate(() => document.activeElement.outerHTML.slice(0, 120)), 'matches', await wrap.evaluate((el) => el.matches(':focus-within')));
  // inline cell edit: Escape cancels the edit only
  await reg.locator('tbody tr').first().locator('td').nth(2).click();
  await p.waitForTimeout(100);
  console.log('editor open', await reg.locator('tbody input').count(), 'label', await reg.locator('tbody input').getAttribute('aria-label'));
  await p.keyboard.press('Escape');
  console.log('editor after Escape', await reg.locator('tbody input').count());
  await b.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
