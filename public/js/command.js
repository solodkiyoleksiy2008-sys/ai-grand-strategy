// Ліва панель «Дії» — центр управління державою через AI-радника.
// Вкладки: Радник (розмова, стратегічний аналіз, плани із затвердженням), Програми (тривалі ініціативи),
// Хроніка (стрічка подій, аналітика, повернення в минуле), Пропозиції (вхідні дипломатичні пропозиції).
import { api, cmd } from './api.js';
import { app, setView, setSpeed, rewindTo, selectNation } from './main.js';
import { $, $$, esc, fmt, dateText, capital, flag, richText, toast, PROPOSAL, TERMS } from './util.js';

let tab = 'advisor';
const ui = { suggOpen: true, openSugg: new Set(), openActs: new Set(), pending: null, filter: 'all', newProg: false };

export function initCommand() {
  $$('#cmd-tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.addEventListener('cmd-tab', (e) => setTab(e.detail));
  const input = $('#cmd-input');
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#cmd-form').requestSubmit(); }
  });
  $('#cmd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text) sendToAdvisor(text);
  });
}

function autosize() {
  const t = $('#cmd-input');
  t.style.height = 'auto';
  t.style.height = `${Math.min(140, t.scrollHeight)}px`;
}

export function setTab(t) {
  tab = t;
  $$('#cmd-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  renderCommand();
}

/** Звернення до радника щодо конкретної держави (з картки держави). */
export function setFocus(id) {
  app.focus = id;
  setTab('advisor');
  renderFocus();
  $('#cmd-input').focus();
}
function renderFocus() {
  const chip = $('#focus-chip');
  const n = app.focus && app.view?.nations[app.focus];
  chip.classList.toggle('hidden', !n);
  if (!n) return;
  chip.innerHTML = `${flag(n)} Щодо: <b>${esc(n.name)}</b><button title="Прибрати">✕</button>`;
  chip.querySelector('button').addEventListener('click', () => { app.focus = null; renderFocus(); });
}

export function renderCommand() {
  const v = app.view;
  if (!v) return;
  const incoming = v.proposals.filter((p) => p.to === v.playerId).length;
  $('#b-inbox').textContent = incoming || '';
  $('#b-programs').textContent = v.initiatives.filter((i) => i.status === 'active').length || '';
  $('#cmd-send').disabled = app.busy || !v.ai.available;
  $('#cmd-input').placeholder = v.ai.available ? 'Введіть вашу дію або питання радникові…' : 'AI-радник недоступний: потрібен ключ AI';
  renderFocus();
  const body = $('#cmd-body');
  const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  const prevScroll = body.scrollTop;
  ({ advisor: advisorTab, programs: programsTab, timeline: timelineTab, inbox: inboxTab })[tab](v, body);
  if (tab === 'advisor') { if (atBottom || ui.scrollDown) body.scrollTop = body.scrollHeight; else body.scrollTop = prevScroll; ui.scrollDown = false; }
  else body.scrollTop = Math.min(prevScroll, body.scrollHeight);
}

// ================= Радник =================
function advisorTab(v, body) {
  const adv = v.advisor;
  const me = v.nations[v.playerId];
  let html = '';
  if (!v.ai.available) {
    html += `<div class="card"><b>AI-радник недоступний</b><p class="muted small">Щоб керувати державою через радника, потрібен ключ AI: безкоштовний Google Gemini або Claude. Запустіть гру через файл запуску ще раз і оберіть варіант, або впишіть ключ у файл <code>.env</code>.</p>
      <p class="small">Без AI ви все одно можете запускати державні програми й переговори вручну — вкладка <b>«Програми»</b>.</p></div>`;
  }
  // Стратегічний аналіз
  if (v.ai.available) {
    const s = adv.suggestions;
    html += `<div class="section-head ${ui.suggOpen ? '' : 'collapsed'}" id="sugg-head">Стратегічний аналіз ШІ ${s ? `<span class="muted small">· ${esc(dateText(s.date))}</span>` : ''}
      <button class="icon-btn" id="sugg-refresh" title="Оновити аналіз" ${app.busy ? 'disabled' : ''}>↻</button><span class="chev">▾</span></div>`;
    if (ui.suggOpen) {
      if (ui.pending === 'suggestions') html += '<div class="msg advisor thinking">Радник аналізує становище держави<span class="dots"></span></div>';
      else if (s) {
        html += `<div class="small muted">${esc(s.situation)}</div>`;
        html += s.items.map((it, i) => `<div class="sugg ${ui.openSugg.has(i) ? 'open' : ''}" data-i="${i}">
          <div class="st"><span>${esc(it.title)}</span><span class="chev">›</span></div>
          <div class="sb">${esc(it.rationale)}<div class="row"><button class="btn small primary" data-order="${i}">Доручити радникові</button><button class="btn small" data-edit="${i}">✎ Змінити</button></div></div></div>`).join('');
      } else html += '<p class="muted small">Натисніть ↻, щоб радник проаналізував становище і запропонував напрями дій.</p>';
    }
  }
  // Розмова
  const plans = Object.fromEntries(adv.plans.map((p) => [p.id, p]));
  const msgs = adv.messages;
  if (msgs.length) html += '<div class="section-head" style="cursor:default;margin-top:6px">Рішення та накази</div>';
  else if (v.ai.available) {
    html += `<div class="msg advisor"><div class="meta">Радник · ${esc(capital(dateText(v.date)))}</div>
      <p>${esc(me.leader.name)}, апарат уряду готовий до роботи. Опишіть, чого ви хочете досягти — від одного рішення до стратегії на десятиліття.</p>
      <p class="muted small">Наприклад: «Почни переговори з Польщею про оборонний союз», «Збільш фінансування освіти на 15%, але без дефіциту», «Проведи засідання уряду щодо економічної кризи».</p></div>`;
  }
  for (const m of msgs) {
    const who = m.role === 'player' ? me.leader.name : m.role === 'advisor' ? 'Радник' : 'Уряд';
    const focus = m.focus ? ` · щодо ${esc(v.nations[m.focus]?.name ?? m.focus)}` : '';
    html += `<div class="msg ${m.role}"><div class="meta">${esc(who)} · ${esc(capital(dateText(m.date)))}${focus}</div>${m.role === 'system' ? esc(m.text) : richText(m.text)}</div>`;
    if (m.role === 'advisor' && m.planId && plans[m.planId]) html += planCard(plans[m.planId]);
  }
  if (ui.pending === 'advisor') html += `<div class="msg player"><div class="meta">${esc(me.leader.name)}</div>${richText(ui.pendingText)}</div><div class="msg advisor thinking">Радник аналізує ситуацію та готує план<span class="dots"></span></div>`;
  body.innerHTML = html;

  $('#sugg-head')?.addEventListener('click', (e) => { if (e.target.id !== 'sugg-refresh') { ui.suggOpen = !ui.suggOpen; renderCommand(); } });
  $('#sugg-refresh')?.addEventListener('click', loadSuggestions);
  $$('.sugg .st', body).forEach((el) => el.addEventListener('click', () => {
    const i = Number(el.parentElement.dataset.i);
    if (ui.openSugg.has(i)) ui.openSugg.delete(i); else ui.openSugg.add(i);
    el.parentElement.classList.toggle('open');
  }));
  $$('[data-order]', body).forEach((b) => b.addEventListener('click', () => sendToAdvisor(adv.suggestions.items[Number(b.dataset.order)].order)));
  $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () => {
    $('#cmd-input').value = adv.suggestions.items[Number(b.dataset.edit)].order;
    autosize();
    $('#cmd-input').focus();
  }));
  bindPlans(body);
}

