// Головний контролер: стартовий екран, карта, верхня панель, плин часу, меню.
import { api } from './api.js';
import { WorldMap, mapColor, scale } from './map.js';
import { $, $$, esc, fmt, money, pop, signed, dateText, capital, flag, setFlags, toast, openModal, closeModal, GOV } from './util.js';
import { renderCommand, initCommand, maybeAutoSuggest } from './command.js';
import { renderCountry, openCountry, closeCountry } from './country.js';

export const app = {
  meta: null,
  topology: null,
  view: null,
  selected: null,
  mapMode: 'political',
  speed: 0,
  loopTimer: null,
  ticking: false,
  map: null,
  lastEventId: null,
  nationCache: {},
  busy: false, // очікування відповіді AI-радника
  focus: null, // держава, щодо якої звертаємося до радника
};
window.__app = app;

// ================= Стартовий екран =================
const start = { scenario: null, data: null, pick: null };

async function init() {
  const [meta, topology, flags] = await Promise.all([api.meta(), api.map(), api.flags()]);
  app.meta = meta;
  app.topology = topology;
  setFlags(flags);
  app.map = new WorldMap($('#map'), topology, { onClick: onMapClick, onHover: onMapHover });
  const b = $('#ai-banner');
  b.className = `ai-banner ${meta.ai.available ? 'on' : 'off'}`;
  b.innerHTML = meta.ai.available
    ? `🧠 AI-радник: <b>${esc(meta.ai.providerName)}</b> (${esc(meta.ai.model)})${meta.ai.free ? ' — безкоштовно' : ''}`
    : '⚠️ AI не налаштовано. Гра працює, але радник, переговори з лідерами й хроніка потребують ключа: безкоштовного Gemini або Claude (файл .env, або перезапустіть гру через запускач).';
  $('#scenario-list').innerHTML = meta.scenarios.map((s) => `<div class="card" data-id="${s.id}"><h4>${esc(s.name)}</h4><p>${esc(s.description)}</p></div>`).join('');
  $$('#scenario-list .card').forEach((c) => c.addEventListener('click', () => selectScenario(c.dataset.id)));
  $('#nation-search').addEventListener('input', renderNationList);
  $('#start-btn').addEventListener('click', beginGame);
  $('#import-file').addEventListener('change', importFile);
  $$('#start-tabs button').forEach((btn) => btn.addEventListener('click', () => {
    $$('#start-tabs button').forEach((x) => x.classList.toggle('active', x === btn));
    $('#st-new').classList.toggle('hidden', btn.dataset.st !== 'new');
    $('#st-load').classList.toggle('hidden', btn.dataset.st !== 'load');
    if (btn.dataset.st === 'load') refreshSaves();
  }));
  initCommand();
  await selectScenario(meta.scenarios[0].id);
}

async function selectScenario(id) {
  start.scenario = id;
  $$('#scenario-list .card').forEach((c) => c.classList.toggle('active', c.dataset.id === id));
  start.data = await api.scenarioNations(id);
  start.nations = Object.fromEntries(start.data.nations.map((n) => [n.id, n]));
  start.pick = null;
  updatePick();
  renderStartMap();
  renderNationList();
}

function renderStartMap() {
  const fills = {}, owners = {};
  for (const [tid, t] of Object.entries(start.data.territories)) {
    fills[tid] = mapColor(start.nations[t.owner]?.color);
    owners[tid] = t.owner;
  }
  const selected = new Set(Object.entries(start.data.territories).filter(([, t]) => t.owner === start.pick).map(([k]) => k));
  app.map.render(fills, { owners, selected, labels: labelsFor(start.data.territories, (id) => start.nations[id]?.name) });
}

function renderNationList() {
  const q = $('#nation-search').value.trim().toLowerCase();
  const list = start.data.nations.filter((n) => !q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)).sort((a, b) => b.gdp - a.gdp);
  $('#nation-list').innerHTML = list.map((n) => `<div class="ni ${n.id === start.pick ? 'active' : ''}" data-id="${n.id}">${flag(n)}${esc(n.name)}<span class="muted">${money(n.gdp)}</span></div>`).join('');
  $$('#nation-list .ni').forEach((d) => d.addEventListener('click', () => pickNation(d.dataset.id, true)));
}

function pickNation(id, zoom = false) {
  start.pick = id;
  updatePick();
  renderStartMap();
  renderNationList();
  if (zoom) app.map.focusTerritories(Object.entries(start.data.territories).filter(([, t]) => t.owner === id).map(([k]) => k), { maxK: 5 });
}

