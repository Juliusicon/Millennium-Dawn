import { spawnSync } from 'node:child_process';

/** The changed files a run is limited to, relative to the mod and `/`-separated. */
export interface Auswahl {
  /** `staged`: the commit being made (`--staged`); `basis`: a PR run against `PRUEF_BASIS`. */
  readonly art: 'staged' | 'basis';
  /** Changed paths, deleted ones and both sides of a rename included; a validator that reads them checks they exist. */
  readonly dateien: readonly string[];
}

function git(mod: string, args: readonly string[]): string[] | undefined {
  const r = spawnSync('git', ['-C', mod, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error !== undefined || r.status !== 0) return undefined;
  return r.stdout.split('\0').filter(n => n !== '');
}

function mitUmbenennungen(mod: string, bereich: readonly string[]): string[] | undefined {
  const teile = git(mod, ['diff', ...bereich, '--name-status', '-z', '--find-renames', '--diff-filter=ACMRD']);
  if (teile === undefined) return undefined;
  const namen: string[] = [];
  for (let i = 0; i < teile.length;) {
    const status = teile[i] ?? '';
    const n = status.startsWith('R') || status.startsWith('C') ? 2 : 1;
    namen.push(...teile.slice(i + 1, i + 1 + n));
    i += 1 + n;
  }
  return namen;
}

/**
 * get_staged_files of shared_utils.py with deleted paths kept: `MD_STAGED_FILES` (set by the commit hook runner) plus
 * the index, else the branch against main when nothing is staged.
 */
function staged(mod: string): string[] {
  const umgebung = process.env['MD_STAGED_FILES'];
  if (umgebung !== undefined) {
    const dateien = umgebung.split('\n').filter(f => f !== '');
    return [...new Set([...dateien, ...(mitUmbenennungen(mod, ['--cached']) ?? [])])];
  }
  const index = mitUmbenennungen(mod, ['--cached']) ?? [];
  if (index.length > 0) return index;
  return mitUmbenennungen(mod, ['main...HEAD']) ?? [];
}

/** The files a run checks: `--staged`, else the PR diff against `PRUEF_BASIS`, else none (the whole mod). */
export function waehle(mod: string, nurStaged: boolean): Auswahl | undefined {
  if (nurStaged) return { art: 'staged', dateien: staged(mod) };
  const basis = process.env['PRUEF_BASIS'];
  if (basis === undefined || basis === '') return undefined;
  const dateien = mitUmbenennungen(mod, [basis, 'HEAD']);
  if (dateien === undefined) throw new Error(`git diff ${basis} HEAD failed; PRUEF_BASIS must name a commit`);
  return { art: 'basis', dateien };
}

/** Whether a changed path lies below one of the mod-relative folders. */
export const unter = (datei: string, ordner: readonly string[]): boolean => ordner.some(o => datei.startsWith(`${o}/`));