function planCard(p) {
  const pending = p.status === 'pending';
  const statusText = { pending: '', approved: 'затверджено', partial: 'частково', rejected: 'відхилено', expired: 'застарів' }[p.status];
  const acts = p.actions.map((a) => {
    const ok = a.check?.ok !== false;
    const meta = a.type === 'initiative' && a.initiative
      ? `Програма · ${esc(a.kindName ?? '')} · ${a.initiative.duration} міс.${a.monthlyCost != null ? ` · ${fmt(a.monthlyCost)} млрд $/міс.` : ''}${a.initiative.target ? ` · ${esc(app.view.nations[a.initiative.target]?.name ?? a.initiative.target)}` : ''}`
      : 'Миттєве рішення';
    return `<div class="act ${a.status} ${ui.openActs.has(a.id) ? 'open' : ''}" data-act="${a.id}">
      ${pending ? `<input type="checkbox" ${ok ? 'checked' : 'disabled'} data-pick="${a.id}">` : `<span>${a.icon ?? '•'}</span>`}
      <div style="flex:1">
        <div class="at" data-toggle="${a.id}">${pending ? `${a.icon ?? '•'} ` : ''}${esc(a.title)}</div>
        <div class="am">${meta}</div>
        <div class="ad">${esc(a.description)}</div>
        ${!ok && pending ? `<div class="err">Неможливо: ${esc(a.check.error)}</div>` : ''}
        ${a.result && !pending ? `<div class="am ${a.status === 'failed' ? 'bad' : ''}">${esc(a.result)}</div>` : ''}
      </div></div>`;
  }).join('');
  const feasible = p.actions.filter((a) => a.check?.ok !== false).length;
  return `<div class="plan" data-plan="${p.id}">
    <h4>📋 ${esc(p.title)} ${statusText ? `<span class="status-tag ${p.status}">${statusText}</span>` : ''}</h4>
    <div class="sum">${esc(p.summary)}</div>
    ${acts}
    ${pending ? `<div class="row"><button class="btn primary small" data-approve="${p.id}" ${feasible ? '' : 'disabled'}>✓ Затвердити вибране</button><button class="btn small" data-reject="${p.id}">✕ Відхилити</button><span class="muted small">Натисніть на захід, щоб побачити деталі</span></div>` : ''}
  </div>`;
}

