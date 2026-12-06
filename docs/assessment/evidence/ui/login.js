const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
const msg = async (page) => (await page.locator('body').innerText()).match(/Wrong PIN[^\n]*|Too many[^\n]*/)?.[0];
(async () => {
  const { browser, page, logs } = await L.launch();
  for (const who of ['Lakshmi','Ramesh','Rao']) {
    await L.login(page, who);
    const t = (await page.getByRole('banner').first().innerText()).replace(/\n/g,' ');
    const ov = await page.getByRole('dialog',{name:'School overview'}).count();
    console.log(who, 'logged in -> banner:', t, '| overview open:', ov, '| session', await page.evaluate(()=>sessionStorage.getItem('shikshaflow.session.v1')));
    if (ov) { await L.shot(page,'95-rao-overview'); await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click(); }
    await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300);
    console.log('  after logout login screen?', await page.getByText('Who is using the phone?').count(), 'session', await page.evaluate(()=>sessionStorage.getItem('shikshaflow.session.v1')));
  }
  // wrong PIN x5
  await page.getByRole('button',{name:/Rao Sir/}).click();
  for (let i=1;i<=5;i++){ await enter(page,'0000'); console.log('attempt',i, await msg(page)); }
  await L.shot(page,'96-lockout');
  console.log('keypad disabled during lockout?', await page.getByRole('button',{name:'9',exact:true}).isDisabled());
  await page.keyboard.type('9999'); await page.waitForTimeout(500); console.log('keyboard 9999 during lockout -> logged in?', await page.getByText('Who is using the phone?').count()===0 && await page.getByRole('button',{name:'Menu'}).count()>0);
  // reload bypass
  await page.reload(); await page.waitForTimeout(600);
  await page.getByRole('button',{name:/Rao Sir/}).click(); await enter(page,'0000'); console.log('after reload first wrong:', await msg(page));
  await enter(page,'9999'); await page.waitForTimeout(500); console.log('after reload correct PIN works (lockout bypassed)?', await page.getByRole('banner').first().count());
  // keyboard entry
  // Session forgery
  await page.getByRole('button',{name:'Menu'}).click().catch(()=>{}); await page.getByRole('button',{name:/Log out/}).click().catch(()=>{});
  await page.evaluate(()=>sessionStorage.setItem('shikshaflow.session.v1','u-rao')); await page.reload(); await page.waitForTimeout(600);
  console.log('forged session -> overview?', await page.getByRole('dialog',{name:'School overview'}).count());
  // two tabs: login in tab A doesn't log in tab B (sessionStorage per tab)
  const p2 = await page.context().newPage(); await p2.goto(L.URL); await p2.waitForTimeout(500); console.log('new tab requires login?', await p2.getByText('Who is using the phone?').count());
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('audit login events', audit.filter(a=>/login|lockout|logout/.test(a.action)).map(a=>a.action+':'+a.summary).slice(0,12));
  console.log(logs); await browser.close();
})();
