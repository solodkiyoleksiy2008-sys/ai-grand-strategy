// Головний контролер клієнта: стартовий екран, ігровий цикл, карта, верхня панель.
import { api } from './api.js';
import { WorldMap, scale } from './map.js';
import { renderPanel, fmt, esc, GOV } from './panels.js';

export const app = {
  meta: null,
  topology: null,
  view: null, // стан гри з сервера
  selected: null, // обрана держава
  tab: 'nation',
  mapMode: 'political',
  speed: 0,
  loopTimer: null,
  ticking: false,
  map: null,
  lastEventId: null,
  nationCache: {},
};

window.__app = app; // для налагодження в консолі
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

export function toast(text, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = text;
  $('#toasts').prepend(t);
  setTimeout(() => t.remove(), kind === 'err' ? 8000 : 5000);
}

export function openModal(html) {
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
export function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.classList.contains('modal-close')) closeModal(); });

// ================= Стартовий екран =================
const start = { scenario: null, data: null, pick: null, map: null };

async function initStart() {
  [app.meta, app.topology] = await Promise.all([api.meta(), api.map()]);
  const b = $('#ai-banner');
  b.className = `ai-banner ${app.meta.ai.available ? 'on' : 'off'}`;
  b.textContent = app.meta.ai.available
    ? `✅ ${app.meta.ai.providerName} AI активний (${app.meta.ai.model})${app.meta.ai.free ? ', безкоштовно' : ''}: лідери ведуть переговори, ухвалюють стратегічні рішення, пишуть хроніку.`
    : '⚠️ AI не налаштовано: додайте безкоштовний ключ Gemini (GEMINI_API_KEY) або ключ Claude у файл .env. Симуляція й правиловий AI працюють, але переговори з лідерами, накази природною мовою та хроніка недоступні.';
  $('#scenario-list').innerHTML = app.meta.scenarios.map((s) => `<div class="card" data-id="${s.id}"><h4>${esc(s.name)}</h4><p>${esc(s.description)}</p></div>`).join('');
  $$('#scenario-list .card').forEach((c) => c.addEventListener('click', () => selectScenario(c.dataset.id)));
  start.map = new WorldMap($('#start-map'), app.topology, {
    labels: false,
    onClick: (tid) => { const o = start.data?.territories[tid]?.owner; if (o && start.data.nations.find((n) => n.id === o)) pickNation(o); },
    onHover: (tid, e) => hoverStart(tid, e),
  });
  $('#nation-search').addEventListener('input', renderNationList);
  $('#start-btn').addEventListener('click', beginGame);
  $('#import-file').addEventListener('change', importFile);
  selectScenario(app.meta.scenarios[0].id);
  refreshSaves();
}

function hoverStart(tid, e) {
  const tip = $('#tooltip');
  if (!tid || !start.data) { tip.classList.add('hidden'); return; }
  const t = start.data.territories[tid];
  const n = start.data.nations.find((x) => x.id === t?.owner);
  // Тултіп на старті розміщуємо біля курсора у вікні.
  tip.classList.remove('hidden');
  tip.style.position = 'fixed';
  tip.style.left = `${e.clientX + 14}px`;
  tip.style.top = `${e.clientY + 10}px`;
  tip.innerHTML = `<b>${esc(t?.name ?? tid)}</b>${n ? `<br>${esc(n.name)} · ${GOV[n.gov] ?? n.gov}<br>ВВП ${fmt(n.gdp)} млрд $ · ${fmt(n.population)} млн` : ''}`;
}

async function selectScenario(id) {
  start.scenario = id;
  $$('#scenario-list .card').forEach((c) => c.classList.toggle('active', c.dataset.id === id));
  start.data = await api.scenarioNations(id);
  start.pick = null;
  updatePick();
  renderStartMap();
  renderNationList();
}

function renderStartMap() {
  const fills = {};
  const colors = Object.fromEntries(start.data.nations.map((n) => [n.id, n.color]));
  for (const [tid, t] of Object.entries(start.data.territories)) fills[tid] = colors[t.owner] ?? '#444';
  const sel = new Set(Object.entries(start.data.territories).filter(([, t]) => t.owner === start.pick).map(([k]) => k));
  start.map.render(fills, { selected: sel });
}

