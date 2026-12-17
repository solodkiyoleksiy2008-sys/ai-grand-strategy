// Картка обраної держави: правління, лідер, економіка, армія, відносини, союзники й вороги, проблеми,
// програми, переговори з лідером (AI) та звернення до радника щодо цієї держави.
import { api } from './api.js';
import { app, setView, clearSelection, focusNation } from './main.js';
import { setFocus } from './command.js';
import { $, $$, esc, fmt, money, pop, signed, dateText, capital, flag, richText, toast, openModal, spark, GOV } from './util.js';

const card = () => $('#country');
let chatOpen = false;
let chatBusy = false;
let token = 0;

async function nationData(id) {
  const key = `${id}@${app.view.turn}`;
  if (!app.nationCache[key]) app.nationCache[key] = await api.nation(app.view.id, id);
  return app.nationCache[key];
}

export function openCountry(id) {
  if (app.cardFor !== id) chatOpen = false;
  app.cardFor = id;
  card().classList.remove('hidden');
  renderCountry();
}

export function closeCountry() {
  card().classList.add('hidden');
  app.cardFor = null;
  if (app.selected) clearSelection();
}

export async function renderCountry() {
  const v = app.view;
  const id = app.selected;
  if (!v || !id || card().classList.contains('hidden')) return;
  const my = ++token;
  let d;
  try { d = await nationData(id); } catch (e) { card().innerHTML = `<p class="bad">${esc(e.message)}</p>`; return; }
  if (my !== token) return;
  const n = d.nation;
  const me = v.playerId;
  const mine = id === me;
  const rel = v.playerRelations[id] ?? 0;
  const relWord = rel > 60 ? 'союзницькі' : rel > 30 ? 'дружні' : rel > 5 ? 'теплі' : rel > -15 ? 'нейтральні' : rel > -45 ? 'напружені' : 'ворожі';
  const allies = d.allies.map((a) => v.nations[a]).filter(Boolean);
  const enemies = d.enemies.map((a) => v.nations[a]).filter(Boolean);
  const chips = (list, cls) => list.length ? list.slice(0, 12).map((x) => `<span class="pill ${cls}" data-goto="${x.id}" style="cursor:pointer">${esc(x.name)}</span>`).join('') + (list.length > 12 ? `<span class="muted small"> +${list.length - 12}</span>` : '') : '<span class="muted small">немає</span>';
  const debtPct = Math.round((n.debt / Math.max(n.gdp, 0.01)) * 100);
  const econWord = n.growth < -2 ? 'рецесія' : n.growth < 0.5 ? 'стагнація' : n.growth < 3 ? 'помірне зростання' : 'швидке зростання';
  const treaties = v.treaties.filter((t) => t.members.includes(id) && t.members.includes(me) && !mine);
  const ai = v.ai.available;

  card().innerHTML = `
    <div class="cc-head">${flag(n, 'big')}<div><h2>${esc(n.name)}</h2><div class="muted small">${GOV[n.gov] ?? n.gov}${n.alive ? '' : ' · <span class="bad">знищена</span>'}${n.nuclear ? ' · ☢ ядерна держава' : ''}</div></div>
      <button class="icon-btn cc-close" id="cc-close" title="Закрити">✕</button></div>
    <div class="cc-leader"><div class="portrait" style="background:${n.color}">${esc(n.leader.name[0])}</div><div><b>${esc(n.leader.name)}</b><div class="muted small">${esc(n.leader.title)}</div>
      <div>${n.leader.traits.map((t) => `<span class="pill">${esc(t)}</span>`).join('')}</div></div></div>
    ${!mine ? `<h3>Відносини з вами</h3><div class="row"><b class="${rel < -20 ? 'bad' : rel > 30 ? 'good' : ''}">${rel > 0 ? '+' : ''}${rel}</b><span class="muted small">${relWord}${treaties.length ? ` · ${treaties.map((t) => ({ alliance: 'союз', trade: 'торгівля', sanctions: 'санкції' })[t.type]).join(', ')}` : ''}</span></div>
      <div class="rel-bar"><i style="left:${(rel + 100) / 2}%"></i></div>` : ''}
    <h3>Огляд</h3>
    <div class="kv">
      <span>ВВП</span><span>${money(n.gdp)} <span class="${n.growth < 0 ? 'bad' : 'good'}">${signed(n.growth)}%</span></span>
      <span>Економіка</span><span>${econWord}, інфл. ${n.inflation}%</span>
      <span>Населення</span><span>${pop(n.population)}</span>
      <span>Держборг</span><span class="${debtPct > 100 ? 'bad' : ''}">${debtPct}% ВВП</span>
      <span>Армія</span><span>${fmt(n.army)} тис. · якість ${n.armyQuality.toFixed(2)}</span>
      <span>Стабільність</span><span class="${n.stability < 35 ? 'bad' : n.stability > 65 ? 'good' : ''}">${Math.round(n.stability)} · підтримка ${Math.round(n.approval)}%</span>
      <span>Міжн. вплив</span><span>${d.influence}/100</span>
    </div>
    <h3>Союзники</h3><div>${chips(allies, 'good')}</div>
    <h3>Вороги</h3><div>${chips(enemies, 'bad')}</div>
    ${d.problems.length ? `<h3>Проблеми</h3>${d.problems.map((p) => `<div class="problem ${p.level}">${esc(p.text)}</div>`).join('')}` : ''}
    ${d.initiatives.length ? `<h3>Програми, що тривають</h3>${d.initiatives.map((i) => `<div class="small">${i.icon} ${esc(i.title)}${i.targetName ? ` → ${esc(i.targetName)}` : ''} <span class="muted">${i.elapsed}/${i.duration} міс.</span></div>`).join('')}` : ''}
    ${!mine && d.lastAssessment ? `<h3>Розвідка: оцінка їхнього уряду</h3><div class="small muted">${esc(d.lastAssessment)}</div>` : ''}
    <div class="cc-actions">
      ${!mine && n.alive ? `<button class="btn primary" id="cc-ask" ${ai ? '' : 'disabled'}>🧠 Звернутися до радника щодо ${esc(n.name)}</button>
        <button class="btn" id="cc-chat" ${ai ? '' : 'disabled'}>🗣 Переговори з лідером</button>
        <button class="btn" id="cc-more">📊 Детальніше</button>
        <button class="btn" data-quick="diplomatic_campaign" title="Тривала програма зближення">🕊 Зближення</button>
        <button class="btn" data-quick="trade_negotiation" title="Переговори про торговельну угоду">📦 Торгівля</button>` : `<button class="btn primary" id="cc-more">📊 Детальна статистика</button><button class="btn" id="cc-zoom">⌖ Показати на карті</button>`}
    </div>
    ${chatOpen && !mine ? chatBlock(d, n) : ''}`;

  $('#cc-close').addEventListener('click', closeCountry);
  $$('[data-goto]', card()).forEach((el) => el.addEventListener('click', () => { app.selected = el.dataset.goto; openCountry(el.dataset.goto); focusNation(el.dataset.goto); }));
  $('#cc-more')?.addEventListener('click', () => details(d));
  $('#cc-zoom')?.addEventListener('click', () => focusNation(id));
  $('#cc-ask')?.addEventListener('click', () => setFocus(id));
  $('#cc-chat')?.addEventListener('click', () => { chatOpen = !chatOpen; renderCountry(); });
  $$('[data-quick]', card()).forEach((b) => b.addEventListener('click', () => quick(b.dataset.quick, id)));
  if (chatOpen) bindChat(id);
}

