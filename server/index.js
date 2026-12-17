// HTTP-сервер гри. Ключ Claude API читається лише тут (process.env) і ніколи не надсилається клієнту.
import express from 'express';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listScenarios, SCENARIOS } from './data/scenarios.js';
import { NATIONS } from './data/nations.js';
import { getClientTopology, FLAG_CODES } from './world/map.js';
import { KINDS } from './engine/initiatives.js';
import { createGame } from './engine/state.js';
import * as G from './games.js';
import { writeSave, listSaves, readSave, deleteSave, buildSave, parseSave } from './saves.js';
import Anthropic from '@anthropic-ai/sdk';
import { aiInfo, AIUnavailableError, AIResponseError, describeError } from './ai/llm.js';
import { GeminiHTTPError } from './ai/gemini.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const app = express();
app.use(express.json({ limit: '25mb' }));

app.use(express.static(path.join(root, 'public')));
app.use('/vendor', express.static(path.join(root, 'node_modules/d3-array/dist')));
app.use('/vendor', express.static(path.join(root, 'node_modules/d3-geo/dist')));
app.use('/vendor', express.static(path.join(root, 'node_modules/topojson-client/dist')));
app.use('/flags', express.static(path.join(root, 'node_modules/flag-icons/flags/4x3'), { maxAge: '7d' }));

const wrap = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (err) {
    // Помилки зовнішнього AI API (Claude / Gemini) — зрозумілий опис українською і статус 502.
    const upstream = err instanceof GeminiHTTPError || err instanceof Anthropic.APIError;
    let status = upstream ? 502 : err.status ?? 500;
    if (err instanceof AIUnavailableError) status = 503;
    else if (err instanceof AIResponseError) status = 502;
    const message = upstream ? describeError(err) : err instanceof AIUnavailableError || err instanceof AIResponseError || err.status ? err.message : describeError(err);
    if (status === 500) console.error(err);
    res.status(status).json({ ok: false, error: message });
  }
};

// ---------- Метадані ----------
app.get('/api/meta', wrap(() => ({
  ai: aiInfo(),
  scenarios: listScenarios(),
  initiativeKinds: Object.fromEntries(Object.entries(KINDS).map(([k, x]) => [k, { name: x.name, icon: x.icon, desc: x.desc, min: x.min, max: x.max, cost: x.cost, target: Boolean(x.target) }])),
})));
app.get('/api/map', wrap(() => getClientTopology()));
app.get('/api/flags', wrap(() => FLAG_CODES));

// Перелік держав сценарію для екрана вибору країни
const scenarioCache = {};
app.get('/api/scenarios/:id/nations', wrap((req) => {
  const id = req.params.id;
  if (!SCENARIOS[id]) throw G.httpError(404, 'Сценарій не знайдено.');
  scenarioCache[id] ??= (() => {
    const s = createGame(id, null, 1);
    return {
      nations: Object.values(s.nations).map((n) => ({ id: n.id, name: n.name, gov: n.gov, gdp: n.gdp, population: n.population, army: n.army, color: n.color, leader: n.leader.name, stability: n.stability })),
      territories: Object.fromEntries(Object.values(s.territories).map((t) => [t.id, { owner: t.owner, name: t.name }])),
    };
  })();
  return scenarioCache[id];
}));

// ---------- Партії ----------
app.post('/api/games', wrap((req) => {
  const { scenarioId, playerId } = req.body ?? {};
  if (!SCENARIOS[scenarioId]) throw G.httpError(400, 'Невідомий сценарій.');
  if (typeof playerId !== 'string' || !NATIONS[playerId]) throw G.httpError(400, 'Оберіть державу.');
  const state = G.startGame(scenarioId, playerId);
  return G.clientView(state.id);
}));

app.get('/api/games/:id', wrap((req) => G.clientView(req.params.id)));
app.get('/api/games/:id/nations/:nid', wrap((req) => G.nationView(req.params.id, req.params.nid)));

app.post('/api/games/:id/tick', wrap((req) => {
  const r = G.advance(req.params.id, Number(req.body?.months ?? 1));
  return { events: r.events, view: G.clientView(req.params.id) };
}));

app.post('/api/games/:id/command', wrap((req) => {
  const command = req.body?.command;
  if (!command || typeof command !== 'object') throw G.httpError(400, 'Команду не передано.');
  const r = G.playerCommand(req.params.id, command);
  return { ...r, view: G.clientView(req.params.id) };
}));