function updatePick() {
  const n = start.nations?.[start.pick];
  $('#start-btn').disabled = !n;
  $('#pick-info').innerHTML = n
    ? `<div class="card">${flag(n, 'big')}<div><b>${esc(n.name)}</b><div class="muted small">${GOV[n.gov] ?? n.gov} · ${esc(n.leader)}</div><div class="small">ВВП ${money(n.gdp)} · ${pop(n.population)} · армія ${fmt(n.army)} тис.</div></div></div>`
    : '';
}

async function beginGame() {
  $('#start-btn').disabled = true;
  try {
    enterGame(await api.newGame(start.scenario, start.pick));
  } catch (e) {
    toast(e.message, 'err');
    $('#start-btn').disabled = false;
  }
}

async function refreshSaves(target = '#save-list') {
  try {
    const saves = await api.saves();
    const box = $(target);
    box.innerHTML = saves.length
      ? saves.map((s) => `<div class="card save-item"><div><b>${esc(s.name)}</b><div class="muted small">${s.corrupted ? 'пошкоджено' : `${esc(s.player)} · ${esc(s.date)} · ${esc(s.scenarioName)}`}</div></div><div class="row"><button class="btn small" data-load="${esc(s.file)}" ${s.corrupted ? 'disabled' : ''}>Відкрити</button><button class="btn small danger" data-del="${esc(s.file)}" title="Видалити">✕</button></div></div>`).join('')
      : '<p class="muted">Збережень ще немає.</p>';
    $$('[data-load]', box).forEach((b) => b.addEventListener('click', () => loadSave(b.dataset.load)));
    $$('[data-del]', box).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Видалити збереження?')) return;
      await api.deleteSave(b.dataset.del);
      refreshSaves(target);
    }));
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function loadSave(file) {
  try {
    const view = await api.load(file);
    closeModal();
    enterGame(view);
    toast('Партію завантажено.', 'ok');
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function importFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    enterGame(await api.importSave(JSON.parse(await file.text())));
    toast('Збереження імпортовано.', 'ok');
  } catch (err) {
    toast(`Імпорт не вдався: ${err.message}`, 'err');
  }
  e.target.value = '';
}

// ================= Гра =================
function enterGame(view) {
  $('#start').classList.add('hidden');
  $('#game').classList.remove('hidden');
  app.inGame = true;
  app.lastEventId = view.events.at(-1)?.id ?? null;
  app.selected = null;
  app.focus = null;
  closeCountry();
  setView(view, { quiet: true });
  focusNation(view.playerId);
  setSpeed(0);
  maybeAutoSuggest();
}

export function focusNation(id) {
  const tids = Object.values(app.view.territories).filter((t) => t.owner === id).map((t) => t.id);
  app.map.focusTerritories(tids, { maxK: 6 });
}

export function setView(view, { quiet = false } = {}) {
  app.view = view;
  app.nationCache = {};
  if (!quiet) announceNewEvents();
  renderTopbar();
  renderMap();
  renderCommand();
  if (app.selected) renderCountry();
}

function announceNewEvents() {
  const evs = app.view.events;
  const idx = app.lastEventId ? evs.findIndex((e) => e.id === app.lastEventId) : -1;
  const fresh = evs.slice(idx + 1);
  app.lastEventId = evs.at(-1)?.id ?? app.lastEventId;
  const me = app.view.playerId;
  for (const e of fresh) {
    const mine = e.nations?.includes(me);
    if ((mine && e.importance >= 2) || e.importance >= 3) toast(e.text, mine && /війн|окуп|санкц|провал|зірван/i.test(e.text) ? 'err' : '');
  }
  const last = evs.filter((e) => e.importance >= 2).at(-1);
  $('#ticker').innerHTML = last ? `<b>${esc(capital(dateText(last.date)))}</b>${esc(last.text)}` : '';
}

/** Ховає найменш важливі показники, якщо верхня панель не вміщується між панеллю «Дії» та часом. */
function fitTopbar() {
  const bar = $('#topbar');
  const stats = [...$$('#tb-stats .stat')];
  const order = [...stats.filter((x) => x.classList.contains('opt')).reverse(), ...stats.slice(1).filter((x) => !x.classList.contains('opt')).reverse()];
  for (const st of order) {
    if (bar.scrollWidth <= bar.clientWidth + 1) break;
    st.style.display = 'none';
  }
}

