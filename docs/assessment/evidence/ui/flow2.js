const L = require('./lib');
const wb6 = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
const absent = async (page) => (await wb6(page)).sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name);
const review = async (page) => { const b = await page.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); return i<0 ? '(no review)' : b.slice(i, i+700).replace(/\n+/g,' | '); };
const say = async (page, t) => { const ta = page.locator('textarea').first(); await ta.fill(t); await page.waitForTimeout(1800); };
const save = async (page) => { await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(700); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  await say(page, 'Arjun absent'); console.log('R1', await review(page)); await save(page); console.log('absent after 1', await absent(page));
  await say(page, 'Meena absent'); console.log('R2', await review(page)); await save(page); console.log('absent after 2', await absent(page));
  await say(page, 'Kiran absent, 38 present'); console.log('R3', await review(page)); await L.shot(page,'50-count-flips');
  await page.getByText(/All changes in the register/).click(); await page.waitForTimeout(300);
  const b = await page.innerText('body'); const i=b.indexOf('All changes in the register'); console.log('R3 changes:', b.slice(i,i+600).replace(/\n+/g,' | '));
  await save(page); console.log('absent after 3', await absent(page));
  // Cancel path
  const before = JSON.stringify(await wb6(page));
  await say(page, 'Sita absent, MDM 30'); await page.getByRole('button',{name:'Cancel'}).first().click(); await page.waitForTimeout(500);
  console.log('cancel unchanged:', before === JSON.stringify(await wb6(page)));
  // follow-up correction
  await say(page, 'Sita absent');
  console.log('R5', await review(page));
  await say(page, 'nahi, Sita nahi, Pooja absent');
  console.log('R5 after correction', await review(page)); await L.shot(page,'51-followup');
  console.log('save enabled', await page.getByRole('button',{name:'Save changes'}).isEnabled());
  await page.getByRole('button',{name:'Cancel'}).first().click(); await page.waitForTimeout(400);
  for (const corr of ['Sita nahi, Pooja', 'not Sita, Pooja absent', 'sorry, Pooja not Sita']) {
    await say(page, 'Sita absent'); await say(page, corr); console.log('CORR', corr, '=>', (await review(page)).slice(0,330));
    await page.getByRole('button',{name:'Cancel'}).first().click(); await page.waitForTimeout(400);
  }
  await say(page, 'Ravi Teja absent, 39 present'); console.log('R-count', (await review(page)).slice(0,500));
  await page.getByText(/All changes in the register/).click(); await page.waitForTimeout(300);
  { const b = await page.innerText('body'); const i=b.indexOf('All changes in the register'); console.log('changes:', b.slice(i,i+500).replace(/\n+/g,' | ')); }
  await page.getByRole('button',{name:'Cancel'}).first().click(); await page.waitForTimeout(400);
  // voice confirm word via box
  await say(page, 'Rahul absent'); await say(page, 'confirm'); console.log('after typed confirm absent', await absent(page));
  // Undo via button in Last saved section
  const us = await L.lsJ(page,'shikshaflow.undoStack.v1'); console.log('undo stack', us.map(u=>u.summary));
  const undoBtn = page.getByRole('region',{name:'Last saved'}).getByRole('button');
  console.log('undo btn text', await undoBtn.allInnerTexts());
  await undoBtn.first().click(); await page.waitForTimeout(600);
  console.log('after undo absent', await absent(page));
  await page.reload(); await page.waitForTimeout(800); console.log('after reload absent', await absent(page), 'undo len', (await L.lsJ(page,'shikshaflow.undoStack.v1')).length);
  // undo via typed "undo"
  await say(page,'undo'); await page.waitForTimeout(500); console.log('after typed undo', await absent(page));
  console.log(logs);
  await browser.close();
})();