function bindPlans(root) {
  $$('[data-toggle]', root).forEach((el) => el.addEventListener('click', () => {
    const id = el.dataset.toggle;
    if (ui.openActs.has(id)) ui.openActs.delete(id); else ui.openActs.add(id);
    el.closest('.act').classList.toggle('open');
  }));
  $$('[data-approve]', root).forEach((b) => b.addEventListener('click', async () => {
    const planEl = b.closest('.plan');
    const ids = $$('[data-pick]', planEl).filter((c) => c.checked).map((c) => c.dataset.pick);
    if (!ids.length) { toast('Оберіть хоча б один захід.', 'err'); return; }
    b.disabled = true;
    try {
      const r = await api.decidePlan(app.view.id, b.dataset.approve, true, ids);
      const ok = r.results.filter((x) => x.ok).length;
      toast(`План затверджено: виконано ${ok} з ${r.results.length} заходів.`, ok === r.results.length ? 'ok' : 'err');
      ui.scrollDown = true;
      setView(r.view);
    } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  }));
  $$('[data-reject]', root).forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await api.decidePlan(app.view.id, b.dataset.reject, false);
      setView(r.view, { quiet: true });
    } catch (e) { toast(e.message, 'err'); }
  }));
}

export async function sendToAdvisor(text) {
  if (app.busy) return;
  const v = app.view;
  if (!v.ai.available) { toast('AI-радник недоступний: потрібен ключ AI.', 'err'); return; }
  const prevSpeed = app.speed;
  setSpeed(0);
  app.busy = true;
  ui.pending = 'advisor';
  ui.pendingText = text;
  ui.scrollDown = true;
  tab = 'advisor';
  $$('#cmd-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'advisor'));
  $('#cmd-input').value = '';
  autosize();
  renderCommand();
  try {
    const r = await api.advisor(v.id, text, app.focus);
    app.busy = false;
    ui.pending = null;
    ui.scrollDown = true;
    setView(r.view, { quiet: true });
    if (r.plan) for (const a of r.plan.actions) if (r.plan.actions.length <= 3) ui.openActs.add(a.id);
  } catch (e) {
    app.busy = false;
    ui.pending = null;
    $('#cmd-input').value = text;
    autosize();
    toast(e.message, 'err');
    renderCommand();
  }
  if (prevSpeed && !app.view.advisor.plans.some((p) => p.status === 'pending')) setSpeed(prevSpeed);
}

async function loadSuggestions() {
  if (app.busy) return;
  app.busy = true;
  ui.pending = 'suggestions';
  ui.suggOpen = true;
  renderCommand();
  try {
    const r = await api.suggestions(app.view.id);
    ui.openSugg.clear();
    app.busy = false;
    ui.pending = null;
    setView(r.view, { quiet: true });
  } catch (e) {
    app.busy = false;
    ui.pending = null;
    toast(e.message, 'err');
    renderCommand();
  }
}

/** Автоматичний стратегічний аналіз на початку партії. */
export function maybeAutoSuggest() {
  const v = app.view;
  if (v.ai.available && !v.advisor.suggestions && !v.advisor.messages.length) loadSuggestions();
}

// ================= Програми =================
function programsTab(v, body) {
  const kinds = app.meta.initiativeKinds;
  const active = v.initiatives.filter((i) => i.status === 'active');
  const done = v.initiatives.filter((i) => i.status !== 'active').reverse();
  const me = v.nations[v.playerId];
  let html = `<div class="row"><b>Державні програми</b><span class="muted small">${active.length}/8 активних</span>
    <button class="btn small" id="np-toggle" style="margin-left:auto">${ui.newProg ? 'Сховати' : '+ Нова програма'}</button></div>`;
  if (ui.newProg) {
    const opts = Object.entries(kinds).map(([k, x]) => `<option value="${k}">${x.icon} ${esc(x.name)}</option>`).join('');
    const partners = Object.values(v.nations).filter((n) => n.alive && n.id !== v.playerId).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
    html += `<div class="card" id="np">
      <select class="input" id="np-kind">${opts}</select>
      <p class="small muted" id="np-desc"></p>
      <div id="np-target-row"><select class="input" id="np-target">${partners.map((n) => `<option value="${n.id}">${esc(n.name)}</option>`).join('')}</select></div>
      <div class="row" style="margin-top:8px"><label class="small">Тривалість <input class="input" type="number" id="np-dur" style="width:70px"> міс.</label>
        <label class="small">Інтенсивність <select class="input" id="np-int" style="width:auto"><option value="low">низька</option><option value="medium" selected>середня</option><option value="high">висока</option></select></label></div>
      <p class="small" id="np-cost"></p>
      <button class="btn primary small" id="np-start">Запустити програму</button></div>`;
  }
  if (!active.length && !ui.newProg) html += `<p class="muted small">Активних програм немає. Попросіть радника запропонувати план або запустіть програму вручну.</p>`;
  html += active.map((i) => progCard(i)).join('');
  if (done.length) html += `<div class="section-head" style="cursor:default;margin-top:8px">Завершені</div>${done.map((i) => progCard(i)).join('')}`;
  html += `<p class="muted small">У світі зараз триває ще ${v.worldInitiatives} програм інших держав.</p>`;
  body.innerHTML = html;

  $('#np-toggle').addEventListener('click', () => { ui.newProg = !ui.newProg; renderCommand(); });
  $$('[data-cancel]', body).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Згорнути програму? Вкладені кошти не повернуться.')) return;
    try { const r = await api.cancelInitiative(v.id, b.dataset.cancel); toast(r.message, 'ok'); setView(r.view, { quiet: true }); } catch (e) { toast(e.message, 'err'); }
  }));
  if (ui.newProg) {
    const upd = () => {
      const k = kinds[$('#np-kind').value];
      $('#np-desc').textContent = `${k.desc} Тривалість ${k.min}–${k.max} міс.`;
      $('#np-target-row').classList.toggle('hidden', !k.target);
      const dur = $('#np-dur');
      if (!dur.value || Number(dur.value) < k.min || Number(dur.value) > k.max) dur.value = Math.round((k.min + k.max) / 2);
      dur.min = k.min; dur.max = k.max;
      const f = { low: 0.5, medium: 1, high: 1.6 }[$('#np-int').value];
      const monthly = (me.gdp * k.cost * f) / 12;
      $('#np-cost').innerHTML = `Вартість: <b>${fmt(monthly)} млрд $/міс.</b> (усього ≈ ${fmt(monthly * Number(dur.value))} млрд $) · скарбниця: ${fmt(me.treasury)} млрд $`;
    };
    ['np-kind', 'np-int', 'np-dur'].forEach((id) => $(`#${id}`).addEventListener('input', upd));
    upd();
    $('#np-start').addEventListener('click', async () => {
      const kind = $('#np-kind').value;
      const initiative = { kind, target: kinds[kind].target ? $('#np-target').value : null, duration: Number($('#np-dur').value), intensity: $('#np-int').value, title: null };
      try { const r = await api.startInitiative(v.id, initiative); toast(r.message, 'ok'); ui.newProg = false; setView(r.view); } catch (e) { toast(e.message, 'err'); }
    });
  }
}

