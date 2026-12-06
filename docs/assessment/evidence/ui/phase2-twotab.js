// Phase 2 re-check of SF-09: two tabs on the same class. Run as .cjs next to lib.js.
const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
(async () => {
  const { browser, ctx, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const p2 = await ctx.newPage(); await p2.goto(L.URL); await p2.getByRole('button',{name:/Lakshmi/}).click(); await enter(p2,'1111'); await p2.waitForTimeout(500);
  // Tab B prepares a preview BEFORE tab A saves.
  await p2.locator('textarea').fill('Ravi Kumar 18 in Maths UT2'); await p2.waitForTimeout(1800);
  // Tab A saves attendance + meals.
  await page.locator('textarea').fill('Arjun absent, MDM 39'); await page.waitForTimeout(1800); await page.getByRole('button',{name:'Save changes'}).click(); await page.waitForTimeout(800);
  console.log('tab B toast after A saved:', (await p2.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  // Tab B saves its (now rebuilt) preview.
  await p2.getByRole('button',{name:'Save changes'}).click(); await p2.waitForTimeout(800);
  console.log('tab B toast after its save:', (await p2.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await page.reload(); await page.waitForTimeout(800);
  const c6 = await L.lsJ(page,'shikshaflow.class.6A.v1');
  const att = c6.sheets.find(s=>s.name==='Attendance'), marks = c6.sheets.find(s=>s.name==='Marks_PMR'), mdm = c6.sheets.find(s=>s.name==='MDM_Log');
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1');
  console.log('BOTH kept? Arjun history today:', h[iso] && h[iso]['Arjun Reddy'], '| Ravi Maths_UT2:', marks.rows.find(r=>r.Student_Name==='Ravi Kumar').Maths_UT2, '| MDM today:', mdm.rows.find(r=>r.Date===iso)?.MDM_Count, '| rev', c6.rev);
  const audit = await L.lsJ(page,'shikshaflow.audit.v1');
  console.log('commits in audit:', audit.filter(a=>a.action==='commit').map(a=>a.summary));
  console.log('legacy mirror present:', (await L.ls(page))['shikshaflow.workbook.v1'] !== undefined, '| schemaVersion', (await L.ls(page))['shikshaflow.schemaVersion']);
  console.log('errors:', logs); await browser.close();
})();
