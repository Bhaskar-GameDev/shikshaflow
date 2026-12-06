const L = require('./lib');
const rowsOf = async (page, label) => { const cur = await L.lsJ(page,'shikshaflow.workbook.v1'); const wb = cur.classLabel===label?cur:await L.lsJ(page, `shikshaflow.class.${label}.v1`); return wb; };
const review = async (page) => { const b = await page.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); return i<0 ? '(no review) '+b.slice(0,300).replace(/\n/g,' | ') : b.slice(i, i+900).replace(/\n+/g,' | '); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  await page.getByText('Demo and troubleshooting').click();
  const chips = await page.locator('details button').allInnerTexts(); console.log('chips:', chips.map(c=>c.replace(/\n/g,' ')));
  await L.shot(page,'40-demo-chips');
  for (const name of ['Hinglish','Tenglish','Which Ravi?','Multi-grade','Noisy class']) {
    await page.getByText('Demo and troubleshooting').scrollIntoViewIfNeeded();
    const open = await page.locator('details').last().evaluate(d=>d.open); if (!open) await page.getByText('Demo and troubleshooting').click();
    const t0 = Date.now();
    await page.locator('details button', { hasText: name }).first().click();
    // wait until demo finishes
    for (let k=0;k<60;k++){ await page.waitForTimeout(500); if (!(await page.getByText('Playing a demo…').count())) break; }
    await page.waitForTimeout(800);
    console.log(`\n=== ${name} (${Date.now()-t0}ms)\n`, await review(page));
    await L.shot(page, `41-demo-${name.replace(/\W/g,'')}`);
    const btns = await L.buttons(page);
    console.log('save enabled?', await page.getByRole('button',{name:'Save changes'}).isEnabled().catch(()=> 'n/a'));
    if (name==='Which Ravi?') {
      console.log('ravi options:', btns.filter(b=>/Ravi|Leave|Skip/i.test(b)));
      await page.getByRole('button', { name: /Ravi Teja/ }).first().click(); await page.waitForTimeout(500);
      console.log('after pick:', await review(page));
      console.log('save enabled?', await page.getByRole('button',{name:'Save changes'}).isEnabled());
    }
    if (name==='Tenglish') {
      console.log('tenglish btns', btns.filter(b=>/Meena|25|mark|Set/i.test(b)).slice(0,10));
    }
    if (await page.getByRole('button',{name:'Save changes'}).isEnabled().catch(()=>false)) {
      await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(800);
      const a = await rowsOf(page,'6A'); const b = await rowsOf(page,'3B');
      console.log('6A absent:', a.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name), '| 3B absent:', b.sheets[0].rows.filter(r=>r.Status==='Absent').map(r=>r.Student_Name));
      console.log('6A MDM last', JSON.stringify(a.sheets[1].rows.slice(-1)), '3B MDM last', JSON.stringify(b.sheets[1].rows.slice(-1)));
      console.log('sms', (await L.lsJ(page,'shikshaflow.smsQueue.v1')).map(s=>`${s.student||s.to}:${(s.text||s.message||'').slice(0,60)}`));
    } else if (await page.getByRole('button',{name:'Cancel'}).count()) { await page.getByRole('button',{name:'Cancel'}).first().click(); await page.waitForTimeout(400);} 
  }
  // Undo multi-grade? undo last
  const us = await L.lsJ(page,'shikshaflow.undoStack.v1'); console.log('undo stack', us.map(u=>u.summary+(u.otherClasses?' +other '+u.otherClasses.map(o=>o.label):'')));
  console.log(logs);
  await browser.close();
})();