function renderTopbar() {
  const v = app.view;
  const n = v.nations[v.playerId];
  $('#tb-nation').innerHTML = `${flag(n)}<span>${esc(n.name)}${n.alive ? '' : ' <span class="bad">(знищена)</span>'}</span>`;
  $('#tb-date').textContent = capital(dateText(v.date));
  const cls = (x, lo, hi) => (x < lo ? 'bad' : x > hi ? 'good' : '');
  const bal = v.budget?.balance ?? 0;
  const stat = (l, val, extra = '', opt = false) => `<div class="stat ${opt ? 'opt' : ''}"><span class="l">${l}</span><span class="v">${val}</span>${extra}</div>`;
  $('#tb-stats').innerHTML = [
    stat('ВВП', money(n.gdp), `<span class="d ${n.growth < 0 ? 'bad' : 'good'}">${signed(n.growth)}%</span>`),
    stat('Населення', pop(n.population), '', true),
    stat('Бюджет / рік', `<span class="${bal < 0 ? 'bad' : 'good'}">${bal > 0 ? '+' : ''}${fmt(bal)}</span>`, `<span class="d muted">скарб. ${fmt(n.treasury)}</span>`),
    stat('Стабільність', `<span class="${cls(n.stability, 35, 65)}">${Math.round(n.stability)}</span>`),
    stat('Вплив', `${v.influence}<span class="muted small">/100</span>`),
    stat('Армія', `${fmt(n.army)} тис.`, '', true),
  ].join('');
  fitTopbar();
  const busy = v.ai.jobs.filter((j) => j.status === 'running').length + (app.busy ? 1 : 0);
  const ind = $('#ai-ind');
  ind.className = `ai-ind ${!v.ai.available ? 'off' : busy ? 'busy' : ''}`;
  ind.textContent = !v.ai.available ? 'AI вимкнено' : busy ? `${v.ai.providerName} думає` : `${v.ai.providerName}`;
  ind.title = v.ai.available ? `${v.ai.providerName}: ${v.ai.model}` : 'Додайте ключ AI у файл .env';
  $('#tb-back').disabled = !v.snapshots.length;
}

// ---------- Карта ----------
function labelsFor(territories, nameOf) {
  const by = {};
  for (const t of Object.values(territories)) (by[t.owner] ??= []).push(t.id);
  return Object.entries(by).map(([id, tids]) => ({ text: nameOf(id) ?? id, tids, cls: app.view && id === app.view.playerId ? 'me' : '' }));
}

export function renderMap() {
  const v = app.view;
  if (!v) return;
  const N = v.nations;
  const me = v.playerId;
  const fills = {}, owners = {};
  const blocColor = {};
  if (app.mapMode === 'blocs') {
    const blocs = v.treaties.filter((t) => t.type === 'alliance').sort((a, b) => b.members.length - a.members.length);
    for (const b of blocs) for (const m of b.members) blocColor[m] ??= mapColor(N[b.members[0]]?.color);
  }
  for (const t of Object.values(v.territories)) {
    const n = N[t.owner];
    owners[t.id] = t.owner;
    let c = mapColor(n?.color);
    switch (app.mapMode) {
      case 'relations': c = t.owner === me ? '#8a6a2e' : scale(v.playerRelations[t.owner] ?? 0, -70, 70); break;
      case 'stability': c = scale(n.stability, 15, 85); break;
      case 'economy': c = scale(Math.log10(1 + n.gdp / Math.max(n.population, 0.01)), 0.2, 2, [52, 46, 70], [70, 140, 160]); break;
      case 'blocs': c = blocColor[t.owner] ?? '#2f363e'; break;
    }
    fills[t.id] = c;
  }
  const occupied = {};
  for (const t of Object.values(v.territories)) if (t.occupiedBy) occupied[t.id] = [fills[t.id], mapColor(N[t.occupiedBy]?.color)];
  const contested = new Set(Object.values(v.territories).filter((t) => t.contested > 0).map((t) => t.id));
  const selected = new Set(app.selected ? Object.values(v.territories).filter((t) => t.owner === app.selected).map((t) => t.id) : []);
  const player = new Set(Object.values(v.territories).filter((t) => t.owner === me).map((t) => t.id));
  const markers = v.wars.map((w) => ({ tid: w.front?.territory ?? biggestTerritory(v, w.defenders[0]), icon: '⚔', title: w.name })).filter((m) => m.tid);
  app.map.render(fills, { owners, occupied, contested, selected, player, markers, labels: labelsFor(v.territories, (id) => N[id]?.name) });
}

function biggestTerritory(v, nid) {
  let best = null;
  for (const t of Object.values(v.territories)) if (t.owner === nid && (!best || (app.map.geo[t.id]?.a ?? 0) > (app.map.geo[best]?.a ?? 0))) best = t.id;
  return best;
}

