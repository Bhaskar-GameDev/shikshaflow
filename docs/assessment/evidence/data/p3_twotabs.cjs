const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
async function takeAttendance(page, marks) {
  await page.getByRole('button', { name: /Take attendance|Continue|View or change|Finish/ }).first().click();
  await page.waitForTimeout(300);
  for (const [name, st] of marks) await page.getByRole('group', { name: new RegExp(`^${name}`) }).getByRole('button', { name: `Mark ${st}` }).click();
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForTimeout(500);
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await newCtx(browser, { timezoneId: 'Asia/Kolkata' });
  const A = await ctx.newPage();
  const reqs = []; ctx.on('request', (r) => { if (!r.url().startsWith('http://localhost:4176')) reqs.push(r.method() + ' ' + r.url()); });
  await A.goto(URL); await A.waitForTimeout(1000); await login(A, 'Lakshmi', '1111');
  const B = await ctx.newPage(); await B.goto(URL); await B.waitForTimeout(1000);
  console.log('tab B needs own login? session per tab:', await B.evaluate(() => sessionStorage.getItem('shikshaflow.session.v1')));
  await login(B, 'Lakshmi', '1111');
  // Tab A: mark Ravi Kumar absent and save
  await takeAttendance(A, [['Ravi Kumar', 'absent'], ['Sita Devi', 'absent']]);
  const h1 = await ls(A, 'shikshaflow.attHistory.6A.v1');
  const today = await A.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  console.log('after A save: history[today] absent =', JSON.stringify(Object.entries(h1[today] ?? {}).filter(([, v]) => v === 'Absent')));
  const wbA = await ls(A, 'shikshaflow.class.6A.v1');
  console.log('after A save: class wb Ravi status =', wbA.sheets[0].rows[0].Status);
  // Tab B (stale): mark Arjun absent and save
  await takeAttendance(B, [['Arjun Reddy', 'absent']]);
  const h2 = await ls(B, 'shikshaflow.attHistory.6A.v1');
  const wbB = await ls(B, 'shikshaflow.class.6A.v1');
  console.log('after B save: history[today] absent =', JSON.stringify(Object.entries(h2[today] ?? {}).filter(([, v]) => v === 'Absent')));
  console.log('after B save: class wb statuses Ravi/Sita/Arjun =', wbB.sheets[0].rows.slice(0, 4).map((r) => `${r.Student_Name}:${r.Status}`).join(', '));
  console.log('audit commits stored after both saves:', JSON.stringify((await ls(B, 'shikshaflow.audit.v1')).filter((e) => e.action === 'commit').map((e) => e.summary)));
  console.log('syncQueue', JSON.stringify(await ls(B, 'shikshaflow.syncQueue.v1')));
  // reload A: what does A show?
  await A.reload(); await A.waitForTimeout(800);
  console.log('A after reload logged in?', await A.evaluate(() => sessionStorage.getItem('shikshaflow.session.v1')));
  console.log('external requests during commits:', JSON.stringify(reqs));
  await A.screenshot({ path: 'shot_after_twotabs.png' });
  await browser.close();
})();
