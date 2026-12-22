import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gibtEs } from './datei.ts';

/** A staged-diff question Git cannot answer for this file. */
export class StagedDiffError extends Error {}

interface Ergebnis {
  status: number;
  stdout: Buffer;
  stderr: string;
}

const OHNE_BINDUNG = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name !== 'GIT_DIR' && name !== 'GIT_WORK_TREE'),
);

/** Runs git and returns its raw result; a missing git binary throws. */
export function git(
  args: readonly string[],
  optionen: { cwd?: string; ohneBindung?: boolean; eingabe?: string } = {},
): Ergebnis {
  const r = spawnSync('git', args, {
    cwd: optionen.cwd,
    env: optionen.ohneBindung === true ? OHNE_BINDUNG : process.env,
    input: optionen.eingabe,
    maxBuffer: 1 << 30,
    timeout: 15_000,
  });
  if (r.error !== undefined) throw r.error;
  return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr.toString('utf8') };
}

/** The lines of a successful git call; a failing call throws with git's message. */
export function gitZeilen(args: readonly string[], cwd?: string): string[] {
  const r = git(args, cwd === undefined ? {} : { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout
    .toString('utf8')
    .split('\n')
    .map(z => z.replace(/\r$/, ''))
    .filter(z => z !== '');
}

const wurzeln = new Map<string, string>();

/** The top level of the worktree holding `pfad`, found without an inherited GIT_DIR binding. */
export function wurzelVon(pfad: string): string {
  const absolut = resolve(pfad);
  const ordner = istOrdner(absolut) ? absolut : dirname(absolut);
  const bekannt = wurzeln.get(ordner);
  if (bekannt !== undefined) return bekannt;
  let r: Ergebnis;
  try {
    r = git(['-C', ordner, 'rev-parse', '--show-toplevel'], { ohneBindung: true });
  } catch (fehler) {
    throw new StagedDiffError(`cannot find Git repository for ${pfad}: ${String(fehler)}`);
  }
  if (r.status !== 0)
    throw new StagedDiffError(`cannot find Git repository for ${pfad}: ${r.stderr.trim() || 'not a Git worktree'}`);
  const wurzel = realpathSync.native(r.stdout.toString('utf8').trim());
  wurzeln.set(ordner, wurzel);
  return wurzel;
}

function istOrdner(pfad: string): boolean {
  try {
    return statSync(pfad).isDirectory();
  } catch {
    return false;
  }
}

/** The worktree root and the path of `pfad` inside it, with `/`. */
export function imRepo(pfad: string): { wurzel: string; rel: string } {
  const wurzel = wurzelVon(pfad);
  let echt = resolve(pfad);
  try {
    echt = realpathSync.native(echt);
  } catch {
    echt = resolve(pfad);
  }
  const rel = relative(wurzel, echt);
  if (rel === '..' || rel.startsWith(`..${sep}`) || resolve(wurzel, rel) !== echt)
    throw new StagedDiffError(`path is outside Git repository: ${pfad}`);
  return { wurzel, rel: rel.split(sep).join('/') };
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;

/** Added and changed line numbers of the staged diff of `pfad`. */
export function gestagteZeilen(pfad: string): Set<number> {
  const { wurzel, rel } = imRepo(pfad);
  let r: Ergebnis;
  try {
    r = git(['-C', wurzel, 'diff', '--cached', '--unified=0', '--', rel]);
  } catch (fehler) {
    throw new StagedDiffError(`cannot read staged diff for ${pfad}: ${String(fehler)}`);
  }
  if (r.status !== 0)
    throw new StagedDiffError(`cannot read staged diff for ${pfad}: ${r.stderr.trim() || 'git diff failed'}`);
  const zeilen = new Set<number>();
  for (const m of r.stdout.toString('utf8').matchAll(HUNK)) {
    const start = Number(m[1]);
    const anzahl = Number(m[2] ?? '1');
    for (let n = start; n < start + anzahl; n++) zeilen.add(n);
  }
  return zeilen;
}

/** Throws unless the worktree bytes of `pfad` equal its staged bytes. */
export function wieImIndex(pfad: string): void {
  const { wurzel, rel } = imRepo(pfad);
  let r: Ergebnis;
  try {
    r = git(['-C', wurzel, 'show', `:${rel}`]);
  } catch (fehler) {
    throw new StagedDiffError(`cannot read staged file for ${pfad}: ${String(fehler)}`);
  }
  if (r.status !== 0)
    throw new StagedDiffError(`cannot read staged file for ${pfad}: ${r.stderr.trim() || 'path is not staged'}`);
  let arbeit: Buffer;
  try {
    arbeit = readFileSync(pfad);
  } catch (fehler) {
    throw new StagedDiffError(`cannot read worktree file for ${pfad}: ${String(fehler)}`);
  }
  if (!arbeit.equals(r.stdout))
    throw new StagedDiffError(
      `worktree differs from staged index for ${pfad}; run this fixer through pre-commit or stage the file first`,
    );
}

/** Paths the index adds compared with HEAD. */
export const hinzugefuegt = (): Set<string> =>
  new Set(gitZeilen(['diff', '--staged', '--name-only', '--diff-filter=A']));

/** Whether a merge or rebase is in progress, as check-merge-conflict asks. */
export function imMerge(): boolean {
  const gitOrdner = gitZeilen(['rev-parse', '--git-dir'])[0] ?? '.git';
  const da = (name: string): boolean => gibtEs(join(gitOrdner, name));
  return da('MERGE_MSG') && (da('MERGE_HEAD') || da('rebase-apply') || da('rebase-merge'));
}
