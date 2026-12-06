const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
const path = require('path');
(async () => {
  const browser = await chromium.launch();
  const page = await (await newCtx(browser)).newPage();
  await page.goto(URL); await page.waitForTimeout(1000);
  await login(page, 'Rao Sir', '9999'); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.locator('input[type=file]').setInputFiles(path.resolve('files/Class_7C_Register.xlsx')); await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Open workbook' }).click(); await page.waitForTimeout(500);
  // real work in 6A: mark someone absent through the stored history (simulate prior real data)
  await page.evaluate(() => { const k = 'shikshaflow.attHistory.6A.v1'; const h = JSON.parse(localStorage.getItem(k)); h['2026-10-01'] = { 'Ravi Kumar': 'Absent' }; localStorage.setItem(k, JSON.stringify(h)); });
  console.log('before: classes', JSON.stringify((await ls(page, 'shikshaflow.classList.v1')).map((c) => c.label)), '6A has 2026-10-01:', !!(await ls(page, 'shikshaflow.attHistory.6A.v1'))['2026-10-01']);
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(200);
  await page.getByText('Demo data and reset').click();
  await page.getByText('Load demo classes').click(); await page.waitForTimeout(600);
  const dlg = await page.getByRole('alertdialog').count();
  console.log('confirmation dialog shown before overwrite?', dlg > 0);
  console.log('after: classes', JSON.stringify((await ls(page, 'shikshaflow.classList.v1')).map((c) => c.label)), '7C workbook still in storage:', !!(await ls(page, 'shikshaflow.class.7C.v1')), '6A has 2026-10-01:', !!(await ls(page, 'shikshaflow.attHistory.6A.v1'))['2026-10-01']);
  await browser.close();
})();
