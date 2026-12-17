// Тести інтеграції з Claude без мережі: перевіряємо, що запит формується правильно
// (модель, структуровані відповіді, fallbacks) і що відповіді проходять схеми та валідацію рушія.
// Справжній API тут не викликається — використовується Anthropic SDK з підміненим fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { setClientForTesting, MODEL } from '../server/ai/claude.js';
import { leaderChat, strategicTurn, interpretOrder } from '../server/ai/agents.js';
import { createGame } from '../server/engine/state.js';

function fakeClient(responder) {
  const requests = [];
  const client = new Anthropic({
    apiKey: 'test-key',
    maxRetries: 0,
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url: String(url), headers: init.headers, body });
      const payload = responder(body);
      return new Response(JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        usage: { input_tokens: 10, output_tokens: 10 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

const EMPTY = { target: null, territory: null, amount: null, sector: null, terms: null, gov: null, proposal_id: null, accept: null, reason: null };

test('чат із лідером: формат запиту і застосування валідованих команд', async () => {
  const s = createGame('modern', 'UKR', 1);
  const { client, requests } = fakeClient(() => ({
    reply: 'Польща підтримає вас.', tone: 'friendly', relation_change: 5, proposal_decisions: [],
    commands: [
      { ...EMPTY, type: 'send_aid', target: 'UKR', amount: 1 },
      { ...EMPTY, type: 'declare_war', target: 'POL' }, // неможлива — сама собі
    ],
    memory_note: 'Україна просила допомоги',
  }));
  setClientForTesting(client);
  const relBefore = s.relations['POL|UKR'] ?? 0;
  const r = await leaderChat(s, 'POL', 'Нам потрібна допомога');
  const req = requests[0];
  assert.equal(req.body.model, MODEL);
  assert.equal(req.body.output_config.format.type, 'json_schema');
  assert.equal(req.body.fallbacks, 'default');
  assert.ok(String(req.headers['anthropic-beta'] ?? new Headers(req.headers).get('anthropic-beta')).includes('server-side-fallback'));
  assert.equal(r.outcomes[0].ok, true);
  assert.equal(r.outcomes[1].ok, false, 'рушій відхиляє неможливу команду');
  assert.equal(s.chats.POL.length, 2);
  assert.ok(s.memory.POL.entries.some((e) => e.text.includes('просила допомоги')));
  assert.ok((s.relations['POL|UKR'] ?? 0) > relBefore);
  setClientForTesting(null);
});

test('стратегічний хід: рішення лише для запитаних держав', async () => {
  const s = createGame('modern', 'UKR', 1);
  const { client } = fakeClient(() => ({
    decisions: [
      { nation: 'CHN', assessment: 'Зміцнюємо економіку', public_statement: 'Ми за мир', commands: [{ ...EMPTY, type: 'set_spending', sector: 'research', amount: 0.03 }], initiatives: [{ kind: 'education_science', target: null, duration: 24, intensity: 'high', title: 'Китайська наука 2030' }], memory_note: null },
      { nation: 'UKR', assessment: 'спроба керувати гравцем', public_statement: null, commands: [{ ...EMPTY, type: 'set_tax', amount: 0.05 }], initiatives: [], memory_note: null },
    ],
  }));
  setClientForTesting(client);
  const report = await strategicTurn(s, ['CHN', 'USA']);
  assert.equal(s.nations.CHN.spending.research, 0.03);
  assert.ok(s.initiatives.some((i) => i.nation === 'CHN' && i.title === 'Китайська наука 2030' && i.status === 'active'), 'AI-держава запускає програму');
  assert.notEqual(s.nations.UKR.taxRate, 0.05, 'AI не може керувати державою гравця');
  assert.ok(report.find((x) => x.nation === 'UKR').error);
  setClientForTesting(null);
});

test('некоректна відповідь моделі відхиляється схемою', async () => {
  const s = createGame('modern', 'UKR', 1);
  const { client, requests } = fakeClient(() => ({ feasibility: 'maybe', narrative: 1 }));
  setClientForTesting(client);
  await assert.rejects(() => interpretOrder(s, 'Підвищити податки'), /схемі/);
  assert.equal(requests.length, 2, 'одна повторна спроба');
  setClientForTesting(null);
});
