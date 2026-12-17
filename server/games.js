// Менеджер активних партій: зберігає стан у пам'яті, керує фоновими AI-завданнями Claude.
import { createGame, setPlayer, recomputeAggregates, getRelation, alliesOf, neighborsOf, atWar, influenceOf, enemiesOf } from './engine/state.js';
import { activeInitiatives, describeInitiative, cancelInitiative, startInitiative } from './engine/initiatives.js';
import { advise, approvePlan, rejectPlan, suggestActions, advisorView } from './ai/advisor.js';
import { tick } from './engine/simulation.js';
import { executeCommand, resolveProposal, evaluateProposal, manpowerLimit, recruitCost, sustainableArmy } from './engine/commands.js';
import { budgetBreakdown, computeGrowth } from './engine/economy.js';
import { memoryDigest, needsSummary } from './engine/memory.js';
import { aiAvailable, aiInfo, aiProvider, describeError, usageStats } from './ai/llm.js';
import { leaderChat, decideProposal, strategicTurn, pickStrategicNations, interpretOrder, writeChronicle, summarizeMemory } from './ai/agents.js';
import { uid, dateLabel } from './engine/util.js';

const games = new Map(); // id -> { state, runtime }

function newRuntime() {
  return { jobs: [], lastChronicleTurn: 0, lastStrategyTurn: 0, busy: false, snapshots: [] };
}

export function startGame(scenarioId, playerId) {
  const state = createGame(scenarioId, playerId);
  // Безкоштовний рівень Gemini має денний ліміт запитів — рідше запускаємо фонові AI-завдання.
  if (aiProvider() === 'gemini') Object.assign(state.settings, { aiInterval: 12, aiNationsPerTurn: 6, chronicleInterval: 24 });
  games.set(state.id, { state, runtime: newRuntime() });
  return state;
}

export function adoptState(state) {
  state.id = uid('game');
  state.truces ??= [];
  state.cooldowns ??= {};
  state.claims ??= [];
  state.aiLog ??= [];
  state.initiatives ??= [];
  state.advisor ??= { messages: [], plans: [], suggestions: null };
  for (const p of state.proposals) delete p.claudePending;
  recomputeAggregates(state);
  const runtime = newRuntime();
  runtime.lastChronicleTurn = state.turn;
  runtime.lastStrategyTurn = state.turn;
  games.set(state.id, { state, runtime });
  return state;
}

export function getGame(id) {
  const g = games.get(id);
  if (!g) {
    const e = new Error('Партію не знайдено (можливо, сервер перезапускався — завантажте збереження).');
    e.status = 404;
    throw e;
  }
  return g;
}

export function changePlayer(id, nationId) {
  const { state } = getGame(id);
  try {
    setPlayer(state, nationId);
  } catch (e) {
    throw httpError(400, e.message);
  }
}

// ---------- Фонові завдання Claude ----------
function runJob(game, label, fn) {
  const job = { id: uid('job'), label, status: 'running', startedAt: Date.now(), turn: game.state.turn };
  game.runtime.jobs.push(job);
  if (game.runtime.jobs.length > 30) game.runtime.jobs.splice(0, game.runtime.jobs.length - 30);
  fn()
    .then((result) => {
      job.status = 'done';
      job.result = summarizeResult(result);
    })
    .catch((err) => {
      job.status = 'error';
      job.error = describeError(err);
      console.error(`[AI] ${label}:`, job.error);
    })
    .finally(() => {
      job.finishedAt = Date.now();
    });
  return job;
}

function summarizeResult(r) {
  if (Array.isArray(r)) return { count: r.length };
  return null;
}

const running = (game, prefix) => game.runtime.jobs.some((j) => j.status === 'running' && j.label.startsWith(prefix));

