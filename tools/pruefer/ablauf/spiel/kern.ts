import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Shared part of the observer run (game-slop tools/pruefen/README.md "Beobachter-Lauf"): one game start yields the new `error.log` lines, the failed
 * script tests and `days_per_min` together. The start itself is the game runner of the building block `pruefen`.
 */
export const EXIT = { gruen: 0, rot: 1, bedienfehler: 2, verschoben: 75 };
/** The days up to this one are the start month; `days_per_min` leaves them out (as bench/run_bench.py of the measurement project). */
export const ANLAUF_TAGE = 31;
export const MESS_TAGE = 30;
const TAG = 'GRA';
const ZEITGRENZE_S = 1800;
const RUHE_S = 300;
const LAEUFER = 'node_modules/@juliusicon/pruefen/spiel/lauf.mjs';
const ADAPTER = 'tools/pruefer/ablauf/spiel/adapter.mjs';
const PROBE = 'tools/pruefer/ablauf/spiel/probe_mod';
const NUTZER = path.join(os.homedir(), 'Documents/Paradox Interactive/Hearts of Iron IV');
const SPIEL = 'D:/SteamLibrary/steamapps/common/Hearts of Iron IV/hoi4.exe';

export interface Aufnahme {
  tage: number;
  days_per_min: number | null;
  /** Normalised `error.log` lines, sorted, without duplicates. */
  fehler: string[];
  /** Names of the script tests of `tests/*.txt` with a FAIL line, sorted. */
  fail: string[];
  ram_spitze_gb: number | null;
  dauer_s: number;
}

export interface Ergebnis {
  status: string;
  gruende: string[];
  beginn: string;
  prozess: { spitze_gb: number | null } | null;
  profil: { gleich: boolean } | null;
}

export interface Lauf {
  aufnahme: Aufnahme;
  ergebnis: Ergebnis;
  ordner: string;
}

export type Spiel = Lauf | { verschoben: string };

export function istObjekt(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null;
}
const istText = (x: unknown): x is string => typeof x === 'string';
const istTextListe = (x: unknown): x is string[] => Array.isArray(x) && x.every(istText);
const zahlOderNull = (x: unknown): x is number | null => x === null || typeof x === 'number';

export function istAufnahme(x: unknown): x is Aufnahme {
  return (
    istObjekt(x) &&
    typeof x.tage === 'number' &&
    zahlOderNull(x.days_per_min) &&
    istTextListe(x.fehler) &&
    istTextListe(x.fail) &&
    zahlOderNull(x.ram_spitze_gb) &&
    typeof x.dauer_s === 'number'
  );
}

function istErgebnis(x: unknown): x is Ergebnis {
  return (
    istObjekt(x) &&
    istText(x.status) &&
    istTextListe(x.gruende) &&
    istText(x.beginn) &&
    (x.prozess === null || (istObjekt(x.prozess) && zahlOderNull(x.prozess.spitze_gb))) &&
    (x.profil === null || (istObjekt(x.profil) && typeof x.profil.gleich === 'boolean'))
  );
}

export const lesenJson = (datei: string): unknown => JSON.parse(fs.readFileSync(datei, 'utf8'));

export function git(wurzel: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd: wurzel, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

export function gitOk(wurzel: string, ...args: string[]): boolean {
  return spawnSync('git', args, { cwd: wurzel, encoding: 'utf8' }).status === 0;
}

const TAGZEILE = /^\[(\d\d):(\d\d):(\d\d)\]\[[^\]]*\]: MDBENCH n=(\d+) /gm;

