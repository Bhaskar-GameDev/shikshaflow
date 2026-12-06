const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  await page.getByText('Demo and troubleshooting').click();
  await page.locator('details button', { hasText: 'Hinglish' }).first().click();
  for (let k=0;k<30;k++){ await page.waitForTimeout(300); if (!(await page.getByText('Playing a demo…').count())) break; }
  await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  await page.getByRole('button',{name:/Parent messages/}).click(); await page.waitForTimeout(500);
  console.log('SheetViewer instances in DOM', await page.locator('[aria-label="Workbook tabs"]').count());
  const vis = page.locator('a[href^="sms:"]:visible'); console.log('visible sms links', await vis.count(), await vis.allInnerTexts());
  const single = page.getByRole('dialog',{name:'Parent messages'}).locator('a[href^="sms:"]', { hasText: /Open in SMS/ });
  console.log('single link href', (await single.getAttribute('href')).slice(0,40));
  await single.click({ noWaitAfter: true, timeout: 3000 }).catch(e=>console.log('err', e.message.slice(0,60))); await page.waitForTimeout(800);
  console.log('url now', page.url());
  console.log('status after click (desktop chromium, no SMS app):', (await L.lsJ(page,'shikshaflow.smsQueue.v1')).map(m=>m.status));
  await L.shot(page,'C1-after-open-sms');
  console.log(logs); await browser.close();
})();
