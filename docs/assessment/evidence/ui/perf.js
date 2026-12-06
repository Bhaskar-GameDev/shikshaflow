const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  for (const [label, cpu, net] of [['no-throttle',1,null],['cpu4x',4,null],['cpu6x+fast3G',6,{latency:150, down:1.6*1024*1024/8, up:750*1024/8}],['cpu6x+slow3G',6,{latency:400, down:400*1024/8, up:400*1024/8}]]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    if (net) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline:false, latency: net.latency, downloadThroughput: net.down, uploadThroughput: net.up }); }
    const t0 = Date.now();
    await page.goto('http://localhost:4174/');
    await page.getByText('Who is using the phone?').waitFor({ timeout: 120000 });
    const tLogin = Date.now() - t0;
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const p = performance.getEntriesByType('paint'); const r = performance.getEntriesByType('resource').map(x=>({n:x.name.split('/').pop(), t:Math.round(x.duration), sz:x.transferSize, dec:x.decodedBodySize})); return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: Math.round(p.find(x=>x.name==='first-contentful-paint')?.startTime||0), r }; });
    // login + time to interactive home
    const t1 = Date.now();
    await page.getByRole('button',{name:/Lakshmi/}).click(); for (const d of '1111') await page.getByRole('button',{name:d,exact:true}).click();
    await page.getByRole('button',{name:'Take attendance'}).waitFor({timeout:120000});
    const tHome = Date.now() - t1;
    // typed command latency
    const t2 = Date.now(); await page.locator('textarea').fill('Arjun aur Meena absent, MDM 37'); await page.getByRole('button',{name:'Save changes'}).waitFor({timeout:60000}); const tCmd = Date.now()-t2 ;
    const heap = await page.evaluate(()=>performance.memory ? Math.round(performance.memory.usedJSHeapSize/1e6) : null);
    console.log(label, JSON.stringify({ loginScreenVisibleMs: tLogin, fcp: nav.fcp, dcl: nav.dcl, load: nav.load, loginToHomeMs: tHome, cmdToReviewMs_incl_700ms_autorun: tCmd, heapMB: heap, res: nav.r.filter(x=>/\.(js|css)$/.test(x.n)) }));
    await ctx.close();
  }
  await browser.close();
})();
