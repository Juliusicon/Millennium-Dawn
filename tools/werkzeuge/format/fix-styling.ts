import { join, resolve } from 'node:path';
import { listeDateien } from '../../pruefer/quellen.ts';
import { gibtEs } from './datei.ts';
import { gitZeilen } from './git.ts';
import { kuerzeZeilenenden, repariereDatei, repariereGestagt, type DateiErgebnis } from './styling.ts';

const VERSION = '3.0';
const ORDNER = ['common', 'events', 'history', 'music', 'interface'];
const WURZEL = resolve(import.meta.dirname, '../../..');
const ZEITEN = process.env['MD_TIMING'] !== '0';
const MODI = ['all', 'diff', 'staged'];
const SCHALTER = [
  '--trailing-whitespace-only',
  '--dry-run',
  '--changed-lines',
  '--fix-indent',
  '--collapse-comment-alignment',
];

const NUTZUNG =
  'usage: fix-styling.ts [-h] [--mode {all,diff,staged}] [--base-branch BASE_BRANCH] [--files FILES [FILES ...]] ' +
  '[--workers WORKERS] [--trailing-whitespace-only] [--dry-run] [--changed-lines] [--fix-indent] ' +
  '[--collapse-comment-alignment] [filenames ...]';

function abbruch(text: string): never {
  console.error(`${NUTZUNG}\nfix-styling.ts: error: ${text}`);
  process.exit(2);
}

interface Argumente {
  mode: string;
  baseBranch: string;
  files: string[];
  dateien: string[];
  schalter: Set<string>;
}

function lies(argv: readonly string[]): Argumente {
  const a: Argumente = { mode: 'all', baseBranch: 'main', files: [], dateien: [], schalter: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const [name, inline] =
      arg.startsWith('--') && arg.includes('=')
        ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
        : [arg, undefined];
    const wert = (): string => inline ?? argv[++i] ?? abbruch(`argument ${name}: expected one argument`);
    if (name === '-h' || name === '--help') {
      console.log(NUTZUNG);
      process.exit(0);
    } else if (name === '--mode') {
      a.mode = wert();
      if (!MODI.includes(a.mode))
        abbruch(`argument --mode: invalid choice: '${a.mode}' (choose from all, diff, staged)`);
    } else if (name === '--base-branch') a.baseBranch = wert();
    else if (name === '--workers') {
      if (!/^-?\d+$/.test(wert())) abbruch('argument --workers: invalid int value');
    } else if (name === '--files') {
      while (argv[i + 1] !== undefined && !(argv[i + 1] ?? '').startsWith('-')) a.files.push(argv[++i] ?? '');
      if (a.files.length === 0) abbruch('argument --files: expected at least one argument');
    } else if (SCHALTER.includes(name)) a.schalter.add(name);
    else if (name.startsWith('-') && name !== '-') abbruch(`unrecognized arguments: ${arg}`);
    else a.dateien.push(arg);
  }
  return a;
}

function zeit<T>(zeiten: [string, number][], name: string, arbeit: () => T): T {
  const start = performance.now();
  const ergebnis = arbeit();
  const dauer = (performance.now() - start) / 1000;
  if (ZEITEN) console.error(`  \x1b[90m[timer] ${name}: ${dauer.toFixed(3)}s\x1b[0m`);
  zeiten.push([name, dauer]);
  return ergebnis;
}

function zeitTabelle(zeiten: readonly [string, number][]): void {
  if (zeiten.length === 0 || !ZEITEN) return;
  const [grau, zurueck] = process.stderr.isTTY ? ['\x1b[90m', '\x1b[0m'] : ['', ''];
  const summe = zeiten.reduce((s, [, t]) => s + t, 0);
  const breite = Math.max(...zeiten.map(([name]) => name.length));
  console.error(`\n${grau}${'─'.repeat(breite + 18)}`);
  console.error('  Timing summary:');
  for (const [name, t] of zeiten) {
    const balken = summe > 0 ? Math.round((t / summe) * 20) : 0;
    console.error(
      `  ${name.padEnd(breite)}  ${t.toFixed(3).padStart(6)}s  ${'█'.repeat(balken)}${'░'.repeat(20 - balken)}`,
    );
  }
  console.error(`  ${'total'.padEnd(breite)}  ${summe.toFixed(3).padStart(6)}s`);
  console.error(`${'─'.repeat(breite + 18)}${zurueck}`);
}

