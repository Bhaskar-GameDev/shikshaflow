const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await page.goto(L.URL); await page.waitForTimeout(800);
  await L.shot(page, '00-login');
  console.log((await page.innerText('body')).slice(0, 800));
  await L.login(page, 'Lakshmi');
  await L.shot(page, '01-home-lakshmi');
  console.log('----BODY\n' + (await page.innerText('body')).slice(0, 3000));
  console.log('----BTNS\n' + (await L.buttons(page)).join('\n'));
  console.log('----LS keys', Object.keys(await L.ls(page)));
  console.log('----LOGS', logs);
  await browser.close();
})();
