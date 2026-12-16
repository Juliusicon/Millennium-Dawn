import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite-plus';

/**
 * Result store of the CI (vite-plus, `vp run`), called through tools/pc1/pruefen.mjs: one task per validator.
 *
 * Each task remembers which files its run read ({ auto: true }). If none changed, vp replays the last result instead of
 * running the validator again; the store lies in the shared git folder, so a PR run and the run on main after the merge
 * share it. The inner `.validation_cache/` (per file, inside one validator) stays as it is.
 */

type Task = {
  command: string;
  dependsOn?: string[];
  cache: false | { input: (string | { auto: true })[]; output: string[]; untrackedEnv?: string[] };
};

/**
 * What is not part of the state and looks different in every checkout is no input: everything from .gitignore (the
 * validator cache, node_modules, caches), `.git` (a file in a worktree, a folder in the main folder) and bytecode.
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
const OHNE = ['!.git', '!.git/**', '!**/__pycache__/**', '!**/*.pyc', ...ausGitignore()];
// MD_MAX_WORKERS is how pruefen.mjs splits the cores between the validators running at once; it does not change a result.
const AUTO = { input: [{ auto: true as const }, ...OHNE], output: [], untrackedEnv: ['MD_MAX_WORKERS'] };

// The same list run_all_validators.py runs, including its excluded scripts.
const names = execFileSync('python', ['-m', 'tools.pc1.validator_einzeln', '--liste'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(n => n.length > 0);

const tasks: Record<string, Task> = {};
for (const name of names)
  tasks[`val-${name}`] = {
    command: `python -m tools.pc1.validator_einzeln ${name} --path . --strict --no-color`,
    cache: AUTO,
  };
tasks['lauf'] = { command: `node -e "" ${process.env['PRUEFEN_LAUF'] ?? 'manuell'}`, cache: false };
tasks['alles'] = { command: 'node -e ""', dependsOn: ['lauf', ...Object.keys(tasks).filter(t => t !== 'lauf')], cache: false };

export default defineConfig({ run: { tasks } });
