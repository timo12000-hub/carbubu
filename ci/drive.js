// Pilote la WebView via le protocole DevTools (CDP) brut
const WebSocket = require('./node_modules/ws');
const fs = require('fs');
const OUT = 'ci/out';
const log = [];
const L = (...a) => { const s = a.join(' '); console.log(s); log.push(s); fs.writeFileSync(`${OUT}/drive_log.txt`, log.join('\n')); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let targets = [];
  for (let i = 0; i < 10 && !targets.length; i++) {
    try { targets = (await (await fetch('http://localhost:9222/json/list')).json()).filter(t => t.type === 'page'); } catch (e) { L('list err', e.message); }
    if (!targets.length) await wait(3000);
  }
  L('targets', JSON.stringify(targets));
  if (!targets.length) return;
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  let id = 0; const pend = {};
  ws.on('message', m => {
    const d = JSON.parse(m);
    if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; }
    else if (d.method === 'Runtime.consoleAPICalled') L('[console]', d.params.type, d.params.args.map(a => a.value ?? a.description).join(' '));
    else if (d.method === 'Runtime.exceptionThrown') L('[exception]', JSON.stringify(d.params.exceptionDetails).slice(0, 500));
    else if (d.method === 'Network.loadingFailed') L('[netfail]', d.params.errorText, d.params.blockedReason || '', d.params.corsErrorStatus ? JSON.stringify(d.params.corsErrorStatus) : '');
    else if (d.method === 'Network.responseReceived' && d.params.response.status >= 400) L('[http]', d.params.response.status, d.params.response.url.slice(0, 150));
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pend[i]) { delete pend[i]; L('timeout', method); r({}); } }, 20000); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify(r); };
  const shot = async n => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result) fs.writeFileSync(`${OUT}/${n}.png`, Buffer.from(r.result.data, 'base64')); else L('shot err', JSON.stringify(r)); };
  const click = async sel => L('click', sel, await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return 'introuvable';e.click();return 'ok'})()`));
  const state = async label => L('[etat]', label, await ev(`JSON.stringify({where:document.querySelector('#where')?.textContent,stations:document.querySelectorAll('.st').length,list:document.querySelector('#list')?.innerText.slice(0,500),toast:document.querySelector('#toast:not(.hidden)')?.textContent,size:innerWidth+'x'+innerHeight,ready:document.readyState})`));
  await send('Runtime.enable'); await send('Network.enable'); await send('Page.enable');
  L('url', await ev('location.href'));
  await state('initial'); await shot('10_initial');
  const api = await ev(`fetch("https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?where="+encodeURIComponent("within_distance(geom, geom'POINT(6.3554 46.9035)', 10km)")+"&limit=2").then(r=>r.text().then(t=>r.status+' '+t.slice(0,3000))).catch(e=>'ERREUR '+e.message)`);
  fs.writeFileSync(`${OUT}/api_sample.txt`, String(api)); L('[api]', String(api).slice(0, 300));
  await click('#btnLocate'); await wait(800); await shot('11_modal_lieu');
  await click('#useGps'); await wait(15000); await state('apres GPS'); await shot('12_apres_gps');
  await wait(15000); await shot('12b_neuchatel'); await state('neuchatel');
  L('[ch]', await ev(`JSON.stringify({ch:[...document.querySelectorAll('.st')].filter(b=>b.textContent.includes('🇨🇭')).length, total:document.querySelectorAll('.st').length})`));
  await ev(`(()=>{const b=[...document.querySelectorAll('.st')].find(b=>b.textContent.includes('🇨🇭'));b&&b.click()})()`); await wait(800); await shot('12d_fiche_ch');
  await ev(`(()=>{const i=document.querySelector('[data-chp=gazole]');if(i){i.value='2.05';i.dispatchEvent(new Event('change'))}})()`); await wait(500);
  await ev(`document.querySelector('#sheet .sheet-body').scrollTo(0,400)`); await wait(300); await shot('12e_fiche_ch_saisie'); await ev('window.handleBack()');
  await ev(`(()=>{const s=document.querySelector('#sort');s.value='dist';s.dispatchEvent(new Event('change'))})()`); await wait(400); await shot('12f_tri_distance');
  await ev(`(()=>{const s=document.querySelector('#sort');s.value='price';s.dispatchEvent(new Event('change'))})()`);
  await click('.tab[data-v="map"]'); await wait(8000); await shot('12g_carte_ch'); await click('.tab[data-v="list"]');
  await click('.tab[data-v="border"]'); await wait(3000); await shot('12c_frontiere_ch'); await click('.tab[data-v="list"]');
  if (!(await ev(`document.querySelectorAll('.st').length`))) {
    await click('#btnLocate'); await wait(600); await click('[data-place^="46.9035"]'); await wait(12000);
    await state('apres Pontarlier'); await shot('13_pontarlier');
  }
  await ev(`document.querySelector('#view-list').scrollTo(0,500)`); await wait(400); await shot('14_liste_scroll');
  await click('.st'); await wait(1000); await shot('15_fiche');
  await ev(`document.querySelector('#sheet .sheet-body').scrollTo(0,700)`); await wait(300); await shot('16_fiche_bas'); await ev('window.handleBack()');
  for (const f of ['open', 'air']) { await click(`[data-f="${f}"]`); await wait(400); await state('filtre ' + f); await click(`[data-f="${f}"]`); }
  await ev(`(()=>{const s=document.querySelector('#sort');s.value='score';s.dispatchEvent(new Event('change'))})()`); await wait(400); await shot('17_tri_compromis');
  await ev(`(()=>{const s=document.querySelector('#sort');s.value='price';s.dispatchEvent(new Event('change'))})()`);
  await click('.tab[data-v="map"]'); await wait(8000); await shot('18_carte');
  await click('.tab[data-v="border"]'); await wait(5000); await shot('19_frontiere');
  await ev(`(()=>{const f=(i,v)=>{const e=document.querySelector(i);e.value=v;e.dispatchEvent(new Event('input'))};f('#chName','Vallorbe');f('#chPrice','1.83');f('#chDist','12');document.querySelector('#chAdd').click()})()`);
  await wait(500); await ev(`document.querySelector('#view-border').scrollTo(0,3000)`); await wait(300); await shot('20_frontiere_bas');
  await click('.tab[data-v="list"]');
  ws.close();
})().catch(e => { L('FATAL', e.stack); process.exit(1); });