/** Game days per wall-clock minute from the one MDBENCH line per day in `game.log`, without the start month. */
export function tageProMinute(game: string): { tage: number; days_per_min: number | null } {
  const zeilen: { t: number; n: number }[] = [];
  let versatz = 0;
  for (const m of game.matchAll(TAGZEILE)) {
    let t = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + versatz;
    const letzte = zeilen.at(-1);
    if (letzte !== undefined && t < letzte.t) {
      versatz += 86400;
      t += 86400;
    }
    zeilen.push({ t, n: Number(m[4]) });
  }
  const messung = zeilen.filter(z => z.n > ANLAUF_TAGE);
  const erste = messung[0];
  const letzte = messung.at(-1);
  const dauer = erste !== undefined && letzte !== undefined ? letzte.t - erste.t : 0;
  return {
    tage: zeilen.at(-1)?.n ?? 0,
    days_per_min: dauer > 0 ? Math.round((6000 * (messung.length - 1)) / dauer) / 100 : null,
  };
}

/** The game picks countries at random in some assertions: `(SNA)` and `(JUB)` in one run are `(ABC)` and `(XYZ)` in the next. */
const LAND_IN_KLAMMER = /\([A-Z][A-Z0-9]{2}\)/g;

/** Drops the wall-clock time and the game date in front of a line and the country tags in parentheses: they differ in every run. */
export function fehlerZeilen(error: string): string[] {
  const zeilen = error
    .split(/\r?\n/)
    .map(z =>
      z
        .replace(/^\[[^\]]*\]\[[^\]]*\]: /, '')
        .replace(LAND_IN_KLAMMER, '(TAG)')
        .trimEnd(),
    )
    .filter(z => z !== '');
  return [...new Set(zeilen)].sort();
}

const RESOLVED = /^(OK|FAIL) - (.+?) \( (\S+) \)\s*$/;

export function failNamen(testlog: string): string[] {
  const namen = new Set<string>();
  for (const zeile of testlog.split(/\r?\n/)) {
    const m = RESOLVED.exec(zeile);
    if (m?.[1] === 'FAIL' && m[2] !== undefined) namen.add(m[2]);
  }
  return [...namen].sort();
}

function lesen(datei: string): string {
  return fs.existsSync(datei) ? fs.readFileSync(datei, 'utf8') : '';
}

function spielLaeuft(): boolean {
  const liste = spawnSync('tasklist', ['/FI', 'IMAGENAME eq hoi4.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8' });
  return liste.stdout.toLowerCase().includes('"hoi4.exe"');
}

/** The test report of this start and the TEST_FAIL saves (about 160 MB each) the game wrote for it. */
function testlogUndSaves(seit: number): string {
  const berichte = path.join(NUTZER, 'logs/tests');
  const neu = fs.existsSync(berichte)
    ? fs
        .readdirSync(berichte)
        .filter(d => /^tests_.*\.log$/.test(d))
        .map(d => path.join(berichte, d))
        .filter(d => fs.statSync(d).mtimeMs >= seit)
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    : [];
  const saves = path.join(NUTZER, 'save games');
  if (fs.existsSync(saves))
    for (const d of fs.readdirSync(saves))
      if (/^TEST_FAIL_.*\.hoi4$/.test(d) && fs.statSync(path.join(saves, d)).mtimeMs >= seit)
        fs.rmSync(path.join(saves, d));
  const juengster = neu[0];
  return juengster === undefined ? '' : lesen(juengster);
}

