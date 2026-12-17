// Створення ігрової партії зі сценарію та базові запити до стану.
import { createRequire } from 'node:module';
import { NATIONS, DEPENDENT_TERRITORIES, MODERN_LEADERS, GOV_TYPES } from '../data/nations.js';
import { SCENARIOS } from '../data/scenarios.js';
import { TERRITORIES, TERRITORY_IDS } from '../world/map.js';
import { clamp, relKey, colorFor, uid, round } from './util.js';

const require = createRequire(import.meta.url);
const worldCountries = require('world-countries');
const REGION = {};
for (const c of worldCountries) REGION[c.cca3] = c.region;

export const SAVE_VERSION = 1;
const AUTOCRACIES = new Set(['A', 'M', 'C', 'T', 'J', 'F']);
export const isDemocracy = (gov) => ['D', 'P', 'K'].includes(gov);

const GOV_DEFAULTS = {
  D: { tax: 0.34, mil: 0.015, stability: 66, debt: 0.75, armyRate: 0.002 },
  K: { tax: 0.34, mil: 0.015, stability: 68, debt: 0.7, armyRate: 0.002 },
  P: { tax: 0.27, mil: 0.02, stability: 58, debt: 0.55, armyRate: 0.003 },
  A: { tax: 0.23, mil: 0.03, stability: 55, debt: 0.4, armyRate: 0.004 },
  M: { tax: 0.2, mil: 0.05, stability: 62, debt: 0.3, armyRate: 0.005 },
  C: { tax: 0.3, mil: 0.035, stability: 60, debt: 0.4, armyRate: 0.006 },
  T: { tax: 0.2, mil: 0.035, stability: 50, debt: 0.35, armyRate: 0.005 },
  J: { tax: 0.18, mil: 0.05, stability: 40, debt: 0.5, armyRate: 0.005 },
  F: { tax: 0.3, mil: 0.08, stability: 62, debt: 0.5, armyRate: 0.008 },
};

export function techFromGdpPc(gdpPc) {
  return round(clamp(1.5 + 1.95 * Math.log(1 + gdpPc / 2), 1, 10), 2);
}

export function makeNation(id, { name, gov, leader, territories }, override = {}, state = null) {
  const g = GOV_DEFAULTS[gov] ?? GOV_DEFAULTS.A;
  const pop = territories.reduce((s, t) => s + t.population, 0);
  const gdp = territories.reduce((s, t) => s + t.gdp, 0);
  const gdpPc = gdp / Math.max(pop, 0.01);
  const tech = override.tech ?? techFromGdpPc(gdpPc * (state?.scenarioId === 'ww2' ? 3 : 1));
  const mil = override.milSpend ?? g.mil;
  const tax = Math.max(g.tax, mil + 0.08);
  const infrastructure = 0.03;
  const research = isDemocracy(gov) ? 0.022 : 0.012;
  const welfare = clamp(tax - mil - infrastructure - research - 0.005, 0.03, 0.3);
  const army = override.army ?? round(Math.min(pop * 1000 * g.armyRate, 3000), 1);
  const stability = override.stability ?? g.stability;
  return {
    id,
    name,
    gov,
    color: colorFor(id),
    alive: true,
    isAI: true,
    leader: leader ?? { name: `Уряд: ${name}`, title: 'Глава держави', traits: defaultTraits(gov) },
    treasury: round(gdp * 0.03),
    debt: round(gdp * (override.debtRatio ?? g.debt)),
    taxRate: round(tax, 3),
    spending: { military: mil, welfare: round(welfare, 3), infrastructure, research },
    inflation: 3,
    growth: 2,
    stability,
    approval: 50,
    unrest: round(clamp((100 - stability) / 3, 0, 100)),
    warExhaustion: override.warExhaustion ?? 0,
    techLevel: tech,
    army,
    armyQuality: round(clamp(0.5 + tech * 0.08 + mil * 3, 0.3, 2), 2),
    navy: override.navy ?? round(Math.min(gdp / 150, 60) * (tech / 6), 1),
    nuclear: override.nuclear ?? false,
    lastElectionTurn: 0,
    costScale: state?.scenarioId === 'ww2' ? 0.15 : 1,
    gdp: round(gdp),
    population: round(pop, 2),
    history: [],
  };
}

