const L = require('./lib');
const sheetOf = async (page, label) => { const cur = await L.lsJ(page,'shikshaflow.workbook.v1'); if (cur.classLabel===label) return cur; return L.lsJ(page, `shikshaflow.class.${label}.v1`); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  // Save a 6A command first: marks Arjun (row 3) & Meena (row 4) absent and everyone else present
  await page.getByPlaceholder(/Ravi aur Sita/).fill('Arjun aur Meena absent, MDM 37');
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(800);
  // Now 3B: take roll by voice in 3B
  await page.locator('header select').selectOption('3B'); await page.waitForTimeout(800);
  await page.getByPlaceholder(/Ravi aur Sita|absent/).fill('Aarav absent');
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(800);
  let b = await sheetOf(page,'3B'); console.log('3B after save:', b.sheets[0].rows.slice(0,5).map(r=>r.Student_Name+'='+r.Status).join(', '));
  // Now log out, Ramesh logs in (3B only) and hits Ctrl+Z twice
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Log out/ }).click(); await page.waitForTimeout(500);
  await page.getByRole('button', { name: /Ramesh/ }).click();
  for (const d of '2222') await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(800);
  console.log('Ramesh undo stack len', (await L.lsJ(page,'shikshaflow.undoStack.v1')).length, 'summaries', (await L.lsJ(page,'shikshaflow.undoStack.v1')).map(u=>u.summary));
  await page.locator('body').click({position:{x:5,y:300}});
  await page.keyboard.press('Control+z'); await page.waitForTimeout(700);
  console.log('toast1:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' | '));
  b = await sheetOf(page,'3B'); console.log('3B after undo1:', b.sheets[0].rows.slice(0,5).map(r=>r.Student_Name+'='+r.Status).join(', '));
  await page.keyboard.press('Control+z'); await page.waitForTimeout(700);
  console.log('toast2:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' | '));
  await L.shot(page, '20-ramesh-undo-6A-onto-3B');
  b = await sheetOf(page,'3B');
  console.log('3B after undo2 (Lakshmi 6A record applied to 3B?):', b.sheets[0].rows.slice(0,6).map(r=>r.Student_Name+'='+JSON.stringify(r.Status)).join(', '));
  console.log('3B MDM rows count', b.sheets[1].rows.length, JSON.stringify(b.sheets[1].rows.slice(-2)));
  const a = await sheetOf(page,'6A'); console.log('6A still has Arjun', a.sheets[0].rows[3].Status, 'present', a.sheets[0].rows.filter(r=>r.Status==='Present').length);
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('last audit', JSON.stringify(audit.slice(-1)[0] ?? audit[0]).slice(0,600));
  console.log(logs);
  await browser.close();
})();