function renderNationList() {
  const q = $('#nation-search').value.trim().toLowerCase();
  const list = start.data.nations.filter((n) => !q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)).sort((a, b) => b.gdp - a.gdp);
  $('#nation-list').innerHTML = list.map((n) => `<div class="ni ${n.id === start.pick ? 'active' : ''}" data-id="${n.id}"><span class="flag" style="background:${n.color}"></span>${esc(n.name)} <span class="muted">${fmt(n.gdp)}</span></div>`).join('');
  $$('#nation-list .ni').forEach((d) => d.addEventListener('click', () => pickNation(d.dataset.id)));
}

function pickNation(id) {
  start.pick = id;
  updatePick();
  renderStartMap();
  renderNationList();
}

function updatePick() {
  const n = start.data?.nations.find((x) => x.id === start.pick);
  $('#start-btn').disabled = !n;
  $('#nation-pick-info').innerHTML = n
    ? `<b>${esc(n.name)}</b> — ${GOV[n.gov] ?? n.gov}; лідер: ${esc(n.leader)}; ВВП ${fmt(n.gdp)} млрд $; населення ${fmt(n.population)} млн; армія ${fmt(n.army)} тис.`
    : 'Держава не обрана';
}

async function beginGame() {
  $('#start-btn').disabled = true;
  try {
    const view = await api.newGame(start.scenario, start.pick);
    enterGame(view);
  } catch (e) {
    toast(e.message, 'err');
    $('#start-btn').disabled = false;
  }
}

async function refreshSaves() {
  try {
    const saves = await api.saves();
    $('#save-list').innerHTML = saves.length
      ? saves.map((s) => `<div class="card"><div><h4>${esc(s.name)}</h4><p>${s.corrupted ? 'пошкоджено' : `${esc(s.player)} · ${esc(s.date)} · ${esc(s.scenarioName)}`}</p></div><div class="row"><button class="btn small" data-load="${esc(s.file)}" ${s.corrupted ? 'disabled' : ''}>Завантажити</button><button class="btn small danger" data-del="${esc(s.file)}">✕</button></div></div>`).join('')
      : '<p class="muted">Немає збережень.</p>';
    $$('#save-list [data-load]').forEach((b) => b.addEventListener('click', () => loadSave(b.dataset.load)));
    $$('#save-list [data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Видалити збереження?')) return;
      await api.deleteSave(b.dataset.del);
      refreshSaves();
    }));
  } catch (e) {
    toast(e.message, 'err');
  }
}

export async function loadSave(file) {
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
    const json = JSON.parse(await file.text());
    const view = await api.importSave(json);
    enterGame(view);
    toast('Збереження імпортовано.', 'ok');
  } catch (err) {
    toast(`Імпорт не вдався: ${err.message}`, 'err');
  }
  e.target.value = '';
}

// ================= Гра =================
function enterGame(view) {
  $('#start-screen').classList.add('hidden');
  $('#game-screen').classList.remove('hidden');
  $('#tooltip').style.position = 'absolute';
  if (!app.map) {
    app.map = new WorldMap($('#game-map'), app.topology, {
      onClick: (tid) => {
        const owner = app.view.territories[tid]?.owner;
        if (owner) selectNation(owner, tid);
      },
      onHover: hoverGame,
    });
  }
  app.nationCache = {};
  app.lastEventId = view.events.at(-1)?.id ?? null;
  setView(view);
  selectNation(view.playerId);
  app.map.focus(Object.values(view.territories).find((t) => t.owner === view.playerId)?.id);
  setSpeed(0);
}

export function setView(view, { quiet = false } = {}) {
  app.view = view;
  app.nationCache = {};
  if (!quiet) announceNewEvents();
  renderTopbar();
  renderMap();
  renderPanel(app);
}

