const L = require('./lib');
(async () => {
  const { browser, page, ctx } = await L.launch();
  await ctx.addInitScript(() => { localStorage.setItem('shikshaflow.settings.v1', JSON.stringify({groqKey:'gsk_x',groqModel:'llama-3.3-70b-versatile',muted:true,micLang:'en-IN',smsLang:'auto',online:true,noisy:false,autoRun:true,wisprKey:'',sarvamKey:'',geminiKey:'AIza_x'})); });
  await page.route(/googleapis|groq/, async (route) => { const r = route.request(); console.log('\nURL', r.url().replace(/key=[^&]+/,'key=***')); const body = r.postData()||''; console.log('headers auth?', Object.keys(r.headers()).filter(h=>/key|auth/i.test(h))); console.log('contains phone 9000000101?', body.includes('9000000101'), '| contains student names (Ravi Kumar)?', body.includes('Ravi Kumar'), '| contains marks 17?', /"Science_UT2"\s*:\s*17/.test(body), '| len', body.length); const k=body.indexOf("Ravi Kumar"); console.log("CTX:", body.slice(k-300,k+200)); await route.abort(); });
  await L.login(page, 'Lakshmi');
  await page.locator('textarea').fill('Arjun absent, MDM 30'); await page.waitForTimeout(4000);
  await browser.close();
})();
