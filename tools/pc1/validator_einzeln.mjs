// node tools/pc1/validator_einzeln.mjs --liste                                  one validator name per line
// node tools/pc1/validator_einzeln.mjs <name> [--path .] [--strict] [--no-color]
// Runs one validator the way run_all_validators.py runs it, for the result store (vite.config.ts). The validator list,
// the extra flags of each validator, the interpreter and the workers come from run_all_validators.py itself through one
// `python -c`, so they follow Upstream; only the verdict over exit code and result file is decided here.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PRUEFER } from '../pruefer/liste.ts';

const wurzel = path.resolve(import.meta.dirname, '../..');

const FRAGE = [
  'import json, os, sys',
  'from tools.validation import run_all_validators as suite',
  'print(json.dumps({',
  '  "python": sys.executable,',
  '  "workers": suite.split_cpu_budget(1)[1],',
  '  "validatoren": [',
  '    {"name": n, "skript": os.path.join(suite.SCRIPTS_DIR, s), "label": l, "schalter": suite._spec_flags(s, False)}',
  '    for n, s, l in suite.discover_validators()',
  '  ],',
  '}))',
].join('\n');

/** What run_all_validators.py would run: interpreter, workers each, and per validator script, label and extra flags. */
export function upstream() {
  const venv = path.join(wurzel, '.venv/Scripts/python.exe');
  const r = spawnSync(existsSync(venv) ? venv : 'python', ['-c', FRAGE], { cwd: wurzel, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`run_all_validators.py could not be read: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

/** Upstream's validators plus the ones ported to tools/pruefer, which replace a Python script of the same name. */
export function alle(stand) {
  const ts = [...PRUEFER].map(([name, p]) => ({ name, label: p.titel.replace('VALIDATION', '').trim(), ts: true }));
  return [...stand.validatoren.filter(v => !PRUEFER.has(v.name)), ...ts].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

/** The child process launch_validator() starts, with the flags _run_suite() hands to it. */
export function aufruf(stand, validator, { pfad, strict, noColor }, ausgabe) {
  if (validator.ts)
    return {
      befehl: process.execPath,
      args: [
        path.join(wurzel, 'tools/pruefer/pruefe.ts'),
        validator.name,
        '--path',
        path.resolve(pfad),
        '--output',
        path.join(ausgabe, `${validator.name}.txt`),
        ...(strict ? ['--strict'] : []),
        ...(noColor ? ['--no-color'] : []),
      ],
    };
  return {
    befehl: stand.python,
    args: [
      validator.skript,
      '--path',
      path.resolve(pfad),
      '--output',
      path.join(ausgabe, `${validator.name}.txt`),
      ...validator.schalter,
      ...(strict ? ['--strict'] : []),
      ...(noColor ? ['--no-color'] : []),
      '--workers',
      String(stand.workers),
    ],
  };
}

/**
 * The verdict of _run_suite() for one validator: exit code of the validator and content of its `<name>.json` sidecar
 * (undefined when it wrote none). Like Upstream, a sidecar entry without severity counts as an error for the exit code.
 */
export function einstufung(status, sidecar, strict) {
  let issues;
  try {
    issues = sidecar === undefined ? undefined : JSON.parse(sidecar);
  } catch {
    issues = null;
  }
  const gueltig = Array.isArray(issues) && issues.every(i => i !== null && typeof i === 'object' && !Array.isArray(i));
  const zahl = schwere => (gueltig ? issues.filter(i => i.severity === schwere).length : 0);
  const fehler = zahl('error');
  const warnungen = zahl('warning');
  if (sidecar === undefined || (status !== 0 && !(strict && status === 1 && fehler > 0)))
    return {
      exit: 1,
      abgestuerzt: true,
      grund: status !== 0 ? `crashed, exit code ${status}` : 'wrote no result file',
    };
  if (!gueltig) return { exit: 1, abgestuerzt: true, grund: 'malformed result file' };
  const fehlerFuerExit = issues.filter(i => (i.severity ?? 'error') === 'error').length;
  return {
    exit: strict && fehlerFuerExit > 0 ? 1 : 0,
    abgestuerzt: false,
    grund: fehler > 0 || warnungen > 0 ? `${fehler} errors, ${warnungen} warnings` : 'passed',
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      liste: { type: 'boolean', default: false },
      path: { type: 'string', default: '.' },
      strict: { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
    },
  });
  const stand = upstream();
  if (values.liste) {
    for (const v of alle(stand)) console.log(v.name);
    return 0;
  }
  const validator = alle(stand).find(v => v.name === positionals[0]);
  if (validator === undefined || positionals.length !== 1) {
    console.error(`unknown validator ${JSON.stringify(positionals[0])}; --liste prints the names`);
    return 2;
  }

  const ausgabe = mkdtempSync(path.join(os.tmpdir(), 'md_validator_'));
  try {
    const { befehl, args } = aufruf(
      stand,
      validator,
      { pfad: values.path, strict: values.strict, noColor: values['no-color'] },
      ausgabe,
    );
    const r = spawnSync(befehl, args, {
      cwd: wurzel,
      encoding: 'utf8',
      stdio: ['ignore', 'ignore', 'pipe'],
      maxBuffer: 1 << 30,
    });
    if (r.error) throw r.error;
    const lies = datei => (existsSync(datei) ? readFileSync(datei, 'utf8') : undefined);
    const urteil = einstufung(r.status ?? r.signal, lies(path.join(ausgabe, `${validator.name}.json`)), values.strict);

    const bericht = lies(path.join(ausgabe, `${validator.name}.txt`));
    if (bericht !== undefined) console.log(bericht);
    console.log(`${urteil.exit === 0 && urteil.grund === 'passed' ? '✓' : '✗'} ${validator.label} (${urteil.grund})`);
    if (urteil.abgestuerzt)
      for (const zeile of r.stderr.trim().split(/\r?\n/).slice(-15)) if (zeile) console.log(`    ${zeile}`);
    return urteil.exit;
  } finally {
    rmSync(ausgabe, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
