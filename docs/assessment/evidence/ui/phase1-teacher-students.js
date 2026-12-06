const L = require('./lib.cjs');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Ramesh');
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Add or remove students/}).click(); await page.waitForTimeout(400);
  const d = page.getByRole('dialog').last();
  await d.getByRole('button',{name:'Add student'}).click(); await page.waitForTimeout(200);
  const inputs = d.locator('input'); const n = await inputs.count();
  await inputs.nth(n-2).fill('Test Child');
  await d.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(500);
  console.log('toast:', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  const wb = await L.lsJ(page,'shikshaflow.class.3B.v1'); console.log('3B students', wb.sheets[0].rows.length, wb.sheets[0].rows.some(r=>r.Student_Name==='Test Child'));
  console.log('errors:', logs); await browser.close();
})();