export function scheduleAI(game, { force = false } = {}) {
  const { state, runtime } = game;
  if (!aiAvailable() || (!state.settings.aiEnabled && !force)) return [];
  const started = [];
  const interval = state.settings.aiInterval;
  if ((force || state.turn - runtime.lastStrategyTurn >= interval) && !running(game, 'strategy')) {
    runtime.lastStrategyTurn = state.turn;
    const ids = pickStrategicNations(state, state.settings.aiNationsPerTurn);
    if (ids.length) started.push(runJob(game, `strategy: ${ids.join(', ')}`, () => strategicTurn(state, ids)));
    // Стиснення пам'яті для держав, архів яких переповнений.
    const memIds = Object.keys(state.memory).filter((id) => state.nations[id]?.alive && needsSummary(state, id)).slice(0, 2);
    for (const id of memIds) if (!running(game, `memory:${id}`)) started.push(runJob(game, `memory:${id}`, () => summarizeMemory(state, id)));
  }
  if ((force || state.turn - runtime.lastChronicleTurn >= state.settings.chronicleInterval) && !running(game, 'chronicle')) {
    const since = runtime.lastChronicleTurn;
    runtime.lastChronicleTurn = state.turn;
    started.push(runJob(game, 'chronicle', () => writeChronicle(state, since)));
  }
  // Офіційні пропозиції гравця до AI-держав вирішують лідери (Claude).
  for (const p of state.proposals) {
    if (p.from !== state.playerId || p.claudePending || p.claudeDecided || !state.nations[p.to]?.isAI) continue;
    p.claudePending = true;
    started.push(runJob(game, `proposal:${p.to}`, async () => {
      try {
        const d = await decideProposal(state, p);
        if (!state.proposals.includes(p)) return null;
        const res = resolveProposal(state, p, d.accept);
        state.events.push({ id: uid('ev'), turn: state.turn, date: { ...state.date }, type: 'statement', text: `🎙️ ${state.nations[p.to].leader.name}: «${d.statement}»`, nations: [p.to, p.from], importance: 2 });
        return res;
      } catch (e) {
        // Якщо Claude недоступний — рішення ухвалить правиловий AI на наступному ході.
        p.claudePending = false;
        p.claudeDecided = true;
        throw e;
      }
    }));
  }
  return started;
}

// ---------- Дії гравця ----------
export function advance(id, months) {
  const game = getGame(id);
  const m = Math.max(1, Math.min(12, Math.floor(months || 1)));
  takeSnapshot(game);
  const result = tick(game.state, m);
  scheduleAI(game);
  return result;
}

// ---------- Подорож у часі: знімки стану перед кожним просуванням ----------
const MAX_SNAPSHOTS = 36;
function takeSnapshot(game) {
  const { state, runtime } = game;
  if (runtime.snapshots.at(-1)?.turn === state.turn) return;
  runtime.snapshots.push({ turn: state.turn, date: { ...state.date }, data: JSON.stringify(state) });
  if (runtime.snapshots.length > MAX_SNAPSHOTS) runtime.snapshots.shift();
}

export function rewind(id, turn) {
  const game = getGame(id);
  if (game.runtime.jobs.some((j) => j.status === 'running')) throw httpError(409, 'Зачекайте, доки AI завершить поточні завдання.');
  const idx = game.runtime.snapshots.findIndex((s) => s.turn === turn);
  if (idx < 0) throw httpError(404, 'Для цієї дати немає збереженого стану.');
  const snap = game.runtime.snapshots[idx];
  const restored = JSON.parse(snap.data);
  restored.id = id;
  game.state = restored;
  recomputeAggregates(restored);
  game.runtime.snapshots = game.runtime.snapshots.slice(0, idx);
  game.runtime.lastStrategyTurn = restored.turn;
  game.runtime.lastChronicleTurn = Math.min(game.runtime.lastChronicleTurn, restored.turn);
  return restored;
}

// ---------- AI-радник ----------
export async function advisor(id, text, focus) {
  const { state } = getGame(id);
  if (!aiAvailable()) throw httpError(503, 'AI не налаштовано на сервері: задайте GEMINI_API_KEY (безкоштовно) або ANTHROPIC_API_KEY у файлі .env.');
  if (!text || text.length > 2000) throw httpError(400, 'Повідомлення має містити 1–2000 символів.');
  if (focus && !state.nations[focus]?.alive) throw httpError(400, 'Такої держави не існує.');
  return advise(state, text, { focus });
}
export function decidePlan(id, planId, approve, actionIds) {
  const game = getGame(id);
  const r = approve ? approvePlan(game.state, planId, actionIds) : rejectPlan(game.state, planId);
  if (!r.ok) throw httpError(400, r.error);
  scheduleAI(game);
  return r;
}
export async function suggestions(id) {
  const { state } = getGame(id);
  if (!aiAvailable()) throw httpError(503, 'AI не налаштовано на сервері.');
  return suggestActions(state);
}
export function launchInitiative(id, initiative) {
  const game = getGame(id);
  if (!initiative || typeof initiative !== 'object') throw httpError(400, 'Програму не передано.');
  const r = startInitiative(game.state, game.state.playerId, { target: null, title: null, ...initiative }, { source: 'player' });
  if (!r.ok) throw httpError(400, r.error);
  return { ok: true, message: r.message };
}

