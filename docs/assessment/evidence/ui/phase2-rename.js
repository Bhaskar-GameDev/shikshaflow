// Phase 2 re-check of SF-17: renaming a student keeps their history; removing one keeps roll numbers.
const L = require('./lib');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Ramesh');
  const before = await L.lsJ(page, 'shikshaflow.attHistory.3B.v1');
  const days = Object.keys(before).sort();
  const wb0 = await L.lsJ(page, 'shikshaflow.class.3B.v1');
  const att0 = wb0.sheets.find((s) => s.name === 'Attendance').rows;
  const absences = (h, n) => Object.values(h).filter((d) => d[n] === 'Absent').length;
  // Rename the student with the most absences, so there is history to lose.
  const victimRow = [...att0.slice(1)].sort((a, b) => absences(before, b.Student_Name) - absences(before, a.Student_Name))[0];
  const victim = victimRow.Student_Name, renamed = `${victim} Rao`, removed = att0[0].Student_Name;
  console.log(`rename ${victim} -> ${renamed}; remove ${removed}. ${victim} absences before:`, absences(before, victim), 'over', days.length, 'days');
  await page.getByRole('button', { name: 'Menu' }).click(); await page.getByRole('button', { name: /Add or remove students/ }).click(); await page.waitForTimeout(400);
  const d = page.getByRole('dialog').last();
  await d.locator(`input[value="${victim}"]`).fill(renamed);
  // remove the first student
  await d.getByTitle('Remove student').first().click(); await page.waitForTimeout(200);
  await d.getByTitle('Confirm delete').first().click(); await page.waitForTimeout(200);
  await d.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(600);
  const after = await L.lsJ(page, 'shikshaflow.attHistory.3B.v1');
  const wb = await L.lsJ(page, 'shikshaflow.class.3B.v1');
  const att = wb.sheets.find((s) => s.name === 'Attendance').rows;
  console.log(`${renamed} absences after:`, absences(after, renamed), '| old name left in history:', Object.values(after).some((dd) => victim in dd));
  console.log('same Student_ID kept:', att.find((r) => r.Student_Name === renamed)?.Student_ID === victimRow.Student_ID);
  console.log('students', att0.length, '->', att.length, '| removed still listed:', att.some((r) => r.Student_Name === removed));
  console.log('roll numbers after removing roll', att0[0].Roll_No, ':', att.slice(0, 4).map((r) => r.Roll_No).join(','), '(before:', att0.slice(0, 5).map((r) => r.Roll_No).join(','), ')');
  console.log('marks row renamed:', wb.sheets.find((s) => s.name === 'Marks_PMR')?.rows.some((r) => r.Student_Name === renamed));
  console.log('errors:', logs); await browser.close();
})();
