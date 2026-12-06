const L = require('./lib');
(async () => {
  const { browser, page } = await L.launch();
  await L.login(page, 'Ramesh');
  await page.locator('textarea').fill('Ravi Kumar absent'); await page.waitForTimeout(1800);
  const b = await page.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); console.log(b.slice(i, i+500).replace(/\n+/g,' | '));
  console.log('save enabled', await page.getByRole('button',{name:'Save changes'}).isEnabled());
  await L.shot(page,'L0-ravi-kumar-to-naveen');
  await page.getByRole('button',{name:'Save changes'}).click().catch(()=>{}); await page.waitForTimeout(500);
  const wb = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('absent saved', wb.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name));
  await page.getByRole('button',{name:/Reports/}).click(); await page.waitForTimeout(400);
  const t = await page.getByRole('dialog',{name:'Reports'}).innerText(); const k = t.indexOf('Subject Performance'); console.log(t.slice(k, k+400).replace(/\n+/g,' | '));
  await browser.close();
})();
