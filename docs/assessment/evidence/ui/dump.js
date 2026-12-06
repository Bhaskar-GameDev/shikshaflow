const L = require('./lib');
(async () => {
  const { browser, page } = await L.launch();
  await L.login(page, 'Lakshmi');
  const wb = await L.lsJ(page, 'shikshaflow.class.6A.v1');
  for (const s of wb.sheets) console.log(s.name, s.columns, s.rows.length, JSON.stringify(s.rows.slice(0,2)));
  const cur = await L.lsJ(page, 'shikshaflow.workbook.v1');
  console.log('current', cur.classLabel, cur.sheets.map(s=>s.name));
  console.log('6A names', wb.sheets[0].rows.map(r=>r.Student_Name).join(', '));
  const wb3 = await L.lsJ(page, 'shikshaflow.class.3B.v1');
  console.log('3B names', wb3.sheets[0].rows.map(r=>r.Student_Name).join(', '));
  console.log('settings', await L.lsJ(page,'shikshaflow.settings.v1'));
  const h = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); console.log('hist dates', Object.keys(h));
  await browser.close();
})();