function announceNewEvents() {
  const evs = app.view.events;
  const idx = app.lastEventId ? evs.findIndex((e) => e.id === app.lastEventId) : -1;
  const fresh = evs.slice(idx + 1);
  app.lastEventId = evs.at(-1)?.id ?? app.lastEventId;
  const me = app.view.playerId;
  for (const e of fresh) {
    const mine = e.nations?.includes(me);
    if ((mine && e.importance >= 1) || e.importance >= 3) toast(e.text, mine && /війн|окуп|санкц/.test(e.text) ? 'err' : '');
  }
  const last = evs.filter((e) => e.importance >= 2).at(-1);
  if (last) $('#ticker').textContent = `${last.text}`;
}

function renderTopbar() {
  const v = app.view;
  const n = v.nations[v.playerId];
  $('#tb-flag').style.background = n.color;
  $('#tb-name').textContent = `${n.name}${n.alive ? '' : ' (знищена)'}`;
  $('#tb-date').textContent = v.dateLabel;
  const cls = (x, lo, hi) => (x < lo ? 'bad' : x > hi ? 'good' : '');
  $('#tb-stats').innerHTML = [
    `💰 <b>${fmt(n.treasury)}</b> млрд`,
    `📈 ВВП <b>${fmt(n.gdp)}</b> (<b class="${n.growth < 0 ? 'bad' : 'good'}">${n.growth > 0 ? '+' : ''}${n.growth}%</b>)`,
    `🏛️ Стаб. <b class="${cls(n.stability, 35, 65)}">${Math.round(n.stability)}</b>`,
    `👥 Підтр. <b class="${cls(n.approval, 35, 60)}">${Math.round(n.approval)}</b>`,
    `🪖 <b>${fmt(n.army)}</b> тис.`,
    `💸 Інфл. <b class="${n.inflation > 10 ? 'bad' : ''}">${n.inflation}%</b>`,
    `🏦 Борг <b class="${n.debt / n.gdp > 1.2 ? 'bad' : ''}">${Math.round((n.debt / Math.max(n.gdp, 0.01)) * 100)}%</b>`,
  ].map((x) => `<span>${x}</span>`).join('');
  const incoming = v.proposals.filter((p) => p.to === v.playerId).length;
  $('#inbox-count').textContent = incoming;
  $('#inbox-btn').classList.toggle('primary', incoming > 0);
  const ind = $('#ai-indicator');
  const busy = v.ai.jobs.filter((j) => j.status === 'running');
  ind.className = `ai-ind ${!v.ai.available ? 'off' : busy.length ? 'busy' : ''}`;
  ind.textContent = !v.ai.available ? 'AI: вимкнено' : busy.length ? `🧠 ${v.ai.providerName} думає (${busy.length})` : v.settings.aiEnabled ? `🧠 ${v.ai.providerName}: готовий` : `🧠 ${v.ai.providerName}: пауза`;
}

// ---------- Карта ----------
function nationLabels(v) {
  const byNation = {};
  for (const t of Object.values(v.territories)) {
    const a = app.map.areas[t.id] ?? 0;
    const cur = byNation[t.owner];
    if (!cur || a > cur.a) byNation[t.owner] = { a, tid: t.id, total: (cur?.total ?? 0) + a };
    else cur.total += a;
  }
  return Object.entries(byNation)
    .filter(([, x]) => x.a > 60)
    .map(([id, x]) => ({ text: v.nations[id]?.name ?? id, at: x.tid, size: Math.min(15, 4 + Math.sqrt(x.a) / 5) }));
}

