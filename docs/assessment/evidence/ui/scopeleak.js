const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
const logout = async (page) => { await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300); };
(async () => {
  const { browser, page, logs } = await L.launch();
  // Scenario: Ramesh (3B only) uses phone, logs out; Lakshmi... use demo: Ramesh then a 6A-only teacher. Create 6A-only teacher via Rao.
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Staff and PINs'}).click();
  const d = page.getByRole('dialog',{name:'Staff and PINs'});
  await d.getByRole('button',{name:'Add teacher'}).click(); await d.getByPlaceholder(/Sunita/).fill('Sunita'); await d.getByRole('button',{name:'6A'}).click(); await d.getByPlaceholder('••••').fill('5555'); await d.locator('button[type=submit]').click(); await page.waitForTimeout(400);
  await d.getByRole('button',{name:'Close'}).first().click();
  await logout(page);
  // Ramesh logs in (3B), logs out
  await page.getByRole('button',{name:/Ramesh/}).click(); await enter(page,'2222'); await page.waitForTimeout(600);
  await logout(page);
  // Sunita (6A only) logs in
  await page.getByRole('button',{name:/Sunita/}).click(); await enter(page,'5555'); await page.waitForTimeout(1200);
  console.log('Sunita banner:', (await page.getByRole('banner').first().innerText()).replace(/\n/g,' '), '| workbook class', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel);
  console.log('toasts:', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await L.shot(page,'B0-sunita-on-3B');
  // Can she write 3B?
  await page.locator('textarea').fill('Aarav aur Diya absent'); await page.waitForTimeout(1800);
  await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  const b3 = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('class', b3.classLabel, 'absent', b3.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name));
  const h3 = await L.lsJ(page,'shikshaflow.attHistory.3B.v1'); console.log('3B history today absent', Object.entries(h3['2026-12-06']||{}).filter(([k,v])=>v==='Absent').map(x=>x[0]));
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('audit', audit.slice(0,2).map(a=>`${a.actor} ${a.classLabel} ${a.action} ${a.summary}`));
  // Does she see students of 3B in profiles/excel?
  await page.getByRole('button',{name:/Full register/}).click(); await page.waitForTimeout(400);
  console.log('Excel view first rows:', (await page.locator('tbody tr').first().innerText()).replace(/\s+/g,' '));
  console.log(logs); await browser.close();
})();
