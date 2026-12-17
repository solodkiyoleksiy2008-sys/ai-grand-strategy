// Бічні панелі: держава, економіка, армія, дипломатія (з переговорами через Claude), накази, новини, AI.
import { api, cmd } from './api.js';
import { app, setView, toast, selectNation, renderMap } from './main.js';

export const GOV = {
  D: 'Парламентська демократія', P: 'Президентська республіка', A: 'Авторитарний режим', M: 'Абсолютна монархія',
  C: 'Комуністична держава', T: 'Теократія', J: 'Військова хунта', F: 'Фашистська диктатура', K: 'Конституційна монархія',
};
const SECTOR = { military: 'Армія', welfare: 'Соціальна сфера', infrastructure: 'Інфраструктура', research: 'Наука', industry: 'Промисловість' };
const TERMS = { white_peace: 'Білий мир (статус-кво)', annex_occupied: 'Анексія окупованого нами', capitulation: 'Вимога капітуляції' };
const PROPOSAL = { alliance: 'Військовий союз', trade: 'Торговельна угода', peace: 'Мир', join_war: 'Заклик до війни' };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function fmt(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(a >= 10000 ? 1 : 2)} трлн`.replace('.', ',');
  if (a >= 100) return String(Math.round(v));
  if (a >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const $ = (s) => document.querySelector(s);
const P = () => document.querySelector('#panel');

async function nationData(id) {
  const key = `${id}@${app.view.turn}`;
  if (!app.nationCache[key]) app.nationCache[key] = await api.nation(app.view.id, id);
  return app.nationCache[key];
}

/** Надіслати команду гравця на сервер (усе валідується там). */
export async function send(command, { okToast = true } = {}) {
  try {
    const r = await api.command(app.view.id, command);
    if (r.ok) {
      if (okToast) toast(r.message, 'ok');
    } else toast(r.error, 'err');
    setView(r.view, { quiet: true });
    return r;
  } catch (e) {
    toast(e.message, 'err');
    return { ok: false };
  }
}

export function renderPanel() {
  const v = app.view;
  if (!v) return;
  const fn = { nation: nationTab, economy: economyTab, military: militaryTab, diplomacy: diplomacyTab, orders: ordersTab, news: newsTab, ai: aiTab }[app.tab];
  const token = (app.renderToken = (app.renderToken ?? 0) + 1);
  Promise.resolve(fn(v, token)).catch((e) => { if (token === app.renderToken) P().innerHTML = `<p class="bad">${esc(e.message)}</p>`; });
}

function leaderCard(n) {
  return `<div class="leader"><div class="portrait" style="background:${n.color}">${esc(n.leader.name[0])}</div><div><b>${esc(n.leader.name)}</b><div class="muted">${esc(n.leader.title)} · ${esc(n.name)}</div><div class="traits">${n.leader.traits.map((t) => `<span class="trait">${esc(t)}</span>`).join('')}</div></div></div>`;
}

function spark(history, key, color) {
  if (!history?.length) return '';
  const vals = history.map((h) => h[key]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const w = 400, h = 60;
  const pts = vals.map((val, i) => `${(i / Math.max(vals.length - 1, 1)) * w},${h - 4 - ((val - lo) / Math.max(hi - lo, 1e-9)) * (h - 8)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2" points="${pts}"/></svg>`;
}