// AI-радник: звернення, рішення щодо плану, стратегічні пропозиції
app.post('/api/games/:id/advisor', wrap(async (req) => {
  const { message, focus } = req.body ?? {};
  const r = await G.advisor(req.params.id, String(message ?? '').trim(), focus ? String(focus) : null);
  return { ...r, view: G.clientView(req.params.id) };
}));
app.post('/api/games/:id/plans/:planId', wrap((req) => {
  const { approve, actionIds } = req.body ?? {};
  const ids = Array.isArray(actionIds) ? actionIds.map(String) : null;
  const r = G.decidePlan(req.params.id, req.params.planId, approve === true, ids);
  return { results: r.results ?? [], view: G.clientView(req.params.id) };
}));
app.post('/api/games/:id/suggestions', wrap(async (req) => {
  const r = await G.suggestions(req.params.id);
  return { suggestions: r, view: G.clientView(req.params.id) };
}));
app.post('/api/games/:id/initiatives', wrap((req) => {
  const r = G.launchInitiative(req.params.id, req.body?.initiative);
  return { ...r, view: G.clientView(req.params.id) };
}));
app.delete('/api/games/:id/initiatives/:iniId', wrap((req) => {
  const r = G.stopInitiative(req.params.id, req.params.iniId);
  return { message: r.message, view: G.clientView(req.params.id) };
}));
app.post('/api/games/:id/rewind', wrap((req) => {
  G.rewind(req.params.id, Number(req.body?.turn));
  return { view: G.clientView(req.params.id) };
}));
app.post('/api/games/:id/chat', wrap(async (req) => {
  const { target, message } = req.body ?? {};
  const r = await G.chat(req.params.id, String(target ?? ''), String(message ?? '').trim());
  return { ...r, view: G.clientView(req.params.id) };
}));

app.post('/api/games/:id/orders', wrap(async (req) => {
  const r = await G.orders(req.params.id, String(req.body?.text ?? '').trim());
  return { ...r, view: G.clientView(req.params.id) };
}));

app.post('/api/games/:id/ai-turn', wrap((req) => ({ started: G.forceAI(req.params.id), view: G.clientView(req.params.id) })));
app.post('/api/games/:id/settings', wrap((req) => ({ settings: G.updateSettings(req.params.id, req.body ?? {}) })));
app.post('/api/games/:id/switch', wrap((req) => {
  G.changePlayer(req.params.id, String(req.body?.nationId ?? ''));
  return G.clientView(req.params.id);
}));

// ---------- Збереження ----------
app.get('/api/saves', wrap(() => listSaves()));
app.post('/api/games/:id/save', wrap(async (req) => {
  const { state } = G.getGame(req.params.id);
  return writeSave(state, String(req.body?.name ?? '').trim() || `${state.nations[state.playerId].name}`);
}));
app.post('/api/saves/:file/load', wrap(async (req) => {
  const save = await readSave(req.params.file);
  const state = G.adoptState(save.state);
  return G.clientView(state.id);
}));
app.delete('/api/saves/:file', wrap(async (req) => {
  await deleteSave(req.params.file);
  return { ok: true };
}));
app.get('/api/games/:id/export', wrap((req, res) => {
  const { state } = G.getGame(req.params.id);
  res.setHeader('Content-Disposition', `attachment; filename="grand-strategy-${state.date.year}-${state.date.month}.json"`);
  res.json(buildSave(state, 'Експорт'));
}));
app.post('/api/import', wrap((req) => {
  const save = parseSave(req.body);
  const state = G.adoptState(save.state);
  return G.clientView(state.id);
}));

/** Запуск сервера. open=true — відкрити гру в браузері після старту. */
export function startServer({ port = Number(process.env.PORT || 3000), open = false } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', (err) => {
      if (err) return; // Express 5 передає помилку сюди; її обробляє server.on('error')
      const url = `http://127.0.0.1:${port}`;
      console.log(`\nХроніки Держав запущено: ${url}`);
      const ai = aiInfo();
      console.log(ai.available ? `AI: ${ai.providerName} (${ai.model})${ai.free ? ' — безкоштовний рівень з денним лімітом' : ''}` : 'AI: ВИМКНЕНО — задайте GEMINI_API_KEY (безкоштовно) або ANTHROPIC_API_KEY у файлі .env, щоб увімкнути AI-лідерів.');
      console.log('Щоб зупинити гру, закрийте це вікно або натисніть Ctrl+C.\n');
      if (open) openBrowser(url);
      resolve(server);
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Порт ${port} уже зайнятий — можливо, гра вже запущена. Відкрийте http://127.0.0.1:${port} або закрийте попереднє вікно.`);
        if (open) openBrowser(`http://127.0.0.1:${port}`);
      }
      reject(err);
    });
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) console.log(`Відкрийте в браузері: ${url}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch(() => process.exit(1));
}

export default app;
