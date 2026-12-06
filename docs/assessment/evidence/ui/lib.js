const { chromium } = require('playwright');
const URL = 'http://localhost:4174/';
const DIR = __dirname;
const PINS = { "Lakshmi": '1111', 'Ramesh': '2222', 'Rao': '9999' };
async function launch(opts = {}) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 390, height: 844 }, acceptDownloads: true, ...(opts.ctx||{}) });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  page.on('dialog', async (d) => { logs.push(`[dialog] ${d.type()}: ${d.message()}`); await d.accept(); });
  return { browser, ctx, page, logs };
}
async function login(page, who) {
  await page.goto(URL);
  await page.getByRole('button', { name: new RegExp(who) }).first().click();
  for (const d of PINS[who]) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(600);
}
async function ls(page) { return page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))); }
async function lsJ(page, k) { return page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), k); }
async function shot(page, name) { await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: false }); }
async function buttons(page) { return page.evaluate(() => [...document.querySelectorAll('button,a,[role=button],input,select,textarea')].filter(e => e.offsetParent !== null).map(e => `${e.tagName}${e.type?'['+e.type+']':''} "${(e.getAttribute('aria-label')||e.innerText||e.placeholder||e.value||'').trim().replace(/\s+/g,' ').slice(0,60)}"`)); }
module.exports = { launch, login, ls, lsJ, shot, buttons, URL, DIR };
