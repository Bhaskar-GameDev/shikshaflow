const L = require('./lib');
(async () => {
  const { browser, page } = await L.launch();
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Staff and PINs'}).click(); await page.waitForTimeout(300);
  const d = page.getByRole('dialog',{name:'Staff and PINs'});
  await d.getByRole('button',{name:'Edit Ramesh Sir'}).click();
  await d.getByPlaceholder('••••').fill('4321'); await d.getByRole('button',{name:/Save/}).click(); await page.waitForTimeout(500);
  console.log('A', (await page.innerText('body')).replace(/\n+/g,' | ').slice(0,600));
  await L.shot(page,'A2-dbg');
  await browser.close();
})();
