const L = require('./lib');
const wbc = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
(async () => {
  const { browser, page, logs } = await L.launch({ viewport: { width: 1366, height: 900 } });
  await L.login(page, 'Lakshmi');
  const reg = page.getByRole('region',{name:'Live register'});
  await page.locator('textarea').fill('Arjun absent'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  // delete row 0 (Ravi Kumar) manually
  const r0 = reg.locator('tbody tr').nth(0); await r0.hover(); await r0.getByRole('button',{name:/Delete row/}).click(); await page.waitForTimeout(300);
  let wb = await wbc(page); console.log('after delete: row0', wb.sheets[0].rows[0].Student_Name, 'row2 (Arjun now)', wb.sheets[0].rows[2].Student_Name, wb.sheets[0].rows[2].Status);
  console.log('undo stack', (await L.lsJ(page,'shikshaflow.undoStack.v1')).map(u=>u.summary));
  await page.getByRole('region',{name:'Last saved'}).getByRole('button',{name:'Undo'}).click().catch(async()=>{ await page.keyboard.press('Control+z'); });
  await page.waitForTimeout(500);
  wb = await wbc(page);
  console.log('after Undo of voice commit (indices shifted by deletion):');
  console.log(wb.sheets[0].rows.slice(0,5).map(r=>r.Student_Name+'='+JSON.stringify(r.Status)).join(', '), '| len', wb.sheets[0].rows.length);
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); console.log('hist today', h['2026-12-06'] ? Object.entries(h['2026-12-06']).filter(([k,v])=>v).length : 'none', h['2026-12-06'] && h['2026-12-06']['Arjun Reddy']);
  console.log('Present count', wb.sheets[0].rows.filter(r=>r.Status==='Present').length, 'Absent', wb.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name));
  await L.shot(page,'82-undo-after-row-delete');
  console.log(logs); await browser.close();
})();
