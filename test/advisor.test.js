// Тести радника, державних програм і нових маршрутів API без мережі (Anthropic SDK з підміненим fetch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { setClientForTesting } from '../server/ai/claude.js';
import { advise, approvePlan, rejectPlan, suggestActions, advisorView } from '../server/ai/advisor.js';
import { createGame, influenceOf } from '../server/engine/state.js';
import { startInitiative, cancelInitiative, validateInitiative, activeInitiatives } from '../server/engine/initiatives.js';
import { tick } from '../server/engine/simulation.js';

process.env.SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-saves-'));

function fakeClient(responder) {
  const requests = [];
  const client = new Anthropic({
    apiKey: 'test-key', maxRetries: 0,
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      return new Response(JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: JSON.stringify(responder(body)) }], usage: { input_tokens: 5, output_tokens: 5 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

const EMPTY = { target: null, territory: null, amount: null, sector: null, terms: null, gov: null, proposal_id: null, accept: null, reason: null };
const PLAN = {
  message: 'Пропоную план.', clarifying_question: null,
  plan: { title: 'Відбудова', summary: 'Реформи і торгівля', actions: [
    { title: 'Реформа', description: 'd', type: 'initiative', command: null, initiative: { kind: 'economic_reform', target: null, duration: 12, intensity: 'medium', title: null } },
    { title: 'Податки', description: 'd', type: 'command', command: { ...EMPTY, type: 'set_tax', amount: 0.3 }, initiative: null },
    { title: 'Неможливе', description: 'd', type: 'command', command: { ...EMPTY, type: 'set_tax', amount: 5 }, initiative: null },
  ] },
};

test('радник: план із перевіркою здійсненності, часткове затвердження', async () => {
  const s = createGame('modern', 'DEU', 3);
  const { client, requests } = fakeClient(() => PLAN);
  setClientForTesting(client);
  const r = await advise(s, 'Відбудуй економіку', { focus: 'FRA' });
  assert.equal(requests[0].output_config.format.type, 'json_schema');
  assert.ok(requests[0].messages.at(-1).content.includes('Франція') || requests[0].messages.at(-1).content.includes('FRA'));
  assert.equal(r.plan.actions.length, 3);
  assert.equal(r.plan.actions[0].check.ok, true);
  assert.equal(r.plan.actions[2].check.ok, false, 'неможлива дія позначена ще до затвердження');

  const a = approvePlan(s, r.plan.id);
  assert.equal(a.ok, true);
  assert.equal(a.plan.status, 'partial');
  assert.equal(s.nations.DEU.taxRate, 0.3);
  assert.equal(activeInitiatives(s, 'DEU').length, 1);
  assert.equal(approvePlan(s, r.plan.id).ok, false, 'план не можна затвердити двічі');
  const v = advisorView(s);
  assert.equal(v.messages.length, 3);

  // Новий план → відхилення; друга розмова передає історію.
  const r2 = await advise(s, 'Ще щось?');
  assert.ok(requests[1].messages.length >= 3, 'історія розмови передається');
  assert.equal(rejectPlan(s, r2.plan.id).ok, true);
  assert.equal(s.advisor.plans.find((p) => p.id === r2.plan.id).status, 'rejected');
});

test('радник: уточнювальне питання не створює плану; аналіз пропонує напрями', async () => {
  const s = createGame('modern', 'UKR', 4);
  const { client } = fakeClient((body) => (body.output_config.format.schema.properties.suggestions
    ? { situation: 'Війна.', suggestions: [1, 2, 3].map((i) => ({ title: `Т${i}`, rationale: 'r', order: `наказ ${i}` })) }
    : { message: 'Уточніть.', clarifying_question: 'Яку галузь?', plan: PLAN.plan }));
  setClientForTesting(client);
  const r = await advise(s, 'Інвестуй');
  assert.equal(r.plan, null);
  assert.ok(r.message.includes('Яку галузь?'));
  const sg = await suggestActions(s);
  assert.equal(sg.items.length, 3);
  assert.equal(s.advisor.suggestions.situation, 'Війна.');
});

test('програми: валідація, щомісячний поступ, завершення і скасування', () => {
  const s = createGame('modern', 'POL', 5);
  assert.equal(validateInitiative(s, 'POL', { kind: 'economic_reform', target: null, duration: 1, intensity: 'medium', title: null }).ok, false, 'занадто коротка');
  assert.equal(validateInitiative(s, 'POL', { kind: 'trade_negotiation', target: null, duration: 6, intensity: 'medium', title: null }).ok, false, 'потрібна ціль');
  const r = startInitiative(s, 'POL', { kind: 'export_development', target: null, duration: 6, intensity: 'high', title: 'Експорт' });
  assert.equal(r.ok, true);
  assert.equal(startInitiative(s, 'POL', { kind: 'export_development', target: null, duration: 6, intensity: 'high', title: null }).ok, false, 'без дублікатів');
  const treasury = s.nations.POL.treasury;
  tick(s, 3);
  assert.ok(r.initiative.elapsed >= 3 && r.initiative.spent > 0);
  assert.ok(s.nations.POL.treasury !== treasury);
  tick(s, 4);
  assert.equal(r.initiative.status, 'success');
  const r2 = startInitiative(s, 'POL', { kind: 'education_science', target: null, duration: 24, intensity: 'low', title: null });
  assert.equal(cancelInitiative(s, 'POL', r2.initiative.id).ok, true);
  assert.equal(r2.initiative.status, 'cancelled');
  const inf = influenceOf(s, 'USA');
  assert.ok(inf > influenceOf(s, 'POL') && inf <= 100);
});

test('HTTP API: програми, перемотування часу, радник без ключа', async () => {
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.GEMINI_API_KEY;
  setClientForTesting(null);
  const { default: app } = await import('../server/index.js');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
  };
  try {
    const g = await call('POST', '/api/games', { scenarioId: 'modern', playerId: 'CAN' });
    const id = g.data.id;
    const ini = await call('POST', `/api/games/${id}/initiatives`, { initiative: { kind: 'export_development', target: null, duration: 12, intensity: 'medium', title: null } });
    assert.equal(ini.status, 200);
    assert.equal(ini.data.view.initiatives.length, 1);
    const bad = await call('POST', `/api/games/${id}/initiatives`, { initiative: { kind: 'nope', duration: 12 } });
    assert.equal(bad.status, 400);
    for (let i = 0; i < 3; i++) await call('POST', `/api/games/${id}/tick`, { months: 1 });
    const t = await call('GET', `/api/games/${id}`);
    assert.equal(t.data.turn, 3);
    assert.equal(t.data.snapshots.length, 3);
    const rw = await call('POST', `/api/games/${id}/rewind`, { turn: 1 });
    assert.equal(rw.status, 200);
    assert.equal(rw.data.view.turn, 1);
    const del = await call('DELETE', `/api/games/${id}/initiatives/${ini.data.view.initiatives[0].id}`);
    assert.equal(del.status, 200);
    const adv = await call('POST', `/api/games/${id}/advisor`, { message: 'привіт' });
    assert.equal(adv.status, 503);
    const nv = await call('GET', `/api/games/${id}/nations/USA`);
    assert.ok(Array.isArray(nv.data.problems));
    const flag = await fetch(`${base}/flags/ca.svg`);
    assert.equal(flag.status, 200);
  } finally { server.close(); }
});