// ================= Держава =================
async function nationTab(v, token) {
  const id = app.selected ?? v.playerId;
  const d = await nationData(id);
  if (token !== app.renderToken) return;
  const n = d.nation;
  const mine = id === v.playerId;
  const rel = mine ? null : v.playerRelations[id];
  const wars = v.wars.filter((w) => w.attackers.includes(id) || w.defenders.includes(id));
  const terr = Object.values(v.territories).filter((t) => t.owner === id);
  P().innerHTML = `
    <h2 style="margin-top:0"><span class="flag" style="background:${n.color}"></span> ${esc(n.name)} ${mine ? '<span class="pill">ви</span>' : ''} ${n.alive ? '' : '<span class="pill bad">знищена</span>'}</h2>
    <div class="muted">${GOV[n.gov] ?? n.gov}${rel !== null ? ` · відносини з вами: <b class="${rel < -30 ? 'bad' : rel > 30 ? 'good' : ''}">${rel}</b>` : ''}</div>
    ${leaderCard(n)}
    <div class="kv">
      <span>ВВП</span><span>${fmt(n.gdp)} млрд $ (${n.growth > 0 ? '+' : ''}${n.growth}%/рік)</span>
      <span>Населення</span><span>${fmt(n.population)} млн</span>
      <span>ВВП на душу</span><span>${Math.round((n.gdp / Math.max(n.population, 0.01)) * 1000).toLocaleString('uk-UA')} $</span>
      <span>Скарбниця / борг</span><span>${fmt(n.treasury)} / ${fmt(n.debt)} млрд (${Math.round((n.debt / Math.max(n.gdp, 0.01)) * 100)}%)</span>
      <span>Інфляція</span><span>${n.inflation}%</span>
      <span>Стабільність / підтримка</span><span>${Math.round(n.stability)} / ${Math.round(n.approval)}</span>
      <span>Заворушення / втома від війни</span><span>${Math.round(n.unrest)} / ${Math.round(n.warExhaustion)}</span>
      <span>Армія</span><span>${fmt(n.army)} тис., якість ${n.armyQuality.toFixed(2)}, флот ${fmt(n.navy)}</span>
      <span>Технології</span><span>${n.techLevel.toFixed(2)} / 10 ${n.nuclear ? '· ☢️' : ''}</span>
      <span>Території</span><span>${terr.length}</span>
    </div>
    <h3>Динаміка ВВП (10 років)</h3>${spark(n.history, 'gdp', '#4fa3d1')}
    <h3>Стабільність</h3>${spark(n.history, 'stab', '#d9a441')}
    ${d.allies.length ? `<h3>Союзники</h3><div class="row">${d.allies.map((a) => `<a class="pill" href="#" data-sel="${a}">${esc(v.nations[a]?.name)}</a>`).join('')}</div>` : ''}
    ${wars.length ? `<h3>Війни</h3>${wars.map((w) => warItem(v, w, id)).join('')}` : ''}
    ${!mine && d.lastAssessment ? `<h3>Остання оцінка уряду (AI)</h3><div class="item">${esc(d.lastAssessment)}</div>` : ''}
    ${terr.length > 1 ? `<h3>Території</h3><div class="list">${terr.map((t) => `<div class="item row" style="justify-content:space-between"><span>${esc(t.name)} <span class="muted">${fmt(t.gdp)} млрд · ${fmt(t.population)} млн · заворушення ${Math.round(t.unrest)}${t.core !== t.owner ? ' · інша нація' : ''}</span></span>${mine && t.core !== t.owner ? `<button class="btn small" data-release="${t.id}">Надати незалежність</button>` : ''}</div>`).join('')}</div>` : ''}
    ${!mine ? `<div class="row" style="margin-top:12px"><button class="btn primary" id="go-dip">🤝 Дипломатія та переговори</button><button class="btn" id="go-mil">⚔️ Військові дії</button></div>` : ''}
    <h3>Пам'ять уряду</h3><div class="item" style="white-space:pre-wrap;font-size:12px;max-height:220px;overflow:auto">${esc(d.memory.digest || 'Поки що немає записів.')}</div>
  `;
  P().querySelectorAll('[data-sel]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); selectNation(a.dataset.sel); }));
  P().querySelectorAll('[data-release]').forEach((b) => b.addEventListener('click', () => {
    if (confirm('Надати цій території незалежність?')) send(cmd('release_territory', { territory: b.dataset.release }));
  }));
  $('#go-dip')?.addEventListener('click', () => switchTab('diplomacy'));
  $('#go-mil')?.addEventListener('click', () => switchTab('military'));
}

function switchTab(tab) {
  app.tab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  renderPanel();
}

function warItem(v, w, perspective) {
  const mineSide = w.attackers.includes(perspective);
  const score = mineSide ? w.score : -w.score;
  const front = w.front ? `<br>Фронт: ${esc(v.territories[w.front.territory]?.name)} — наступає ${esc(v.nations[w[w.front.side][0]]?.name)}, контроль ${Math.round(w.front.progress)}%` : '';
  return `<div class="item imp3"><b>${esc(w.name)}</b><br>
    Нападники: ${w.attackers.map((a) => esc(v.nations[a]?.name)).join(', ')}<br>Оборонці: ${w.defenders.map((a) => esc(v.nations[a]?.name)).join(', ')}<br>
    Рахунок для ${esc(v.nations[perspective]?.name)}: <b class="${score < 0 ? 'bad' : 'good'}">${Math.round(score)}</b> · ${w.months} міс.${front}
    <div class="bar"><i style="width:${(score + 100) / 2}%;background:${score < 0 ? '#e0605a' : '#5cbf7a'}"></i></div></div>`;
}

// ================= Економіка =================
async function economyTab(v, token) {
  const id = v.playerId;
  const d = await nationData(id);
  if (token !== app.renderToken) return;
  const n = d.nation;
  const b = d.budget;
  const g = d.growth;
  const growthNames = { base: 'Базове зростання', infrastructure: 'Інфраструктура', research: 'Наука', trade: 'Торгівля', sanctions: 'Санкції проти вас', war: 'Війна', stability: 'Стабільність', tax: 'Податки', inflation: 'Інфляція', militaryBurden: 'Військовий тягар', projects: 'Нацпрограми', shock: 'Кон\'юнктура' };
  P().innerHTML = `
    <h2 style="margin-top:0">Бюджет (річний)</h2>
    <div class="kv">
      <span>Доходи</span><span class="good">${fmt(b.revenue)} млрд $</span>
      <span>Видатки</span><span>${fmt(b.spending)} млрд $</span>
      <span>Обслуговування боргу</span><span>${fmt(b.interest)} млрд $</span>
      <span>Сальдо</span><span class="${b.balance < 0 ? 'bad' : 'good'}">${fmt(b.balance)} млрд $</span>
    </div>
    <h3>Податки та видатки (% ВВП)</h3>
    ${slider('tax', 'Податки', n.taxRate, 0.05, 0.6)}
    ${slider('military', 'Армія', n.spending.military, 0, 0.4)}
    ${slider('welfare', 'Соцсфера', n.spending.welfare, 0, 0.35)}
    ${slider('infrastructure', 'Інфраструктура', n.spending.infrastructure, 0, 0.12)}
    ${slider('research', 'Наука', n.spending.research, 0, 0.08)}
    <p class="muted" style="font-size:12px">Зміни застосовуються після відпускання повзунка. Вищі податки знижують підтримку та зростання; соцсфера підвищує стабільність; інфраструктура та наука прискорюють зростання.</p>
    <h3>Чинники зростання (${g.total > 0 ? '+' : ''}${g.total}%/рік)</h3>
    <div class="kv">${Object.entries(g.parts).map(([k, val]) => `<span>${growthNames[k] ?? k}</span><span class="${val < 0 ? 'bad' : val > 0 ? 'good' : ''}">${val > 0 ? '+' : ''}${val.toFixed(2)}</span>`).join('')}</div>
    <h3>Національна програма (12 міс.)</h3>
    <div class="row"><select id="inv-sector">${['infrastructure', 'industry', 'research', 'welfare'].map((s) => `<option value="${s}">${SECTOR[s]}</option>`).join('')}</select>
      <input id="inv-amount" type="number" min="0.1" step="0.1" value="${Math.max(0.1, +(n.gdp * 0.01).toFixed(1))}"> млрд $ <button class="btn" id="inv-go">Запустити</button></div>
    ${n.projects?.length ? `<div class="muted">Активні: ${n.projects.map((p) => `${SECTOR[p.sector]} ${fmt(p.amount)} (${p.monthsLeft} міс.)`).join(', ')}</div>` : ''}
    <h3>Внутрішня політика</h3>
    <div class="row"><input id="prop-amount" type="number" min="0.1" step="0.1" value="${Math.max(0.1, +(n.gdp * 0.003).toFixed(1))}"> млрд $ <button class="btn" id="prop-go">📢 Пропагандистська кампанія</button></div>
    <div class="row"><button class="btn danger" id="crack-go">🚔 Репресії проти опозиції</button></div>
    <div class="row"><select id="gov-sel">${Object.entries(GOV).filter(([k]) => k !== n.gov).map(([k, val]) => `<option value="${k}">${val}</option>`).join('')}</select><button class="btn" id="gov-go">🏛️ Змінити державний устрій</button></div>
  `;
  P().querySelectorAll('input[type=range]').forEach((r) => {
    r.addEventListener('input', () => { r.parentElement.querySelector('output').textContent = pct(Number(r.value)); });
    r.addEventListener('change', () => {
      const val = Number(r.value);
      send(r.dataset.key === 'tax' ? cmd('set_tax', { amount: val }) : cmd('set_spending', { sector: r.dataset.key, amount: val }), { okToast: false });
    });
  });
  $('#inv-go').addEventListener('click', () => send(cmd('invest', { sector: $('#inv-sector').value, amount: Number($('#inv-amount').value) })));
  $('#prop-go').addEventListener('click', () => send(cmd('propaganda', { amount: Number($('#prop-amount').value) })));
  $('#crack-go').addEventListener('click', () => confirm('Репресії знизять підтримку та зіпсують відносини з демократіями. Продовжити?') && send(cmd('crackdown')));
  $('#gov-go').addEventListener('click', () => confirm('Зміна устрою знизить стабільність на 15. Продовжити?') && send(cmd('change_government', { gov: $('#gov-sel').value })));
}

function slider(key, label, val, min, max) {
  return `<div class="slider"><span>${label}</span><input type="range" data-key="${key}" min="${min}" max="${max}" step="0.001" value="${val}"><output>${pct(val)}</output></div>`;
}

// ================= Армія =================
async function militaryTab(v, token) {
  const me = v.playerId;
  const d = await nationData(me);
  if (token !== app.renderToken) return;
  const n = d.nation;
  const m = d.military;
  const target = app.selected && app.selected !== me ? v.nations[app.selected] : null;
  const myWars = v.wars.filter((w) => w.attackers.includes(me) || w.defenders.includes(me));
  const targetTerr = target ? Object.values(v.territories).filter((t) => t.owner === target.id) : [];
  const enemyOf = (w) => (w.attackers.includes(me) ? w.defenders[0] : w.attackers[0]);
  P().innerHTML = `
    <h2 style="margin-top:0">Збройні сили</h2>
    <div class="kv">
      <span>Чисельність</span><span>${fmt(n.army)} тис.</span>
      <span>Якість / технології</span><span>${n.armyQuality.toFixed(2)} / ${n.techLevel.toFixed(2)}</span>
      <span>Флот</span><span>${fmt(n.navy)}</span>
      <span>Мобілізаційний ліміт</span><span>${fmt(m.manpower)} тис.</span>
      <span>Утримувана армія (за бюджетом)</span><span class="${n.army > m.sustainable ? 'bad' : ''}">${fmt(m.sustainable)} тис.</span>
      <span>Вартість 10 тис. призовників</span><span>${fmt(m.recruitCostPer10k)} млрд $</span>
    </div>
    <p class="muted" style="font-size:12px">Якщо армія більша за утримувану — її якість падає. Підвищіть військовий бюджет у вкладці «Економіка».</p>
    <div class="row"><input id="rec-n" type="number" min="1" step="1" value="10"> тис. <button class="btn" id="rec-go">Мобілізувати</button><button class="btn" id="dem-go">Демобілізувати</button></div>
    <h3>Ваші війни</h3>
    ${myWars.length ? myWars.map((w) => `${warItem(v, w, me)}<div class="row"><select data-terms="${w.id}">${Object.entries(TERMS).map(([k, val]) => `<option value="${k}">${val}</option>`).join('')}</select><button class="btn small" data-peace="${enemyOf(w)}" data-war="${w.id}">🕊️ Запропонувати мир</button></div>`).join('') : '<p class="muted">Ви не воюєте.</p>'}
    ${myWars.length && d.allies.length ? `<h3>Покликати союзників</h3><div class="row">${d.allies.filter((a) => !myWars.some((w) => w.attackers.includes(a) || w.defenders.includes(a))).map((a) => `<button class="btn small" data-cta="${a}">📯 ${esc(v.nations[a].name)}</button>`).join('') || '<span class="muted">Усі союзники вже воюють.</span>'}</div>` : ''}
    <h3>Оголошення війни</h3>
    ${target ? `<div class="item">Ціль: <b>${esc(target.name)}</b> — армія ${fmt(target.army)} тис. (якість ${target.armyQuality.toFixed(2)}), союзники: ${esc(v.treaties.filter((t) => t.type === 'alliance' && t.members.includes(target.id)).flatMap((t) => t.members).filter((x) => x !== target.id).map((x) => v.nations[x]?.name).filter((x, i, a) => a.indexOf(x) === i).slice(0, 8).join(', ') || 'немає')}${target.nuclear ? ' · ☢️ ядерна держава' : ''}</div>
      <div class="row">Ціль війни: <select id="war-goal"><option value="">— без конкретної цілі —</option>${targetTerr.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
      <div class="row"><input id="war-cb" placeholder="Casus belli (привід)" style="flex:1"><button class="btn danger" id="war-go">⚔️ Оголосити війну</button></div>`
    : '<p class="muted">Оберіть державу на карті, щоб оголосити їй війну.</p>'}
  `;
  $('#rec-go').addEventListener('click', () => send(cmd('recruit', { amount: Number($('#rec-n').value) })));
  $('#dem-go').addEventListener('click', () => send(cmd('demobilize', { amount: Number($('#rec-n').value) })));
  P().querySelectorAll('[data-peace]').forEach((b) => b.addEventListener('click', () => {
    const terms = P().querySelector(`[data-terms="${b.dataset.war}"]`).value;
    send(cmd('propose_peace', { target: b.dataset.peace, terms }));
  }));
  P().querySelectorAll('[data-cta]').forEach((b) => b.addEventListener('click', () => send(cmd('call_to_arms', { target: b.dataset.cta }))));
  $('#war-go')?.addEventListener('click', () => {
    if (!confirm(`Оголосити війну державі ${target.name}? Це має серйозні наслідки.`)) return;
    send(cmd('declare_war', { target: target.id, territory: $('#war-goal').value || null, reason: $('#war-cb').value || null }));
  });
}

// ================= Дипломатія =================
async function diplomacyTab(v, token) {
  const me = v.playerId;
  const id = app.selected ?? me;
  if (id === me) return inboxView(v, token);
  const d = await nationData(id);
  if (token !== app.renderToken) return;
  const n = d.nation;
  const rel = v.playerRelations[id] ?? 0;
  const tr = v.treaties.filter((t) => t.members.includes(me) && t.members.includes(id));
  const allied = tr.some((t) => t.type === 'alliance');
  const trade = tr.some((t) => t.type === 'trade');
  const sanctioning = v.treaties.some((t) => t.type === 'sanctions' && t.members[0] === me && t.members[1] === id);
  const sanctioned = v.treaties.some((t) => t.type === 'sanctions' && t.members[0] === id && t.members[1] === me);
  const pending = v.proposals.filter((p) => p.from === me && p.to === id);
  P().innerHTML = `
    <h2 style="margin-top:0"><span class="flag" style="background:${n.color}"></span> ${esc(n.name)}</h2>
    ${leaderCard(n)}
    <div class="kv">
      <span>Відносини</span><span class="${rel < -30 ? 'bad' : rel > 30 ? 'good' : ''}">${rel}</span>
      <span>Договори</span><span>${tr.filter((t) => t.type !== 'sanctions').map((t) => esc(t.name ?? t.type)).join(', ') || 'немає'}</span>
      <span>Санкції</span><span>${sanctioning ? 'ви → їх ' : ''}${sanctioned ? 'вони → вас' : ''}${!sanctioning && !sanctioned ? 'немає' : ''}</span>
      <span>Прогноз радників</span><span class="muted">союз: ${d.proposalHint.alliance ? 'ймовірно так' : 'ймовірно ні'}; торгівля: ${d.proposalHint.trade ? 'так' : 'ні'}</span>
    </div>
    ${pending.length ? `<div class="item">Очікують відповіді: ${pending.map((p) => PROPOSAL[p.type]).join(', ')}${v.ai.available && v.settings.aiEnabled ? ` — лідер ухвалить рішення (${v.ai.providerName})` : ''}</div>` : ''}
    <h3>Дії</h3>
    <div class="row">
      <button class="btn small" data-act="gesture+">🤝 Дружній жест</button>
      <button class="btn small" data-act="gesture-">😠 Ворожа заява</button>
      ${allied ? '<button class="btn small danger" data-act="break_alliance">Розірвати союз</button>' : '<button class="btn small" data-act="propose_alliance">Запропонувати союз</button>'}
      ${trade ? '<button class="btn small" data-act="cancel_trade">Розірвати торгівлю</button>' : '<button class="btn small" data-act="propose_trade">Торговельна угода</button>'}
      ${sanctioning ? '<button class="btn small" data-act="lift_sanctions">Зняти санкції</button>' : '<button class="btn small" data-act="impose_sanctions">Санкції</button>'}
    </div>
    <div class="row"><input id="aid-n" type="number" min="0.1" step="0.1" value="1"> млрд $ <button class="btn small" id="aid-go">💵 Надати допомогу</button></div>
    <div class="row"><input id="dip-note" placeholder="Супровідний текст до жесту / пропозиції (необов'язково)" style="flex:1"></div>
    <h3>Переговори з лідером ${v.ai.available ? `(${v.ai.providerName})` : ''}</h3>
    ${v.ai.available ? `<div class="chat" id="chat">${d.chat.map(msgHtml).join('') || '<p class="muted">Напишіть перше повідомлення. Лідер відповідатиме відповідно до інтересів своєї держави, пам\'яті та характеру — і може діяти за результатами розмови.</p>'}</div>
      <textarea id="chat-in" rows="3" placeholder="Ваше повідомлення лідерові…"></textarea>
      <div class="row"><button class="btn primary" id="chat-go">Надіслати</button><span id="chat-status" class="muted"></span></div>`
    : '<p class="muted">Переговори в довільній формі потребують AI (ключ Gemini або Claude у файлі .env). Офіційні дипломатичні дії вище працюють і без нього.</p>'}
  `;
  const note = () => $('#dip-note').value.trim() || null;
  P().querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.act;
    if (a === 'gesture+') return send(cmd('diplomatic_gesture', { target: id, amount: 10, reason: note() }));
    if (a === 'gesture-') return send(cmd('diplomatic_gesture', { target: id, amount: -10, reason: note() }));
    if (a === 'break_alliance' && !confirm('Розірвати союз?')) return;
    send(cmd(a, { target: id, reason: note() }));
  }));
  $('#aid-go').addEventListener('click', () => send(cmd('send_aid', { target: id, amount: Number($('#aid-n').value) })));
  const chatBox = $('#chat');
  if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;
  $('#chat-go')?.addEventListener('click', async () => {
    const text = $('#chat-in').value.trim();
    if (!text) return;
    const btn = $('#chat-go');
    btn.disabled = true;
    app.busyAction = true;
    $('#chat-status').textContent = `${n.leader.name} обмірковує відповідь…`;
    $('#chat-status').classList.add('loading');
    chatBox.insertAdjacentHTML('beforeend', msgHtml({ role: 'player', text, date: v.dateLabel }));
    chatBox.scrollTop = chatBox.scrollHeight;
    try {
      const r = await api.chat(v.id, id, text);
      const lines = (r.outcomes ?? []).map((o) => (o.ok ? `✔ ${o.message}` : `✖ ${o.error}`));
      setView(r.view, { quiet: false });
      if (lines.length) toast(lines.join('\n'));
    } catch (e) {
      toast(e.message, 'err');
      $('#chat-status').textContent = '';
    } finally {
      app.busyAction = false;
    }
  });
}

