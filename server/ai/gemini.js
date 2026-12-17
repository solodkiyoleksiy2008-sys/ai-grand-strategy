// Клієнт Google Gemini API (лише на сервері) — безкоштовний варіант AI для гри.
// Ключ береться з GEMINI_API_KEY і ніколи не передається у frontend.
// Відповідь запитується як JSON за JSON-схемою (responseJsonSchema), а потім повністю перевіряється zod-схемою,
// тож рушій гри отримує лише валідні дані — так само, як і з Claude.
import { z } from 'zod';
import { AIUnavailableError, AIResponseError, usageStats, makeLimiter, trimLog, parseStructured } from './common.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
// Безкоштовний рівень має малий ліміт запитів за хвилину, тому за замовчуванням — по одному запиту.
const withSlot = makeLimiter(Number(process.env.GEMINI_MAX_CONCURRENT || 1));

let fetchImpl = (...a) => fetch(...a);
/** Лише для автотестів: підмінити fetch. */
export function setGeminiFetchForTesting(f) {
  fetchImpl = f ?? ((...a) => fetch(...a));
  resolvedModel = null;
  schemaFieldUnsupported = false;
}

const apiKey = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
export function geminiAvailable() {
  return Boolean(apiKey());
}

export class GeminiHTTPError extends Error {
  constructor(status, message, retryAfterMs) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetchImpl(`${API}/${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey() },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    throw new GeminiHTTPError(0, `Немає з'єднання з Gemini API (${err?.message ?? err}).`);
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* не JSON */
  }
  if (!res.ok) {
    const message = json?.error?.message ?? text.slice(0, 300);
    const retry = json?.error?.details?.find((d) => String(d['@type']).endsWith('RetryInfo'))?.retryDelay;
    const retryMs = retry ? Math.ceil(parseFloat(retry) * 1000) : null;
    throw new GeminiHTTPError(res.status, message, retryMs);
  }
  return json;
}

// ---------- Вибір моделі ----------
// Назви моделей Gemini часто змінюються, тому за замовчуванням модель обирається автоматично зі списку,
// доступного саме для цього ключа (GET /models). GEMINI_MODEL у .env задає модель явно.
let resolvedModel = null;
export function geminiModelName() {
  return process.env.GEMINI_MODEL || resolvedModel || 'gemini (автовибір)';
}

export function pickGeminiModel(models) {
  const usable = models
    .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m) => String(m.name).replace(/^models\//, ''));
  if (usable.includes('gemini-flash-latest')) return 'gemini-flash-latest';
  const excluded = /(image|tts|audio|live|embed|vision|exp|preview|thinking|lite|8b|learnlm|robotics|computer)/i;
  const flash = usable
    .map((name) => ({ name, m: name.match(/^gemini-(\d+(?:\.\d+)?)-flash(?:-(\d+))?$/) }))
    .filter((x) => x.m && !excluded.test(x.name))
    .sort((a, b) => parseFloat(b.m[1]) - parseFloat(a.m[1]) || (a.m[2] ? 1 : -1));
  if (flash.length) return flash[0].name;
  const anyFlash = usable.filter((n) => /flash/i.test(n) && !/(image|tts|audio|live|embed)/i.test(n)).sort().reverse();
  if (anyFlash.length) return anyFlash[0];
  throw new AIResponseError('Для цього ключа Gemini не знайдено жодної придатної моделі Flash. Задайте GEMINI_MODEL у файлі .env.');
}