function defaultTraits(gov) {
  if (isDemocracy(gov)) return ['прагматичний', 'обережний', 'торговельний'];
  if (gov === 'J') return ['мілітарист', 'нестабільний', 'жорсткий'];
  if (gov === 'F') return ['експансіоніст', 'націоналіст', 'агресивний'];
  if (gov === 'C') return ['ідеологічний', 'централізатор', 'підозріливий'];
  if (gov === 'T') return ['релігійний', 'консервативний', 'антизахідний'];
  return ['авторитарний', 'прагматичний', 'обережний'];
}

export function createGame(scenarioId, playerId, seed = Date.now()) {
  const sc = SCENARIOS[scenarioId];
  if (!sc) throw new Error(`Невідомий сценарій: ${scenarioId}`);
  const state = {
    id: uid('game'),
    version: SAVE_VERSION,
    scenarioId,
    scenarioName: sc.name,
    date: { ...sc.start },
    turn: 0,
    rng: seed | 0,
    playerId: null,
    settings: { aiEnabled: true, aiInterval: 6, aiNationsPerTurn: 5, chronicleInterval: 12 },
    nations: {},
    territories: {},
    relations: {},
    treaties: [],
    wars: [],
    proposals: [],
    events: [],
    news: [],
    memory: {},
    chats: {},
    aiLog: [],
    initiatives: [],
    advisor: { messages: [], plans: [], suggestions: null },
    claims: (sc.claims ?? []).map((c) => [...c]),
    truces: [],
    cooldowns: {},
  };

  // Території
  for (const tid of TERRITORY_IDS) {
    const base = NATIONS[tid];
    const dep = DEPENDENT_TERRITORIES[tid];
    let pop = base ? base[1] : dep ? dep[2] : 0.1;
    let gdp = base ? base[2] : dep ? dep[3] : 1;
    const defaultOwner = base ? tid : dep ? dep[1] : tid;
    const owner = sc.ownership[tid] ?? (sc.ownership[defaultOwner] && !base ? sc.ownership[defaultOwner] : defaultOwner);
    if (sc.popScale) {
      const region = REGION[tid] ?? REGION[defaultOwner] ?? 'Europe';
      pop = pop * sc.popScale;
      gdp = pop * (sc.gdpPerCapita?.[region] ?? 1);
    }
    state.territories[tid] = {
      id: tid,
      name: TERRITORIES[tid].name,
      owner,
      core: base ? tid : defaultOwner,
      population: round(pop, 3),
      gdp: round(gdp, 2),
      development: 0.5,
      unrest: 10,
      occupiedBy: null,
    };
  }

  // Масштабування ВВП під задані значення сценарію
  for (const [nid, ov] of Object.entries(sc.nations)) {
    if (!ov.gdp) continue;
    const owned = Object.values(state.territories).filter((t) => t.owner === nid);
    const sum = owned.reduce((s, t) => s + t.gdp, 0);
    if (sum > 0) for (const t of owned) t.gdp = round((t.gdp * ov.gdp) / sum, 2);
  }

  // Держави
  const owners = new Set(Object.values(state.territories).map((t) => t.owner));
  for (const nid of owners) {
    const base = NATIONS[nid];
    if (!base) continue;
    const ov = sc.nations[nid] ?? {};
    const gov = ov.gov ?? base[3];
    const leader = ov.leader ?? (scenarioId === 'modern' ? MODERN_LEADERS[nid] : undefined);
    const territories = Object.values(state.territories).filter((t) => t.owner === nid);
    state.nations[nid] = makeNation(nid, { name: ov.name ?? base[0], gov, leader, territories }, ov, state);
    if (ov.stability !== undefined) state.nations[nid].stability = ov.stability;
    state.memory[nid] = { entries: [], summary: '', attitudes: {} };
  }

  // Договори
  for (const t of sc.treaties) {
    const members = t.members.filter((m) => state.nations[m]);
    if (members.length < 2) continue;
    state.treaties.push({ id: uid('tr'), type: t.type, name: t.name ?? null, members, since: { ...sc.start } });
  }

  // Відносини: базові + сценарні
  for (const tr of state.treaties) {
    for (let i = 0; i < tr.members.length; i++) {
      for (let j = i + 1; j < tr.members.length; j++) {
        const [a, b] = [tr.members[i], tr.members[j]];
        const delta = tr.type === 'alliance' ? 45 : tr.type === 'trade' ? 20 : -40;
        state.relations[relKey(a, b)] = clamp((state.relations[relKey(a, b)] ?? baseRelation(state, a, b)) + delta, -100, 100);
      }
    }
  }
  for (const [a, b, v] of sc.relations) {
    if (state.nations[a] && state.nations[b]) state.relations[relKey(a, b)] = v;
  }

  // Війни
  for (const w of sc.wars) {
    state.wars.push({
      id: uid('war'),
      name: w.name,
      attackers: [...w.attackers],
      defenders: [...w.defenders],
      score: w.score ?? 0,
      startDate: { ...sc.start },
      months: 0,
      battles: [],
      front: w.front ? { ...w.front } : null,
    });
    if (w.front) {
      state.territories[w.front.territory].contested = w.front.progress;
      state.territories[w.front.territory].contestedWar = state.wars[state.wars.length - 1].id;
    }
  }

  if (playerId) setPlayer(state, playerId);
  recomputeAggregates(state);
  return state;
}

