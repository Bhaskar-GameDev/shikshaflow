const L = require('./lib');
async function run(label, setup) {
  const { browser, ctx, page, logs } = await L.launch();
  await setup(ctx, page);
  await L.login(page, 'Lakshmi');
  const sr = await page.evaluate(()=>({ SR: typeof window.SpeechRecognition, wk: typeof window.webkitSpeechRecognition, md: !!navigator.mediaDevices }));
  const btn = page.getByRole('button',{name:/Speak an update/});
  console.log(`\n== ${label}`, JSON.stringify(sr), 'mic btn enabled', await btn.isEnabled().catch(()=>'n/a'));
  if (await btn.isEnabled().catch(()=>false)) { await btn.click(); await page.waitForTimeout(2500); }
  const sec = page.getByRole('region',{name:'Speak or type an update'});
  console.log('voice card text:', (await sec.innerText()).replace(/\n+/g,' | ').slice(0,400));
  console.log('toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|').replace(/\n/g,' ').slice(0,200));
  await L.shot(page, `E-voice-${label}`);
  // Reading check
  await page.getByRole('button',{name:/Reading check/}).click(); await page.waitForTimeout(500);
  const t = await page.locator('main').innerText(); console.log('reading screen:', t.replace(/\n+/g,' | ').slice(0,500));
  const stu = page.getByRole('region',{name:'Choose student'}).getByRole('button'); console.log('student btns', await stu.count());
  if (await stu.count()) await stu.first().click(); await page.waitForTimeout(300);
  const start = page.getByRole('button',{name:/Start reading/}); console.log('start reading enabled', await start.isEnabled().catch(()=>'n/a'));
  if (await start.isEnabled().catch(()=>false)) { await start.click(); await page.waitForTimeout(2500); console.log('after start:', (await page.locator('main').innerText()).replace(/\n+/g,' | ').slice(0,600)); }
  await L.shot(page, `E-reading-${label}`);
  const demo = page.getByRole('button',{name:/Demo: student reads/}); if (await demo.count() && await demo.isEnabled()) { await demo.click(); await page.waitForTimeout(9000); console.log('after demo:', (await page.getByRole('region',{name:'Fluency result'}).innerText().catch(()=>'no result')).replace(/\n+/g,' | ').slice(0,300)); const rc = await page.evaluate(()=>JSON.parse(localStorage.getItem('shikshaflow.reading.6A.v1')||'[]')); console.log('reading checks stored', rc.length, JSON.stringify(rc.slice(-1)).slice(0,200)); }
  console.log('logs', logs.slice(0,5));
  await browser.close();
}
(async () => {
  await run('default-headless', async () => {});
  await run('mic-denied', async (ctx) => { await ctx.grantPermissions([]); await ctx.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied','NotAllowedError')); const SR = window.webkitSpeechRecognition; if (SR) { const orig = SR.prototype.start; SR.prototype.start = function(){ setTimeout(()=>{ this.onerror && this.onerror({error:'not-allowed'}); this.onend && this.onend(); }, 50); }; } }); });
  await run('no-SR', async (ctx) => { await ctx.addInitScript(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; }); });
})();
