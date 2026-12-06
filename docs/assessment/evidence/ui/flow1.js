const L = require('./lib');
const att = async (page, label) => { const wb = await L.lsJ(page, `shikshaflow.class.${label}.v1`); const cur = await L.lsJ(page,'shikshaflow.workbook.v1'); const src = cur.classLabel===label?cur:wb; return Object.fromEntries(src.sheets[0].rows.map(r=>[r.Student_Name, r.Status])); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Lakshmi');
  const ta = page.getByPlaceholder(/Ravi aur Sita/);
  await ta.fill('Arjun aur Meena absent, MDM 37');
  await page.waitForTimeout(2500);
  await L.shot(page, '10-review');
  const body = await page.innerText('body');
  console.log(body.slice(body.indexOf('You said'), body.indexOf('You said')+1500));
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForTimeout(1000);
  await L.shot(page, '11-saved');
  let a = await att(page, '6A');
  console.log('after save (pre reload): Arjun', a['Arjun Reddy'], 'Meena', a['Meena Kumari'], 'Ravi Kumar', a['Ravi Kumar'], 'present count', Object.values(a).filter(x=>x==='Present').length);
  const today = new Date().toISOString().slice(0,10);
  await page.reload(); await page.waitForTimeout(800);
  console.log('after reload body starts with:', (await page.innerText('body')).slice(0,80).replace(/\n/g,' | '));
  // session survives reload?
  a = await att(page, '6A');
  console.log('after reload: Arjun', a['Arjun Reddy'], 'Meena', a['Meena Kumari'], 'present', Object.values(a).filter(x=>x==='Present').length);
  const hist = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); const d = Object.keys(hist).sort().pop(); console.log('hist latest', d, 'absent:', Object.entries(hist[d]).filter(([k,v])=>v==='Absent').map(x=>x[0]));
  const cur = await L.lsJ(page,'shikshaflow.workbook.v1'); console.log('MDM last rows', JSON.stringify(cur.sheets[1].rows.slice(-2)));
  console.log('undo stack len', (await L.lsJ(page,'shikshaflow.undoStack.v1')).length, 'sms', JSON.stringify(await L.lsJ(page,'shikshaflow.smsQueue.v1')).slice(0,300));
  console.log('LOGS', logs);
  await browser.close();
})();
