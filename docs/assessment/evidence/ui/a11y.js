const L = require('./lib');
// Manual checks (no third-party lib): unnamed controls, inputs without labels, small targets, contrast of text vs nearest bg, overflow.
async function audit(page, label) {
  const r = await page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.closest('[aria-hidden=true]'); };
    const name = (e) => (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby'))?.innerText) || e.innerText || e.title || (e.labels && e.labels[0]?.innerText) || '').trim();
    const unnamed = [...document.querySelectorAll('button,a[href],[role=button]')].filter(vis).filter(e => !name(e)).map(e => e.outerHTML.slice(0, 90));
    const unlabeled = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(vis).filter(e => !(e.labels && e.labels.length) && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).map(e => `${e.tagName}[${e.type}] ph="${e.placeholder||''}"`);
    const small = [...document.querySelectorAll('button,a[href],input,select')].filter(vis).filter(e => { const r = e.getBoundingClientRect(); return (r.width < 24 || r.height < 24) && e.type!=='checkbox'; }).map(e => `${(name(e)||e.tagName).slice(0,25)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (e) => { while (e) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.9) return c; if (getComputedStyle(e).backgroundImage !== 'none') return null; e = e.parentElement; } return { r: 255, g: 255, b: 255 }; };
    const low = [];
    for (const e of document.querySelectorAll('body *')) {
      if (!vis(e) || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      const s = getComputedStyle(e); const fg = parse(s.color); const bg = bgOf(e); if (!fg || !bg) continue;
      const fgc = fg.a < 1 ? { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) } : fg;
      const L1 = lum(fgc), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(s.fontSize); const bold = Number(s.fontWeight) >= 700; const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      if (ratio < need) low.push(`${ratio.toFixed(2)} "${e.innerText.trim().slice(0, 30)}" ${s.color} on rgb(${bg.r},${bg.g},${bg.b}) ${size}px`);
    }
    const W = document.documentElement.clientWidth;
    return { unnamed, unlabeled, small: small.slice(0, 8), smallN: small.length, low: [...new Set(low)].slice(0, 8), lowN: low.length, sw: document.documentElement.scrollWidth, W, bodySW: document.body.scrollWidth };
  });
  console.log(`\n--- ${label}: scrollW ${r.sw}/${r.W}`);
  console.log(' unnamed controls', r.unnamed.length, r.unnamed.slice(0, 4));
  console.log(' unlabeled inputs', r.unlabeled);
  console.log(' small targets(<24px)', r.smallN, r.small);
  console.log(' low contrast', r.lowN, r.low);
}
(async () => {
  const { browser, page, logs } = await L.launch({ viewport: { width: 360, height: 740 } });
  await page.goto(L.URL); await page.waitForTimeout(600);
  await audit(page, 'login');
  await L.login(page, 'Lakshmi');
  await audit(page, 'home'); await L.shot(page, 'H0-360-home');
  await page.getByText('Demo and troubleshooting').click(); await audit(page, 'home+demo-open');
  await page.locator('textarea').fill('Ravi absent, 39 present, MDM 39'); await page.waitForTimeout(1800);
  await audit(page, 'review'); await L.shot(page, 'H1-360-review');
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await page.getByRole('button', { name: 'Take attendance' }).click(); await page.waitForTimeout(300);
  await audit(page, 'attendance'); await L.shot(page, 'H2-360-attendance');
  await page.getByRole('button', { name: 'Home' }).click();
  await page.getByRole('button', { name: /Full register/ }).click(); await page.waitForTimeout(400);
  await audit(page, 'excel'); await L.shot(page, 'H3-360-excel');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Control+m'); await page.waitForTimeout(300);
  await audit(page, 'manage'); await L.shot(page, 'H4-360-manage');
  await page.keyboard.press('Escape'); await page.reload(); await page.waitForTimeout(600);
  const seq = []; for (let i = 0; i < 10; i++) { await page.keyboard.press('Tab'); seq.push(await page.evaluate(() => { const e = document.activeElement; const s = getComputedStyle(e); return `${e.tagName}:${(e.getAttribute('aria-label') || e.innerText || '').trim().slice(0, 22)}|outline=${s.outlineStyle} ${s.outlineWidth}`; })); }
  console.log('\nTAB ORDER', seq);
  await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForTimeout(200);
  const foc = []; for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); foc.push(await page.evaluate(() => { const e = document.activeElement; return (e.closest('nav[aria-label=Menu]') ? 'IN:' : 'OUT:') + (e.innerText || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 18); })); }
  console.log('MENU focus sequence', foc);
  console.log(logs); await browser.close();
})();