function msgHtml(m) {
  return `<div class="msg ${m.role} ${m.tone ?? ''}">${esc(m.text)}<span class="t">${esc(m.date ?? '')}${m.tone ? ` · ${({ friendly: 'дружньо', neutral: 'нейтрально', cold: 'холодно', hostile: 'вороже' })[m.tone]}` : ''}</span></div>`;
}

async function inboxView(v) {
  const me = v.playerId;
  const incoming = v.proposals.filter((p) => p.to === me);
  const outgoing = v.proposals.filter((p) => p.from === me);
  const rels = Object.entries(v.playerRelations).sort((a, b) => b[1] - a[1]);
  const myTreaties = v.treaties.filter((t) => t.members.includes(me));
  P().innerHTML = `
    <h2 style="margin-top:0">📨 Вхідні пропозиції</h2>
    ${incoming.length ? incoming.map((p) => `<div class="item"><b>${esc(v.nations[p.from]?.name)}</b>: ${PROPOSAL[p.type]}${p.terms ? ` — ${TERMS[p.terms]}` : ''}${p.text ? `<br><i>«${esc(p.text)}»</i>` : ''}
      <div class="row"><button class="btn small primary" data-resp="${p.id}" data-acc="1">Прийняти</button><button class="btn small" data-resp="${p.id}" data-acc="0">Відхилити</button></div></div>`).join('') : '<p class="muted">Немає.</p>'}
    <h3>Надіслані</h3>
    ${outgoing.length ? outgoing.map((p) => `<div class="item">${esc(v.nations[p.to]?.name)}: ${PROPOSAL[p.type]}${p.terms ? ` — ${TERMS[p.terms]}` : ''} <span class="muted">(очікує)</span></div>`).join('') : '<p class="muted">Немає.</p>'}
    <h3>Ваші договори</h3>
    <div class="list">${myTreaties.map((t) => `<div class="item">${({ alliance: '🛡️', trade: '📦', sanctions: '🚫' })[t.type]} ${esc(t.name ?? (t.type === 'sanctions' ? `Санкції: ${v.nations[t.members[0]]?.name} → ${v.nations[t.members[1]]?.name}` : t.type))} <span class="muted">${t.members.length > 2 ? `(${t.members.length} учасників)` : ''}</span></div>`).join('') || '<p class="muted">Немає.</p>'}</div>
    <h3>Відносини</h3>
    <p class="muted" style="font-size:12px">Оберіть державу на карті, щоб вести переговори.</p>
    <div class="list">${[...rels.slice(0, 10), ...rels.slice(-10)].map(([id, r]) => `<div class="item row" style="justify-content:space-between;cursor:pointer" data-sel="${id}"><span><span class="flag" style="background:${v.nations[id].color}"></span> ${esc(v.nations[id].name)}</span><b class="${r < -30 ? 'bad' : r > 30 ? 'good' : ''}">${r}</b></div>`).join('')}</div>
  `;
  P().querySelectorAll('[data-resp]').forEach((b) => b.addEventListener('click', () => send(cmd('respond_proposal', { proposal_id: b.dataset.resp, accept: b.dataset.acc === '1' }))));
  P().querySelectorAll('[data-sel]').forEach((x) => x.addEventListener('click', () => selectNation(x.dataset.sel)));
}

