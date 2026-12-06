const L = require('./lib');
const wbc = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const dp = page.locator('#day-picker');
  await dp.fill('2026-12-10'); await page.waitForTimeout(400);
  console.log('future: picker value', await dp.inputValue(), 'store date heading', await page.getByRole('region',{name:'Class and date'}).innerText());
  // backfill
  await dp.fill('2026-11-24'); await page.waitForTimeout(500);
  console.log('past heading', (await page.getByRole('region',{name:'Class and date'}).innerText()).replace(/\n/g,' | '));
  let wb = await wbc(page); console.log('status col for 11-24 (expected blank)', wb.sheets[0].rows.slice(0,3).map(r=>r.Status));
  await L.shot(page,'70-backfill');
  await page.locator('textarea').fill('Arjun aur Sita absent, MDM 30, period 2 fractions'); await page.waitForTimeout(2000);
  const b = await page.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); console.log('review', b.slice(i, i+600).replace(/\n+/g,' | '));
  await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(700);
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1');
  console.log('hist 11-24 absent', Object.entries(h['2026-11-24']||{}).filter(([k,v])=>v==='Absent').map(x=>x[0]), 'count', Object.keys(h['2026-11-24']||{}).length);
  console.log('hist 12-06 exists?', !!h['2026-12-06']);
  wb = await wbc(page); console.log('MDM rows for 11-24', JSON.stringify(wb.sheets[1].rows.filter(r=>r.Date==='2026-11-24')), 'MDM dates', wb.sheets[1].rows.map(r=>r.Date).join(','));
  console.log('Diary rows', JSON.stringify(wb.sheets[3].rows.slice(-1)));
  console.log('Last_Updated of Arjun', wb.sheets[0].rows[3].Last_Updated);
  // reload: does date persist or revert to today?
  await page.reload(); await page.waitForTimeout(700);
  console.log('after reload heading', (await page.getByRole('region',{name:'Class and date'}).innerText()).replace(/\n/g,' | '));
  wb = await wbc(page); console.log('today status after reload', wb.sheets[0].rows.slice(2,4).map(r=>r.Student_Name+'='+r.Status));
  // date change with unsaved attendance draft
  await page.getByRole('button',{name:'Take attendance'}).click(); await page.waitForTimeout(300);
  await page.locator('[role=group]').nth(1).getByRole('button',{name:'Mark absent'}).click();
  await page.getByRole('button',{name:'Home'}).click(); await page.waitForTimeout(300);
  await dp.fill('2026-12-02'); await page.waitForTimeout(400);
  console.log('date change w/ draft -> dialog?', (await page.locator('[role=dialog]').allInnerTexts()).join('||').slice(0,200), '| heading', (await page.getByRole('region',{name:'Class and date'}).innerText()).replace(/\n/g,' | ').slice(0,60));
  await L.shot(page,'71-date-change-with-draft');
  console.log(logs); await browser.close();
})();
