// Phase 3: two phones against the school server (vite preview + in-memory server, demo staff).
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4175/';
const PINS = { Lakshmi: '1111', Ramesh: '2222', Rao: '9999' };
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
async function phone(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error') logs.push(`[${name}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[${name} pageerror] ${e.message}`));
  return { ctx, page, logs };
}
async function login(page, who, pin = PINS[who]) {
  await page.goto(URL);
  await page.getByRole('button', { name: new RegExp(who) }).first().click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(1200);
}
const lsJ = (page, k) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), k);
const apiAs = (page, path) => page.evaluate(async (path) => {
  const s = JSON.parse(sessionStorage.getItem('shikshaflow.serverSession.v1') || 'null');
  const r = await fetch('/api/' + path, { headers: s ? { authorization: 'Bearer ' + s.token } : {} });
  return { status: r.status, body: await r.json() };
}, path);
(async () => {
  const browser = await chromium.launch();
  const H = await phone(browser, 'head');
  const T = await phone(browser, 'teacher');

  await H.page.goto(URL);
  console.log('login banner:', (await H.page.locator('text=/School server|This phone only/').first().innerText()));
  await login(H.page, 'Rao');
  await H.page.waitForTimeout(3500);
  const classes = await apiAs(H.page, 'classes');
  console.log('server classes after headteacher login:', classes.body.classes.map((c) => `${c.label}@${c.rev}`).join(', '));

  await login(T.page, 'Lakshmi');
  await T.page.waitForTimeout(1500);
  const tList = await apiAs(T.page, 'classes');
  console.log('teacher sees on server:', tList.body.classes.map((c) => c.label).join(', '), '| 3B direct GET as Ramesh-like check skipped');
  // The teacher takes attendance by typing a command.
  await T.page.getByRole('button', { name: /Close|Skip|Got it/ }).first().click({ timeout: 1500 }).catch(() => {});
  await T.page.locator('textarea').fill('Arjun absent');
  await T.page.waitForTimeout(1800);
  await T.page.getByRole('button', { name: 'Save changes' }).click();
  await T.page.waitForTimeout(3500);
  console.log('teacher badge:', await T.page.locator('header [role=status]').first().getAttribute('aria-label'));
  const srv = await apiAs(T.page, 'classes/6A');
  console.log('server 6A history today, Arjun:', srv.body.class.history[today]?.['Arjun Reddy'], '| rev', srv.body.class.rev, '| updatedBy', srv.body.class.updatedBy);

  // The headteacher's phone picks it up (reload = pull at login of the session).
  await H.page.reload(); await H.page.waitForTimeout(3000);
  const h = await lsJ(H.page, 'shikshaflow.attHistory.6A.v1');
  console.log('headteacher phone, 6A today Arjun:', h?.[today]?.['Arjun Reddy']);

  // Server log: device events stamped with the logged-in teacher; chain verifies.
  const audit = await apiAs(H.page, 'audit?limit=50');
  const commit = audit.body.events.find((e) => e.action === 'commit');
  console.log('server log commit:', commit && `${commit.actor} / source=${commit.source} / ${commit.summary}`);
  console.log('server log actions:', [...new Set(audit.body.events.map((e) => e.action))].join(','));
  console.log('chain:', JSON.stringify((await apiAs(H.page, 'audit/verify')).body));
  console.log('teacher calling audit/verify:', (await apiAs(T.page, 'audit/verify')).status, '| teacher GET classes/3B? (Lakshmi has 3B):', (await apiAs(T.page, 'classes/3B')).status);

  // Server-side lockout: 5 wrong PINs for Ramesh on the teacher phone, then the right PIN on the other phone.
  const R = await phone(browser, 'ramesh');
  await R.page.goto(URL);
  for (let i = 0; i < 5; i++) {
    await R.page.getByRole('button', { name: /Ramesh/ }).first().click().catch(() => {});
    for (const d of '0000') await R.page.getByRole('button', { name: d, exact: true }).click();
    await R.page.waitForTimeout(500);
    await R.page.goto(URL);
  }
  const R2 = await phone(browser, 'ramesh2');
  await login(R2.page, 'Ramesh');
  console.log('right PIN on another phone after 5 wrong:', (await R2.page.locator('[role=alert]').first().innerText().catch(() => '')).trim());

  // No key or VITE_ secret in the bundle.
  const js = await H.page.evaluate(async () => { const src = [...document.scripts].map((s) => s.src).filter(Boolean); let t = ''; for (const s of src) t += await (await fetch(s)).text(); return t; });
  console.log('bundle mentions VITE_GROQ_API_KEY:', js.includes('VITE_GROQ_API_KEY'), '| gsk_ literal:', /gsk_[A-Za-z0-9]{10,}/.test(js));
  await H.page.screenshot({ path: 'phase3-head.png' });
  await T.page.screenshot({ path: 'phase3-teacher.png' });
  console.log('errors:', [...H.logs, ...T.logs, ...R.logs, ...R2.logs].filter((l) => !/401|423|Failed to load resource/.test(l)));
  await browser.close();
})();
