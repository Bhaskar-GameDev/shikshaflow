const L = require('./lib');
const wbc = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
(async () => {
  const { browser, page, logs } = await L.launch({ viewport: { width: 1366, height: 900 } });
  await L.login(page, 'Lakshmi');
  await L.shot(page,'80-desktop-home');
  const reg = page.getByRole('region',{name:'Live register'});
  console.log('tabs', await reg.getByRole('tab').allInnerTexts());
  await reg.getByRole('tab',{name:/Marks_PMR/}).click(); await page.waitForTimeout(300);
  // edit Ravi Kumar Maths_UT2 (row 0, col index 2)
  const cell = (r,c) => reg.locator('tbody tr').nth(r).locator('td').nth(c+1);
  await cell(0,2).click(); await page.keyboard.type('18'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  await cell(1,2).click(); await page.keyboard.type('25'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  console.log('toast after 25/20:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|').slice(0,200));
  await cell(2,2).click(); await page.keyboard.type('abc'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  await cell(3,2).click(); await page.keyboard.type('-5'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  await cell(4,2).click(); await page.keyboard.type('=HYPERLINK("http://evil","x")'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  let wb = await wbc(page); const m = wb.sheets[2].rows; console.log('Maths_UT2 rows0-4', m.slice(0,5).map(r=>JSON.stringify(r.Maths_UT2)));
  console.log('undo stack has manual edits?', (await L.lsJ(page,'shikshaflow.undoStack.v1')).length);
  // Rename student name in Attendance
  await reg.getByRole('tab',{name:/^Attendance/}).click(); await page.waitForTimeout(300);
  console.log('att header', await reg.locator('thead').innerText());
  await cell(0,1).click(); await page.keyboard.press('Control+a'); await page.keyboard.type('Ravi Kumaar'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  wb = await wbc(page); console.log('Attendance row0 name', wb.sheets[0].rows[0].Student_Name, '| Marks row0 name', wb.sheets[2].rows[0].Student_Name);
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); console.log('history keys still old name?', 'Ravi Kumar' in h['2026-12-04'], 'Ravi Kumaar' in h['2026-12-04']);
  // phone column
  await cell(1,2).click(); await page.keyboard.press('Control+a'); await page.keyboard.type('12ab345'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  wb = await wbc(page); console.log('phone row1', wb.sheets[0].rows[1].Parent_Phone);
  // Mark all Present (overwrites absences?)
  await page.locator('textarea').fill('Arjun absent'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  await reg.getByRole('button',{name:'Mark all Present'}).click(); await page.waitForTimeout(400);
  console.log('confirm dialog for mark all?', await page.locator('[role=alertdialog]').count());
  wb = await wbc(page); console.log('Arjun after Mark all Present', wb.sheets[0].rows[3].Status);
  // Add row
  const before = wb.sheets[0].rows.length;
  await reg.getByRole('button',{name:'Add row'}).click(); await page.waitForTimeout(300);
  wb = await wbc(page); console.log('rows', before, '->', wb.sheets[0].rows.length, JSON.stringify(wb.sheets[0].rows.slice(-1)));
  // Add column
  await reg.getByRole('button',{name:/Col$/}).click(); await page.keyboard.type('Remarks'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  wb = await wbc(page); console.log('cols', wb.sheets[0].columns);
  // Delete row via hover
  const r5 = reg.locator('tbody tr').nth(5); await r5.hover(); await r5.getByRole('button',{name:/Delete row/}).click(); await page.waitForTimeout(300);
  console.log('confirm for delete row?', await page.locator('[role=alertdialog]').count());
  wb = await wbc(page); console.log('row5 now', wb.sheets[0].rows[5].Student_Name, 'len', wb.sheets[0].rows.length);
  await page.reload(); await page.waitForTimeout(800);
  wb = await wbc(page); console.log('after reload cols', wb.sheets[0].columns.join(','), 'len', wb.sheets[0].rows.length, 'row0', wb.sheets[0].rows[0].Student_Name, 'Maths r0', wb.sheets[2].rows[0].Maths_UT2);
  const c6 = await L.lsJ(page,'shikshaflow.class.6A.v1'); console.log('class.6A copy len', c6.sheets[0].rows.length, c6.sheets[0].columns.join(','));
  await L.shot(page,'81-desktop-after');
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('audit recent', audit.slice(0,8).map(a=>a.action+':'+a.summary));
  console.log(logs); await browser.close();
})();
