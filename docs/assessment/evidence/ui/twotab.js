const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
(async () => {
  const { browser, ctx, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const p2 = await ctx.newPage(); await p2.goto(L.URL); await p2.getByRole('button',{name:/Lakshmi/}).click(); await enter(p2,'1111'); await p2.waitForTimeout(500);
  // Tab A: Arjun absent + save
  await page.locator('textarea').fill('Arjun absent, MDM 39'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  // Tab B (stale): add marks
  await p2.locator('textarea').fill('Ravi Kumar 18 in Maths UT2'); await p2.waitForTimeout(1800);
  const b = await p2.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); console.log('tab B review', b.slice(i,i+250).replace(/\n+/g,' | '));
  await p2.getByRole('button',{name:'Save changes'}).click(); await p2.waitForTimeout(800);
  await page.reload(); await page.waitForTimeout(600);
  const wb = await L.lsJ(page,'shikshaflow.workbook.v1'); const c6 = await L.lsJ(page,'shikshaflow.class.6A.v1');
  console.log('after both saves: workbook Arjun', wb.sheets[0].rows[3].Status, 'present count', wb.sheets[0].rows.filter(r=>r.Status==='Present').length, '| Ravi Maths', wb.sheets[2].rows[0].Maths_UT2, '| MDM today', JSON.stringify(wb.sheets[1].rows.find(r=>r.Date==='2026-12-06')));
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); console.log('history today Arjun', h['2026-12-06'] && h['2026-12-06']['Arjun Reddy']);
  console.log('undo stack', (await L.lsJ(page,'shikshaflow.undoStack.v1')).map(u=>u.summary));
  // offline reload
  await ctx.setOffline(true); await page.reload().catch(e=>console.log('offline reload error', e.message.slice(0,60))); await page.waitForTimeout(500);
  console.log('offline reload body:', (await page.innerText('body').catch(()=>'ERR')).slice(0,100).replace(/\n/g,' '));
  await L.shot(page,'I0-offline-reload');
  console.log(logs.slice(0,3)); await browser.close();
})();
