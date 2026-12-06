// shared helpers for Playwright audit scripts
const { chromium } = require('playwright');
const URL = 'http://localhost:4176/';
async function newCtx(browser, opts = {}) { return browser.newContext({ viewport: { width: 420, height: 900 }, ...opts }); }
async function login(page, name, pin) {
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForTimeout(600);
}
async function lsDump(page) {
  return page.evaluate(() => Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k).length]));
}
async function ls(page, k) { return page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), k); }
module.exports = { chromium, URL, newCtx, login, lsDump, ls };
