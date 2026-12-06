const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch();
  for (const tz of ['Asia/Kolkata', 'UTC', 'America/Los_Angeles', 'Asia/Dhaka']) {
    const page = await (await browser.newContext({ timezoneId: tz })).newPage();
    await page.setContent('<html></html>');
    await page.addScriptTag({ path: '/home/user/shikshaflow/node_modules/xlsx/dist/xlsx.full.min.js' });
    const r = await page.evaluate(() => {
      const ws = { '!ref': 'A1:A4', A1: { t: 's', v: 'Date' }, A2: { t: 'n', v: 46361, z: 'dd-mm-yyyy' }, A3: { t: 'n', v: 46357, z: 'yyyy-mm-dd' }, A4: { t: 'n', v: 45000, z: 'dd/mm/yyyy' } };
      const b = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b, ws, 'S');
      const out = XLSX.write(b, { type: 'array', bookType: 'xlsx' });
      const book = XLSX.read(out, { type: 'array', cellDates: true });
      const rows = XLSX.utils.sheet_to_json(book.Sheets.S, { header: 1, raw: true });
      const p = (n) => String(n).padStart(2, '0');
      return [new Date(1899, 11, 30).toString(), rows.slice(1).map(([d]) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} (${d.toString().slice(16, 33)})`)];
    });
    console.log(tz, JSON.stringify(r), 'expected 2026-12-05, 2026-12-01, 2023-03-15');
  }
  await browser.close();
})();
