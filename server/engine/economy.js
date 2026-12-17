// Економічна модель: щомісячне зростання ВВП територій, бюджет, борг, інфляція, технології, якість армії.
import { atWar, haveTrade, territoriesOf, treatiesOf, addEvent } from './state.js';
import { clamp, random, round } from './util.js';
import { initiativeGrowth, sanctionsResistance } from './initiatives.js';

export function interestRate(n) {
  const ratio = n.debt / Math.max(n.gdp, 0.01);
  return Math.min(0.12, 0.025 + Math.max(0, ratio - 0.6) * 0.03 + (n.stability < 30 ? 0.03 : 0) + Math.max(0, n.inflation - 5) * 0.0015);
}

export function budgetBreakdown(n) {
  const s = n.spending;
  const revenue = n.gdp * n.taxRate * (1 - n.unrest / 400);
  const spending = n.gdp * (s.military + s.welfare + s.infrastructure + s.research);
  const interest = n.debt * interestRate(n);
  return {
    revenue: round(revenue), spending: round(spending), interest: round(interest),
    balance: round(revenue - spending - interest),
    items: {
      military: round(n.gdp * s.military), welfare: round(n.gdp * s.welfare),
      infrastructure: round(n.gdp * s.infrastructure), research: round(n.gdp * s.research),
    },
  };
}

export function computeGrowth(state, n) {
  const gdpPc = n.gdp / Math.max(n.population, 0.01);
  const s = n.spending;
  const parts = {};
  parts.base = 1.2 + 2.8 * (1 - clamp(n.techLevel / 10, 0, 1)) * (gdpPc < 30 ? 1 : 0.5);
  parts.infrastructure = (s.infrastructure - 0.03) * 45;
  parts.research = (s.research - 0.015) * 50;
  const trades = new Set();
  for (const t of treatiesOf(state, n.id, 'trade')) for (const m of t.members) if (m !== n.id) trades.add(m);
  parts.trade = Math.min(trades.size * 0.12, 1.6);
  const sanctionsOnMe = state.treaties.filter((t) => t.type === 'sanctions' && t.members[1] === n.id);
  parts.sanctions = -Math.min(sanctionsOnMe.reduce((sum, t) => sum + clamp((state.nations[t.members[0]]?.gdp ?? 0) / 12000, 0.05, 0.6), 0), 2.5) * (1 - sanctionsResistance(n));
  parts.initiatives = initiativeGrowth(state, n);
  parts.war = atWar(state, n.id) ? -0.5 - n.warExhaustion / 40 : 0;
  parts.stability = n.stability < 50 ? (n.stability - 50) / 25 : (n.stability - 50) / 60;
  parts.tax = n.taxRate > 0.35 ? -(n.taxRate - 0.35) * 12 : (0.35 - n.taxRate) * 2;
  parts.inflation = n.inflation > 8 ? -(n.inflation - 8) / 4 : 0;
  parts.militaryBurden = s.military > 0.06 ? -(s.military - 0.06) * (atWar(state, n.id) ? 6 : 12) : 0;
  parts.projects = (n.projects ?? []).filter((p) => p.sector === 'infrastructure' || p.sector === 'industry')
    .reduce((sum, p) => sum + (p.amount / Math.max(n.gdp, 1)) * 100 * 0.9, 0);
  parts.shock = (random(state) - 0.5) * 1.2;
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total: round(clamp(total, -25, 15), 2), parts };
}