export function renderMap() {
  const v = app.view;
  if (!v || !app.map) return;
  const fills = {};
  const N = v.nations;
  const me = v.playerId;
  const legend = $('#map-legend');
  for (const t of Object.values(v.territories)) {
    const n = N[t.owner];
    let c = n?.color ?? '#444';
    switch (app.mapMode) {
      case 'relations':
        c = t.owner === me ? '#d9a441' : scale(v.playerRelations[t.owner] ?? 0, -80, 80);
        break;
      case 'economy':
        c = scale(Math.log10(1 + n.gdp / Math.max(n.population, 0.01)), 0, 2, [60, 40, 90], [90, 200, 220]);
        break;
      case 'stability':
        c = scale(n.stability, 10, 85);
        break;
      case 'military':
        c = scale(Math.log10(1 + n.army * n.armyQuality), 0.5, 3.5, [40, 50, 60], [220, 80, 60]);
        break;
      case 'blocs': {
        const bloc = v.treaties.find((tr) => tr.type === 'alliance' && tr.members.includes(t.owner) && tr.members.length > 2) ?? v.treaties.find((tr) => tr.type === 'alliance' && tr.members.includes(t.owner));
        c = bloc ? N[bloc.members[0]]?.color ?? '#555' : '#3a3f47';
        break;
      }
    }
    fills[t.id] = c;
  }
  legend.innerHTML = {
    political: 'Політична карта · штрих — окупація · пунктир — бої',
    relations: 'Відносини з вами: <span class="bad">ворожі</span> → <span class="good">дружні</span>',
    economy: 'ВВП на душу населення: темний — бідні, блакитний — багаті',
    stability: 'Стабільність: <span class="bad">низька</span> → <span class="good">висока</span>',
    military: 'Військова міць (армія × якість)',
    blocs: 'Військові союзи (колір лідера блоку)',
  }[app.mapMode];
  const occupied = {};
  for (const t of Object.values(v.territories)) if (t.occupiedBy) occupied[t.id] = [fills[t.id], N[t.occupiedBy]?.color ?? '#000'];
  const contested = new Set(Object.values(v.territories).filter((t) => t.contested > 0).map((t) => t.id));
  const selected = new Set(Object.values(v.territories).filter((t) => t.owner === app.selected).map((t) => t.id));
  const warLines = [];
  for (const w of v.wars) {
    const a = biggestTerritory(v, w.attackers[0]);
    const d = w.front?.territory ?? biggestTerritory(v, w.defenders[0]);
    if (a && d) warLines.push([a, d]);
  }
  app.map.render(fills, { occupied, contested, selected, labels: nationLabels(v), warLines });
}

function biggestTerritory(v, nid) {
  let best = null;
  for (const t of Object.values(v.territories)) if (t.owner === nid && (!best || (app.map.areas[t.id] ?? 0) > (app.map.areas[best] ?? 0))) best = t.id;
  return best;
}

function hoverGame(tid, e) {
  const tip = $('#tooltip');
  if (!tid || !app.view) { tip.classList.add('hidden'); return; }
  const v = app.view;
  const t = v.territories[tid];
  const n = v.nations[t?.owner];
  if (!t || !n) { tip.classList.add('hidden'); return; }
  const r = $('#map-wrap').getBoundingClientRect();
  tip.style.left = `${e.clientX - r.left + 14}px`;
  tip.style.top = `${e.clientY - r.top + 10}px`;
  tip.classList.remove('hidden');
  const rel = t.owner === v.playerId ? '' : `<br>Відносини з вами: <b>${v.playerRelations[t.owner] ?? 0}</b>`;
  tip.innerHTML = `<b>${esc(t.name)}</b>${t.name !== n.name ? ` <span class="muted">(${esc(n.name)})</span>` : ''}<br>${GOV[n.gov] ?? n.gov}<br>ВВП території ${fmt(t.gdp)} млрд $ · ${fmt(t.population)} млн<br>Заворушення: ${Math.round(t.unrest)}${t.occupiedBy ? `<br><span class="bad">Окуповано: ${esc(v.nations[t.occupiedBy]?.name)}</span>` : ''}${t.contested > 0 ? `<br><span class="warn">Бої: контроль ${Math.round(t.contested)}%</span>` : ''}${rel}`;
}

export function selectNation(id, tid = null) {
  app.selected = id;
  if (tid) app.selectedTerritory = tid;
  if (app.tab === 'economy' || app.tab === 'orders') {
    if (id !== app.view.playerId) app.tab = 'nation';
  }
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === app.tab));
  renderMap();
  renderPanel(app);
}

