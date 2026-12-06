// Needs a debug build with `(window as any).__s = store` added in App.tsx (not committed). Run as .cjs.
const L = require('./lib.cjs');
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Ramesh');
  const r = async (label, fn) => { const before = await L.ls(page); await page.evaluate(fn); await page.waitForTimeout(300); const after = await L.ls(page);
    const changed = Object.keys({...before,...after}).filter(k => before[k] !== after[k] && !k.includes('audit'));
    const toast = (await page.locator('[role=status]').allInnerTexts()).join('|').replace(/\n/g,' ');
    console.log(label.padEnd(34), 'changed:', changed.join(',') || 'nothing', '| toast:', toast); };
  console.log('Ramesh on', (await L.lsJ(page,'shikshaflow.workbook.v1')).classLabel);
  await r('resetDemo', () => window.__s.resetDemo());
  await r('loadDemoClasses', () => window.__s.loadDemoClasses());
  await r('deleteClass 6A', () => window.__s.deleteClass('6A'));
  await r('createClass 9Z', () => window.__s.createClass('9Z'));
  await r('switchClass 6A', () => window.__s.switchClass('6A'));
  await r('updateSettings groqKey', () => window.__s.updateSettings({ groqKey: 'x', muted: true }));
  console.log('settings groqKey/muted', JSON.stringify((await L.lsJ(page,'shikshaflow.settings.v1')) && [ (await L.lsJ(page,'shikshaflow.settings.v1')).groqKey, (await L.lsJ(page,'shikshaflow.settings.v1')).muted ]));
  await r('own class: markAllPresent 3B', () => window.__s.markAllPresent());
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('access_denied:', audit.filter(a=>a.action==='access_denied').map(a=>a.summary));
  console.log('errors:', logs); await browser.close();
})();
