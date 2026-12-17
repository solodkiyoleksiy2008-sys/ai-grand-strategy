// Збереження та завантаження партій (JSON-файли в каталозі saves/), з перевіркою схеми.
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SAVE_VERSION } from './engine/state.js';
import { SCENARIOS } from './data/scenarios.js';
import { dateLabel } from './engine/util.js';

export const SAVE_DIR = process.env.SAVE_DIR || path.resolve('saves');

const NationSave = z.object({
  id: z.string(), name: z.string(), gov: z.string(), alive: z.boolean(), isAI: z.boolean(),
  treasury: z.number(), debt: z.number(), taxRate: z.number().min(0).max(1),
  spending: z.object({ military: z.number(), welfare: z.number(), infrastructure: z.number(), research: z.number() }),
  stability: z.number(), approval: z.number(), army: z.number(), techLevel: z.number(),
  leader: z.object({ name: z.string(), title: z.string(), traits: z.array(z.string()) }),
}).passthrough();

const TerritorySave = z.object({
  id: z.string(), owner: z.string(), core: z.string(), population: z.number(), gdp: z.number(),
  occupiedBy: z.string().nullable(),
}).passthrough();

export const GameStateSchema = z.object({
  version: z.number().int(),
  scenarioId: z.string().refine((s) => Boolean(SCENARIOS[s]), 'невідомий сценарій'),
  date: z.object({ year: z.number().int(), month: z.number().int().min(1).max(12) }),
  turn: z.number().int().min(0),
  rng: z.number(),
  playerId: z.string(),
  settings: z.object({}).passthrough(),
  nations: z.record(z.string(), NationSave),
  territories: z.record(z.string(), TerritorySave),
  relations: z.record(z.string(), z.number()),
  treaties: z.array(z.object({ id: z.string(), type: z.enum(['alliance', 'trade', 'sanctions']), members: z.array(z.string()) }).passthrough()),
  wars: z.array(z.object({ id: z.string(), attackers: z.array(z.string()), defenders: z.array(z.string()), score: z.number() }).passthrough()),
  proposals: z.array(z.object({}).passthrough()),
  events: z.array(z.object({}).passthrough()),
  news: z.array(z.object({}).passthrough()),
  memory: z.record(z.string(), z.object({ entries: z.array(z.object({}).passthrough()), summary: z.string(), attitudes: z.record(z.string(), z.number()) })),
  chats: z.record(z.string(), z.array(z.object({}).passthrough())),
}).passthrough();

export const SaveFileSchema = z.object({
  meta: z.object({ name: z.string().max(80), savedAt: z.string(), scenarioName: z.string(), date: z.string(), player: z.string() }),
  state: GameStateSchema,
});

/** Перевірка цілісності: усі посилання на держави вказують на існуючі записи. */
export function validateIntegrity(state) {
  const errors = [];
  if (state.version > SAVE_VERSION) errors.push(`Збереження новішої версії (${state.version}).`);
  if (!state.nations[state.playerId]) errors.push('Держава гравця відсутня.');
  for (const t of Object.values(state.territories)) {
    if (!state.nations[t.owner]) errors.push(`Територія ${t.id}: невідомий власник ${t.owner}.`);
    if (t.occupiedBy && !state.nations[t.occupiedBy]) errors.push(`Територія ${t.id}: невідомий окупант.`);
  }
  for (const w of state.wars) for (const m of [...w.attackers, ...w.defenders]) if (!state.nations[m]) errors.push(`Війна ${w.id}: невідома держава ${m}.`);
  return errors;
}

export function parseSave(json) {
  const r = SaveFileSchema.safeParse(json);
  if (!r.success) throw new Error(`Файл збереження пошкоджено: ${r.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const errs = validateIntegrity(r.data.state);
  if (errs.length) throw new Error(`Збереження не пройшло перевірку цілісності: ${errs.slice(0, 4).join(' ')}`);
  return r.data;
}

export function buildSave(state, name) {
  return {
    meta: {
      name: (name || 'Збереження').slice(0, 80),
      savedAt: new Date().toISOString(),
      scenarioName: state.scenarioName,
      date: dateLabel(state.date),
      player: state.nations[state.playerId]?.name ?? state.playerId,
    },
    state,
  };
}

const safeName = (s) => s.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'save';

export async function writeSave(state, name) {
  await fs.mkdir(SAVE_DIR, { recursive: true });
  const save = buildSave(state, name);
  const file = `${safeName(save.meta.name)}_${Date.now()}.json`;
  await fs.writeFile(path.join(SAVE_DIR, file), JSON.stringify(save));
  return { file, meta: save.meta };
}

function resolveFile(file) {
  if (!/^[\p{L}\p{N}_-]+\.json$/u.test(file)) throw new Error('Некоректне ім\'я файлу.');
  return path.join(SAVE_DIR, file);
}

export async function listSaves() {
  await fs.mkdir(SAVE_DIR, { recursive: true });
  const files = (await fs.readdir(SAVE_DIR)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const file of files) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(SAVE_DIR, file), 'utf8'));
      out.push({ file, ...raw.meta });
    } catch {
      out.push({ file, name: file, corrupted: true });
    }
  }
  return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

export async function readSave(file) {
  const raw = JSON.parse(await fs.readFile(resolveFile(file), 'utf8'));
  return parseSave(raw);
}

export async function deleteSave(file) {
  await fs.unlink(resolveFile(file));
}
