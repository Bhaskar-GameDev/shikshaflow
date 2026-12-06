const L = require('./lib');
const enter = async (page, pin) => { for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(250); };
const loginAs = async (page, name, pin) => { await page.getByRole('button',{name:new RegExp(name)}).first().click(); await enter(page, pin); await page.waitForTimeout(500); };
const openStaff = async (page) => { if (await page.getByRole('dialog',{name:'Staff and PINs'}).count()) return; await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Staff and PINs'}).click(); await page.waitForTimeout(300); };
const logout = async (page) => { await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:/Log out/}).click(); await page.waitForTimeout(300); };
(async () => {
  const { browser, page, logs } = await L.launch();
  await L.login(page, 'Rao');
  await page.getByRole('dialog',{name:'School overview'}).getByRole('button',{name:'Close'}).first().click();
  await page.getByRole('button',{name:'Menu'}).click(); await page.getByRole('button',{name:'Staff and PINs'}).click(); await page.waitForTimeout(300);
  const d = page.getByRole('dialog',{name:'Staff and PINs'});
  console.log('staff list:', (await d.innerText()).replace(/\n+/g,' | ').slice(0,400));
  await L.shot(page,'A0-staff');
  // change Ramesh's PIN
  await d.getByRole('button',{name:'Edit Ramesh Sir'}).click(); await page.waitForTimeout(200);
  console.log('edit form', (await d.innerText()).replace(/\n+/g,' | ').slice(0,500));
  await d.getByPlaceholder('••••').fill('12a4'); await d.getByRole('button',{name:/Save/}).click(); await page.waitForTimeout(300);
  console.log('bad pin err:', await d.getByRole('alert').allInnerTexts(), 'value now', await d.getByPlaceholder('••••').inputValue());
  await d.getByPlaceholder('••••').fill('4321'); await d.getByRole('button',{name:/Save/}).click(); await page.waitForTimeout(500);
  // add a new teacher
  console.log('modal open after save?', await d.count(), 'toast', (await page.locator('[role=status]').allInnerTexts()).join('|'));
  await openStaff(page);
  await d.getByRole('button',{name:/Add/}).first().click(); await page.waitForTimeout(200);
  await d.getByPlaceholder(/Sunita/).fill('Sunita Ma\'am');
  await d.getByPlaceholder('••••').fill('5555'); await d.locator('button[type=submit]').click(); await page.waitForTimeout(300);
  console.log('no class err:', await d.getByRole('alert').allInnerTexts(), (await d.innerText()).replace(/\n+/g,' | ').slice(0,300));
  await d.getByRole('button',{name:'6A'}).click(); await d.locator('button[type=submit]').click(); await page.waitForTimeout(500); await openStaff(page);
  // duplicate name
  await d.getByRole('button',{name:'Add teacher'}).first().click(); await d.getByPlaceholder(/Sunita/).fill('sunita ma\'am'); await d.getByPlaceholder('••••').fill('5556'); await d.getByRole('button',{name:'3B'}).click(); await d.locator('button[type=submit]').click(); await page.waitForTimeout(300);
  console.log('dup err:', await d.getByRole('alert').allInnerTexts());
  await d.getByRole('button',{name:/Cancel/}).click().catch(()=>{}); await openStaff(page);
  // remove self
  await d.getByRole('button',{name:'Remove Rao Sir'}).click().catch(e=>console.log('no remove self btn')); await page.waitForTimeout(300);
  console.log('remove self:', await d.getByRole('alert').allInnerTexts(), (await page.locator('[role=alertdialog]').allInnerTexts()).join('|').slice(0,150));
  if (await page.locator('[role=alertdialog]').count()) await page.locator('[role=alertdialog]').getByRole('button',{name:/Cancel/}).click();
  // remove Lakshmi
  await d.getByRole('button',{name:"Remove Lakshmi Ma'am"}).click(); await page.waitForTimeout(300);
  const cd = page.locator('[role=alertdialog]'); console.log('remove confirm?', (await cd.allInnerTexts()).join('|').replace(/\n/g,' ').slice(0,200));
  if (await cd.count()) await cd.getByRole('button').last().click(); await page.waitForTimeout(300); await openStaff(page);
  const users = await L.lsJ(page,'shikshaflow.users.v1'); console.log('users now', users.map(u=>`${u.name}/${u.role}/${u.classes}`));
  await page.getByRole('dialog',{name:'Staff and PINs'}).getByRole('button',{name:'Close'}).first().click();
  await logout(page);
  console.log('login screen list:', (await page.getByRole('region',{name:'Choose your profile'}).innerText()).replace(/\n+/g,' | '));
  await L.shot(page,'A1-login-after-staff');
  await loginAs(page, 'Ramesh', '2222'); console.log('Ramesh old PIN msg', (await page.innerText('body')).match(/Wrong PIN[^\n]*/)?.[0]);
  await page.getByRole('button',{name:/Back/}).click();
  await loginAs(page, 'Ramesh', '4321'); console.log('Ramesh new PIN ok?', await page.getByRole('button',{name:'Menu'}).count());
  await logout(page);
  await loginAs(page, 'Sunita', '5555'); console.log('Sunita banner', (await page.getByRole('banner').first().innerText()).replace(/\n/g,' '));
  await page.reload(); await page.waitForTimeout(500); console.log('Sunita after reload', (await page.getByRole('banner').first().innerText()).replace(/\n/g,' '));
  console.log(logs); await browser.close();
})();
