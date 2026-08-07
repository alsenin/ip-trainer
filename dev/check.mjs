#!/usr/bin/env node
/**
 * Headless-прогон движка тренажёра.
 *
 * Тренажёр — один self-contained index.html без сборки, поэтому здесь мы
 * вырезаем из него секции <script data-engine="..."> (это и есть движок:
 * модель, форматтеры, парсер, команды, дифф, сценарии, уроки, selftest),
 * выполняем их в отдельном vm-контексте и запускаем IPT.SELFTEST.run().
 *
 *   node dev/check.mjs            # прогнать все проверки
 *   node dev/check.mjs -v         # печатать каждую проверку
 *   node dev/check.mjs -f route   # только группы, чьё имя содержит "route"
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(here, '..', 'index.html');

export function loadEngine(path = htmlPath) {
  const html = readFileSync(path, 'utf8');
  const re = /<script\s+data-engine="([^"]+)">([\s\S]*?)<\/script>/g;
  const parts = [];
  let m;
  while ((m = re.exec(html)) !== null) parts.push({ name: m[1], code: m[2], index: m.index });
  if (!parts.length) throw new Error('в index.html не найдено ни одной секции <script data-engine="…">');

  const sandbox = { console, structuredClone, JSON, Math, Date, BigInt, TextEncoder, TextDecoder };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const p of parts) {
    // номер строки в index.html — чтобы стектрейс указывал в реальный файл
    const lineOffset = html.slice(0, p.index).split('\n').length - 1;
    try {
      new vm.Script(p.code, { filename: 'index.html', lineOffset }).runInContext(sandbox);
    } catch (e) {
      throw new Error(`секция "${p.name}" не загрузилась: ${e.message}\n${e.stack}`);
    }
  }
  if (!sandbox.IPT) throw new Error('движок не выставил globalThis.IPT');
  return { IPT: sandbox.IPT, parts: parts.map((p) => p.name) };
}

function main() {
  const argv = process.argv.slice(2);
  const verbose = argv.includes('-v') || argv.includes('--verbose');
  const fi = argv.indexOf('-f');
  const filter = fi >= 0 ? argv[fi + 1] : null;

  const { IPT, parts } = loadEngine();
  if (!IPT.SELFTEST || typeof IPT.SELFTEST.run !== 'function')
    throw new Error('секция selftest не найдена или не экспортирует run()');

  const t0 = process.hrtime.bigint();
  const res = IPT.SELFTEST.run({ filter });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  const RED = '\x1b[31m', GRN = '\x1b[32m', DIM = '\x1b[2m', OFF = '\x1b[0m', BLD = '\x1b[1m';
  console.log(`${DIM}секции: ${parts.join(', ')}${OFF}\n`);

  let group = null;
  for (const r of res.results) {
    if (r.group !== group) { group = r.group; if (verbose || !r.ok) console.log(`${BLD}${group}${OFF}`); }
    if (!r.ok) {
      console.log(`  ${RED}✗${OFF} ${r.name}`);
      console.log(`      ${DIM}ожидалось:${OFF} ${JSON.stringify(r.want)}`);
      console.log(`      ${DIM}получено: ${OFF} ${JSON.stringify(r.got)}`);
    } else if (verbose) {
      console.log(`  ${GRN}✓${OFF} ${r.name}`);
    }
  }

  const bad = res.results.filter((r) => !r.ok).length;
  const line = `${res.results.length - bad}/${res.results.length} проверок пройдено за ${ms.toFixed(0)} ms`;
  console.log(bad ? `\n${RED}${line} — ${bad} провалено${OFF}` : `\n${GRN}${line}${OFF}`);
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith('check.mjs')) main();