async function getModel() {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL;
  if (resolvedModel) return resolvedModel;
  const models = [];
  let pageToken = '';
  for (let i = 0; i < 5; i++) {
    const r = await request('GET', `models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    models.push(...(r?.models ?? []));
    pageToken = r?.nextPageToken;
    if (!pageToken) break;
  }
  resolvedModel = pickGeminiModel(models);
  console.log(`Gemini: обрано модель ${resolvedModel}`);
  return resolvedModel;
}

// ---------- JSON-схема для Gemini ----------
// Gemini підтримує підмножину JSON Schema: залишаємо лише базові ключові слова.
// Точні межі (довжина рядків тощо) все одно перевіряє zod після відповіді.
const KEEP = new Set(['type', 'properties', 'required', 'items', 'enum', 'anyOf', 'description', 'minimum', 'maximum', 'minItems', 'maxItems', 'format']);
export function toGeminiSchema(node) {
  if (Array.isArray(node)) return node.map(toGeminiSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'const') out.enum = [v];
    else if (k === 'oneOf') out.anyOf = toGeminiSchema(v);
    else if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v).map(([p, s]) => [p, toGeminiSchema(s)]));
    else if (KEEP.has(k)) out[k] = toGeminiSchema(v);
  }
  if (out.format && !['date-time', 'enum'].includes(out.format)) delete out.format;
  return out;
}

let schemaFieldUnsupported = false; // якщо API не прийняв responseJsonSchema — передаємо схему в тексті запиту

/** Структурований виклик Gemini — той самий інтерфейс, що й у Claude. */
export async function geminiCall({ system, prompt, schema, history = [], label, log, maxTokens = 16000 }) {
  if (!geminiAvailable()) throw new AIUnavailableError();
  const jsonSchema = toGeminiSchema(z.toJSONSchema(schema));
  const contents = [...history, { role: 'user', content: prompt }].map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  let lastError = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    const started = Date.now();
    try {
      const model = await getModel();
      const systemText = schemaFieldUnsupported
        ? `${system}\n\nВідповідай ЛИШЕ JSON-об'єктом, що відповідає цій JSON-схемі:\n${JSON.stringify(jsonSchema)}`
        : system;
      const body = {
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: maxTokens,
          ...(schemaFieldUnsupported ? {} : { responseJsonSchema: jsonSchema }),
        },
      };
      let response;
      try {
        response = await withSlot(() => request('POST', `models/${encodeURIComponent(model)}:generateContent`, body));
      } catch (err) {
        if (err instanceof GeminiHTTPError && err.status === 400 && !schemaFieldUnsupported && /schema/i.test(err.message)) {
          schemaFieldUnsupported = true; // повторимо одразу, зі схемою в тексті запиту
          throw new AIResponseError(`Gemini не прийняв JSON-схему (${err.message}); повторюю зі схемою в тексті запиту.`);
        }
        throw err;
      }
      usageStats.calls++;
      usageStats.inputTokens += response?.usageMetadata?.promptTokenCount ?? 0;
      usageStats.outputTokens += response?.usageMetadata?.candidatesTokenCount ?? 0;
      usageStats.cacheReadTokens += response?.usageMetadata?.cachedContentTokenCount ?? 0;

      if (response?.promptFeedback?.blockReason) throw new AIResponseError(`Gemini заблокував запит (${response.promptFeedback.blockReason}).`);
      const cand = response?.candidates?.[0];
      if (!cand) throw new AIResponseError('Gemini не повернув відповіді.');
      if (cand.finishReason === 'MAX_TOKENS') throw new AIResponseError('Відповідь Gemini обрізана (MAX_TOKENS).');
      if (cand.finishReason && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(cand.finishReason)) {
        throw new AIResponseError(`Gemini відмовився відповідати (${cand.finishReason}).`);
      }
      const text = (cand.content?.parts ?? []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
      const data = parseStructured(stripFences(text), schema, 'Gemini');
      log?.push({ at: new Date().toISOString(), label, ok: true, ms: Date.now() - started, model, usage: response.usageMetadata ? { in: response.usageMetadata.promptTokenCount ?? 0, out: response.usageMetadata.candidatesTokenCount ?? 0 } : null });
      trimLog(log);
      return data;
    } catch (err) {
      lastError = err;
      usageStats.failures++;
      log?.push({ at: new Date().toISOString(), label, ok: false, ms: Date.now() - started, error: describeGeminiError(err) });
      trimLog(log);
      if (attempt === 3) break;
      if (err instanceof AIResponseError) {
        if (attempt >= 1 && !/повторюю/.test(err.message)) break; // некоректну відповідь повторюємо один раз
        continue;
      }
      // Тимчасові помилки: ліміт за хвилину (429) і перевантаження (500/503) — чекаємо й повторюємо.
      if (err instanceof GeminiHTTPError && [429, 500, 503].includes(err.status) && !isDailyQuota(err)) {
        await sleep(Math.min(err.retryAfterMs ?? 4000 * (attempt + 1), 30_000));
        continue;
      }
      break;
    }
  }
  throw lastError;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDailyQuota = (err) => err.status === 429 && /per ?day|PerDay|daily/i.test(err.message);
const stripFences = (t) => t.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();

export function describeGeminiError(err) {
  if (err instanceof GeminiHTTPError) {
    if (err.status === 0) return err.message;
    if (err.status === 429) {
      return isDailyQuota(err)
        ? 'Вичерпано безкоштовний денний ліміт Gemini — AI-функції запрацюють знову завтра (симуляція працює й без них).'
        : 'Перевищено ліміт запитів Gemini за хвилину — зачекайте трохи.';
    }
    if (err.status === 400 && /api key/i.test(err.message)) return 'Невірний ключ Gemini API (перевірте GEMINI_API_KEY у файлі .env).';
    if (err.status === 401 || err.status === 403) return `Gemini API відмовив у доступі — перевірте ключ GEMINI_API_KEY (${err.message}).`;
    if (err.status === 404) return `Модель Gemini не знайдена: ${err.message}. Приберіть або змініть GEMINI_MODEL у файлі .env.`;
    return `Помилка Gemini API (${err.status}): ${err.message}`;
  }
  return err?.message ?? String(err);
}
