const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
const path = require('path');
async function upload(page, file) {
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(200);
  await page.locator('input[type=file]').setInputFiles(path.resolve(file));
  await page.waitForTimeout(600);
  const dlg = await page.getByRole('alertdialog').innerText().catch(() => '(no dialog)');
  console.log('  upload dialog:', dlg.replace(/\n+/g, ' | ').slice(0, 300));
  await page.getByRole('button', { name: 'Open workbook' }).click(); await page.waitForTimeout(800);
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser, { timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  await page.goto(URL); await page.waitForTimeout(1000);
  await login(page, 'Rao Sir', '9999');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  console.log('today in browser:', await page.evaluate(() => new Date().toString()));
  await upload(page, 'files/Class_7C_Register.xlsx');
  console.log('classList', JSON.stringify((await ls(page, 'shikshaflow.classList.v1')).map((c) => c.label)));
  const h = await ls(page, 'shikshaflow.attHistory.7C.v1');
  console.log('7C history right after upload (no attendance taken today):', JSON.stringify(h));
  const wb = await ls(page, 'shikshaflow.class.7C.v1');
  console.log('7C MDM_Log row (file had 06-12-2026):', JSON.stringify(wb.sheets.find((s) => s.name === 'MDM_Log').rows));
  await upload(page, 'files/Class_5_govt.xlsx');
  console.log('classList', JSON.stringify((await ls(page, 'shikshaflow.classList.v1')).map((c) => c.label)));
  const legacy = await ls(page, 'shikshaflow.workbook.v1');
  console.log('govt file parsed as:', JSON.stringify({ label: legacy.classLabel, sheets: legacy.sheets.map((s) => ({ n: s.name, cols: s.columns, rows: s.rows.length })) }));
  console.log('screen:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
  await browser.close();
})();