export function setPlayer(state, playerId) {
  if (!state.nations[playerId]?.alive) throw new Error(`Держава ${playerId} недоступна для гри`);
  if (state.playerId && state.nations[state.playerId]) state.nations[state.playerId].isAI = true;
  state.playerId = playerId;
  state.nations[playerId].isAI = false;
}

export function baseRelation(state, a, b) {
  const na = state.nations[a];
  const nb = state.nations[b];
  if (!na || !nb) return 0;
  let r = 0;
  if (na.gov === nb.gov) r += 10;
  if (isDemocracy(na.gov) !== isDemocracy(nb.gov)) r -= 10;
  const att = state.memory[a]?.attitudes?.[b] ?? 0;
  const att2 = state.memory[b]?.attitudes?.[a] ?? 0;
  return clamp(r + (att + att2) / 2, -100, 100);
}

export function getRelation(state, a, b) {
  if (a === b) return 100;
  return state.relations[relKey(a, b)] ?? baseRelation(state, a, b);
}

export function changeRelation(state, a, b, delta) {
  if (a === b || !state.nations[a] || !state.nations[b]) return;
  state.relations[relKey(a, b)] = round(clamp(getRelation(state, a, b) + delta, -100, 100), 1);
}

export const treatiesOf = (state, id, type) =>
  state.treaties.filter((t) => t.members.includes(id) && (!type || t.type === type));

export function areAllied(state, a, b) {
  return state.treaties.some((t) => t.type === 'alliance' && t.members.includes(a) && t.members.includes(b));
}
export function haveTrade(state, a, b) {
  return state.treaties.some((t) => t.type === 'trade' && t.members.includes(a) && t.members.includes(b));
}
export function hasSanctions(state, from, to) {
  return state.treaties.some((t) => t.type === 'sanctions' && t.members[0] === from && t.members[1] === to);
}
export function alliesOf(state, id) {
  const s = new Set();
  for (const t of treatiesOf(state, id, 'alliance')) for (const m of t.members) if (m !== id && state.nations[m]?.alive) s.add(m);
  return [...s];
}

