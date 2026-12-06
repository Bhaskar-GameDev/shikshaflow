const { chromium, URL, newCtx, login, ls } = require('./pw.cjs');
(async () => {
  const browser = await chromium.launch();
  for (const tz of ['Asia/Kolkata', 'UTC', 'America/Los_Angeles']) {
    const ctx = await newCtx(browser, { timezoneId: tz });
    const page = await ctx.newPage();
    // capture seeded history BEFORE repair by intercepting setItem
    await page.addInitScript(() => {
      const orig = Storage.prototype.setItem;
      window.__writes = [];
      Storage.prototype.setItem = function (k, v) { if (k.includes('attHistory')) window.__writes.push([k, Object.keys(JSON.parse(v)).sort()]); return orig.call(this, k, v); };
    });
    await page.goto(URL); await page.waitForTimeout(1200);
    const writes = await page.evaluate(() => window.__writes);
    console.log(tz, 'attHistory writes:'); for (const w of writes) console.log('  ', w[0], w[1].length, 'days', w[1].join(','));
    const ev = (await ls(page, 'shikshaflow.audit.v1')).filter((e) => e.action === 'settings');
    console.log('  audit:', JSON.stringify(ev.map((e) => [e.classLabel, e.summary, e.details.map((d) => d.text)])));
    await ctx.close();
  }
  await browser.close();
})();
