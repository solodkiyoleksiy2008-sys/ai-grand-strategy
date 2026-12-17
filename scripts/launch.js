// Локальний запуск гри одним кліком: перевірка Node.js, встановлення залежностей,
// налаштування ключа AI (Gemini безкоштовно або Claude) у файлі .env (лише на цьому комп'ютері), старт сервера й відкриття браузера.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 12)) {
  console.error(`Потрібен Node.js 20.12 або новіший (у вас ${process.versions.node}). Завантажте його з https://nodejs.org (версія LTS).`);
  process.exit(1);
}

// 1. Залежності
const depsReady = ['express', '@anthropic-ai/sdk', 'zod', 'd3-geo', 'topojson-client', 'world-atlas']
  .every((d) => fs.existsSync(path.join(root, 'node_modules', d, 'package.json')));
if (!depsReady) {
  console.log('Перший запуск: встановлюю залежності (це займе хвилину-дві)…');
  const r = spawnSync('npm install --no-audit --no-fund --loglevel=error', { stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error('Не вдалося встановити залежності. Перевірте підключення до інтернету й спробуйте ще раз.');
    process.exit(1);
  }
}

// 2. Ключ AI — зберігається у .env поруч із грою і ніколи не передається в браузер.
//    Gemini — безкоштовний рівень з денним лімітом; Claude — платний.
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);

function saveEnv(values) {
  let text = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8')
    : fs.existsSync(path.join(root, '.env.example')) ? fs.readFileSync(path.join(root, '.env.example'), 'utf8') : '';
  for (const [k, v] of Object.entries(values)) {
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.replace(/\n?$/, '\n')}${k}=${v}\n`;
    process.env[k] = v;
  }
  fs.writeFileSync(envPath, text, { mode: 0o600 });
}

async function checkGeminiKey(key) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15000) });
    if (res.ok) return 'ok';
    if ([400, 401, 403].includes(res.status)) return 'invalid';
    return `HTTP ${res.status}`;
  } catch (err) {
    return err?.message ?? 'немає з\'єднання';
  }
}

if (!hasKey() && process.stdin.isTTY) {
  console.log(`
AI-лідери (переговори, накази, хроніка) потребують ключа AI. Оберіть варіант:
  1 — Google Gemini: БЕЗКОШТОВНО (з денним лімітом запитів).
      Ключ: https://aistudio.google.com/apikey → "Create API key" (потрібен лише акаунт Google).
  2 — Claude: платно, найкраща якість. Ключ: https://console.anthropic.com → API Keys.
  Enter — грати без AI (симуляція і звичайні AI-держави працюють і так).`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const choice = (await rl.question('Ваш вибір (1 / 2 / Enter): ')).trim();
  if (choice === '1' || choice === '2') {
    const gemini = choice === '1';
    let key = '';
    for (let i = 0; i < 3; i++) {
      key = (await rl.question(`Вставте ключ ${gemini ? 'Gemini' : 'Claude'} і натисніть Enter: `)).trim();
      if (!key || !gemini) break;
      const check = await checkGeminiKey(key);
      if (check === 'ok') { console.log('Ключ Gemini працює ✔'); break; }
      if (check === 'invalid') { console.log('Google не прийняв цей ключ. Скопіюйте його ще раз з https://aistudio.google.com/apikey'); key = ''; continue; }
      console.log(`Не вдалося перевірити ключ (${check}) — збережу як є.`);
      break;
    }
    if (key) {
      saveEnv(gemini ? { AI_PROVIDER: 'gemini', GEMINI_API_KEY: key } : { AI_PROVIDER: 'claude', ANTHROPIC_API_KEY: key });
      console.log('Ключ збережено у файлі .env (змінити його можна там же).');
    }
  }
  rl.close();
  if (!hasKey()) {
    if (!fs.existsSync(envPath)) saveEnv({});
    console.log('Гра запуститься без AI. Ключ можна додати під час наступного запуску.');
  }
}

// 3. Сервер + браузер
const { startServer } = await import('../server/index.js');
try {
  await startServer({ open: process.env.OPEN_BROWSER !== '0' });
} catch {
  process.exitCode = 1;
}
