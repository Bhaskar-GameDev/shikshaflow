const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
(async () => {
  const { browser, page, logs } = await L.launch();
  // Lakshmi saves 6A attendance + meals; 3B attendance only (no meals)
  await L.login(page, 'Lakshmi');
  await page.locator('textarea').fill('Arjun aur Meena absent, MDM 36'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(500);
  await page.getByRole('banner').first().locator('select').selectOption('3B'); await page.waitForTimeout(500);
  await page.locator('textarea').fill('Aarav aur Diya aur Kabir absent'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(500);
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300);
  await page.getByRole('button',{name:/Rao/}).click(); await enter(page,'9999'); await page.waitForTimeout(800);
  const ov = page.getByRole('dialog',{name:'School overview'});
  console.log('OVERVIEW:\n' + (await ov.innerText()).replace(/\n+/g,' | '));
  await L.shot(page,'D0-overview');
  // actual data
  for (const c of ['6A','3B']) { const wb = await L.lsJ(page,`shikshaflow.class.${c}.v1`); const cur = await L.lsJ(page,'shikshaflow.workbook.v1'); const w = cur.classLabel===c?cur:wb; const h = (await L.lsJ(page,`shikshaflow.attHistory.${c}.v1`))['2026-12-06']||{}; console.log(c, 'roster', w.sheets[0].rows.length, 'hist present', Object.values(h).filter(v=>v==='Present').length, 'absent', Object.entries(h).filter(([k,v])=>v==='Absent').map(x=>x[0]), 'MDM today', JSON.stringify(w.sheets[1].rows.find(r=>r.Date==='2026-12-06'))); }
  // open class from overview
  await ov.getByRole('button',{name:/3B/}).first().click(); await page.waitForTimeout(400);
  console.log('after open class', (await page.getByRole('banner').first().innerText()).replace(/\n/g,' '), 'overview open?', await ov.count());
  // Activity log as Rao
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Activity log'}).click(); await page.waitForTimeout(400);
  const al = page.getByRole('dialog',{name:'Activity log'});
  console.log('ACTIVITY (head):', (await al.innerText()).replace(/\n+/g,' | ').slice(0,900));
  await L.shot(page,'D1-activity');
  console.log('filters', await al.locator('select').evaluateAll(ss=>ss.map(s=>[...s.options].map(o=>o.text).join('/'))));
  const typeBtns = await al.getByRole('button').allInnerTexts(); console.log('buttons', typeBtns.map(t=>t.replace(/\n/g,' ')).slice(0,20));
  const marked = al.getByRole('button',{name:/Marked absent/}); if (await marked.count()) { await marked.first().click(); await page.waitForTimeout(300); console.log('Marked absent filter:', (await al.innerText()).replace(/\n+/g,' | ').slice(0,600)); }
  const exp = al.getByRole('button',{name:/CSV|Export/});
  if (await exp.count()) { const [dl] = await Promise.all([page.waitForEvent('download'), exp.first().click()]); const p = __dirname+'/dl/'+dl.suggestedFilename(); await dl.saveAs(p); console.log('CSV file', dl.suggestedFilename()); console.log(require('fs').readFileSync(p,'utf8').split('\n').slice(0,8).join('\n')); }
  await al.getByRole('button',{name:'Close'}).first().click();
  // Lakshmi/Ramesh activity view
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300);
  await page.getByRole('button',{name:/Ramesh/}).click(); await enter(page,'2222'); await page.waitForTimeout(600);
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Activity log'}).click(); await page.waitForTimeout(400);
  const al2 = page.getByRole('dialog',{name:'Activity log'}); const t2 = await al2.innerText();
  console.log('Ramesh sees 6A entries?', /6A|Arjun|Meena/.test(t2), '| export btn?', await al2.getByRole('button',{name:/CSV|Export/}).count());
  console.log('Ramesh class filter options', await al2.locator('select').first().evaluate(s=>[...s.options].map(o=>o.text)));
  console.log('Ramesh log snippet', t2.replace(/\n+/g,' | ').slice(0,700));
  console.log(logs); await browser.close();
})();