/** One game start: the Millennium Dawn folder `mod` with the day counter of the probe mod, until `tage` game days are logged. */
export function spielen(wurzel: string, mod: string, name: string, tage: number): Spiel {
  if (spielLaeuft()) return { verschoben: 'hoi4.exe läuft schon' };
  const ordner = `${wurzel}.spiel/${name}`;
  fs.mkdirSync(ordner, { recursive: true });
  // A start that was aborted leaves its backup of the player profile in <ordner>/sicherung; the runner refuses to run over it.
  fs.rmSync(path.join(ordner, 'ergebnis.json'), { force: true });
  fs.rmSync(path.join(ordner, 'logs'), { recursive: true, force: true });
  const kind = spawnSync(
    process.execPath,
    [
      path.join(wurzel, LAEUFER),
      path.join(wurzel, ADAPTER),
      '--aus',
      ordner,
      '--zeitgrenze',
      String(ZEITGRENZE_S),
      '--ruhe',
      String(RUHE_S),
      '--tag',
      TAG,
      '--fertig',
      `MDBENCH n=${String(tage)} `,
      '--mod',
      mod,
      '--mod',
      path.join(wurzel, PROBE),
    ],
    { cwd: wurzel, encoding: 'utf8', maxBuffer: 64 << 20 },
  );
  process.stdout.write(kind.stdout);
  process.stderr.write(kind.stderr);
  const roh = lesenJson(path.join(ordner, 'ergebnis.json'));
  if (!istErgebnis(roh)) throw new Error(`${ordner}/ergebnis.json: unerwartete Form`);
  if (roh.status === 'nutzer-spielt') return { verschoben: roh.gruende.join('; ') };
  if (roh.status === 'bedienfehler') throw new Error(roh.gruende.join('\n'));
  const seit = Date.parse(roh.beginn);
  const testlog = testlogUndSaves(seit);
  fs.writeFileSync(path.join(ordner, 'tests.log'), testlog);
  const logs = path.join(ordner, 'logs');
  const { tage: erreicht, days_per_min } = tageProMinute(lesen(path.join(logs, 'game.log')));
  const aufnahme: Aufnahme = {
    tage: erreicht,
    days_per_min,
    fehler: fehlerZeilen(lesen(path.join(logs, 'error.log'))),
    fail: failNamen(testlog),
    ram_spitze_gb: roh.prozess?.spitze_gb ?? null,
    dauer_s: Math.round((Date.now() - seit) / 1000),
  };
  return { aufnahme, ergebnis: roh, ordner };
}

/** What stops a run from counting: the start went wrong, the profile did not come back, or the target day was not reached. */
export function mangel(s: Lauf, tage: number): string[] {
  const fehler = [...s.ergebnis.gruende];
  if (s.ergebnis.profil?.gleich === false) fehler.push('Profil nicht bytegleich zurück');
  if (s.aufnahme.tage < tage) fehler.push(`Spieltage: ${String(s.aufnahme.tage)} erreicht, erwartet ${String(tage)}`);
  return fehler;
}

export function verschiebe(grund: string): number {
  console.log(`Beobachter: verschoben (Exit ${String(EXIT.verschoben)}), kein Urteil: ${grund}`);
  return EXIT.verschoben;
}

export function kennzahl(a: Aufnahme): void {
  if (a.days_per_min !== null) console.log(`KENNZAHL days_per_min ${String(a.days_per_min)} tage/min groesser`);
}

export function ramText(a: Aufnahme): string {
  return a.ram_spitze_gb === null ? 'RAM-Spitze unbekannt' : `RAM-Spitze ${String(a.ram_spitze_gb)} GB`;
}

// The key of the shared result: same game content, same days, same game build give the same marks.
export function schluessel(wurzel: string, tage: number): string | undefined {
  if (git(wurzel, 'status', '--porcelain').trim() !== '' || !fs.existsSync(SPIEL)) return undefined;
  const exe = fs.statSync(SPIEL);
  return createHash('sha256')
    .update(JSON.stringify([git(wurzel, 'rev-parse', 'HEAD^{tree}').trim(), tage, exe.size, exe.mtimeMs]))
    .digest('hex')
    .slice(0, 16);
}

const ablage = (wurzel: string, schluesselwert: string) => `${wurzel}.spiel/ergebnis-${schluesselwert}.json`;

export function ablegen(wurzel: string, schluesselwert: string | undefined, a: Aufnahme): void {
  if (schluesselwert === undefined) return;
  fs.mkdirSync(`${wurzel}.spiel`, { recursive: true });
  fs.writeFileSync(ablage(wurzel, schluesselwert), `${JSON.stringify(a)}\n`);
}

export function abgelegt(wurzel: string, schluesselwert: string | undefined): Aufnahme | undefined {
  if (schluesselwert === undefined || !fs.existsSync(ablage(wurzel, schluesselwert))) return undefined;
  const x = lesenJson(ablage(wurzel, schluesselwert));
  return istAufnahme(x) ? x : undefined;
}