export function stopInitiative(id, iniId) {
  const { state } = getGame(id);
  const r = cancelInitiative(state, state.playerId, iniId);
  if (!r.ok) throw httpError(400, r.error);
  return r;
}

export function playerCommand(id, command) {
  const game = getGame(id);
  const res = executeCommand(game.state, game.state.playerId, command, 'player');
  if (res.ok) scheduleAI(game, { force: false });
  return res;
}

export async function chat(id, target, message) {
  const { state } = getGame(id);
  if (!state.nations[target]?.alive) throw httpError(400, 'Такої держави не існує.');
  if (target === state.playerId) throw httpError(400, 'Не можна вести переговори із самим собою.');
  if (!message || message.length > 2000) throw httpError(400, 'Повідомлення має містити 1–2000 символів.');
  for (const p of state.proposals) if (p.from === state.playerId && p.to === target) p.claudePending = true; // вирішується в розмові
  try {
    return await leaderChat(state, target, message);
  } finally {
    for (const p of state.proposals) if (p.from === state.playerId && p.to === target) p.claudePending = false;
  }
}

export async function orders(id, text) {
  const { state } = getGame(id);
  if (!text || text.length > 2000) throw httpError(400, 'Наказ має містити 1–2000 символів.');
  return interpretOrder(state, text);
}

export function forceAI(id) {
  const game = getGame(id);
  if (!aiAvailable()) throw httpError(503, 'AI не налаштовано на сервері: задайте GEMINI_API_KEY (безкоштовно) або ANTHROPIC_API_KEY у файлі .env.');
  return scheduleAI(game, { force: true }).map((j) => j.label);
}