// ================= Накази (Claude) =================
function ordersTab(v) {
  P().innerHTML = `
    <h2 style="margin-top:0">📜 Накази уряду</h2>
    <p class="muted">Опишіть політику природною мовою — AI перетворить її на конкретні дії, рушій гри перевірить кожну з них перед застосуванням.</p>
    ${v.ai.available ? `<textarea id="ord-in" rows="5" placeholder="Напр.: Провести податкову реформу для середнього класу, збільшити фінансування науки та запропонувати торговельні угоди сусідам."></textarea>
    <div class="row"><button class="btn primary" id="ord-go">Віддати наказ</button><span id="ord-status" class="muted"></span></div>
    <div id="ord-result">${app.lastOrder ?? ''}</div>` : '<p class="bad">Потрібен AI (ключ Gemini або Claude у файлі .env). Без нього використовуйте вкладки «Економіка», «Армія», «Дипломатія».</p>'}
  `;
  $('#ord-go')?.addEventListener('click', async () => {
    const text = $('#ord-in').value.trim();
    if (!text) return;
    $('#ord-go').disabled = true;
    app.busyAction = true;
    $('#ord-status').textContent = 'Уряд опрацьовує наказ…';
    $('#ord-status').classList.add('loading');
    try {
      const r = await api.orders(v.id, text);
      app.lastOrder = `<div class="item"><b>${({ feasible: '✅ Виконується', partial: '⚠️ Частково', impossible: '⛔ Неможливо' })[r.feasibility]}</b><br><i>${esc(r.interpretation)}</i><p>${esc(r.narrative)}</p>${r.refusal_reason ? `<p class="bad">${esc(r.refusal_reason)}</p>` : ''}
        <div class="outcomes">${r.results.map((x) => (x.ok ? `✔ ${esc(x.message)}` : `✖ ${esc(x.command.type)}: ${esc(x.error)}`)).join('<br>')}</div></div>`;
      setView(r.view);
    } catch (e) {
      toast(e.message, 'err');
      $('#ord-go').disabled = false;
      $('#ord-status').textContent = '';
    } finally {
      app.busyAction = false;
    }
  });
}

