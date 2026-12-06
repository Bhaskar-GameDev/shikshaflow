const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const hrefs = await page.locator('a').evaluateAll(as=>as.filter(a=>a.offsetParent).map(a=>a.innerText.trim()+' => '+a.getAttribute('href')));
  console.log('home hrefs', hrefs.slice(0,6).map(h=>h.slice(0,160)));
  await page.getByRole('button',{name:/Students and progress/}).click(); await page.waitForTimeout(400);
  const dlg = page.getByRole('dialog',{name:'Students'}); console.log('students list head', (await dlg.innerText()).replace(/\n+/g,' | ').slice(0,300));
  await dlg.getByRole('button',{name:/Imran Khan/}).first().click(); await page.waitForTimeout(400);
  const pd = page.getByRole('dialog',{name:/Imran Khan profile/});
  console.log('PROFILE:', (await pd.innerText()).replace(/\n+/g,' | ').slice(0,1200));
  console.log('profile hrefs', await pd.locator('a').evaluateAll(as=>as.map(a=>a.innerText.trim()+' => '+decodeURIComponent(a.getAttribute('href')))));
  await L.shot(page,'F0-profile');
  // verify attendance % against history
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); const days = Object.keys(h).filter(d=>h[d]['Imran Khan']); const pres = days.filter(d=>h[d]['Imran Khan']==='Present').length; console.log('Imran history', pres+'/'+days.length, Math.round(100*pres/days.length)+'%');
  await pd.getByRole('button',{name:'Close'}).first().click().catch(()=>{});
  // Reports
  await page.getByRole('button',{name:/Reports/}).click(); await page.waitForTimeout(500);
  const rp = page.getByRole('dialog',{name:'Reports'});
  console.log('REPORTS:', (await rp.innerText()).replace(/\n+/g,' | ').slice(0,1500));
  await L.shot(page,'F1-reports');
  console.log(logs); await browser.close();
})();
