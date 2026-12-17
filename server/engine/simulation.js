// Головний цикл симуляції: один хід = один місяць.
import { processEconomy } from './economy.js';
import { processInitiatives } from './initiatives.js';
import { processPolitics } from './politics.js';
import { processWars } from './military.js';
import { runRuleAI } from './ai.js';
import { recomputeAggregates } from './state.js';
import { decayAttitudes } from './memory.js';
import { round } from './util.js';

export function advanceMonth(state) {
  state.turn += 1;
  state.date.month += 1;
  if (state.date.month > 12) {
    state.date.month = 1;
    state.date.year += 1;
    decayAttitudes(state);
  }
  processEconomy(state);
  processInitiatives(state);
  recomputeAggregates(state);
  processPolitics(state);
  processWars(state);
  runRuleAI(state);
  recomputeAggregates(state);
  snapshotHistory(state);
}

/** Просунути гру на `months` місяців. Повертає нові події. */
export function tick(state, months = 1) {
  const firstEvent = state.events.length ? state.events[state.events.length - 1].id : null;
  const startTurn = state.turn;
  for (let i = 0; i < months; i++) advanceMonth(state);
  const idx = firstEvent ? state.events.findIndex((e) => e.id === firstEvent) + 1 : 0;
  return { events: state.events.slice(idx).filter((e) => e.turn > startTurn), turn: state.turn, date: state.date };
}

function snapshotHistory(state) {
  for (const n of Object.values(state.nations)) {
    if (!n.alive) continue;
    n.history.push({ t: state.turn, gdp: round(n.gdp, 1), stab: round(n.stability, 1), army: round(n.army, 1), infl: round(n.inflation, 1), debt: round(n.debt / Math.max(n.gdp, 0.01) * 100, 1) });
    if (n.history.length > 120) n.history.shift();
  }
}
