/* Plein Frontière — comparateur de carburant France / Suisse */
window.onerror=function(m,src,l){console.error('JSERR '+m+' @'+src+':'+l)};
(function () {
  'use strict';

  const API = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records';
  const RATE_APIS = ['https://api.frankfurter.dev/v1/latest?base=CHF&symbols=EUR', 'https://api.frankfurter.app/latest?from=CHF&to=EUR'];
  const RATE_FALLBACK = 1.07;
  const GEO_API = 'https://api-adresse.data.gouv.fr';
  const FUELS = [
    { k: 'gazole', n: 'Gazole' }, { k: 'e10', n: 'SP95-E10' }, { k: 'sp95', n: 'SP95' },
    { k: 'sp98', n: 'SP98' }, { k: 'e85', n: 'E85' }, { k: 'gplc', n: 'GPLc' }
  ];
  const FUEL_ALIASES = { gazole: ['gazole'], e10: ['e10'], sp95: ['sp95'], sp98: ['sp98'], e85: ['e85'], gplc: ['gplc', 'gpl'] };
  const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
  const SERVICE_ICONS = [
    [/gonflage/i, '🛞'], [/lavage/i, '🚿'], [/boutique/i, '🛒'], [/toilettes/i, '🚻'],
    [/restauration|bar/i, '☕'], [/automate|24\/24/i, '💳'], [/dab|billets/i, '🏧'],
    [/additif|adblue/i, '🧪'], [/gaz|gpl|butane|propane/i, '🔥'], [/électrique|recharge/i, '🔌'],
    [/wifi/i, '📶'], [/douche/i, '🚿'], [/piste poids lourds|poids lourds/i, '🚛'],
    [/relais colis/i, '📦'], [/location/i, '🚐'], [/aire de camping/i, '🏕'], [/vidange|entretien|réparation/i, '🔧']
  ];

  // ---------- état ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('pf_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('pf_' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  const S = {
    fuel: store.get('fuel', 'gazole'),
    radius: store.get('radius', 15),
    sort: store.get('sort', 'price'),
    filters: new Set(store.get('filters', [])),
    pos: store.get('pos', null),          // {lat, lon, label}
    stations: [],
    favs: new Set(store.get('favs', [])),
    notes: store.get('notes', {}),        // id -> {label, note}
    ch: store.get('ch', []),              // stations suisses
    rate: store.get('rate', null),        // {v, date}
    loading: false
  };

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 3) => n == null || isNaN(n) ? '–' : n.toFixed(d).replace('.', ',');
  const toast = (msg, ms = 2600) => { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms); };

  // ---------- requêtes : natif (sans CORS) si dispo ----------
  const nativeWait = {};
  let nativeId = 0;
  window.__onNativeFetch = function (id, status, text) { const cb = nativeWait[id]; delete nativeWait[id]; if (cb) cb(status, text); };
  function getJson(url) {
    if (window.Android && window.Android.fetchText) {
      return new Promise((resolve, reject) => {
        const id = 'f' + (++nativeId);
        const to = setTimeout(() => { delete nativeWait[id]; reject(new Error('délai dépassé')); }, 25000);
        nativeWait[id] = (status, text) => {
          clearTimeout(to);
          if (status < 200 || status >= 300) return reject(new Error(status ? 'HTTP ' + status : (text || 'réseau indisponible')));
          try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('réponse illisible')); }
        };
        window.Android.fetchText(id, url);
      });
    }
    return fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  // ---------- géo ----------
  function haversine(a, b, c, d) {
    const R = 6371, r = Math.PI / 180, dLat = (c - a) * r, dLon = (d - b) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  let locCb = null;
  window.__onNativeLocation = function (lat, lon, err) {
    const cb = locCb; locCb = null;
    if (cb) cb(err ? null : { lat: +lat, lon: +lon }, err);
  };
  function getGps() {
    return new Promise((resolve, reject) => {
      const done = (p, e) => p ? resolve(p) : reject(new Error(e || 'Position indisponible'));
      if (window.Android && window.Android.requestLocation) {
        locCb = done;
        try { window.Android.requestLocation(); } catch (e) { locCb = null; reject(e); }
        setTimeout(() => { if (locCb === done) { locCb = null; reject(new Error('Délai GPS dépassé')); } }, 20000);
        return;
      }
      if (!navigator.geolocation) return reject(new Error('GPS non disponible'));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
        e => reject(new Error(e.message || 'GPS refusé')),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 120000 });
    });
  }
  async function reverseLabel(lat, lon) {
    try {
      const j = await getJson(`${GEO_API}/reverse/?lon=${lon}&lat=${lat}`);
      const p = j.features && j.features[0] && j.features[0].properties;
      return p ? (p.city || p.label) : null;
    } catch (e) { return null; }
  }
  async function locateGps() {
    $('#where').textContent = 'Localisation…';
    try {
      const p = await getGps();
      setPos(p.lat, p.lon, 'Ma position');
      closeSheet('#locModal');
      const label = await reverseLabel(p.lat, p.lon);
      if (label && S.pos) { S.pos.label = '📍 ' + label; store.set('pos', S.pos); updateWhere(); }
    } catch (e) {
      updateWhere();
      toast('Impossible d\'obtenir ta position : ' + e.message);
      openLocModal();
    }
  }
  function setPos(lat, lon, label) {
    S.pos = { lat, lon, label };
    store.set('pos', S.pos);
    updateWhere();
    load();
  }
  function updateWhere() {
    $('#where').textContent = S.pos ? `${S.pos.label} · ${S.radius} km` : 'Choisis un lieu';
  }

  // ---------- données ----------
  function num(v) {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
  }
  function arr(v) {
    if (v == null) return [];
    if (Array.isArray(v)) return v.flatMap(arr);
    if (typeof v === 'object') return arr(v.service || Object.values(v));
    return String(v).split(/\s*\/\/\s*|;\s*/).filter(Boolean);
  }
  function parseHours(raw) {
    if (!raw) return null;
    let h = raw;
    if (typeof h === 'string') { try { h = JSON.parse(h); } catch (e) { return null; } }
    let jours = h.jour || (h.horaires && h.horaires.jour);
    if (!jours) return null;
    if (!Array.isArray(jours)) jours = [jours];
    const out = {};
    jours.forEach(j => {
      const id = parseInt(j['@id'] || j.id, 10);            // 1 = lundi … 7 = dimanche
      if (!id) return;
      const dow = id % 7;
      const closed = j['@ferme'] === '1' || j['@ferme'] === 1 || j.ferme === '1';
      let slots = j.horaire ? (Array.isArray(j.horaire) ? j.horaire : [j.horaire]) : [];
      slots = slots.map(s => [s['@ouverture'] || s.ouverture, s['@fermeture'] || s.fermeture])
        .filter(s => s[0] && s[1]).map(s => s.map(t => String(t).replace('.', ':').slice(0, 5)));
      out[dow] = { closed: closed && !slots.length, slots };
    });
    return Object.keys(out).length ? out : null;
  }
  const toMin = t => { const [a, b] = t.split(':').map(Number); return a * 60 + (b || 0); };
  function openState(st, now = new Date()) {
    if (!st.hours) return st.h24 ? { open: true, txt: 'Automate 24/24' } : { open: null, txt: 'Horaires inconnus' };
    const d = st.hours[now.getDay()];
    const m = now.getHours() * 60 + now.getMinutes();
    if (d && !d.closed) {
      for (const [o, f] of d.slots) {
        const a = toMin(o), b = toMin(f);
        if ((b > a && m >= a && m < b) || (b <= a && (m >= a || m < b))) {
          if (a === b || (a === 0 && b >= 23 * 60 + 59)) return { open: true, txt: 'Ouvert 24 h/24' };
          return { open: true, txt: 'Ouvert jusqu\'à ' + f.replace(':', 'h') };
        }
      }
    }
    if (st.h24) return { open: true, txt: 'Fermé · automate CB 24/24' };
    if (d && !d.closed) {
      const next = d.slots.map(s => s[0]).find(o => toMin(o) > m);
      if (next) return { open: false, txt: 'Ouvre à ' + next.replace(':', 'h') };
    }
    return { open: false, txt: 'Fermé' };
  }
  function normalize(r) {
    let lat = null, lon = null;
    if (r.geom && typeof r.geom === 'object') { lat = num(r.geom.lat); lon = num(r.geom.lon); }
    if (lat == null) { lat = num(r.latitude); lon = num(r.longitude); if (lat != null && Math.abs(lat) > 90) { lat /= 100000; lon /= 100000; } }
    const unavail = arr(r.carburants_indisponibles).map(s => s.toLowerCase());
    const prices = {};
    FUELS.forEach(f => {
      let p = null, maj = null;
      for (const a of FUEL_ALIASES[f.k]) {
        if (p == null) p = num(r[a + '_prix']);
        if (!maj) maj = r[a + '_maj'] || null;
      }
      if (p != null && p > 10) p = p / 1000;
      const out = unavail.some(u => u.replace(/[^a-z0-9]/g, '').includes(f.k === 'e10' ? 'e10' : f.k)) ||
        !!(r[f.k + '_rupture_type'] || r[f.k + '_rupture_debut']);
      if (p != null || out) prices[f.k] = { p: out && p == null ? null : p, maj, out };
    });
    const services = arr(r.services_service || r.services);
    return {
      id: String(r.id || r.identifiant || `${lat},${lon}`),
      lat, lon,
      adresse: (r.adresse || '').trim(),
      ville: (r.ville || '').trim(),
      cp: r.cp || '',
      prices, services,
      h24: /oui|true|1/i.test(String(r.horaires_automate_24_24 || '')),
      hours: parseHours(r.horaires)
    };
  }
  function titleCase(s) {
    return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  }
  function stName(st) {
    const n = S.notes[st.id];
    if (n && n.label) return n.label;
    return titleCase(st.ville || st.adresse || 'Station');
  }

  async function load() {
    if (!S.pos) { render(); return; }
    S.loading = true; render();
    const where = `within_distance(geom, geom'POINT(${S.pos.lon} ${S.pos.lat})', ${S.radius}km)`;
    const all = [];
    try {
      for (let offset = 0; offset < 400; offset += 100) {
        const url = `${API}?where=${encodeURIComponent(where)}&limit=100&offset=${offset}`;
        const j = await getJson(url);
        const recs = j.results || [];
        all.push(...recs);
        if (recs.length < 100 || all.length >= (j.total_count || 0)) break;
      }
      S.stations = all.map(normalize).filter(s => s.lat != null).map(s => {
        s.dist = haversine(S.pos.lat, S.pos.lon, s.lat, s.lon);
        return s;
      });
      store.set('cache', { at: Date.now(), pos: S.pos, radius: S.radius, raw: all });
    } catch (e) {
      const c = store.get('cache', null);
      if (c && c.raw) {
        S.stations = c.raw.map(normalize).filter(s => s.lat != null).map(s => { s.dist = haversine(S.pos.lat, S.pos.lon, s.lat, s.lon); return s; });
        toast('Hors ligne : affichage des derniers prix enregistrés');
      } else {
        toast('Erreur de chargement des prix (' + e.message + ')');
      }
    }
    S.loading = false;
    render();
    refreshMap(true);
    autofillCalc();
  }

  // ---------- filtres / tri ----------
  function hasSvc(st, re) { return st.services.some(s => re.test(s)); }
  function visible() {
    const f = S.filters;
    return S.stations.filter(st => {
      if (f.has('open') && openState(st).open !== true) return false;
      if (f.has('h24') && !st.h24) return false;
      if (f.has('air') && !hasSvc(st, /gonflage/i)) return false;
      if (f.has('wash') && !hasSvc(st, /lavage/i)) return false;
      if (f.has('shop') && !hasSvc(st, /boutique/i)) return false;
      if (f.has('wc') && !hasSvc(st, /toilettes/i)) return false;
      if (f.has('fav') && !S.favs.has(st.id)) return false;
      return true;
    });
  }
  function calcParams() {
    return { liters: num($('#cLiters').value) || 45, conso: num($('#cConso').value) || 6.5 };
  }
  function sorted(list) {
    const k = S.fuel, { liters, conso } = calcParams();
    const price = st => { const p = st.prices[k]; return p && p.p != null && !p.out ? p.p : null; };
    const withP = list.filter(st => price(st) != null), without = list.filter(st => price(st) == null);
    if (S.sort === 'dist') withP.sort((a, b) => a.dist - b.dist);
    else if (S.sort === 'score') {
      const cost = st => price(st) * liters + st.dist * 2 * 1.3 * conso / 100 * price(st);
      withP.forEach(st => { st.cost = cost(st); });
      withP.sort((a, b) => a.cost - b.cost);
    } else withP.sort((a, b) => price(a) - price(b) || a.dist - b.dist);
    without.sort((a, b) => a.dist - b.dist);
    return withP.concat(without);
  }
  function tier(p, ps) {
    if (p == null || !ps.length) return 'none';
    const lo = ps[0], hi = ps[ps.length - 1];
    if (hi - lo < 0.005) return 'good';
    const t = (p - lo) / (hi - lo);
    return t < 0.34 ? 'good' : t < 0.67 ? 'mid' : 'bad';
  }
  function ageTxt(maj) {
    if (!maj) return '';
    const d = new Date(String(maj).replace(' ', 'T'));
    if (isNaN(d)) return '';
    const h = (Date.now() - d) / 3600000;
    if (h < 1) return 'il y a ' + Math.max(1, Math.round(h * 60)) + ' min';
    if (h < 48) return 'il y a ' + Math.round(h) + ' h';
    return 'il y a ' + Math.round(h / 24) + ' j';
  }

  // ---------- rendu liste ----------
  function render() {
    updateWhere();
    $$('.fuel').forEach(b => b.classList.toggle('active', b.dataset.k === S.fuel));
    $$('#filters .chip').forEach(b => b.classList.toggle('on', S.filters.has(b.dataset.f)));
    const list = $('#list'), sum = $('#summary');
    if (!S.pos) {
      sum.classList.add('hidden');
      list.innerHTML = `<div class="empty">Indique où tu es pour voir les stations autour.<br><button class="primary" id="emptyLoc">📍 Choisir un lieu</button></div>`;
      $('#emptyLoc').onclick = openLocModal;
      return;
    }
    if (S.loading) { sum.classList.add('hidden'); list.innerHTML = '<div class="spinner"></div><div class="empty" style="padding-top:0">Chargement des prix…</div>'; return; }
    const v = sorted(visible());
    const k = S.fuel;
    const ps = v.map(st => st.prices[k]).filter(p => p && p.p != null && !p.out).map(p => p.p).sort((a, b) => a - b);
    if (!v.length) {
      sum.classList.add('hidden');
      list.innerHTML = `<div class="empty">Aucune station ne correspond.<br>Agrandis le rayon ou retire des filtres.</div>`;
      return;
    }
    if (ps.length) {
      const avg = ps.reduce((a, b) => a + b, 0) / ps.length;
      const { liters } = calcParams();
      sum.innerHTML = `<div>Moins cher<b>${fmt(ps[0])} €</b></div><div>Moyenne<b>${fmt(avg)} €</b></div><div>Écart sur ${liters} L<b>${fmt((ps[ps.length - 1] - ps[0]) * liters, 2)} €</b></div>`;
      sum.classList.remove('hidden');
    } else sum.classList.add('hidden');

    list.innerHTML = v.map(st => {
      const p = st.prices[k];
      const o = openState(st);
      const t = p && p.out ? 'none' : tier(p && p.p, ps);
      const priceHtml = !p ? `<div class="price p-none">–<small>non vendu</small></div>`
        : p.out ? `<div class="price p-none">Rupture<small>${esc(FUELS.find(f => f.k === k).n)}</small></div>`
        : `<div class="price p-${t}">${fmt(p.p)}<small>${esc(ageTxt(p.maj))}</small></div>`;
      const tags = [];
      if (o.open !== null) tags.push(`<span class="tag ${o.open ? 'open' : 'closed'}">${esc(o.txt)}</span>`);
      if (st.h24) tags.push('<span class="tag">💳 24/24</span>');
      if (hasSvc(st, /gonflage/i)) tags.push('<span class="tag">🛞 Gonfleur</span>');
      if (hasSvc(st, /lavage/i)) tags.push('<span class="tag">🚿</span>');
      if (hasSvc(st, /boutique/i)) tags.push('<span class="tag">🛒</span>');
      if (S.notes[st.id] && S.notes[st.id].note) tags.push('<span class="tag">📝</span>');
      return `<button class="st" data-id="${esc(st.id)}">${priceHtml}
        <div class="st-main"><div class="st-name">${esc(stName(st))}</div>
        <div class="st-meta">${esc(titleCase(st.adresse))} · ${fmt(st.dist, 1)} km${S.sort === 'score' && st.cost ? ` · plein ≈ ${fmt(st.cost, 2)} €` : ''}</div>
        <div class="st-tags">${tags.join('')}</div></div>
        ${S.favs.has(st.id) ? '<span class="st-star">★</span>' : ''}</button>`;
    }).join('');
    $$('.st', list).forEach(b => b.onclick = () => openStation(b.dataset.id));
  }

  // ---------- fiche station ----------
  function openStation(id) {
    const st = S.stations.find(s => s.id === id);
    if (!st) return;
    const o = openState(st);
    const today = new Date().getDay();
    const prices = FUELS.filter(f => st.prices[f.k]).map(f => {
      const p = st.prices[f.k];
      return `<div class="pbox ${p.out ? 'out' : ''} ${f.k === S.fuel ? 'sel' : ''}"><div class="n">${f.n}</div>
        <div class="v">${p.out ? 'Rupture' : fmt(p.p) + ' €'}</div><div class="a">${esc(ageTxt(p.maj))}</div></div>`;
    }).join('') || '<p class="muted">Aucun prix publié.</p>';
    let hours = '<p class="muted">Horaires non communiqués par la station.</p>';
    if (st.hours) {
      hours = '<table class="hours">' + [1, 2, 3, 4, 5, 6, 0].map(d => {
        const h = st.hours[d];
        const txt = !h ? '–' : h.closed ? 'Fermé' : h.slots.map(s => s[0] === s[1] || (s[0] === '00:00' && s[1] >= '23:59') ? '24 h/24' : s.join(' – ').replace(/:/g, 'h')).join(', ') || '–';
        return `<tr class="${d === today ? 'today' : ''}"><td>${DAYS[d]}</td><td>${esc(txt)}</td></tr>`;
      }).join('') + '</table>';
    }
    const svc = st.services.length ? '<div class="svc">' + st.services.map(s => {
      const ic = (SERVICE_ICONS.find(([re]) => re.test(s)) || [0, '•'])[1];
      return `<span>${ic} ${esc(s)}</span>`;
    }).join('') + '</div>' : '<p class="muted">Aucun service déclaré.</p>';
    const n = S.notes[st.id] || {};
    $('#sheetContent').innerHTML = `
      <h2>${esc(stName(st))}</h2>
      <div class="muted">${esc(titleCase(st.adresse))}, ${esc(st.cp)} ${esc(titleCase(st.ville))} · ${fmt(st.dist, 1)} km</div>
      <div style="margin-top:6px" class="tag ${o.open ? 'open' : o.open === false ? 'closed' : ''}">${esc(o.txt)}</div>
      <h3>Prix</h3><div class="prices">${prices}</div>
      <h3>Horaires</h3>${hours}
      ${st.h24 ? '<p class="note">💳 Automate carte bancaire disponible 24 h/24.</p>' : ''}
      <h3>Services</h3>${svc}
      <h3>Mes infos</h3>
      <label class="field">Nom perso (ex. « Intermarché Doubs »)<input id="nLabel" value="${esc(n.label || '')}"></label>
      <label class="field" style="margin-top:8px">Note (ex. gonfleur gratuit, HS…)<input id="nNote" value="${esc(n.note || '')}"></label>
      <div class="actions">
        <button class="primary" id="go">🧭 Y aller</button>
        <button class="ghost" id="fav">${S.favs.has(st.id) ? '★ Retirer' : '☆ Favori'}</button>
      </div>
      <p class="note">Prix officiels publiés par les stations (prix-carburants.gouv.fr), mis à jour toutes les 10 min. Le nom de l'enseigne n'est pas fourni : tu peux lui donner un nom perso.</p>`;
    const save = () => {
      const label = $('#nLabel').value.trim(), note = $('#nNote').value.trim();
      if (label || note) S.notes[st.id] = { label, note }; else delete S.notes[st.id];
      store.set('notes', S.notes);
    };
    $('#nLabel').onchange = () => { save(); render(); };
    $('#nNote').onchange = () => { save(); render(); };
    $('#go').onclick = () => openUrl(`https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lon}`);
    $('#fav').onclick = () => {
      S.favs.has(st.id) ? S.favs.delete(st.id) : S.favs.add(st.id);
      store.set('favs', [...S.favs]);
      $('#fav').textContent = S.favs.has(st.id) ? '★ Retirer' : '☆ Favori';
      render();
    };
    openSheet('#sheet');
  }
  function openUrl(u) {
    if (window.Android && window.Android.openUrl) window.Android.openUrl(u); else window.open(u, '_blank');
  }
  function openSheet(sel) { $(sel).classList.remove('hidden'); }
  function closeSheet(sel) {
    const el = $(sel);
    if (sel === '#sheet' && !el.classList.contains('hidden')) { const a = document.activeElement; if (a && a.blur) a.blur(); }
    el.classList.add('hidden');
  }

  // ---------- carte ----------
  let map = null, layer = null, meMarker = null;
  function initMap() {
    if (map || typeof L === 'undefined') return;
    map = L.map('map', { zoomControl: false, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© contributeurs OpenStreetMap'
    }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    layer = L.layerGroup().addTo(map);
    const c = S.pos || { lat: 46.9035, lon: 6.3554 };
    map.setView([c.lat, c.lon], 12);
  }
  function refreshMap(fit) {
    if (!map) return;
    layer.clearLayers();
    if (meMarker) { meMarker.remove(); meMarker = null; }
    if (!S.pos) return;
    meMarker = L.marker([S.pos.lat, S.pos.lon], { icon: L.divIcon({ html: '<div class="me-dot"></div>', iconSize: [16, 16] }) }).addTo(map);
    const v = visible(), k = S.fuel;
    const ps = v.map(st => st.prices[k]).filter(p => p && p.p != null && !p.out).map(p => p.p).sort((a, b) => a - b);
    v.forEach(st => {
      const p = st.prices[k];
      const ok = p && p.p != null && !p.out;
      const t = ok ? tier(p.p, ps) : 'none';
      const label = ok ? fmt(p.p) : (p && p.out ? '✕' : '–');
      const icon = L.divIcon({ html: `<div class="pin ${t}">${label}</div>`, iconSize: null, className: '' });
      L.marker([st.lat, st.lon], { icon, zIndexOffset: ok ? Math.round((3 - p.p) * 1000) : -1000 })
        .on('click', () => openStation(st.id)).addTo(layer);
    });
    if (fit) {
      const pts = v.map(s => [s.lat, s.lon]).concat([[S.pos.lat, S.pos.lon]]);
      if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 }); else map.setView([S.pos.lat, S.pos.lon], 12);
    }
  }

  // ---------- frontière ----------
  function rate() {
    const m = num($('#rateManual').value);
    if (m) return m;
    return S.rate ? S.rate.v : RATE_FALLBACK;
  }
  async function loadRate(force) {
    if (!force && S.rate && Date.now() - (S.rate.at || 0) < 6 * 3600000) { showRate(); return; }
    $('#rateTxt').textContent = '…';
    let ok = false;
    for (const u of RATE_APIS) {
      try {
        const j = await getJson(u);
        const v = j.rates && j.rates.EUR;
        if (!v) throw new Error('réponse vide');
        S.rate = { v, date: j.date, at: Date.now() };
        store.set('rate', S.rate); ok = true; break;
      } catch (e) { console.warn('taux', u, e.message); }
    }
    if (!ok && !S.rate) toast('Taux du jour indisponible : estimation utilisée');
    showRate();
  }
  function showRate() {
    const r = S.rate;
    $('#rateTxt').textContent = r ? `1 CHF = ${fmt(r.v, 4)} €` : `1 CHF ≈ ${fmt(RATE_FALLBACK, 2)} €`;
    $('#rateDate').textContent = r ? ` BCE, ${String(r.date).split('-').reverse().join('/')} · 1 € = ${fmt(1 / r.v, 4)} CHF` : ' estimation (hors ligne)';
    calc();
  }
  function bestFr() {
    const ps = S.stations.map(st => st.prices[S.fuel]).filter(p => p && p.p != null && !p.out).map(p => p.p);
    return ps.length ? Math.min(...ps) : null;
  }
  function autofillCalc() {
    const b = bestFr();
    if (b != null && !$('#cFr').dataset.touched) $('#cFr').value = b.toFixed(3);
    const ch = S.ch.filter(c => c.fuel === S.fuel).sort((a, b) => a.price - b.price)[0];
    if (ch && !$('#cCh').dataset.touched) {
      $('#cCh').value = ch.price.toFixed(3);
      if (!$('#cDetour').dataset.touched && ch.dist) $('#cDetour').value = Math.round(ch.dist * 2);
    }
    calc();
  }
  function calc() {
    const pFr = num($('#cFr').value), pCh = num($('#cCh').value), r = rate();
    const L_ = num($('#cLiters').value) || 0, conso = num($('#cConso').value) || 0, det = num($('#cDetour').value) || 0;
    const side = $('#cSide').value;
    const out = $('#verdict');
    out.className = 'verdict';
    if (pFr == null || pCh == null || !r) {
      out.innerHTML = 'Renseigne un prix français, un prix suisse et le taux pour avoir le verdict.';
      return;
    }
    const pChEur = pCh * r;
    const detourCost = det * conso / 100 * (side === 'ch' ? pFr : pChEur);
    const costFr = L_ * pFr + (side === 'fr' ? detourCost : 0);
    const costCh = L_ * pChEur + (side === 'ch' ? detourCost : 0);
    const diff = costFr - costCh;
    const winCh = diff > 0;
    out.classList.add(winCh ? 'ch' : 'fr');
    out.innerHTML = `<b>${winCh ? '🇨🇭 Plein en Suisse' : '🇫🇷 Plein en France'}</b> — tu économises <b>${fmt(Math.abs(diff), 2)} €</b><br>
      <span class="muted">Suisse : ${fmt(pChEur)} €/L (${fmt(pCh)} CHF) · France : ${fmt(pFr)} €/L<br>
      Plein ${L_} L : France ${fmt(costFr, 2)} € · Suisse ${fmt(costCh, 2)} €${det ? ` (détour inclus ≈ ${fmt(detourCost, 2)} €)` : ''}</span>`;
  }
  function renderCh() {
    const box = $('#chList');
    if (!S.ch.length) { box.innerHTML = '<p class="muted" style="margin:4px 0 0">Aucune station suisse enregistrée.</p>'; return; }
    const r = rate();
    box.innerHTML = S.ch.slice().sort((a, b) => a.fuel.localeCompare(b.fuel) || a.price - b.price).map(c => {
      const i = S.ch.indexOf(c);
      const f = FUELS.find(x => x.k === c.fuel);
      const when = new Date(c.at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
      return `<div class="ch-item"><div class="grow"><b>${esc(c.name)}</b><br><span class="muted">${f ? f.n : c.fuel} · ${fmt(c.price)} CHF${r ? ` ≈ ${fmt(c.price * r)} €` : ''}${c.dist ? ` · ${c.dist} km` : ''} · noté le ${when}</span></div>
        <button data-use="${i}" title="Comparer">⚖️</button><button data-del="${i}" title="Supprimer">🗑</button></div>`;
    }).join('');
    $$('[data-del]', box).forEach(b => b.onclick = () => { S.ch.splice(+b.dataset.del, 1); store.set('ch', S.ch); renderCh(); });
    $$('[data-use]', box).forEach(b => b.onclick = () => {
      const c = S.ch[+b.dataset.use];
      $('#cCh').value = c.price.toFixed(3); $('#cCh').dataset.touched = '1';
      if (c.dist) { $('#cDetour').value = Math.round(c.dist * 2); $('#cDetour').dataset.touched = '1'; }
      $('#cSide').value = 'ch';
      if (c.fuel !== S.fuel) setFuel(c.fuel);
      calc(); $('#verdict').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  function addCh() {
    const name = $('#chName').value.trim(), price = num($('#chPrice').value), dist = num($('#chDist').value), fuel = $('#chFuel').value;
    if (!name || price == null) { toast('Indique au moins un nom et un prix'); return; }
    if (price < 0.5 || price > 4) { toast('Prix inhabituel : vérifie (en CHF par litre)'); return; }
    const ex = S.ch.findIndex(c => c.name.toLowerCase() === name.toLowerCase() && c.fuel === fuel);
    const item = { name, price, dist: dist || null, fuel, at: Date.now() };
    if (ex >= 0) S.ch[ex] = item; else S.ch.push(item);
    store.set('ch', S.ch);
    $('#chPrice').value = '';
    renderCh(); autofillCalc();
    toast('Station enregistrée');
  }

  // ---------- lieu ----------
  function openLocModal() { openSheet('#locModal'); setTimeout(() => $('#placeQ').focus(), 150); }
  let qT = null;
  async function searchPlace(q) {
    const box = $('#placeRes');
    if (q.length < 2) { box.innerHTML = ''; return; }
    try {
      const j = await getJson(`${GEO_API}/search/?q=${encodeURIComponent(q)}&type=municipality&limit=6`);
      box.innerHTML = (j.features || []).map(f => {
        const p = f.properties, [lon, lat] = f.geometry.coordinates;
        return `<button data-p="${lat},${lon},${esc(p.city || p.label)}"><b>${esc(p.city || p.label)}</b> <span class="muted">${esc(p.postcode || '')} · ${esc(p.context || '')}</span></button>`;
      }).join('') || '<p class="muted">Aucun résultat</p>';
      $$('[data-p]', box).forEach(b => b.onclick = () => pickPlace(b.dataset.p));
    } catch (e) { box.innerHTML = '<p class="muted">Recherche indisponible hors ligne</p>'; }
  }
  function pickPlace(s) {
    const [lat, lon, ...rest] = s.split(',');
    closeSheet('#locModal');
    $('#placeQ').value = ''; $('#placeRes').innerHTML = '';
    setPos(+lat, +lon, rest.join(','));
  }

  // ---------- navigation ----------
  function setView(v) {
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.v === v));
    $$('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
    $('.controls').classList.toggle('hidden', v === 'border');
    if (v === 'map') { initMap(); setTimeout(() => { map.invalidateSize(); refreshMap(true); }, 50); }
    if (v === 'border') { loadRate(false); renderCh(); autofillCalc(); }
    S.view = v;
  }
  function setFuel(k) {
    S.fuel = k; store.set('fuel', k);
    $('#cFr').dataset.touched = ''; $('#cCh').dataset.touched = '';
    render(); refreshMap(false); autofillCalc();
  }
  window.handleBack = function () {
    if (!$('#sheet').classList.contains('hidden')) { closeSheet('#sheet'); return true; }
    if (!$('#locModal').classList.contains('hidden')) { closeSheet('#locModal'); return true; }
    if (S.view && S.view !== 'list') { setView('list'); return true; }
    return false;
  };

  // ---------- init ----------
  function init() {
    $('#fuelRow').innerHTML = FUELS.map(f => `<button class="fuel" data-k="${f.k}">${f.n}</button>`).join('');
    $('#chFuel').innerHTML = FUELS.map(f => `<option value="${f.k}">${f.n}</option>`).join('');
    $$('.fuel').forEach(b => b.onclick = () => setFuel(b.dataset.k));
    $('#radius').value = S.radius; $('#radiusVal').textContent = S.radius + ' km';
    $('#radius').oninput = e => { $('#radiusVal').textContent = e.target.value + ' km'; };
    $('#radius').onchange = e => { S.radius = +e.target.value; store.set('radius', S.radius); load(); };
    $('#sort').value = S.sort;
    $('#sort').onchange = e => { S.sort = e.target.value; store.set('sort', S.sort); render(); };
    $$('#filters .chip').forEach(b => b.onclick = () => {
      const f = b.dataset.f; S.filters.has(f) ? S.filters.delete(f) : S.filters.add(f);
      store.set('filters', [...S.filters]); render(); refreshMap(false);
    });
    $$('.tab').forEach(t => t.onclick = () => setView(t.dataset.v));
    $$('[data-close]').forEach(b => b.onclick = () => { closeSheet('#sheet'); closeSheet('#locModal'); });
    $('#btnLocate').onclick = openLocModal;
    $('#where').onclick = openLocModal;
    $('#useGps').onclick = locateGps;
    $('#placeQ').oninput = e => { clearTimeout(qT); qT = setTimeout(() => searchPlace(e.target.value.trim()), 300); };
    $$('[data-place]').forEach(b => b.onclick = () => pickPlace(b.dataset.place));
    $('#btnRate').onclick = () => loadRate(true);
    $('#rateManual').value = store.get('rateManual', '') || '';
    $('#rateManual').oninput = e => { store.set('rateManual', e.target.value); calc(); renderCh(); };
    ['cFr', 'cCh', 'cDetour'].forEach(id => $('#' + id).addEventListener('input', e => { e.target.dataset.touched = '1'; }));
    const calcSaved = store.get('calc', {});
    if (calcSaved.liters) $('#cLiters').value = calcSaved.liters;
    if (calcSaved.conso) $('#cConso').value = calcSaved.conso;
    ['cFr', 'cCh', 'cLiters', 'cConso', 'cDetour', 'cSide'].forEach(id => $('#' + id).addEventListener('input', () => {
      store.set('calc', { liters: $('#cLiters').value, conso: $('#cConso').value }); calc();
    }));
    $('#chAdd').onclick = addCh;
    $('#chFuel').value = S.fuel;

    render();
    loadRate(false);
    if (S.pos) load(); else locateGps();
    setInterval(() => { if (S.pos && !S.loading && document.visibilityState === 'visible') load(); }, 10 * 60000);
  }
  document.addEventListener('DOMContentLoaded', () => { console.log('init start'); init(); console.log('init ok'); });
})();
