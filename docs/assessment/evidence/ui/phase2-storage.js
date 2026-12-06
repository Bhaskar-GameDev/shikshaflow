// Phase 2 re-check of SF-16 (full storage) and SF-10 (demo history intact). Run as .cjs next to lib.js.
const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const h = await L.lsJ(page, 'shikshaflow.attHistory.6A.v1');
  console.log('SF-10 demo history days:', Object.keys(h).sort().join(' '));
  // Fill the rest of localStorage so the next save cannot fit.
  const filled = await page.evaluate(() => {
    let size = 1 << 20, i = 0;
    while (size > 64) { try { localStorage.setItem(`filler.${i++}`, 'x'.repeat(size)); } catch { size >>= 1; } }
    return i;
  });
  console.log('filler keys:', filled);
  await page.locator('textarea').fill('Arjun aur Meena absent'); await page.waitForTimeout(1800);
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(800);
  console.log('toast:', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g, ' '));
  console.log('banner:', (await page.locator('[role=alert]').allInnerTexts()).join('|').replace(/\n/g, ' '));
  await L.shot(page, 'P2-storage-full');
  // Free space: the banner must go away once a save succeeds again.
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('filler.')).forEach((k) => localStorage.removeItem(k)));
  await page.locator('textarea').fill('Sita absent'); await page.waitForTimeout(1800);
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(800);
  console.log('after freeing space - toast:', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g, ' '), '| banner count:', await page.locator('[role=alert]').count());
  console.log('errors:', logs); await browser.close();
})();
