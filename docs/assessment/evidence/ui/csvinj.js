const L = require('./lib');
const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
const fs = require('fs');
(async () => {
  const { browser, page, logs } = await L.launch({ viewport: { width: 1366, height: 900 } });
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click();
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button',{name:/Open an Excel register/}).click()]);
  await fc.setFiles(__dirname+'/files/Class_7C_Register.xlsx'); await page.waitForTimeout(500); await page.getByRole('button',{name:'Open workbook'}).click(); await page.waitForTimeout(600);
  // typed diary with formula
  await page.locator('textarea').fill('period 3 =cmd|calc!A1 topic'); await page.waitForTimeout(1800);
  if (await page.getByRole('button',{name:'Save changes'}).isEnabled().catch(()=>false)) await page.getByRole('button',{name:'Save changes'}).click();
  const reg = page.getByRole('region',{name:'Live register'});
  const [d1] = await Promise.all([page.waitForEvent('download'), reg.getByRole('button',{name:/Export .csv/}).first().click()]);
  const p1 = __dirname+'/dl/'+d1.suggestedFilename(); await d1.saveAs(p1); console.log('sheet csv', d1.suggestedFilename()); console.log(fs.readFileSync(p1,'utf8').slice(0,300));
  await page.getByRole('button',{name:'Menu'}).click();
  const [d2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:'Download as Excel'}).click()]);
  const p2 = __dirname+'/dl/'+d2.suggestedFilename(); await d2.saveAs(p2);
  const ws = XLSX.readFile(p2, {cellFormula:true}).Sheets['Attendance']; console.log('xlsx B4', JSON.stringify(ws['B4']));
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Activity log'}).click(); await page.waitForTimeout(300);
  const [d3] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog',{name:'Activity log'}).getByRole('button',{name:/CSV/}).click()]);
  const p3 = __dirname+'/dl/'+d3.suggestedFilename(); await d3.saveAs(p3); const t = fs.readFileSync(p3,'utf8'); console.log('activity csv', d3.suggestedFilename(), 'lines', t.split('\n').length); console.log(t.split('\n').filter(l=>/=|HYPER/.test(l)).slice(0,4).join('\n')); console.log(t.split('\n').slice(0,4).join('\n'));
  console.log(logs); await browser.close();
})();
