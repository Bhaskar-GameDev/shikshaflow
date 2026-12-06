const L = require('./lib');
const XLSX = require('/home/user/shikshaflow/node_modules/xlsx');
const wbc = async (page) => L.lsJ(page,'shikshaflow.workbook.v1');
const toast = async (page) => (await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' | ').replace(/\n/g,' ').slice(0,250);
const closeOverview = async (page) => { const d = page.getByRole('dialog',{name:'School overview'}); if (await d.count()) await d.getByRole('button',{name:'Close'}).first().click(); await page.waitForTimeout(300); };
const openManage = async (page, tab) => { await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Classes and students/}).click(); await page.waitForTimeout(300); if (tab) await page.getByRole('dialog',{name:/Manage/}).getByRole('button',{name:tab}).first().click(); await page.waitForTimeout(200); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Rao');
  await L.shot(page,'90-rao-landing');
  await closeOverview(page);
  await openManage(page, 'Classes');
  const dlg = page.getByRole('dialog',{name:/Manage/});
  await L.shot(page,'91-manage-classes');
  // create invalid / duplicates
  for (const lbl of ['6a', '  ', '../x', '<img src=x onerror=alert(1)>', '7B']) {
    await dlg.getByPlaceholder(/7B/).fill(lbl); await dlg.getByRole('button',{name:'Create'}).click({timeout:2000}).catch(e=>console.log('create btn disabled for', JSON.stringify(lbl)));
    await page.waitForTimeout(300);
    const err = await dlg.locator('p.text-danger').allInnerTexts().catch(()=>[]);
    console.log('create', JSON.stringify(lbl), '-> err', err, 'dlg open', await dlg.count(), 'classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label));
    if (!(await dlg.count())) await openManage(page, 'Classes');
  }
  console.log('active', (await wbc(page)).classLabel);
  // rename 7B -> 7C? first rename 3B -> 3C and check staff mapping
  await openManage(page,'Classes').catch(()=>{});
  const d2 = page.getByRole('dialog',{name:/Manage/});
  const row3B = d2.locator('div').filter({ hasText: /^3B/ }).last();
  await d2.getByTitle('Rename class').nth(1).click(); await page.waitForTimeout(200);
  const inp = d2.locator('input[type=text]').first(); console.log('rename input val', await inp.inputValue());
  await inp.fill('3C'); await d2.getByRole('button',{name:'Save'}).click(); await page.waitForTimeout(400);
  console.log('after rename classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label), 'users', (await L.lsJ(page,'shikshaflow.users.v1')).map(u=>u.name+':'+u.classes));
  console.log('keys for 3B/3C', Object.keys(await L.ls(page)).filter(k=>/3B|3C/.test(k)));
  const c3 = await L.lsJ(page,'shikshaflow.class.3C.v1'); console.log('3C MDM Class col', c3 && c3.sheets[1].rows.slice(-1).map(r=>r.Class));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  // Students: add + remove in active class
  await page.getByRole('banner').locator('select').selectOption('6A'); await page.waitForTimeout(400);
  await openManage(page,'Students');
  const d3 = page.getByRole('dialog',{name:/Manage/});
  await d3.getByRole('button',{name:/Add student/}).click();
  const names = d3.getByPlaceholder('Student name'); const n = await names.count();
  await names.nth(n-1).fill('Test Child'); await d3.getByPlaceholder('9876543210').nth(n-1).fill('9123456789');
  // remove student #3 (Sita Devi)
  await d3.getByTitle('Remove student').nth(2).click(); await d3.getByTitle('Confirm delete').click();
  await d3.getByRole('button',{name:/^Save/}).click(); await page.waitForTimeout(500);
  let wb = await wbc(page);
  console.log('after save students: len', wb.sheets[0].rows.length, 'rolls', wb.sheets[0].rows.slice(0,4).map(r=>r.Roll_No+' '+r.Student_Name).join(', '), '| last', JSON.stringify(wb.sheets[0].rows.slice(-1)));
  console.log('marks len', wb.sheets[2].rows.length, 'Arjun roll in marks', wb.sheets[2].rows.find(r=>r.Student_Name==='Arjun Reddy').Roll_No);
  // export xlsx
  await page.getByRole('button',{name:'Menu'}).click();
  const [dl] = await Promise.all([page.waitForEvent('download',{timeout:5000}), page.getByRole('button',{name:'Download as Excel'}).click()]);
  const p = __dirname + '/dl/' + dl.suggestedFilename(); await dl.saveAs(p); console.log('downloaded', dl.suggestedFilename());
  const book = XLSX.readFile(p); console.log('export sheets', book.SheetNames);
  for (const s of book.SheetNames) { const a = XLSX.utils.sheet_to_json(book.Sheets[s], {header:1}); console.log(' ', s, 'rows', a.length, JSON.stringify(a.slice(0,2))); }
  // upload 7C file
  await page.getByRole('button',{name:'Menu'}).click();
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button',{name:/Open an Excel register/}).click()]);
  await fc.setFiles(__dirname+'/files/Class_7C_Register.xlsx'); await page.waitForTimeout(600);
  console.log('upload confirm:', (await page.locator('[role=alertdialog]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await page.getByRole('button',{name:'Open workbook'}).click(); await page.waitForTimeout(600);
  wb = await wbc(page); console.log('uploaded classLabel', wb.classLabel, 'sheets', wb.sheets.map(s=>s.name+':'+s.rows.length), 'row3 name', JSON.stringify(wb.sheets[0].rows[2]));
  console.log('classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label));
  await L.shot(page,'92-after-upload-7C');
  // try voice on uploaded
  await page.locator('textarea').fill('Asha absent'); await page.waitForTimeout(1800);
  const b = await page.innerText('body'); const i = b.indexOf('Review changes\nNot saved'); console.log('7C review', b.slice(i, i+300).replace(/\n+/g,' | '));
  if (await page.getByRole('button',{name:'Save changes'}).isEnabled().catch(()=>false)) await page.getByRole('button',{name:'Save changes'}).click();
  // upload without class -> label ''
  await page.getByRole('button',{name:'Menu'}).click();
  const [fc2] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button',{name:/Open an Excel register/}).click()]);
  await fc2.setFiles(__dirname+'/files/register.xlsx'); await page.waitForTimeout(500); await page.getByRole('button',{name:'Open workbook'}).click(); await page.waitForTimeout(600);
  wb = await wbc(page); console.log('no-class upload label', JSON.stringify(wb.classLabel), 'classList', (await L.lsJ(page,'shikshaflow.classList.v1')).map(c=>c.label), 'header', await page.getByRole('banner').innerText());
  await L.shot(page,'93-upload-no-class');
  await page.reload(); await page.waitForTimeout(800); await closeOverview(page);
  console.log('after reload label', JSON.stringify((await wbc(page)).classLabel), (await page.getByRole('banner').innerText()).replace(/\n/g,' '));
  // overwrite 6A while on 7C
  await page.getByRole('banner').locator('select').selectOption('7C').catch(e=>console.log('select 7C err')); await page.waitForTimeout(400);
  await page.getByRole('button',{name:'Menu'}).click();
  const [fc3] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button',{name:/Open an Excel register/}).click()]);
  await fc3.setFiles(__dirname+'/files/Class_6A_backup.xlsx'); await page.waitForTimeout(500);
  console.log('6A overwrite confirm text:', (await page.locator('[role=alertdialog]').allInnerTexts()).join('|').replace(/\n/g,' '));
  await page.getByRole('button',{name:'Open workbook'}).click(); await page.waitForTimeout(600);
  const c6 = await L.lsJ(page,'shikshaflow.class.6A.v1'); console.log('6A now rows', c6.sheets.map(s=>s.name+':'+s.rows.length));
  const h6 = await L.lsJ(page,'shikshaflow.attHistory.6A.v1'); console.log('6A history days kept', Object.keys(h6).length, 'names in history day sample', Object.keys(h6[Object.keys(h6)[0]]).slice(0,3));
  // delete class 7C
  await openManage(page,'Classes'); const d4 = page.getByRole('dialog',{name:/Manage/});
  await L.shot(page,'94-classes-before-delete');
  const delBtns = d4.getByTitle('Delete class'); console.log('delete btns', await delBtns.count());
  console.log(logs); await browser.close();
})();