function chatBlock(d, n) {
  return `<h3>Переговори з ${esc(n.leader.name)}</h3>
    <div class="chat" id="cc-chatlog">${d.chat.map((m) => `<div class="msg ${m.role === 'player' ? 'player' : 'advisor'}"><div class="meta">${m.role === 'player' ? 'Ви' : esc(n.leader.name)} · ${esc(m.date)}</div>${richText(m.text)}</div>`).join('') || '<p class="muted small">Розмова ще не починалася. Лідер відповідає від імені своєї держави і пам\'ятає попередні домовленості.</p>'}
    ${chatBusy ? `<div class="msg advisor thinking">${esc(n.leader.name)} обмірковує відповідь<span class="dots"></span></div>` : ''}</div>
    <form class="cmd-form" id="cc-chat-form"><textarea id="cc-chat-input" rows="2" placeholder="Ваше звернення до ${esc(n.leader.name)}…"></textarea><button class="send-btn" ${chatBusy ? 'disabled' : ''}>➤</button></form>`;
}

function bindChat(id) {
  const log = $('#cc-chatlog');
  if (log) log.scrollTop = log.scrollHeight;
  const input = $('#cc-chat-input');
  input?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#cc-chat-form').requestSubmit(); } });
  $('#cc-chat-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || chatBusy) return;
    chatBusy = true;
    renderCountry();
    try {
      const r = await api.chat(app.view.id, id, text);
      chatBusy = false;
      for (const o of r.outcomes ?? []) if (o.message || o.error) toast(o.message ?? o.error, o.ok ? 'ok' : 'err');
      setView(r.view);
    } catch (err) {
      chatBusy = false;
      toast(err.message, 'err');
      renderCountry();
    }
  });
}

