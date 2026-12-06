const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  const page = await (await newCtx(browser)).newPage();
  await page.goto(URL); await page.waitForTimeout(1000);
  const r = await page.evaluate(() => {
    let i = 0; const chunk = 'x'.repeat(100000); try { for (;; i++) localStorage.setItem('junk' + i, chunk); } catch (e) {}
    let n = 0; for (const size of [10000, 1000, 100, 10, 1]) { const s = 'x'.repeat(size); try { for (;; n++) localStorage.setItem('junks' + n, s); } catch (e) { n++; } }
    const k = 'shikshaflow.class.6A.v1'; const v = localStorage.getItem(k);
    const out = {};
    try { localStorage.setItem(k, v + ' '.repeat(50)); out.grow50 = 'ok'; } catch (e) { out.grow50 = e.name; }
    try { localStorage.setItem(k, v + ' '.repeat(5000)); out.grow5000 = 'ok'; } catch (e) { out.grow5000 = e.name; }
    try { localStorage.setItem('newkey', 'abc'); out.newkey = 'ok'; } catch (e) { out.newkey = e.name; }
    out.total = Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0);
    return out;
  });
  console.log(JSON.stringify(r));
  await browser.close();
})();
