const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  await page.getByText('Demo and troubleshooting').click();
  await page.locator('details button', { hasText: 'Hinglish' }).first().click();
  for (let k=0;k<30;k++){ await page.waitForTimeout(300); if (!(await page.getByText('Playing a demo…').count())) break; }
  // Edit SMS text in review
  const smsBox = page.getByRole('textbox',{name:/SMS text/}); console.log('sms box', await smsBox.count(), (await smsBox.inputValue()).slice(0,200));
  await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(600);
  await page.getByRole('button',{name:/Parent messages/}).click(); await page.waitForTimeout(500);
  await L.shot(page,'C0-sms-panel');
  const links = await page.locator('a[href^="sms:"]').evaluateAll(as=>as.map(a=>a.getAttribute('href')));
  console.log('sms hrefs', links.map(h=>h.slice(0,120)));
  // compose manual SMS
  await page.getByRole('button',{name:'Compose SMS'}).click();
  await page.getByPlaceholder('Student name').last().fill('Arjun Reddy'); await page.getByPlaceholder('9876543210').last().fill('09876543210');
  console.log('phone field value', await page.getByPlaceholder('9876543210').last().inputValue());
  await page.getByPlaceholder(/Type message/).fill('Test & check ? # %');
  const addBtn = page.getByRole('region',{name:'SMS queue'}).getByRole('button',{name:/Add|Queue|Save/}).last(); console.log('add btn text', await addBtn.innerText());
  await addBtn.click(); await page.waitForTimeout(400);
  console.log('form error', await page.locator('.text-danger').allInnerTexts());
  const q = await L.lsJ(page,'shikshaflow.smsQueue.v1'); console.log('queue', q.map(m=>`${m.studentName}|${m.phone}|${m.status}|${m.text.slice(0,30)}`));
  const links2 = await page.locator('a[href^="sms:"]').evaluateAll(as=>as.map(a=>a.getAttribute('href')));
  console.log('sms hrefs now', links2.map(h=>h.slice(0,90)));
  // click Open in SMS app (navigation to sms: blocked in headless) -> status
  page.on('request', r => { if (!r.url().startsWith('http://localhost')) console.log('REQ', r.url().slice(0,80)); });
  const a0 = page.locator('a[href^="sms:"]').first(); console.log('first link text', await a0.innerText());
  await a0.click({ noWaitAfter: true }).catch(e=>console.log('click err', e.message.slice(0,80))); await page.waitForTimeout(600);
  const q2 = await L.lsJ(page,'shikshaflow.smsQueue.v1'); console.log('after open statuses', q2.map(m=>m.studentName+':'+m.status));
  // delete
  const delBtns = page.getByRole('button',{name:/Delete/}); console.log('delete btns', await delBtns.count());
  await delBtns.first().click(); await page.waitForTimeout(300);
  console.log('confirm on delete?', await page.locator('[role=alertdialog]').count());
  const q3 = await L.lsJ(page,'shikshaflow.smsQueue.v1'); console.log('after delete', q3.map(m=>m.studentName+':'+m.status));
  await page.reload(); await page.waitForTimeout(600); console.log('after reload', (await L.lsJ(page,'shikshaflow.smsQueue.v1')).length);
  // CSV export SMS
  await page.getByRole('button',{name:/Parent messages/}).click(); await page.waitForTimeout(400);
  const csvBtns = await page.getByRole('region',{name:'Exports'}).getByRole('button').allInnerTexts(); console.log('export btns', csvBtns);
  console.log(logs); await browser.close();
})();