function onMapClick(tid) {
  if (!app.inGame) {
    const o = start.data?.territories[tid]?.owner;
    if (o && start.nations[o]) pickNation(o);
    return;
  }
  const owner = app.view.territories[tid]?.owner;
  if (owner) selectNation(owner);
}

export function selectNation(id) {
  app.selected = id;
  renderMap();
  openCountry(id);
}
export function clearSelection() {
  app.selected = null;
  renderMap();
}

function onMapHover(tid, e) {
  const tip = $('#tooltip');
  const src = app.inGame ? app.view : start.data;
  const t = tid && src?.territories[tid];
  const n = t && (app.inGame ? app.view.nations[t.owner] : start.nations[t.owner]);
  if (!t || !n) { tip.classList.add('hidden'); return; }
  tip.style.left = `${e.clientX + 14}px`;
  tip.style.top = `${e.clientY + 12}px`;
  tip.classList.remove('hidden');
  const v = app.view;
  const rel = app.inGame && t.owner !== v.playerId ? `<br>Відносини з вами: <b class="${(v.playerRelations[t.owner] ?? 0) < -20 ? 'bad' : (v.playerRelations[t.owner] ?? 0) > 30 ? 'good' : ''}">${v.playerRelations[t.owner] ?? 0}</b>` : '';
  tip.innerHTML = `${flag(n)} <b>${esc(n.name)}</b>${t.name && t.name !== n.name ? ` <span class="muted">· ${esc(t.name)}</span>` : ''}<br><span class="muted">${GOV[n.gov] ?? n.gov}</span>`
    + `${app.inGame ? `<br>ВВП ${money(n.gdp)} · ${pop(n.population)}` : ''}${t.occupiedBy && app.inGame ? `<br><span class="bad">Окуповано: ${esc(v.nations[t.occupiedBy]?.name)}</span>` : ''}${t.contested > 0 ? `<br><span class="warn">Бої: контроль ${Math.round(t.contested)}%</span>` : ''}${rel}`;
}

// ---------- Час ----------
export function setSpeed(s) {
  app.speed = s;
  $$('#speed [data-speed]').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === s));
  clearTimeout(app.loopTimer);
  if (s > 0) app.loopTimer = setTimeout(loop, 50);
}

async function loop() {
  if (app.speed === 0) return;
  await step(1);
  clearTimeout(app.loopTimer);
  if (app.speed > 0) app.loopTimer = setTimeout(loop, { 1: 2400, 2: 1200, 3: 400 }[app.speed]);
}

export async function step(months = 1) {
  if (app.ticking || app.busy) return;
  app.ticking = true;
  try {
    const r = await api.tick(app.view.id, months);
    setView(r.view);
    if (!r.view.nations[r.view.playerId].alive) {
      setSpeed(0);
      openModal('<h2>Вашу державу знищено</h2><p>Можна завантажити збереження або почати нову гру через меню.</p>', 'narrow');
    }
  } catch (e) {
    toast(e.message, 'err');
    setSpeed(0);
  } finally {
    app.ticking = false;
  }
}

export async function rewindTo(turn, label) {
  if (!confirm(`Повернути світ до стану на ${label}? Усе, що сталося після цієї дати, буде скасовано.`)) return;
  setSpeed(0);
  try {
    const r = await api.rewind(app.view.id, turn);
    app.lastEventId = r.view.events.at(-1)?.id ?? null;
    setView(r.view, { quiet: true });
    toast(`Світ повернуто до ${label}.`, 'ok');
  } catch (e) {
    toast(e.message, 'err');
  }
}

// Опитування сервера, поки працюють фонові AI-завдання (навіть на паузі).
setInterval(async () => {
  if (!app.view || app.speed > 0 || app.ticking || app.busy) return;
  if (!app.view.ai.jobs.some((j) => j.status === 'running')) return;
  try { setView(await api.state(app.view.id)); } catch { /* ігноруємо */ }
}, 3000);