async function quick(kind, target) {
  const k = app.meta.initiativeKinds[kind];
  const duration = kind === 'trade_negotiation' ? 6 : 12;
  if (!confirm(`${k.name} з державою ${app.view.nations[target].name} (${duration} міс.)?`)) return;
  try {
    const r = await api.startInitiative(app.view.id, { kind, target, duration, intensity: 'medium', title: null });
    toast(r.message, 'ok');
    setView(r.view);
  } catch (e) { toast(e.message, 'err'); }
}

function details(d) {
  const n = d.nation;
  const b = d.budget;
  const g = d.growth;
  const PART = { base: 'База', infrastructure: 'Інфраструктура', research: 'Наука', trade: 'Торгівля', sanctions: 'Санкції', initiatives: 'Програми та реформи', war: 'Війна', stability: 'Стабільність', tax: 'Податки', inflation: 'Інфляція', militaryBurden: 'Військові витрати', projects: 'Інвестпроєкти', shock: 'Випадкові чинники' };
  openModal(`<h2>${flag(n)} ${esc(n.name)} — детальна статистика</h2>
    <div class="grid2">
      <div><h3>Динаміка ВВП (10 років)</h3>${spark(n.history, 'gdp', '#d8aa58')}
        <h3>Стабільність</h3>${spark(n.history, 'stab', '#5c9ded')}
        <h3>Інфляція</h3>${spark(n.history, 'infl', '#e2675c')}</div>
      <div>${b ? `<h3>Бюджет (млрд $ на рік)</h3><div class="kv">
          <span>Доходи</span><span>${fmt(b.revenue)}</span><span>Витрати</span><span>${fmt(b.spending)}</span><span>Відсотки за боргом</span><span>${fmt(b.interest)}</span>
          <span>Баланс</span><span class="${b.balance < 0 ? 'bad' : 'good'}">${fmt(b.balance)}</span>
          <span>Податки</span><span>${Math.round(n.taxRate * 100)}% ВВП</span><span>Скарбниця</span><span>${fmt(n.treasury)}</span></div>
          <h3>Видатки</h3><div class="kv"><span>Армія</span><span>${fmt(b.items.military)}</span><span>Соцсфера</span><span>${fmt(b.items.welfare)}</span><span>Інфраструктура</span><span>${fmt(b.items.infrastructure)}</span><span>Наука</span><span>${fmt(b.items.research)}</span></div>` : ''}
        ${g ? `<h3>Чинники зростання ВВП, %</h3><div class="kv">${Object.entries(g.parts).filter(([, x]) => Math.abs(x) >= 0.05).map(([k, x]) => `<span>${PART[k] ?? k}</span><span class="${x < 0 ? 'bad' : 'good'}">${signed(x, 2)}</span>`).join('')}</div>` : ''}</div>
    </div>
    <div class="grid2">
      <div>${d.military ? `<h3>Армія</h3><div class="kv"><span>Чисельність</span><span>${fmt(n.army)} тис.</span><span>Якість</span><span>${n.armyQuality.toFixed(2)}</span><span>Флот</span><span>${fmt(n.navy)}</span><span>Технології</span><span>${n.techLevel.toFixed(1)}/10</span><span>Мобілізаційний резерв</span><span>${fmt(d.military.manpower)} тис.</span><span>Утримувана армія</span><span>${fmt(d.military.sustainable)} тис.</span><span>Втома від війни</span><span>${Math.round(n.warExhaustion)}</span></div>` : ''}</div>
      <div><h3>Найкращі та найгірші відносини</h3><div class="small">${d.relations.slice(0, 6).map((r) => `<div>${esc(r.name)} <span class="good">${r.value}</span></div>`).join('')}<hr style="border-color:var(--line)">${d.relations.slice(-6).map((r) => `<div>${esc(r.name)} <span class="bad">${r.value}</span></div>`).join('')}</div></div>
    </div>
    ${d.memory.digest ? `<h3>Пам'ять уряду</h3><div class="small" style="white-space:pre-wrap">${esc(d.memory.digest)}</div>` : ''}`);
}
