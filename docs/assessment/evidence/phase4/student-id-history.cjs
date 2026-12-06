// Student-ID history in the real app (phone-only mode, production build).
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4198/';
const log = (...a) => console.log(...a);
const H = 'shikshaflow.attHistory.6A.v1';
const W = 'shikshaflow.class.6A.v1';
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })).newPage();
  page.on('pageerror', (e) => log('PAGEERROR', e.message));
  const state = () => page.evaluate(([H, W]) => {
    const wb = JSON.parse(localStorage.getItem(W));
    const hist = JSON.parse(localStorage.getItem(H) || '{}');
    const rows = wb.sheets.find((s) => s.name === 'Attendance').rows;
    return { ids: Object.fromEntries(rows.map((r) => [r.Student_Name, r.Student_ID])), left: wb.left || {}, hist, version: localStorage.getItem('shikshaflow.schemaVersion') };
  }, [H, W]);
  const daysOf = (st, id) => Object.entries(st.hist).filter(([, d]) => d[id]).map(([date, d]) => `${date.slice(5)}:${d[id][0]}`).join(' ');
  const login = async () => {
    if (!(await page.getByRole('button', { name: /Rao Sir/ }).first().isVisible().catch(() => false))) { await page.waitForTimeout(600); await page.screenshot({ path: 'reloaded.png' }); await page.keyboard.press('Escape'); return; }
    await page.getByRole('button', { name: /Rao Sir/ }).first().click();
    for (const d of '9999') await page.getByRole('button', { name: d, exact: true }).click();
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
  };
  const openStudents = async () => {
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Classes and students' }).click();
    await page.waitForTimeout(400);
    const manage = page.locator('[role=dialog][aria-label="Manage classes and students"]');
    await manage.getByRole('tab', { name: /Students/ }).click();
    await page.waitForTimeout(200);
    return manage;
  };

  await page.goto(URL, { waitUntil: 'networkidle' });
  await login();
  let st = await state();
  const names = Object.keys(st.ids);
  const firstDay = Object.keys(st.hist).sort()[0];
  log('1 version', st.version, '| students', names.length, '| a stored day is keyed by ID:', Object.keys(st.hist[firstDay]).every((k) => Object.values(st.ids).includes(k)));

  // 2. Old data (as the previous version stored it: by name) is converted on the next launch.
  await page.evaluate(([H, W]) => {
    const wb = JSON.parse(localStorage.getItem(W));
    const rows = wb.sheets.find((s) => s.name === 'Attendance').rows;
    const nameOf = Object.fromEntries(rows.map((r) => [r.Student_ID, r.Student_Name]));
    const hist = JSON.parse(localStorage.getItem(H));
    const old = {};
    for (const [date, day] of Object.entries(hist)) { old[date] = {}; for (const [id, v] of Object.entries(day)) old[date][nameOf[id] || id] = v; old[date]['Gone Student'] = 'Absent'; }
    localStorage.setItem(H, JSON.stringify(old));
    localStorage.setItem('shikshaflow.schemaVersion', '2');
  }, [H, W]);
  const before = st;
  await page.reload({ waitUntil: 'networkidle' });
  await login();
  st = await state();
  const sita = st.ids['Sita Devi'];
  log('2 after launch on old data: version', st.version, '| same days per student as before:', names.every((n) => daysOf(st, st.ids[n]) === daysOf(before, before.ids[n])), '| former student kept:', JSON.stringify(Object.values(st.left)));
  log('  Sita Devi days:', daysOf(st, sita));

  // 3. Rename: history untouched, still hers.
  let manage = await openStudents();
  const idx = names.indexOf('Sita Devi') + 1;
  await manage.getByLabel(`Name of student ${idx}`, { exact: true }).fill('Sita Devi Rao');
  await manage.getByRole('button', { name: /Save changes/ }).click();
  await page.waitForTimeout(900);
  const histBefore = JSON.stringify(st.hist);
  st = await state();
  log('3 renamed: ID kept', st.ids['Sita Devi Rao'] === sita, '| history file unchanged', JSON.stringify(st.hist) === histBefore, '| her days:', daysOf(st, sita));

  // 4. She leaves; a new student with her old name joins.
  await page.keyboard.press('Escape');
  manage = await openStudents();
  await manage.getByRole('button', { name: 'Remove Sita Devi Rao' }).click();
  await manage.getByRole('button', { name: 'Yes, remove Sita Devi Rao' }).click();
  await manage.getByRole('button', { name: /Save changes/ }).click();
  await page.waitForTimeout(900);
  st = await state();
  log('4 removed: remembered as', JSON.stringify(st.left[sita]), '| her days still stored:', daysOf(st, sita).length > 0);
  await page.keyboard.press('Escape');
  manage = await openStudents();
  await manage.getByRole('button', { name: /Add student/ }).click();
  const count = Object.keys(st.ids).length + 1;
  await manage.getByLabel(`Name of student ${count}`, { exact: true }).fill('Sita Devi');
  await manage.getByRole('button', { name: /Save changes/ }).click();
  await page.waitForTimeout(900);
  st = await state();
  const newSita = st.ids['Sita Devi'];
  log('  new Sita Devi: different ID', !!newSita && newSita !== sita, '| her days:', JSON.stringify(daysOf(st, newSita)), '| former Sita still remembered', !!st.left[sita]);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'after.png' });
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1); });