// ================= Новини =================
function newsTab(v) {
  const filter = app.newsFilter ?? 'important';
  const me = v.playerId;
  const events = v.events.filter((e) => (filter === 'mine' ? e.nations?.includes(me) : filter === 'important' ? e.importance >= 2 : e.importance >= 1)).slice().reverse();
  P().innerHTML = `
    <h2 style="margin-top:0">🗞️ Світова хроніка ${v.ai.available ? `(${v.ai.providerName})` : ''}</h2>
    <div class="list">${v.news.slice().reverse().slice(0, 8).map((a) => `<div class="news-card"><div class="t muted">${a.date.month}.${a.date.year} · ${esc(a.category)}</div><h4>${esc(a.headline)}</h4><p>${esc(a.body)}</p></div>`).join('') || `<p class="muted">${v.ai.available ? `Хроніка з'являється кожні ${v.settings.chronicleInterval} міс. або на вимогу у вкладці AI.` : 'Аналітична хроніка потребує AI (ключ Gemini або Claude).'}</p>`}</div>
    <h3>Стрічка подій</h3>
    <div class="row">${['important', 'all', 'mine'].map((f) => `<button class="btn small ${f === filter ? 'primary' : ''}" data-f="${f}">${({ important: 'Важливі', all: 'Усі', mine: 'Мої' })[f]}</button>`).join('')}</div>
    <div class="list">${events.slice(0, 80).map((e) => `<div class="item imp${e.importance}"><div class="t">${e.date.month}.${e.date.year}</div>${esc(e.text)}</div>`).join('') || '<p class="muted">Подій ще немає.</p>'}</div>
  `;
  P().querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { app.newsFilter = b.dataset.f; renderPanel(); }));
}

