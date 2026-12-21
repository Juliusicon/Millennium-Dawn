// node tools/pc1/validatoren.mjs [--aufgabe <task of vite.config.ts>] [--stichprobe N]
// Runs the validators through pruefe() of the building block pruefen (result store, lock, test map, sample) with
// Python 3.14 from the .venv and the cores split between the validators running at once (MD_MAX_WORKERS). On a PR
// (PRUEF_BASIS) the changed tools/**/*.py go through the Python tools first.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pruefe } from '@juliusicon/pruefen/pruefen';

const { values } = parseArgs({
  options: { aufgabe: { type: 'string', default: 'alles' }, stichprobe: { type: 'string', default: '1' } },
});
const stichprobe = Number(values.stichprobe);
if (!Number.isSafeInteger(stichprobe) || stichprobe < 0) throw new Error('--stichprobe needs a whole number');

const wurzel = path.resolve(import.meta.dirname, '../..');
const python = [path.join(wurzel, '.venv'), 'D:/Millennium-Dawn/.venv']
  .map(v => path.join(v, 'Scripts'))
  .find(d => existsSync(path.join(d, 'python.exe')));
if (python === undefined) {
  console.error('validatoren: no .venv with python.exe in this checkout or in D:/Millennium-Dawn');
  process.exit(1);
}
const PATH = `${python}${path.delimiter}${process.env['PATH'] ?? ''}`;

const budget = Number(process.env['PRUEF_WORKER'] ?? 0) || 6;
const PARALLEL = Math.min(3, budget);

try {
  os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  console.log('validatoren: no right to lower the priority, normal priority');
}

function zeilen(befehl, args) {
  const r = spawnSync(befehl, args, { cwd: wurzel, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${befehl} ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.split(/\r?\n/).filter(Boolean);
}

function pythonWerkzeuge(basis) {
  const geaendert = zeilen('git', ['diff', '--name-only', '--diff-filter=d', '--no-renames', basis, 'HEAD', '--', 'tools/*.py']);
  if (geaendert.length === 0) {
    console.log('Keine Python-Werkzeuge geändert.');
    return 0;
  }
  const lauf = (befehl, args) => {
    const r = spawnSync(befehl, args, { cwd: wurzel, env: { ...process.env, PATH }, stdio: 'inherit' });
    if (r.error) throw r.error;
    return r.status ?? 1;
  };
  for (const hook of ['ruff', 'black-tools', 'pylint-tools', 'mypy-tools']) {
    if (lauf('pre-commit', ['run', hook, '--files', ...geaendert]) !== 0) return 1;
  }
  const modul = datei => path.basename(datei, '.py').replace(/_test$/, '');
  const namen = new Set(geaendert.map(modul));
  const tests = zeilen('git', ['ls-files', 'tools/tests/*_test.py']).filter(datei => namen.has(modul(datei)));
  if (tests.length === 0) {
    console.log('Keine Testdatei zu den geänderten Werkzeugen.');
    return 0;
  }
  return lauf('python', ['-m', 'pytest', ...tests]);
}

const basis = process.env['PRUEF_BASIS'] || undefined;
if (basis !== undefined && process.env['MD_PYTHON_WERKZEUGE'] === undefined) {
  if (pythonWerkzeuge(basis) !== 0) process.exit(1);
  process.env['MD_PYTHON_WERKZEUGE'] = 'geprueft';
}

process.exit(
  await pruefe({
    wurzel,
    ziel: values.aufgabe,
    umgebung: { PATH, PYTHONUTF8: '1', MD_MAX_WORKERS: String(Math.max(1, Math.floor(budget / PARALLEL))) },
    parallel: PARALLEL,
    stichprobe,
    stichprobeMuster: /^val-/,
    karte: basis === undefined ? undefined : { basis, rauch: [] },
  }),
);
