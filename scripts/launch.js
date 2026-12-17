// Локальний запуск гри одним кліком: перевірка Node.js, встановлення залежностей,
// налаштування ключа Claude API у файлі .env (лише на цьому комп'ютері), старт сервера й відкриття браузера.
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

// 2. Ключ Claude API — зберігається у .env поруч із грою і ніколи не передається в браузер.
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN && !fs.existsSync(envPath) && process.stdin.isTTY) {
  console.log('\nДля AI-лідерів (переговори, накази, хроніка) потрібен ключ Claude API.');
  console.log('Створити ключ: https://console.anthropic.com → API Keys.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const key = (await rl.question('Вставте ключ і натисніть Enter (або просто Enter, щоб грати без AI): ')).trim();
  rl.close();
  const template = fs.existsSync(path.join(root, '.env.example')) ? fs.readFileSync(path.join(root, '.env.example'), 'utf8') : 'ANTHROPIC_API_KEY=\n';
  fs.writeFileSync(envPath, template.replace(/^ANTHROPIC_API_KEY=.*$/m, `ANTHROPIC_API_KEY=${key}`), { mode: 0o600 });
  console.log(key ? 'Ключ збережено у файлі .env.' : 'Гра запуститься без AI. Ключ можна додати пізніше у файлі .env.');
  if (key) process.env.ANTHROPIC_API_KEY = key;
}

// 3. Сервер + браузер
const { startServer } = await import('../server/index.js');
try {
  await startServer({ open: process.env.OPEN_BROWSER !== '0' });
} catch {
  process.exitCode = 1;
}
