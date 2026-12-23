import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { auswahlAufgabe } from '@juliusicon/pruefen/karte';
import { defineConfig } from 'vite-plus';

/**
 * Result store of the CI (vite-plus, `vp run`), called through tools/pc1/validatoren.mjs: one task per validator.
 *
 * Each task remembers which files its run read ({ auto: true }). If none changed, vp replays the last result instead of
 * running the validator again; the store lies in the shared git folder, so a PR run and the run on main after the merge
 * share it. The inner `.validation_cache/` (per file, inside one validator) is off in the CI (MD_NO_CACHE=1 in
 * tools/pc1/validatoren.mjs): its fingerprint follows the mtime of each checkout, so a run's duration would depend on the checkout.
 */

type Task = {
  command: string;
  dependsOn?: string[];
  cache: false | { input: (string | { auto: true })[]; output: string[]; untrackedEnv?: string[] };
};

/**
 * What is not part of the state and looks different in every checkout is no input: everything from .gitignore (the
 * validator cache, node_modules, caches), `.git` (a file in a worktree, a folder in the main folder), bytecode, the
 * caches of the Python tools and the `.venv` of each checkout; pyproject.toml, which defines the `.venv`, is an input instead.
 */
function ausGitignore(): string[] {
  return readFileSync('.gitignore', 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^[#!]/.test(l) && !l.includes(':'))
    .flatMap(l => {
      const bare = l.replace(/\/$/, '').replace(/^\//, '');
      const pattern = bare.includes('/') ? bare : `**/${bare}`;
      return [`!${pattern}`, `!${pattern}/**`];
    });
}
const OHNE = ['!.git', '!.git/**', '!.venv', '!.venv/**', ...['.ruff_cache', '.mypy_cache', '.pytest_cache'].flatMap(c => [`!${c}`, `!${c}/**`]), '!**/__pycache__/**', '!**/*.pyc', ...ausGitignore()];
// MD_MAX_WORKERS is how validatoren.mjs splits the cores between the validators running at once; MD_NO_CACHE turns the inner
// validator cache off. Neither changes a result.
const AUTO = { input: [{ auto: true as const }, 'pyproject.toml', ...OHNE], output: [], untrackedEnv: ['MD_MAX_WORKERS', 'MD_NO_CACHE'] };

// The same list run_all_validators.py runs, including its excluded scripts.
const names = execFileSync('node', ['tools/pc1/validator_einzeln.mjs', '--liste'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(n => n.length > 0);

/**
 * Validators that take their file list from the git index (`git ls-files`), not from the folders: `.git` is no input,
 * so the list goes into the key as the prefix variable MD_DATEILISTE; a new, renamed or removed file runs them again.
 */
const AUS_DEM_INDEX = new Set(['file-paths']);
const dateiliste = createHash('sha256')
  .update(execFileSync('git', ['ls-files', '-z'], { maxBuffer: 256 * 1024 * 1024 }))
  .digest('hex');

const tasks: Record<string, Task> = {};
for (const name of names)
  tasks[`val-${name}`] = {
    command: `${AUS_DEM_INDEX.has(name) ? `MD_DATEILISTE=${dateiliste} ` : ''}node tools/pc1/validator_einzeln.mjs ${name} --path . --strict --no-color`,
    cache: AUTO,
  };
tasks['pruefer-typen'] = { command: 'node node_modules/@typescript/native/bin/tsc -p .', cache: AUTO };
tasks['pruefer-lint'] = {
  command: 'node node_modules/eslint/bin/eslint.js eslint.config.js tools/pc1 tools/pruefer --max-warnings 0 && node node_modules/prettier/bin/prettier.cjs --check tools/pruefer',
  cache: AUTO,
};
const testDateien = execFileSync('git', ['ls-files', 'tools/pruefer/**/*.test.ts'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(d => d.length > 0);
for (const datei of testDateien)
  tasks[`pruefer-${path.basename(datei, '.test.ts')}`] = {
    command: `node node_modules/vite-plus/bin/vp test run ${datei}`,
    cache: AUTO,
  };
tasks['lauf'] = { command: `node -e "" ${process.env['PRUEFEN_LAUF'] ?? 'manuell'}`, cache: false };
tasks['alles'] = { command: 'node -e ""', dependsOn: ['lauf', ...Object.keys(tasks).filter(t => t !== 'lauf')], cache: false };
const auswahl = auswahlAufgabe(tasks);
if (auswahl !== undefined) tasks['auswahl'] = auswahl;

export default defineConfig({ run: { tasks } });
