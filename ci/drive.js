const { chromium } = require('./node_modules/playwright-core');
const fs = require('fs');
const OUT = 'ci/out';
const log = [];
const L = (...a) => { const s = a.join(' '); console.log(s); log.push(s); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.connectOverCDP('http://localhost:9222');
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0];
  page.on('console', m => L('[console]', m.type(), m.text()));
  page.on('pageerror', e => L('[pageerror]', e.message));
  page.on('requestfailed', r => L('[requestfailed]', r.url().slice(0, 160), r.failure() && r.failure().errorText));
  page.on('response', r => { if (r.status() >= 400) L('[http]', r.status(), r.url().slice(0, 160)); });
  const shot = async n => { try { await page.screenshot({ path: `${OUT}/${n}.png` }); } catch (e) { L('shot err', n, e.message); } };
  const state = async label => {
    const s = await page.evaluate(() => ({
      where: document.querySelector('#where')?.textContent,
      stations: document.querySelectorAll('.st').length,
      list: document.querySelector('#list')?.innerText.slice(0, 600),
      toast: document.querySelector('#toast:not(.hidden)')?.textContent,
      size: innerWidth + 'x' + innerHeight
    }));
    L('[etat]', label, JSON.stringify(s));
  };
  L('url', page.url());
  await state('initial'); await shot('02_initial');
  // test API directe
  const api = await page.evaluate(async () => {
    try {
      const r = await fetch("https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?where=" + encodeURIComponent("within_distance(geom, geom'POINT(6.3554 46.9035)', 10km)") + "&limit=2");
      const t = await r.text(); return r.status + ' ' + t.slice(0, 2500);
    } catch (e) { return 'ERREUR ' + e.message; }
  });
  L('[api]', api);
  fs.writeFileSync(`${OUT}/api_sample.txt`, api);
  // GPS
  await page.click('#btnLocate').catch(e => L('click loc', e.message));
  await wait(800); await shot('03_modal_lieu');
  await page.click('#useGps').catch(e => L('click gps', e.message));
  await wait(12000); await state('apres GPS'); await shot('04_apres_gps');
  if (!(await page.$('.st'))) {
    L('pas de stations via GPS, essai Pontarlier');
    await page.click('#btnLocate').catch(() => {}); await wait(600);
    await page.click('[data-place^="46.9035"]').catch(e => L('click place', e.message));
    await wait(10000); await state('apres Pontarlier'); await shot('05_pontarlier');
  }
  await page.evaluate(() => document.querySelector('#view-list').scrollTo(0, 400)); await wait(400); await shot('06_liste_scroll');
  const st = await page.$('.st');
  if (st) { await st.click(); await wait(800); await shot('07_fiche'); await page.evaluate(() => document.querySelector('.sheet-body').scrollTo(0, 600)); await wait(300); await shot('08_fiche_bas'); await page.evaluate(() => window.handleBack()); }
  for (const f of ['open', 'air']) { await page.click(`[data-f="${f}"]`); await wait(400); await state('filtre ' + f); await page.click(`[data-f="${f}"]`); }
  await page.selectOption('#sort', 'score'); await wait(400); await shot('09_tri_compromis'); await page.selectOption('#sort', 'price');
  await page.click('[data-k="e10"]'); await wait(400); await shot('10_e10'); await page.click('[data-k="gazole"]');
  await page.click('.tab[data-v="map"]'); await wait(6000); await shot('11_carte');
  await page.click('.tab[data-v="border"]'); await wait(4000); await shot('12_frontiere');
  await page.fill('#chName', 'Vallorbe'); await page.fill('#chPrice', '1.83'); await page.fill('#chDist', '12'); await page.click('#chAdd'); await wait(500);
  await page.evaluate(() => document.querySelector('#view-border').scrollTo(0, 2000)); await wait(300); await shot('13_frontiere_bas');
  await page.click('.tab[data-v="list"]'); await wait(500);
  fs.writeFileSync(`${OUT}/drive_log.txt`, log.join('\n'));
  await browser.close().catch(() => {});
})().catch(e => { L('FATAL', e.stack); fs.writeFileSync(`${OUT}/drive_log.txt`, log.join('\n')); process.exit(1); });