function progCard(i) {
  const state = { active: i.stalled ? '⏸ призупинено — бракує коштів' : `${i.elapsed}/${i.duration} міс.`, success: '✅ завершено', failed: '❌ провал', cancelled: '✖ згорнуто' }[i.status];
  return `<div class="prog ${i.status} ${i.stalled ? 'stalled' : ''}">
    <div class="pt">${i.icon} ${esc(i.title)}${i.status === 'active' ? `<button class="icon-btn" style="margin-left:auto" data-cancel="${i.id}" title="Згорнути">✕</button>` : ''}</div>
    <div class="pm">${esc(i.kindName)}${i.targetName ? ` · ${esc(i.targetName)}` : ''} · ${state} · витрачено ${fmt(i.spent)} млрд $</div>
    ${i.status === 'active' ? `<div class="bar"><i style="width:${Math.round(i.progress * 100)}%"></i></div>` : ''}
    ${i.log.length ? `<div class="small muted" style="margin-top:6px">${esc(i.log.at(-1).text)}</div>` : ''}
  </div>`;
}

// ================= Хроніка =================
function timelineTab(v, body) {
  const me = v.playerId;
  const evs = v.events.filter((e) => e.importance >= 1 && (ui.filter === 'all' || (ui.filter === 'mine' ? e.nations?.includes(me) : e.importance >= 2))).slice().reverse();
  const snaps = Object.fromEntries(v.snapshots.map((s) => [s.turn, s]));
  let html = `<nav class="seg small"><button data-f="all" class="${ui.filter === 'all' ? 'active' : ''}">Усі події</button><button data-f="mine" class="${ui.filter === 'mine' ? 'active' : ''}">Моя держава</button><button data-f="big" class="${ui.filter === 'big' ? 'active' : ''}">Головні</button></nav>`;
  if (v.news.length) {
    html += '<div class="section-head" style="cursor:default">🗞 Світова аналітика</div>';
    html += v.news.slice(-3).reverse().map((a) => `<div class="news-card"><div class="muted small">${esc(capital(dateText(a.date)))} · ${esc(a.category)}</div><h4>${esc(a.headline)}</h4><p>${esc(a.body)}</p></div>`).join('');
  }
  let month = null;
  for (const e of evs.slice(0, 150)) {
    const key = `${e.date.year}-${e.date.month}`;
    if (key !== month) {
      month = key;
      const snap = snaps[e.turn];
      html += `<div class="ev-month">${esc(capital(dateText(e.date)))}${snap ? `<button class="btn small" data-rewind="${snap.turn}" data-label="${esc(snap.dateLabel)}" title="Повернути світ до початку цього місяця">↶ Повернутися</button>` : ''}</div>`;
    }
    html += `<div class="ev ${e.nations?.includes(me) ? 'mine' : ''} imp${e.importance}">${esc(e.text)}</div>`;
  }
  if (!evs.length) html += '<p class="muted small">Подій ще немає — запустіть час.</p>';
  body.innerHTML = html;
  $$('[data-f]', body).forEach((b) => b.addEventListener('click', () => { ui.filter = b.dataset.f; renderCommand(); }));
  $$('[data-rewind]', body).forEach((b) => b.addEventListener('click', () => rewindTo(Number(b.dataset.rewind), b.dataset.label)));
}

