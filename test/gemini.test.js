// Тести безкоштовного провайдера Gemini без мережі: підмінений fetch імітує Gemini API.
// Перевіряємо формат запиту, автовибір моделі, валідацію відповіді та обробку лімітів.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.AI_PROVIDER = 'gemini';
process.env.GEMINI_API_KEY = 'test-gemini-key';
delete process.env.ANTHROPIC_API_KEY;
const { setGeminiFetchForTesting, pickGeminiModel, toGeminiSchema } = await import('../server/ai/gemini.js');
const { aiInfo } = await import('../server/ai/llm.js');
const { leaderChat, interpretOrder } = await import('../server/ai/agents.js');
const { createGame } = await import('../server/engine/state.js');
const { OrderSchema } = await import('../server/ai/agents.js');
const { z } = await import('zod');

const EMPTY = { target: null, territory: null, amount: null, sector: null, terms: null, gov: null, proposal_id: null, accept: null, reason: null };
const MODELS = { models: [
  { name: 'models/gemini-9.0-flash-image', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-9.0-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
  { name: 'models/gemini-8.5-flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] },
] };

function fakeGemini(handler) {
  const calls = [];
  setGeminiFetchForTesting(async (url, init) => {
    const call = { url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    if (call.url.includes('/models?')) return Response.json(MODELS);
    const r = handler(call, calls.filter((c) => c.method === 'POST').length);
    if (r instanceof Response) return r;
    return Response.json({
      candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(r) }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
    });
  });
  return calls;
}

test('вибір моделі: найновіша звичайна Flash або псевдонім latest', () => {
  assert.equal(pickGeminiModel(MODELS.models), 'gemini-9.0-flash');
  assert.equal(pickGeminiModel([...MODELS.models, { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }]), 'gemini-flash-latest');
});

test('схема для Gemini: лише підтримувані ключові слова', () => {
  const js = toGeminiSchema(z.toJSONSchema(OrderSchema));
  const text = JSON.stringify(js);
  assert.ok(!text.includes('$schema') && !text.includes('additionalProperties') && !text.includes('maxLength'));
  assert.equal(js.type, 'object');
  assert.ok(js.required.includes('commands'));
});

test('чат із лідером через Gemini: формат запиту та валідація команд рушієм', async () => {
  const s = createGame('modern', 'UKR', 1);
  const calls = fakeGemini(() => ({
    reply: 'Польща підтримає вас.', tone: 'friendly', relation_change: 5, proposal_decisions: [],
    commands: [{ ...EMPTY, type: 'send_aid', target: 'UKR', amount: 1 }, { ...EMPTY, type: 'declare_war', target: 'POL' }],
    memory_note: 'Україна просила допомоги',
  }));
  const r = await leaderChat(s, 'POL', 'Нам потрібна допомога');
  const post = calls.find((c) => c.method === 'POST');
  assert.match(post.url, /models\/gemini-9\.0-flash:generateContent$/);
  assert.equal(post.headers['x-goog-api-key'], 'test-gemini-key');
  assert.ok(!post.url.includes('test-gemini-key'), 'ключ не в URL');
  assert.equal(post.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(post.body.generationConfig.responseJsonSchema.type, 'object');
  assert.ok(post.body.systemInstruction.parts[0].text.length > 50);
  assert.equal(post.body.contents.at(-1).role, 'user');
  assert.equal(r.outcomes[0].ok, true);
  assert.equal(r.outcomes[1].ok, false, 'рушій відхиляє неможливу команду');
  assert.equal(aiInfo().provider, 'gemini');
  assert.equal(aiInfo().model, 'gemini-9.0-flash');
});

test('Gemini не прийняв responseJsonSchema → повтор зі схемою в тексті запиту', async () => {
  const s = createGame('modern', 'UKR', 1);
  const calls = fakeGemini((call, n) => n === 1
    ? Response.json({ error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseJsonSchema"' } }, { status: 400 })
    : { feasibility: 'feasible', interpretation: 'Підвищити податки', narrative: 'Уряд підвищив податки.', commands: [{ ...EMPTY, type: 'set_tax', amount: 0.3 }], refusal_reason: null });
  const r = await interpretOrder(s, 'Підвищити податки до 30%');
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.generationConfig.responseJsonSchema, undefined);
  assert.match(posts[1].body.systemInstruction.parts[0].text, /JSON-схемі/);
  assert.ok(r.results.every((o) => o.ok));
  assert.equal(s.nations.UKR.taxRate, 0.3);
  setGeminiFetchForTesting(null);
});

test('некоректна відповідь Gemini не застосовується; денний ліміт — зрозуміла помилка', async () => {
  const s = createGame('modern', 'UKR', 1);
  fakeGemini(() => ({ feasibility: 'maybe', commands: 'ні' }));
  await assert.rejects(() => interpretOrder(s, 'Щось'), /схемі/);
  const calls = fakeGemini(() => Response.json({ error: { code: 429, message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, GenerateRequestsPerDayPerProjectPerModel-FreeTier' } }, { status: 429 }));
  await assert.rejects(() => interpretOrder(s, 'Щось'), (err) => err.status === 429);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1, 'денний ліміт не повторюємо');
  assert.match(s.aiLog.at(-1).error, /денний ліміт/);
});
