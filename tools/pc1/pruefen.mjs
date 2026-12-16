// node tools/pc1/pruefen.mjs [--aufgabe <task of vite.config.ts>] [--stichprobe N]
// Runs the validators through the result store (vp run): what ran green on the same inputs is replayed, not run again.
// Under PRUEF_SPERRE (pruefe-allein.ps1) it takes a place only if at least one task is a miss. The last line is the hit
// rate; --stichprobe N checks N random hits again without the store and turns red if the store held a green result.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { aufgabe: { type: 'string', default: 'alles' }, stichprobe: { type: 'string', default: '0' } },
});
const samples = Number(values.stichprobe);
if (!Number.isSafeInteger(samples) || samples < 0) throw new Error('--stichprobe needs a whole number');

const root = path.resolve(import.meta.dirname, '../..');
const vp = path.join(root, 'node_modules', 'vite-plus', 'bin', 'vp');
if (!existsSync(vp)) {
  console.error('pruefen: node_modules is missing: npm install --no-package-lock --no-audit --no-fund');
  process.exit(1);
}
const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const cache = process.env['VITE_CACHE_PATH'] ?? path.join(common, 'vp-cache');

// The validators need Python 3.14: the venv of this checkout (CI: D:/MD-CI/.venv), else the one of the main folder.
const python = [path.join(root, '.venv'), 'D:/Millennium-Dawn/.venv']
  .map(v => path.join(v, 'Scripts'))
  .find(d => existsSync(path.join(d, 'python.exe')));
if (python === undefined) {
  console.error('pruefen: no .venv with python.exe in this checkout or in D:/Millennium-Dawn');
  process.exit(1);
}

// Behind the lock the cores it grants (PRUEF_WORKER), else 6: at most 3 validators at once, the rest as workers each.
// split_cpu_budget gives a single validator all cores otherwise.
const budget = Number(process.env['PRUEF_WORKER'] ?? 0) || 6;
const PARALLEL = Math.min(3, budget);
const run = randomBytes(8).toString('hex');
const env = {
  ...process.env,
  VITE_CACHE_PATH: cache,
  PRUEFEN_LAUF: run,
  MD_MAX_WORKERS: String(Math.max(1, Math.floor(budget / PARALLEL))),
  PATH: `${python}${path.delimiter}${process.env['PATH'] ?? ''}`,
  PYTHONUTF8: '1',
};

try {
  os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // Without the right to lower the priority it runs with normal priority.
}

// disabled = a task without a store (the collector); a hit replays the stored result
const replays = s => ['hit', 'disabled'].includes(s.cache?.status);

function misses() {
  const dry = spawnSync(process.execPath, [vp, 'run', '--dry-run', '--json', values.aufgabe], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  if (dry.status !== 0) throw new Error(`vp --dry-run: ${dry.stderr}`);
  return Object.values(JSON.parse(dry.stdout).plan).flatMap(t =>
    t.steps.filter(s => !replays(s)).map(s => `${t.name} (${s.cache?.status})`),
  );
}

// Only a run that really checks waits for a place of the lock (else minutes of waiting for a replay).
const lock = process.env['PRUEF_SPERRE'];
if (lock) {
  const missing = misses();
  if (missing.length > 0) {
    console.log(`pruefen: ${String(missing.length)} to check, waiting for a place: ${missing.join(', ')}`);
    const rest = { ...process.env };
    delete rest['PRUEF_SPERRE'];
    rest['PRUEF_FEHLSCHUESSE'] = `${String(missing.length)} 0`;
    const locked = spawnSync('pwsh', ['-NoProfile', '-File', lock, process.execPath, ...process.argv.slice(1)], {
      cwd: root,
      env: rest,
      stdio: 'inherit',
    });
    if (locked.error) throw locked.error;
    process.exit(locked.status ?? 1);
  }
  console.log('pruefen: everything from the store, no place needed');
}

const start = performance.now();
const begin = Date.now();
const r = spawnSync(process.execPath, [vp, 'run', '--concurrency-limit', String(PARALLEL), values.aufgabe], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (r.error) throw r.error;
let code = r.status ?? 1;

function summaries() {
  const found = [];
  const walk = (dir, depth) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isFile() && e.name === 'last-summary.json') found.push(p);
      else if (e.isDirectory() && depth > 0) walk(p, depth - 1);
    }
  };
  walk(cache, 2);
  return found;
}

// The collector task carries the run id; when vp stops after a failure it may be missing, then the newest summary counts.
function summary() {
  try {
    const read = p => JSON.parse(readFileSync(p, 'utf8'));
    const written = summaries().filter(p => statSync(p).mtimeMs >= begin);
    const own = written.map(read).find(s => s.tasks?.some(t => typeof t.command === 'string' && t.command.endsWith(run)));
    if (own !== undefined) return own;
    const newest = written.toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    return newest === undefined ? undefined : read(newest);
  } catch {
    return undefined;
  }
}

const tasks = (summary()?.tasks ?? []).filter(t => !/node -e ""/.test(t.command));
const hits = tasks.filter(t => t.result?.CacheHit !== undefined);
// a task vp stopped after the first failure ends with exit code 1 like a red validator
for (const t of tasks.filter(t => t.result?.Spawned?.outcome?.Failed !== undefined))
  console.log(`pruefen: RED or stopped: ${t.command}`);

const candidates = hits.filter(t => /^val-/.test(t.task_name));
if (code === 0 && samples > 0 && candidates.length > 0) {
  const rank = t => createHash('sha256').update(`${run}:${t.task_name}`).digest('hex');
  for (const t of candidates.toSorted((a, b) => rank(a).localeCompare(rank(b))).slice(0, samples)) {
    console.log(`pruefen: sample without store: ${t.command}`);
    const n = spawnSync(process.execPath, [vp, 'run', '--no-cache', t.task_name], { cwd: root, env, stdio: 'inherit' });
    if (n.error) throw n.error;
    if (n.status !== 0) {
      console.error(`pruefen: sample RED, the store held a green result: ${t.command}`);
      code = n.status ?? 1;
    }
  }
}

console.log(`pruefen: ${((performance.now() - start) / 1000).toFixed(0)} s`);
const rate = tasks.length === 0 ? 0 : (100 * hits.length) / tasks.length;
console.log(
  `pruefen: ${String(tasks.length)} Aufgaben, ${String(hits.length)} aus dem Speicher, ${String(tasks.length - hits.length)} geprüft, Trefferquote ${rate.toFixed(0)} %`,
);
process.exit(code);