// ---------- Час ----------
function setSpeed(s) {
  app.speed = s;
  $$('.speed [data-speed]').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === s));
  clearTimeout(app.loopTimer);
  if (s > 0) loop();
}

async function loop() {
  if (app.speed === 0) return;
  await step(1);
  const delay = { 1: 2200, 2: 1100, 3: 350 }[app.speed];
  clearTimeout(app.loopTimer);
  if (app.speed > 0) app.loopTimer = setTimeout(loop, delay);
}

export async function step(months = 1) {
  if (app.ticking) return;
  app.ticking = true;
  try {
    const r = await api.tick(app.view.id, months);
    setView(r.view);
    if (!r.view.nations[r.view.playerId].alive) {
      setSpeed(0);
      openModal(`<h2>Вашу державу знищено</h2><p>Ви можете продовжити спостереження або обрати іншу державу у меню.</p>`);
    }
  } catch (e) {
    toast(e.message, 'err');
    setSpeed(0);
  } finally {
    app.ticking = false;
  }
}

// Опитування сервера, поки працюють фонові завдання Claude (навіть на паузі).
setInterval(async () => {
  if (!app.view || app.speed > 0 || app.ticking || app.busyAction) return;
  const busy = app.view.ai.jobs.some((j) => j.status === 'running');
  if (!busy) return;
  try {
    setView(await api.state(app.view.id));
  } catch { /* ігноруємо */ }
}, 3000);

// ---------- Події UI ----------
$$('.speed [data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
$('#step-btn').addEventListener('click', () => step(1));
$$('#map-modes button').forEach((b) => b.addEventListener('click', () => {
  app.mapMode = b.dataset.mode;
  $$('#map-modes button').forEach((x) => x.classList.toggle('active', x === b));
  renderMap();
}));
$$('#tabs button').forEach((b) => b.addEventListener('click', () => {
  app.tab = b.dataset.tab;
  if (app.tab === 'economy' || app.tab === 'orders') app.selected = app.view.playerId;
  $$('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
  renderMap();
  renderPanel(app);
}));
$('#inbox-btn').addEventListener('click', () => { app.tab = 'diplomacy'; app.selected = app.view.playerId; $$('#tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'diplomacy')); renderPanel(app); });
$('#save-btn').addEventListener('click', async () => {
  const name = prompt('Назва збереження:', `${app.view.nations[app.view.playerId].name} — ${app.view.dateLabel}`);
  if (name === null) return;
  try {
    const r = await api.save(app.view.id, name);
    toast(`Збережено: ${r.meta.name}`, 'ok');
  } catch (e) { toast(e.message, 'err'); }
});
$('#menu-btn').addEventListener('click', async () => {
  setSpeed(0);
  const saves = await api.saves().catch(() => []);
  openModal(`<h2>Меню</h2>
    <div class="row"><a class="btn" href="${api.exportUrl(app.view.id)}">⬇️ Експортувати партію (JSON)</a>
    <button class="btn" id="m-new">🌍 Нова гра</button></div>
    <h3>Завантажити</h3>
    <div class="list">${saves.map((s) => `<div class="item row" style="justify-content:space-between"><span>${esc(s.name)} <span class="muted">· ${esc(s.player ?? '')} · ${esc(s.date ?? '')}</span></span><button class="btn small" data-load="${esc(s.file)}" ${s.corrupted ? 'disabled' : ''}>Завантажити</button></div>`).join('') || '<p class="muted">Немає збережень.</p>'}</div>`);
  $('#m-new').addEventListener('click', () => { closeModal(); location.reload(); });
  $$('#modal [data-load]').forEach((b) => b.addEventListener('click', () => loadSave(b.dataset.load)));
});
window.addEventListener('keydown', (e) => {
  if (!app.view || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); setSpeed(app.speed ? 0 : 1); }
  if (e.key >= '1' && e.key <= '3') setSpeed(Number(e.key));
});

initStart().catch((e) => toast(`Не вдалося завантажити гру: ${e.message}`, 'err'));
