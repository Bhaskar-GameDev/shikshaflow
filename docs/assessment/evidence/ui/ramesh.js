const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Ramesh');
  console.log('header:', await page.getByRole('banner').innerText());
  console.log('cur class', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel);
  await page.getByRole('button', { name: 'Menu' }).click();
  console.log('MENU:', (await page.locator('nav[aria-label=Menu]').innerText()).replace(/\n/g,' | '));
  await L.shot(page, '30-ramesh-menu');
  // Settings
  await page.getByRole('button', { name: 'Settings' }).click(); await page.waitForTimeout(400);
  console.log('SETTINGS:', (await page.locator('[role=dialog]').last().innerText()).replace(/\n/g,' | ').slice(0,1200));
  console.log('settings inputs', await page.locator('[role=dialog] input').evaluateAll(es=>es.map(e=>e.type+':'+(e.getAttribute('aria-label')||e.id||e.name)+':'+e.disabled)));
  await L.shot(page, '31-ramesh-settings');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  // URL hash / query attempts
  for (const u of ['#6A','?class=6A','6A']) { await page.goto(L.URL + u); await page.waitForTimeout(500); console.log('url',u,'->', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel, (await page.getByRole('banner').innerText()).replace(/\n/g,' ')); }
  // voice command for 6A
  await page.getByPlaceholder(/absent/).fill('6A mein Aarav absent');
  await page.waitForTimeout(2000);
  const body = await page.innerText('body'); const i = body.indexOf('Review changes'); console.log('6A cmd review:', body.slice(i, i+500).replace(/\n/g,' | '));
  await L.shot(page, '32-ramesh-6A-command');
  const cancel = page.getByRole('button', { name: 'Cancel' }); if (await cancel.count()) await cancel.first().click();
  await page.getByPlaceholder(/absent/).fill('6A mein Ravi Kumar absent, 3B mein Aarav absent');
  await page.waitForTimeout(2000);
  const body2 = await page.innerText('body'); const j = body2.indexOf('Review changes'); console.log('multi cmd review:', body2.slice(j, j+600).replace(/\n/g,' | '));
  await L.shot(page, '33-ramesh-multi-command');
  if (await page.getByRole('button', { name: 'Cancel' }).count()) await page.getByRole('button', { name: 'Cancel' }).first().click();
  // Parent messages panel -> Clear Register
  await page.getByRole('button', { name: /Parent messages/ }).click(); await page.waitForTimeout(500);
  const clr = page.getByRole('button', { name: 'Clear Register' });
  console.log('Clear Register visible to teacher:', await clr.count());
  await clr.scrollIntoViewIfNeeded(); await L.shot(page, '34-ramesh-clear-register-button');
  await clr.click(); await page.waitForTimeout(300);
  await L.shot(page, '35-ramesh-clear-confirm');
  await page.getByRole('button', { name: 'Clear Register' }).last().click(); await page.waitForTimeout(800);
  const keys = Object.keys(await L.ls(page)); console.log('LS keys after teacher clear:', keys);
  console.log('classList', await L.lsJ(page,'shikshaflow.classList.v1'));
  await L.shot(page, '36-ramesh-after-clear');
  console.log('body after:', (await page.innerText('body')).slice(0,400).replace(/\n/g,' | '));
  console.log(logs);
  await browser.close();
})();
