import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getRelation, areAllied, warBetween, territoriesOf } from '../server/engine/state.js';
import { tick } from '../server/engine/simulation.js';
import { executeCommand, validateCommand, cmd, resolveProposal } from '../server/engine/commands.js';
import { endWar } from '../server/engine/military.js';
import { buildSave, parseSave } from '../server/saves.js';

test('сценарії створюються з коректними державами й територіями', () => {
  for (const sc of ['modern', 'ww2']) {
    const s = createGame(sc, 'FRA', 1);
    assert.ok(Object.keys(s.nations).length > 50);
    for (const t of Object.values(s.territories)) assert.ok(s.nations[t.owner], `${sc}: ${t.id} має власника`);
    assert.equal(s.nations.FRA.isAI, false);
  }
  const ww2 = createGame('ww2', 'GBR', 1);
  assert.equal(ww2.territories.IND.owner, 'GBR');
  assert.equal(ww2.nations.IND, undefined);
  assert.equal(ww2.nations.RUS.name, 'СРСР');
});

test('симуляція: 5 років без NaN, дата й економіка змінюються', () => {
  const s = createGame('modern', 'BRA', 7);
  const gdp0 = s.nations.CHN.gdp;
  tick(s, 60);
  assert.deepEqual(s.date, { year: 2031, month: 1 });
  assert.notEqual(s.nations.CHN.gdp, gdp0);
  for (const n of Object.values(s.nations)) {
    if (!n.alive) continue;
    for (const k of ['gdp', 'treasury', 'debt', 'stability', 'approval', 'army', 'inflation', 'techLevel']) {
      assert.ok(Number.isFinite(n[k]), `${n.id}.${k} = ${n[k]}`);
    }
    assert.ok(n.stability >= 0 && n.stability <= 100);
  }
});

test('детермінованість: однаковий seed — однаковий результат', () => {
  const a = createGame('ww2', 'POL', 99);
  const b = createGame('ww2', 'POL', 99);
  tick(a, 24);
  tick(b, 24);
  assert.equal(a.nations.DEU.gdp, b.nations.DEU.gdp);
  assert.equal(a.events.length, b.events.length);
});

test('валідація команд відхиляє некоректні дії', () => {
  const s = createGame('modern', 'UKR', 3);
  assert.equal(validateCommand(s, 'UKR', cmd('set_tax', { amount: 0.95 })).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('set_tax', { amount: 0.3 })).ok, true);
  assert.equal(validateCommand(s, 'UKR', { type: 'hack_world' }).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('declare_war', { target: 'UKR' })).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('declare_war', { target: 'RUS' })).ok, false, 'війна вже триває');
  assert.equal(validateCommand(s, 'UKR', cmd('declare_war', { target: 'XXX' })).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('send_aid', { target: 'POL', amount: 1e9 })).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('set_spending', { sector: 'military', amount: 0.9 })).ok, false);
  assert.equal(validateCommand(s, 'UKR', cmd('release_territory', { territory: 'USA' })).ok, false);
  assert.equal(validateCommand(s, 'USA', cmd('declare_war', { target: 'CAN' })).ok, false, 'союзники НАТО');
});

test('команди змінюють стан: податки, союз, санкції, війна і мир', () => {
  const s = createGame('modern', 'POL', 5);
  assert.equal(executeCommand(s, 'POL', cmd('set_tax', { amount: 0.4 })).ok, true);
  assert.equal(s.nations.POL.taxRate, 0.4);

  const r = executeCommand(s, 'POL', cmd('propose_trade', { target: 'BRA' }));
  assert.ok(r.ok);
  resolveProposal(s, r.proposal, true);
  assert.ok(s.treaties.some((t) => t.type === 'trade' && t.members.includes('POL') && t.members.includes('BRA')));

  const relBefore = getRelation(s, 'POL', 'BLR');
  assert.ok(executeCommand(s, 'POL', cmd('impose_sanctions', { target: 'BLR' })).ok);
  assert.ok(getRelation(s, 'POL', 'BLR') < relBefore);

  assert.ok(executeCommand(s, 'POL', cmd('declare_war', { target: 'BLR' })).ok);
  const war = warBetween(s, 'POL', 'BLR');
  assert.ok(war);
  assert.ok(war.defenders.includes('RUS') || !areAllied(s, 'RUS', 'BLR'), 'союзники оборонця вступають у війну');
  s.territories.BLR.occupiedBy = 'POL';
  endWar(s, war, 'attackers', 'annex_occupied');
  assert.equal(s.territories.BLR.owner, 'POL');
  assert.equal(warBetween(s, 'POL', 'BLR'), undefined);
  assert.equal(validateCommand(s, 'POL', cmd('declare_war', { target: 'RUS' })).ok, s.nations.RUS.alive && !s.truces.some((t) => (t.a === 'POL' && t.b === 'RUS') || (t.b === 'POL' && t.a === 'RUS')) ? true : false);
});

test('надання незалежності створює нову державу', () => {
  const s = createGame('ww2', 'GBR', 2);
  const before = territoriesOf(s, 'GBR').length;
  const r = executeCommand(s, 'GBR', cmd('release_territory', { territory: 'IND' }));
  assert.ok(r.ok, r.error);
  assert.ok(s.nations.IND.alive);
  assert.equal(s.territories.IND.owner, 'IND');
  assert.equal(territoriesOf(s, 'GBR').length, before - 1);
});

test('збереження: серіалізація, перевірка схеми та цілісності', () => {
  const s = createGame('modern', 'JPN', 11);
  tick(s, 6);
  const json = JSON.parse(JSON.stringify(buildSave(s, 'тест')));
  const loaded = parseSave(json);
  assert.equal(loaded.state.turn, 6);
  assert.equal(loaded.state.nations.JPN.gdp, s.nations.JPN.gdp);
  const broken = structuredClone(json);
  broken.state.territories.JPN.owner = 'NOPE';
  assert.throws(() => parseSave(broken), /цілісності/);
  const bad = structuredClone(json);
  delete bad.state.nations;
  assert.throws(() => parseSave(bad), /пошкоджено/);
});
