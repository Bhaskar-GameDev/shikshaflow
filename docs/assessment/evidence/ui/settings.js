const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
(async () => {
  const { browser, page, logs } = await L.launch();
  const reqs = []; page.on('request', r => { if (!r.url().startsWith('http://localhost')) reqs.push(r.method()+' '+r.url()); });
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Settings'}).click(); await page.waitForTimeout(300);
  const d = page.getByRole('dialog').last();
  console.log('SETTINGS (head):', (await d.innerText()).replace(/\n+/g,' | ').slice(0,1500));
  const inputs = await d.locator('input').evaluateAll(es=>es.map(e=>`${e.type}|${e.id}|${e.placeholder}|label=${e.labels?.[0]?.innerText?.slice(0,40)||e.getAttribute('aria-label')}`)); console.log('inputs', inputs);
  await L.shot(page,'G0-settings-head');
  const pw = d.locator('input[type=password]');
  for (let i=0;i<await pw.count();i++) await pw.nth(i).fill('sk-test-SECRET-'+i);
  await d.getByRole('button',{name:/Save settings/}).click(); await page.waitForTimeout(400);
  const s = await L.lsJ(page,'shikshaflow.settings.v1'); console.log('stored settings', JSON.stringify(s));
  const audit = await L.lsJ(page,'shikshaflow.audit.v1'); console.log('audit settings', JSON.stringify(audit.filter(a=>a.action==='settings').slice(0,2)).slice(0,400), 'contains secret?', JSON.stringify(audit).includes('SECRET'));
  // typed command now with keys -> network calls?
  await page.locator('textarea').fill('Arjun absent, MDM 30'); await page.waitForTimeout(4000);
  console.log('external requests after typed command with fake keys:', reqs);
  console.log('toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|').replace(/\n/g,' ').slice(0,300));
  const b = await page.innerText('body'); const i = b.indexOf('You said'); console.log('after cmd', b.slice(i, i+400).replace(/\n+/g,' | '));
  await L.shot(page,'G1-cmd-with-fake-keys');
  // logout, Ramesh can read keys?
  if (await page.getByRole('button',{name:'Cancel'}).count()) await page.getByRole('button',{name:'Cancel'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300);
  await page.getByRole('button',{name:/Ramesh/}).click(); await enter(page,'2222'); await page.waitForTimeout(500);
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Settings'}).click(); await page.waitForTimeout(300);
  console.log('Ramesh settings shows key text?', (await page.getByRole('dialog').last().innerText()).includes('SECRET'), (await page.getByRole('dialog').last().innerText()).replace(/\n+/g,' | ').slice(0,300));
  console.log('Ramesh can read via localStorage (devtools):', (await L.lsJ(page,'shikshaflow.settings.v1')).groqKey);
  console.log(logs); await browser.close();
})();