export function processEconomy(state) {
  const maxTech = Math.max(...Object.values(state.nations).filter((n) => n.alive).map((n) => n.techLevel));
  for (const n of Object.values(state.nations)) {
    if (!n.alive) continue;
    const { total: growth } = computeGrowth(state, n);
    n.growth = growth;
    const ts = territoriesOf(state, n.id);
    const gdpPc = n.gdp / Math.max(n.population, 0.01);
    const popGrowth = (gdpPc < 5 ? 2.2 : gdpPc < 20 ? 0.8 : 0.2) - (atWar(state, n.id) ? 0.5 : 0);
    for (const t of ts) {
      const occ = t.occupiedBy ? -12 : t.contested ? -6 : 0;
      t.gdp = round(Math.max(0.01, t.gdp * (1 + (growth + occ) / 1200)), 3);
      t.population = round(Math.max(0.0005, t.population * (1 + popGrowth / 1200)), 4);
    }

    // Бюджет (місячний)
    const b = budgetBreakdown(n);
    n.treasury = round(n.treasury + b.balance / 12);
    if (n.treasury < 0) {
      n.debt = round(n.debt - n.treasury);
      n.treasury = 0;
    }
    n.lastBudget = b;

    // Інфляція тяжіє до рівня, що залежить від дефіциту, боргу, санкцій і війни.
    const deficitRatio = Math.max(0, -b.balance) / Math.max(n.gdp, 0.01);
    const debtRatio = n.debt / Math.max(n.gdp, 0.01);
    const sanctions = state.treaties.filter((t) => t.type === 'sanctions' && t.members[1] === n.id).length;
    const targetInfl = 2 + deficitRatio * 60 + Math.max(0, debtRatio - 1.2) * 8 + sanctions * 0.6 + (atWar(state, n.id) ? 4 : 0);
    n.inflation = round(clamp(n.inflation + (targetInfl - n.inflation) * 0.08 + (random(state) - 0.5) * 0.3, -3, 300), 2);

    // Інфляція знецінює номінальний борг.
    if (n.inflation > 0) n.debt = round(n.debt * (1 - n.inflation / 1200 * 0.6));

    // Дефолт
    if (debtRatio > 2.2 && random(state) < 0.08) {
      n.debt = round(n.debt * 0.5);
      n.stability = clamp(n.stability - 15, 0, 100);
      n.inflation += 20;
      for (const t of ts) t.gdp = round(t.gdp * 0.92, 3);
      addEvent(state, 'economy', `💥 ${n.name} оголошує дефолт за державним боргом! Економіка в шоку.`, [n.id], 3);
    }

    // Технології: власні дослідження + дифузія від лідерів (через торгівлю — швидше).
    const tradeBoost = treatiesOf(state, n.id, 'trade').length ? 1.5 : 1;
    const projResearch = (n.projects ?? []).filter((p) => p.sector === 'research').reduce((s, p) => s + p.amount / Math.max(n.gdp, 1), 0);
    n.techLevel = round(clamp(n.techLevel + n.spending.research * 0.3 + projResearch * 0.25 + (maxTech - n.techLevel) * 0.0006 * tradeBoost, 1, 10), 4);

    // Якість армії тяжіє до рівня, який дозволяє бюджет на одного військового.
    const perSoldier = (n.gdp * n.spending.military * 1e9) / Math.max(n.army * 1000, 1) / (n.costScale ?? 1);
    const targetQ = clamp(0.35 + n.techLevel * 0.07 + Math.log10(1 + perSoldier / 15000) * 0.5, 0.3, 2.2);
    n.armyQuality = round(n.armyQuality + (targetQ - n.armyQuality) * 0.04, 3);
    const navyTarget = Math.min((n.gdp * n.spending.military) / 6, 150) * (n.techLevel / 7);
    n.navy = round(Math.max(0, n.navy + (navyTarget - n.navy) * 0.01), 2);

    // Проєкти
    if (n.projects?.length) {
      for (const p of n.projects) {
        p.monthsLeft -= 1;
        if (p.sector === 'welfare') {
          n.approval = clamp(n.approval + (p.amount / Math.max(n.gdp, 1)) * 60, 0, 100);
          n.unrest = clamp(n.unrest - (p.amount / Math.max(n.gdp, 1)) * 60, 0, 100);
        }
        if (p.sector === 'infrastructure') for (const t of ts) t.development = round(clamp(t.development + 0.002, 0, 1), 3);
      }
      n.projects = n.projects.filter((p) => p.monthsLeft > 0);
    }
  }
}

export function tradePartners(state, id) {
  return Object.values(state.nations).filter((n) => n.alive && n.id !== id && haveTrade(state, id, n.id)).map((n) => n.id);
}