// ================= Пропозиції =================
function inboxTab(v, body) {
  const me = v.playerId;
  const incoming = v.proposals.filter((p) => p.to === me);
  const outgoing = v.proposals.filter((p) => p.from === me);
  const name = (id) => v.nations[id]?.name ?? id;
  let html = '<b>Вхідні пропозиції</b>';
  html += incoming.length ? incoming.map((p) => `<div class="card">${flag(v.nations[p.from])} <b>${esc(name(p.from))}</b> пропонує: ${esc(PROPOSAL[p.type])}${p.terms ? ` (${esc(TERMS[p.terms])})` : ''}
      ${p.text ? `<div class="small muted">«${esc(p.text)}»</div>` : ''}
      <div class="row" style="margin-top:8px"><button class="btn small primary" data-acc="${p.id}">Прийняти</button><button class="btn small" data-dec="${p.id}">Відхилити</button><button class="btn small" data-ask="${p.from}">Порадитися</button></div></div>`).join('')
    : '<p class="muted small">Немає.</p>';
  html += '<b style="margin-top:8px">Наші пропозиції, що очікують відповіді</b>';
  html += outgoing.length ? outgoing.map((p) => `<div class="card small">${flag(v.nations[p.to])} ${esc(name(p.to))}: ${esc(PROPOSAL[p.type])} — ${p.claudePending ? 'лідер обмірковує…' : 'очікує'}</div>`).join('') : '<p class="muted small">Немає.</p>';
  const tr = v.treaties.filter((t) => t.members.includes(me));
  html += '<b style="margin-top:8px">Чинні угоди</b>';
  html += tr.length ? tr.map((t) => `<div class="small">${{ alliance: '🛡', trade: '📦', sanctions: '⛔' }[t.type]} ${esc(t.name ?? t.members.map(name).join(' — '))}${t.type === 'alliance' && t.members.length > 2 ? ` <span class="muted">(${t.members.length} членів)</span>` : ''}</div>`).join('') : '<p class="muted small">Немає.</p>';
  body.innerHTML = html;
  const respond = async (id, accept) => {
    try {
      const r = await api.command(v.id, cmd('respond_proposal', { proposal_id: id, accept }));
      toast(r.ok ? r.message : r.error, r.ok ? 'ok' : 'err');
      setView(r.view);
    } catch (e) { toast(e.message, 'err'); }
  };
  $$('[data-acc]', body).forEach((b) => b.addEventListener('click', () => respond(b.dataset.acc, true)));
  $$('[data-dec]', body).forEach((b) => b.addEventListener('click', () => respond(b.dataset.dec, false)));
  $$('[data-ask]', body).forEach((b) => b.addEventListener('click', () => { selectNation(b.dataset.ask); setFocus(b.dataset.ask); }));
}
