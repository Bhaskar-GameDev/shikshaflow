const L = require('./lib');
const wbc = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  await page.getByRole('button',{name:'Take attendance'}).click(); await page.waitForTimeout(500);
  await L.shot(page,'60-att-screen');
  const groups = page.locator('[role=group]');
  console.log('groups', await groups.count(), await groups.first().getAttribute('aria-label'));
  await groups.nth(2).getByRole('button',{name:'Mark absent'}).click();
  await groups.nth(4).getByRole('button',{name:'Mark absent'}).click();
  await groups.nth(0).getByRole('button',{name:'Mark present'}).click();
  console.log('summary', await page.getByRole('region',{name:'Attendance summary'}).innerText());
  // unsaved guard: switch class via header select
  await page.getByRole('banner').locator('select').selectOption('3B'); await page.waitForTimeout(500);
  console.log('dialog after switch:', (await page.locator('[role=dialog],[role=alertdialog]').allInnerTexts()).join(' || ').slice(0,300));
  await L.shot(page,'61-unsaved-guard');
  await page.getByRole('button',{name:/Cancel|Keep/}).first().click().catch(()=>{}); await page.waitForTimeout(300);
  console.log('class after cancel', (await wbc(page)).classLabel, 'header select value', await page.getByRole('banner').locator('select').inputValue());
  // reload with draft
  const draftKeys = Object.keys(await L.ls(page)).filter(k=>/draft/i.test(k)); console.log('draft keys', draftKeys);
  await page.getByRole('button',{name:/Mark the rest present/}).click();
  console.log('summary2', await page.getByRole('region',{name:'Attendance summary'}).innerText());
  await page.getByRole('button',{name:'Review changes'}).last().click(); await page.waitForTimeout(400);
  await L.shot(page,'62-att-review');
  console.log('review dialog', (await page.locator('[role=dialog]').last().innerText()).replace(/\n+/g,' | ').slice(0,600));
  await page.locator('#review-meals').fill('41'); await page.waitForTimeout(200);
  console.log('meals 41 save disabled?', await page.locator('[role=dialog]').last().getByRole('button',{name:'Save changes'}).isDisabled());
  await page.locator('#review-meals').fill('37.5'); console.log('meals 37.5 disabled?', await page.locator('[role=dialog]').last().getByRole('button',{name:'Save changes'}).isDisabled());
  await page.locator('#review-meals').fill('37');
  await page.locator('[role=dialog]').last().getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(700);
  await page.reload(); await page.waitForTimeout(800);
  const wb = await wbc(page);
  console.log('after reload absent', wb.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name), 'present', wb.sheets[0].rows.filter(r=>r.Status==='Present').length, 'blank', wb.sheets[0].rows.filter(r=>!r.Status).length);
  console.log('MDM last', JSON.stringify(wb.sheets[1].rows.slice(-1)), 'Last_Updated sample', wb.sheets[0].rows[0].Last_Updated);
  // Guard via reload/close: draft then reload
  await page.getByRole('button',{name:/View or change|Take attendance/}).first().click(); await page.waitForTimeout(400);
  await page.locator('[role=group]').nth(5).getByRole('button',{name:'Mark absent'}).click();
  const hasBeforeUnload = await page.evaluate(() => { let fired=false; const e = new Event('beforeunload', {cancelable:true}); window.dispatchEvent(e); return e.defaultPrevented; });
  console.log('beforeunload prevented with draft?', hasBeforeUnload);
  // guard on logout
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300);
  console.log('logout guard:', (await page.locator('[role=dialog],[role=alertdialog]').allInnerTexts()).join('||').slice(0,200));
  console.log(logs); await browser.close();
})();