export function updateSettings(id, patch) {
  const { state } = getGame(id);
  const s = state.settings;
  if (typeof patch.aiEnabled === 'boolean') s.aiEnabled = patch.aiEnabled;
  if (Number.isInteger(patch.aiInterval) && patch.aiInterval >= 1 && patch.aiInterval <= 24) s.aiInterval = patch.aiInterval;
  if (Number.isInteger(patch.aiNationsPerTurn) && patch.aiNationsPerTurn >= 1 && patch.aiNationsPerTurn <= 10) s.aiNationsPerTurn = patch.aiNationsPerTurn;
  if (Number.isInteger(patch.chronicleInterval) && patch.chronicleInterval >= 3 && patch.chronicleInterval <= 36) s.chronicleInterval = patch.chronicleInterval;
  return s;
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------- Представлення стану для клієнта ----------
export function clientView(id) {
  const { state, runtime } = getGame(id);
  const nations = {};
  for (const n of Object.values(state.nations)) {
    const { history, projects, lastBudget, _atWar, ...rest } = n;
    nations[n.id] = rest;
  }
  const playerRelations = {};
  for (const n of Object.values(state.nations)) if (n.alive && n.id !== state.playerId) playerRelations[n.id] = Math.round(getRelation(state, state.playerId, n.id));
  return {
    id: state.id,
    scenarioId: state.scenarioId,
    scenarioName: state.scenarioName,
    date: state.date,
    dateLabel: dateLabel(state.date),
    turn: state.turn,
    playerId: state.playerId,
    settings: state.settings,
    nations,
    territories: state.territories,
    treaties: state.treaties,
    wars: state.wars,
    proposals: state.proposals.filter((p) => p.from === state.playerId || p.to === state.playerId),
    events: state.events.slice(-150),
    news: state.news.slice(-30),
    playerRelations,
    influence: influenceOf(state, state.playerId),
    budget: state.nations[state.playerId]?.alive ? budgetBreakdown(state.nations[state.playerId]) : null,
    initiatives: (state.initiatives ?? []).filter((i) => i.nation === state.playerId && (i.status === 'active' || state.turn - (i.endTurn ?? 0) <= 12)).map((i) => describeInitiative(state, i)),
    worldInitiatives: (state.initiatives ?? []).filter((i) => i.status === 'active' && i.nation !== state.playerId).length,
    advisor: advisorView(state),
    snapshots: runtime.snapshots.map((s) => ({ turn: s.turn, dateLabel: dateLabel(s.date) })),
    ai: {
      ...aiInfo(),
      jobs: runtime.jobs.slice(-12).map(({ id: jid, label, status, error, startedAt, finishedAt }) => ({ id: jid, label, status, error, startedAt, finishedAt })),
      log: state.aiLog.slice(-15),
      usage: usageStats,
    },
  };
}

export function nationView(id, nationId) {
  const { state } = getGame(id);
  const n = state.nations[nationId];
  if (!n) throw httpError(404, 'Держава не знайдена.');
  const relations = Object.values(state.nations)
    .filter((o) => o.alive && o.id !== nationId)
    .map((o) => ({ id: o.id, name: o.name, value: Math.round(getRelation(state, nationId, o.id)) }))
    .sort((a, b) => b.value - a.value);
  return {
    nation: n,
    budget: n.alive ? budgetBreakdown(n) : null,
    growth: n.alive ? computeGrowth({ ...state, rng: state.rng }, n) : null,
    military: n.alive ? { manpower: manpowerLimit(n), sustainable: sustainableArmy(n), recruitCostPer10k: recruitCost(n, 10) } : null,
    allies: alliesOf(state, nationId),
    neighbors: n.alive ? neighborsOf(state, nationId) : [],
    atWar: atWar(state, nationId),
    relations: [...relations.slice(0, 12), ...relations.slice(-12)],
    memory: { digest: memoryDigest(state, nationId, 25), summary: state.memory[nationId]?.summary ?? '', attitudes: state.memory[nationId]?.attitudes ?? {} },
    chat: state.chats[nationId] ?? [],
    lastAssessment: nationId === state.playerId ? null : n.lastAssessment ?? null,
    influence: n.alive ? influenceOf(state, nationId) : 0,
    enemies: enemiesOf(state, nationId),
    initiatives: activeInitiatives(state, nationId).map((i) => describeInitiative(state, i)),
    problems: n.alive ? nationProblems(state, n) : [],
    proposalHint: Object.fromEntries(['alliance', 'trade'].map((t) => [t, evaluateProposal(state, { from: state.playerId, to: nationId, type: t })])),
  };
}

/** Поточні внутрішні та зовнішні проблеми держави (обчислюються з її стану, без вигадок). */
export function nationProblems(state, n) {
  const p = [];
  const debtRatio = n.debt / Math.max(n.gdp, 0.01);
  if (atWar(state, n.id)) p.push({ level: 'high', text: `Війна з: ${enemiesOf(state, n.id).map((e) => state.nations[e]?.name).join(', ')}` });
  if (n.growth < 0) p.push({ level: n.growth < -3 ? 'high' : 'mid', text: `Економічний спад (${n.growth}% на рік)` });
  if (n.inflation > 10) p.push({ level: n.inflation > 25 ? 'high' : 'mid', text: `Висока інфляція (${n.inflation}%)` });
  if (debtRatio > 1) p.push({ level: debtRatio > 1.6 ? 'high' : 'mid', text: `Великий державний борг (${Math.round(debtRatio * 100)}% ВВП)` });
  if (n.stability < 35) p.push({ level: n.stability < 20 ? 'high' : 'mid', text: `Низька стабільність (${Math.round(n.stability)})` });
  if (n.unrest > 30) p.push({ level: n.unrest > 55 ? 'high' : 'mid', text: `Протести та заворушення (${Math.round(n.unrest)})` });
  if (n.approval < 30) p.push({ level: 'mid', text: `Низька підтримка влади (${Math.round(n.approval)}%)` });
  if (n.warExhaustion > 40) p.push({ level: 'mid', text: `Втома від війни (${Math.round(n.warExhaustion)})` });
  const sanctions = state.treaties.filter((t) => t.type === 'sanctions' && t.members[1] === n.id).map((t) => state.nations[t.members[0]]?.name);
  if (sanctions.length) p.push({ level: sanctions.length > 2 ? 'high' : 'mid', text: `Під санкціями: ${sanctions.slice(0, 5).join(', ')}${sanctions.length > 5 ? '…' : ''}` });
  const occupied = Object.values(state.territories).filter((t) => t.owner === n.id && t.occupiedBy);
  if (occupied.length) p.push({ level: 'high', text: `Окуповані території: ${occupied.map((t) => t.name).join(', ')}` });
  if (n.treasury < 0) p.push({ level: 'mid', text: 'Порожня скарбниця' });
  return p;
}
