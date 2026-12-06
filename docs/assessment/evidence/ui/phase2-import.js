// Phase 2 re-check of SF-11 / SF-12: export carries history; import asks which class, backs up,
// restores history, and never writes the file's Status column into today. Run as .cjs next to lib.js.
const L = require('./lib');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const OUT = process.env.OUT || __dirname;
const openFile = async (page, file) => { await page.getByRole('button',{name:'Menu'}).click(); await page.waitForTimeout(200); await page.locator('input[type=file]').first().setInputFiles(file); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  const histBefore = await L.lsJ(page,'shikshaflow.attHistory.6A.v1');
  console.log('6A history days before:', Object.keys(histBefore).length);
  // 1. Export 6A
  await page.getByRole('button',{name:'Menu'}).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:/Export|Download/}).first().click()]);
  const exported = path.join(OUT, 'p2-export.xlsx'); await dl.saveAs(exported);
  const book = XLSX.readFile(exported);
  console.log('export tabs:', book.SheetNames.join(', '));
  const hist = XLSX.utils.sheet_to_json(book.Sheets.Attendance_History);
  console.log('history rows in export:', hist.length, 'days:', new Set(hist.map(r=>r.Date)).size);
  await page.keyboard.press('Escape').catch(()=>{});
  // 2. A one-student file named like 6A, with a filled Status column and no history, opened while on 3B.
  const tiny = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(tiny, XLSX.utils.aoa_to_sheet([['Roll_No','Student_Name','Parent_Phone','Status'],['01','Test Child','9876543210','Absent']]), 'Attendance');
  const tinyPath = path.join(OUT, 'Class_6A_backup.xlsx'); XLSX.writeFile(tiny, tinyPath);
  await page.getByRole('banner').first().locator('select').selectOption('3B').catch(()=>{});
  await page.waitForTimeout(400);
  await openFile(page, tinyPath); await page.waitForTimeout(600);
  const dlg = page.getByRole('dialog', { name: /Open Class_6A_backup/ });
  console.log('dialog text:', (await dlg.innerText()).replace(/\n+/g,' | ').slice(0, 600));
  await dlg.getByRole('button',{name:'Cancel'}).click(); await page.waitForTimeout(300);
  console.log('6A untouched after cancel:', (await L.lsJ(page,'shikshaflow.class.6A.v1')).sheets[0].rows.length, 'students');
  // 3. Restore 6A from the export: history kept, backup downloaded first.
  await openFile(page, exported); await page.waitForTimeout(600);
  const dlg2 = page.getByRole('dialog', { name: /Open / });
  console.log('restore dialog:', (await dlg2.innerText()).replace(/\n+/g,' | ').slice(0, 400));
  const [backup] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(()=>null), dlg2.getByRole('button',{name:/Back up and replace Class 6A/}).click()]);
  await page.waitForTimeout(600);
  console.log('backup downloaded:', backup ? backup.suggestedFilename() : 'NO');
  const histAfter = await L.lsJ(page,'shikshaflow.attHistory.6A.v1');
  console.log('6A history days after restore:', Object.keys(histAfter).length, '| same as before:', JSON.stringify(histAfter) === JSON.stringify(histBefore));
  // 4. The tiny file as a NEW class 7C: its Status column must not become today's attendance.
  await openFile(page, tinyPath); await page.waitForTimeout(600);
  const dlg3 = page.getByRole('dialog', { name: /Open Class_6A_backup/ });
  await dlg3.locator('select').selectOption('__new__'); await dlg3.getByLabel('New class name').fill('7C');
  await dlg3.getByRole('button',{name:/Open as Class 7C/}).click(); await page.waitForTimeout(600);
  const c7 = await L.lsJ(page,'shikshaflow.class.7C.v1'); const h7 = await L.lsJ(page,'shikshaflow.attHistory.7C.v1');
  console.log('7C status today:', JSON.stringify(c7.sheets[0].rows[0].Status), '| 7C history:', JSON.stringify(h7), '| Student_ID:', c7.sheets[0].rows[0].Student_ID ? 'yes' : 'no', '| 6A students still', (await L.lsJ(page,'shikshaflow.class.6A.v1')).sheets[0].rows.length);
  console.log('errors:', logs); await browser.close();
})();
