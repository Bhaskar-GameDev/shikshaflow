const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Rao');
  const ov = page.getByRole('dialog',{name:'School overview'});
  await ov.getByRole('button',{name:/3B/}).first().click(); await page.waitForTimeout(400);
  console.log('overview->3B: select value', await page.getByRole('banner').first().locator('select').inputValue(), 'wb', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel);
  // delete class 3B
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Classes and students/}).click();
  const d = page.getByRole('dialog',{name:/Manage/}); await d.getByRole('button',{name:'Classes'}).first().click();
  await d.getByTitle('Delete class').nth(1).click(); await page.waitForTimeout(200);
  console.log('delete confirm text', (await d.innerText()).match(/Delete[^\n]*\?[^\n]*/)?.[0]);
  await d.getByRole('button',{name:/^Yes|Delete$/}).first().click().catch(e=>console.log('no yes btn')); await page.waitForTimeout(400);
  console.log('classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label), 'keys 3B', Object.keys(await L.ls(page)).filter(k=>k.includes('3B')), 'users', (await L.lsJ(page,'shikshaflow.users.v1')).map(u=>u.name+':'+u.classes));
  console.log('wb active', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel);
  await page.keyboard.press('Escape');
  // Clear + load demo
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByText('Demo data and reset').click();
  await page.getByRole('button',{name:/Clear the whole register/}).click(); await page.getByRole('button',{name:'Clear Register'}).click(); await page.waitForTimeout(500);
  console.log('after clear keys', Object.keys(await L.ls(page)));
  console.log('home', (await page.innerText('body')).slice(0,300).replace(/\n+/g,' | '));
  await L.shot(page,'K0-after-clear');
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByText('Demo data and reset').click();
  await page.getByRole('button',{name:/Load demo classes/}).click(); await page.waitForTimeout(600);
  console.log('after load demo classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label), 'users', (await L.lsJ(page,'shikshaflow.users.v1')).map(u=>u.name+':'+u.classes));
  // Load demo when data exists: confirm?
  await page.locator('textarea').fill('Arjun absent'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(500);
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByText('Demo data and reset').click();
  await page.getByRole('button',{name:/Load demo classes/}).click(); await page.waitForTimeout(600);
  console.log('confirm before overwriting with demo?', await page.locator('[role=alertdialog]').count());
  const wb = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('Arjun after reload demo', wb.sheets[0].rows[3].Status, 'hist today', JSON.stringify((await L.lsJ(page,'shikshaflow.attHistory.6A.v1'))['2026-12-06'] ? 'exists':'none'));
  console.log(logs); await browser.close();
})();
