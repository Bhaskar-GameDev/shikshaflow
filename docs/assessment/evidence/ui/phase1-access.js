// Phase 1 re-check of the access repros: stale class scope (SF-04), teacher wipe (SF-03),
// and that legitimate teacher and headteacher actions still work.
const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
const logout = async (page) => { await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300); };
// Phase 2 removed the duplicate `workbook.v1` copy: the open register is read from its class key.
const openWb = async (page) => L.lsJ(page, `shikshaflow.class.${await L.lsJ(page, 'shikshaflow.activeClass.v1')}.v1`);
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Staff and PINs'}).click();
  const d = page.getByRole('dialog',{name:'Staff and PINs'});
  await d.getByRole('button',{name:'Add teacher'}).click(); await d.getByPlaceholder(/Sunita/).fill('Sunita'); await d.getByRole('button',{name:'6A'}).click(); await d.getByPlaceholder('••••').fill('5555'); await d.locator('button[type=submit]').click(); await page.waitForTimeout(400);
  await d.getByRole('button',{name:'Close'}).first().click();
  await logout(page);
  await page.getByRole('button',{name:/Ramesh/}).click(); await enter(page,'2222'); await page.waitForTimeout(600);
  console.log('Ramesh on', (await openWb(page)).classLabel);
  // Ramesh: menu must offer no clear / demo / upload
  await page.getByRole('button',{name:'Menu'}).click();
  const menu = await page.innerText('body');
  console.log('Ramesh menu has clear/demo/upload:', /Clear the whole register|Load demo classes|Open an Excel register/.test(menu));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await logout(page);
  await page.getByRole('button',{name:/Sunita/}).click(); await enter(page,'5555'); await page.waitForTimeout(1200);
  console.log('Sunita header:', (await page.getByRole('banner').first().innerText()).replace(/\n/g,' '), '| workbook', (await openWb(page)).classLabel);
  console.log('toasts:', (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await page.locator('textarea').fill('Arjun aur Meena absent'); await page.waitForTimeout(1800);
  await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  const wb = await openWb(page); console.log('saved to', wb.classLabel, 'absent', wb.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name));
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('audit', audit.slice(0,3).map(a=>`${a.actor} ${a.classLabel||'-'} ${a.action}: ${a.summary}`));
  console.log('access_denied events:', audit.filter(a=>a.action==='access_denied').length);
  await logout(page);
  // Headteacher clear and reload demo still work
  await L.login(page, 'Rao').catch(()=>{});
  await page.getByRole('button',{name:/Rao/}).first().click().catch(()=>{});
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click().catch(()=>{});
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByText('Demo data and reset').click();
  await page.getByRole('button',{name:/Clear the whole register/}).click(); await page.getByRole('button',{name:'Clear Register'}).click(); await page.waitForTimeout(500);
  console.log('after head clear classList', JSON.stringify(await L.lsJ(page,'shikshaflow.classList.v1')));
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByText('Demo data and reset').click();
  await page.getByRole('button',{name:/Load demo classes/}).click(); await page.waitForTimeout(600);
  console.log('after head load demo', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label));
  console.log('errors:', logs); await browser.close();
})();