// ---------- Меню ----------
async function openMenu() {
  setSpeed(0);
  const v = app.view;
  const s = v.settings;
  openModal(`<h2>Меню</h2>
    <div class="row">
      <button class="btn primary" id="m-save">💾 Зберегти</button>
      <a class="btn" href="${api.exportUrl(v.id)}">⬇️ Експорт у файл</a>
      <button class="btn" id="m-new">🌍 Нова гра</button>
    </div>
    <h3>Завантажити партію</h3>
    <div id="m-saves" class="list"><p class="muted">Завантаження…</p></div>
    <h3>AI (${esc(v.ai.providerName)})</h3>
    <div class="kv">
      <span>Стан</span><span class="${v.ai.available ? 'good' : 'bad'}">${v.ai.available ? `підключено · ${esc(v.ai.model)}${v.ai.free ? ' · безкоштовно' : ''}` : 'немає ключа API'}</span>
      <span>Викликів / помилок</span><span>${v.ai.usage.calls} / ${v.ai.usage.failures}</span>
      <span>Токени (вх. / вих.)</span><span>${v.ai.usage.inputTokens} / ${v.ai.usage.outputTokens}</span>
    </div>
    <div class="row" style="margin-top:10px"><label><input type="checkbox" id="ai-on" ${s.aiEnabled ? 'checked' : ''}> AI-держави ухвалюють стратегічні рішення</label></div>
    <div class="row">Стратегічний хід кожні <input class="input" style="width:64px" type="number" id="ai-int" min="1" max="24" value="${s.aiInterval}"> міс.,
      держав за хід <input class="input" style="width:64px" type="number" id="ai-cnt" min="1" max="10" value="${s.aiNationsPerTurn}">,
      хроніка кожні <input class="input" style="width:64px" type="number" id="ai-chr" min="3" max="36" value="${s.chronicleInterval}"> міс.</div>
    <div class="row" style="margin-top:8px"><button class="btn small" id="ai-save">Застосувати</button><button class="btn small" id="ai-force" ${v.ai.available ? '' : 'disabled'}>Запустити хід AI-держав і хроніку зараз</button></div>
    <h3>Журнал викликів AI</h3>
    <div class="list small">${v.ai.log.slice().reverse().map((l) => `<div><span class="${l.ok ? 'good' : 'bad'}">${l.ok ? '✔' : '✖'}</span> ${esc(l.label)} · ${l.ms} мс${l.error ? ` — <span class="bad">${esc(l.error)}</span>` : ''}</div>`).join('') || '<span class="muted">Порожньо</span>'}</div>`);
  refreshSaves('#m-saves');
  $('#m-save').addEventListener('click', saveGame);
  $('#m-new').addEventListener('click', () => { closeModal(); location.reload(); });
  $('#ai-save').addEventListener('click', async () => {
    try {
      await api.settings(v.id, { aiEnabled: $('#ai-on').checked, aiInterval: Number($('#ai-int').value), aiNationsPerTurn: Number($('#ai-cnt').value), chronicleInterval: Number($('#ai-chr').value) });
      setView(await api.state(v.id), { quiet: true });
      toast('Налаштування збережено.', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
  $('#ai-force').addEventListener('click', async () => {
    try {
      const r = await api.aiTurn(v.id);
      toast(`Запущено: ${r.started.join(', ') || 'нічого'}`, 'ok');
      closeModal();
      setView(r.view, { quiet: true });
    } catch (e) { toast(e.message, 'err'); }
  });
}

async function saveGame() {
  const n = app.view.nations[app.view.playerId];
  const name = prompt('Назва збереження:', `${n.name} — ${capital(dateText(app.view.date))}`);
  if (name === null) return;
  try {
    const r = await api.save(app.view.id, name);
    toast(`Збережено: ${r.meta.name}`, 'ok');
    closeModal();
  } catch (e) { toast(e.message, 'err'); }
}

// ---------- Обробники ----------
$$('#speed [data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
$('#tb-step').addEventListener('click', () => step(1));
$('#tb-menu').addEventListener('click', openMenu);
$('#tb-date').addEventListener('click', () => document.dispatchEvent(new CustomEvent('cmd-tab', { detail: 'timeline' })));
$('#tb-back').addEventListener('click', () => {
  const s = app.view.snapshots.at(-1);
  if (s) rewindTo(s.turn, s.dateLabel);
});
$('#tb-nation').addEventListener('click', () => selectNation(app.view.playerId));
$('#zoom-in').addEventListener('click', () => app.map.zoomBy(1.6));
$('#zoom-out').addEventListener('click', () => app.map.zoomBy(1 / 1.6));
$('#zoom-home').addEventListener('click', () => focusNation(app.view.playerId));
$$('#map-modes button').forEach((b) => b.addEventListener('click', () => {
  app.mapMode = b.dataset.mode;
  $$('#map-modes button').forEach((x) => x.classList.toggle('active', x === b));
  renderMap();
}));
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.classList.contains('modal-close')) closeModal(); });
let resizeT = null;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (app.view) renderTopbar(); }, 150); });

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeModal(); if (app.selected) { closeCountry(); } }
  if (!app.inGame || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); setSpeed(app.speed ? 0 : 1); }
  if (e.key >= '1' && e.key <= '3') setSpeed(Number(e.key));
});

init().catch((e) => toast(`Не вдалося завантажити гру: ${e.message}`, 'err'));