// ================= AI =================
async function aiTab(v, token) {
  const id = app.selected ?? v.playerId;
  const d = id !== v.playerId ? await nationData(id) : null;
  if (token !== app.renderToken) return;
  const s = v.settings;
  P().innerHTML = `
    <h2 style="margin-top:0">🧠 ${esc(v.ai.providerName)} AI</h2>
    <div class="kv">
      <span>Стан</span><span class="${v.ai.available ? 'good' : 'bad'}">${v.ai.available ? 'підключено' : 'немає ключа API на сервері'}</span>
      <span>Модель</span><span>${esc(v.ai.model ?? '—')}${v.ai.free ? ' (безкоштовно, денний ліміт)' : ''}</span>
      <span>Викликів / помилок</span><span>${v.ai.usage.calls} / ${v.ai.usage.failures}</span>
      <span>Токени (вх./вих.)</span><span>${v.ai.usage.inputTokens} / ${v.ai.usage.outputTokens}</span>
    </div>
    <h3>Налаштування</h3>
    <div class="row"><label><input type="checkbox" id="ai-on" ${s.aiEnabled ? 'checked' : ''}> Автоматичні рішення AI-держав</label></div>
    <div class="row">Стратегічний хід кожні <input type="number" id="ai-int" min="1" max="24" value="${s.aiInterval}" style="width:60px"> міс., держав за хід <input type="number" id="ai-cnt" min="1" max="10" value="${s.aiNationsPerTurn}" style="width:60px"></div>
    <div class="row">Хроніка кожні <input type="number" id="ai-chr" min="3" max="36" value="${s.chronicleInterval}" style="width:60px"> міс. <button class="btn small" id="ai-save">Застосувати</button></div>
    <div class="row"><button class="btn primary" id="ai-force" ${v.ai.available ? '' : 'disabled'}>Запустити стратегічний хід і хроніку зараз</button></div>
    <h3>Фонові завдання</h3>
    <div class="list">${v.ai.jobs.slice().reverse().map((j) => `<div class="item"><b>${esc(j.label)}</b> — ${({ running: '⏳ виконується', done: '✅ готово', error: '❌ помилка' })[j.status]}${j.error ? `<br><span class="bad">${esc(j.error)}</span>` : ''}</div>`).join('') || '<p class="muted">Немає.</p>'}</div>
    <h3>Журнал викликів</h3>
    <div class="list">${v.ai.log.slice().reverse().map((l) => `<div class="item"><span class="${l.ok ? 'good' : 'bad'}">${l.ok ? '✔' : '✖'}</span> ${esc(l.label)} · ${l.ms} мс${l.usage ? ` · ${l.usage.in}/${l.usage.out} ток.` : ''}${l.error ? `<br><span class="bad">${esc(l.error)}</span>` : ''}</div>`).join('') || '<p class="muted">Порожньо.</p>'}</div>
    ${d ? `<h3>Довготривала пам'ять: ${esc(d.nation.name)}</h3><div class="item" style="white-space:pre-wrap;font-size:12px">${esc(d.memory.digest || '—')}</div>` : ''}
  `;
  $('#ai-save').addEventListener('click', async () => {
    try {
      await api.settings(v.id, { aiEnabled: $('#ai-on').checked, aiInterval: Number($('#ai-int').value), aiNationsPerTurn: Number($('#ai-cnt').value), chronicleInterval: Number($('#ai-chr').value) });
      setView(await api.state(v.id), { quiet: true });
      toast('Налаштування збережено.', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
  $('#ai-on').addEventListener('change', () => $('#ai-save').click());
  $('#ai-force').addEventListener('click', async () => {
    try {
      const r = await api.aiTurn(v.id);
      toast(`Запущено: ${r.started.join('; ') || 'нічого (завдання вже виконуються)'}`);
      setView(await api.state(v.id), { quiet: true });
    } catch (e) { toast(e.message, 'err'); }
  });
}

export { renderMap };
