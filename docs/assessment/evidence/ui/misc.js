const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch({ viewport: { width: 1366, height: 900 } });
  await L.login(page, 'Ramesh');
  const reg = page.getByRole('region',{name:'Live register'});
  await reg.getByRole('button',{name:'Remove Status'}).click({force:true}); await page.waitForTimeout(300);
  console.log('confirm?', (await page.locator('[role=alertdialog]').allInnerTexts()).join('|').slice(0,200));
  if (await page.locator('[role=alertdialog]').count()) await page.locator('[role=alertdialog]').getByRole('button').last().click();
  await page.waitForTimeout(300);
  let wb = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('Attendance cols now', wb.sheets[0].columns);
  console.log('toast', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await page.locator('textarea').fill('Aarav absent'); await page.waitForTimeout(1800);
  const b = await page.innerText('body'); const i = b.indexOf('You said'); console.log('after remove Status, cmd:', b.slice(i, i+400).replace(/\n+/g,' | '));
  await L.shot(page,'J0-status-removed');
  await page.reload(); await page.waitForTimeout(600);
  wb = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('after reload cols', wb.sheets[0].columns);
  console.log(logs); await browser.close();
})();
