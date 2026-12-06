const L = require('./lib');
const absent = async (page) => (await L.lsJ(page,'shikshaflow.workbook.v1')).sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name);
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const ta = page.locator('textarea').first();
  await ta.fill('Rahul absent'); await page.waitForTimeout(2000);
  console.log('textareas', await page.locator('textarea').count(), 'value', await ta.inputValue());
  await ta.fill('confirm'); await page.waitForTimeout(2500);
  console.log('after confirm (fill): absent', await absent(page), 'staged?', await page.getByText('Not saved yet').count());
  await L.shot(page,'52-typed-confirm');
  // try clicking Review changes button
  if (await page.getByText('Not saved yet').count()) {
    await page.getByRole('button',{name:'Review changes'}).click().catch(e=>console.log('review click err', e.message.slice(0,80)));
    await page.waitForTimeout(1500);
    console.log('after Review click: absent', await absent(page), 'staged?', await page.getByText('Not saved yet').count());
    console.log((await page.innerText('body')).slice(0,600).replace(/\n+/g,' | '));
  }
  // Keyboard typing
  await ta.fill(''); await ta.pressSequentially('confirm', {delay: 30}); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  console.log('after typed+Enter: absent', await absent(page), 'staged?', await page.getByText('Not saved yet').count());
  // Undo button
  const reg = page.getByRole('region',{name:'Last saved'}); console.log('last saved region', await reg.count(), await reg.allInnerTexts());
  if (await reg.count()) { await reg.getByRole('button',{name:'Undo'}).click(); await page.waitForTimeout(600); console.log('after undo', await absent(page)); }
  await page.reload(); await page.waitForTimeout(700); console.log('after reload', await absent(page));
  console.log(logs); await browser.close();
})();