export function warBetween(state, a, b) {
  return state.wars.find(
    (w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)),
  );
}
export const atWar = (state, id) => state.wars.some((w) => w.attackers.includes(id) || w.defenders.includes(id));
export const warsOf = (state, id) => state.wars.filter((w) => w.attackers.includes(id) || w.defenders.includes(id));
export function enemiesOf(state, id) {
  const s = new Set();
  for (const w of warsOf(state, id)) for (const m of w.attackers.includes(id) ? w.defenders : w.attackers) s.add(m);
  return [...s];
}

const ownerIndex = new WeakMap();
function buildOwnerIndex(state) {
  const idx = {};
  for (const t of Object.values(state.territories)) (idx[t.owner] ??= []).push(t);
  ownerIndex.set(state, idx);
  return idx;
}
export function territoriesOf(state, id) {
  const idx = ownerIndex.get(state) ?? buildOwnerIndex(state);
  return (idx[id] ?? []).filter((t) => t.owner === id);
}

export function neighborsOf(state, id) {
  const s = new Set();
  for (const t of territoriesOf(state, id)) {
    for (const n of TERRITORIES[t.id].neighbors) {
      const o = state.territories[n]?.owner;
      if (o && o !== id) s.add(o);
    }
  }
  return [...s];
}

export function militaryPower(n) {
  if (!n?.alive) return 0;
  return n.army * n.armyQuality * (1 + n.techLevel * 0.12) * (1 - n.warExhaustion / 250);
}

export function recomputeAggregates(state) {
  buildOwnerIndex(state);
  for (const n of Object.values(state.nations)) {
    const ts = territoriesOf(state, n.id);
    n.population = round(ts.reduce((s, t) => s + t.population, 0), 3);
    n.gdp = round(ts.reduce((s, t) => s + t.gdp * (t.occupiedBy ? 0.4 : 1 - (t.contested ?? 0) / 200), 0), 2);
    n.territoryCount = ts.length;
    if (ts.length === 0 && n.alive) {
      n.alive = false;
    }
  }
}

export function addEvent(state, type, text, nations = [], importance = 1) {
  const ev = { id: uid('ev'), turn: state.turn, date: { ...state.date }, type, text, nations, importance };
  state.events.push(ev);
  if (state.events.length > 1500) state.events.splice(0, state.events.length - 1500);
  return ev;
}

export function govName(gov) {
  return GOV_TYPES[gov] ?? gov;
}

export function publicNationSummary(n) {
  return { id: n.id, name: n.name, gov: n.gov, gdp: n.gdp, population: n.population, alive: n.alive, color: n.color };
}

export { AUTOCRACIES };

/** Міжнародний вплив 0–100: економічна вага, військова сила, союзи, торгівля та ставлення інших держав. */
export function influenceOf(state, id) {
  const n = state.nations[id];
  if (!n?.alive) return 0;
  const alive = Object.values(state.nations).filter((x) => x.alive);
  const worldGdp = alive.reduce((s, x) => s + x.gdp, 0) || 1;
  const worldMil = alive.reduce((s, x) => s + militaryPower(x), 0) || 1;
  const econ = Math.min(1, Math.sqrt(n.gdp / worldGdp / 0.25));
  const mil = Math.min(1, Math.sqrt(militaryPower(n) / worldMil / 0.2));
  const allies = alliesOf(state, id).length;
  const trades = treatiesOf(state, id, 'trade').length;
  const big = alive.filter((x) => x.id !== id && x.gdp > 200);
  const avgRel = big.length ? big.reduce((s, x) => s + getRelation(state, x.id, id), 0) / big.length : 0;
  const score = 42 * econ + 25 * mil + 10 * Math.min(allies, 12) / 12 + 8 * Math.min(trades, 15) / 15 + 10 * (avgRel + 100) / 200 + (n.nuclear ? 5 : 0);
  return Math.round(Math.max(0, Math.min(100, score)));
}