function sammle(a: Argumente): string[] {
  let liste: string[];
  if (a.dateien.length > 0) liste = a.dateien;
  else if (a.files.length > 0) liste = a.files;
  else if (a.mode === 'all') liste = ORDNER.flatMap(o => listeDateien(join(WURZEL, o)));
  else {
    const befehl =
      a.mode === 'staged'
        ? ['diff', '--cached', '--name-only', '--diff-filter=ACMRT']
        : ['diff', '--name-only', '--diff-filter=ACMRT', `${a.baseBranch}...HEAD`];
    const vorgegeben = process.env['MD_STAGED_FILES'];
    let alle: string[];
    if (a.mode === 'staged' && vorgegeben !== undefined) alle = vorgegeben.split('\n').filter(f => f !== '');
    else
      try {
        alle = gitZeilen(befehl);
      } catch (fehler) {
        console.error(`WARNING: git diff failed, checking no files: ${String(fehler)}`);
        alle = [];
      }
    liste = alle.filter(f => f.endsWith('.txt') && ORDNER.some(o => f.startsWith(`${o}/`)) && gibtEs(f));
  }
  const da = liste.filter(gibtEs);
  if (da.length < liste.length) console.log(`WARNING: ${liste.length - da.length} file(s) not found, skipping`);
  return da;
}

const a = lies(process.argv.slice(2));
const probe = a.schalter.has('--dry-run');
if (a.schalter.has('--trailing-whitespace-only')) {
  if (a.dateien.length === 0) abbruch('--trailing-whitespace-only requires named files');
  process.exit(Math.max(...a.dateien.map(d => kuerzeZeilenenden(d, probe))));
}

const zeiten: [string, number][] = [];
const start = performance.now();
console.log(`Fix Styling v${VERSION} (Mode: ${a.mode}, Dry run: ${probe ? 'True' : 'False'})`);
const dateien = zeit(zeiten, 'file collection', () => sammle(a));
if (dateien.length === 0) {
  console.log('No files to process');
  process.exit(0);
}
console.log(`Processing ${dateien.length} files...`);
const optionen = {
  einzug: a.schalter.has('--fix-indent'),
  kommentarAusrichtung: a.schalter.has('--collapse-comment-alignment'),
  probe,
};
const nurGestagt = a.schalter.has('--changed-lines');
const ergebnisse: DateiErgebnis[] = zeit(zeiten, 'processing', () =>
  dateien.map(d => (nurGestagt ? repariereGestagt(d, optionen) : repariereDatei(d, optionen))),
);
const hinweise = ergebnisse.flatMap(e => e.hinweise);
console.log('\n------');
console.log(`Processed ${dateien.length} files`);
console.log(
  `${probe ? 'Would fix' : 'Fixed'} ${ergebnisse.reduce((s, e) => s + e.fixes, 0)} issues in ${ergebnisse.filter(e => e.fixes > 0).length} files`,
);
if (hinweise.length > 0) {
  console.log(`\n${hinweise.length} issues need manual attention:`);
  for (const h of hinweise.slice(0, 50)) console.log(h);
  if (hinweise.length > 50) console.log(`  ... and ${hinweise.length - 50} more`);
}
console.log(`\nCompleted in ${((performance.now() - start) / 1000).toFixed(1)}s`);
zeitTabelle(zeiten);
process.exit(hinweise.some(h => h.trimStart().startsWith('Error')) ? 1 : 0);
