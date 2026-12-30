import fs from 'node:fs';
import path from 'node:path';
import {
  ANLAUF_TAGE,
  EXIT,
  MESS_TAGE,
  abgelegt,
  ablegen,
  git,
  gitOk,
  istAufnahme,
  istObjekt,
  kennzahl,
  lesenJson,
  mangel,
  ramText,
  schluessel,
  spielen,
  verschiebe,
  type Aufnahme,
  type Lauf,
} from './kern.ts';

/**
 * Observer run (game-slop tools/pruefen/README.md "Beobachter-Lauf"): the game starts as observer (-mr_hands_off), runs a fixed number of game days
 * and ends. Red are new `error.log` lines and new FAIL lines of the script tests `tests/*.txt` against the recording of main.
 *   node tools/pruefer/ablauf/spiel/spiel.ts [--erzwingen] [--neu] [--tage <n>] [--basis <ref>]   check; Belege `ausgabe`
 *   node tools/pruefer/ablauf/spiel/spiel.ts --aufnehmen                                          two starts at main, writes main.json
 *   node tools/pruefer/ablauf/spiel/spiel.ts --stand <sha> [--tage <n>] [--ausloesen <event id>]  red proof at a parent of a fix
 * Without a change under common/, events/, history/, tests/ or descriptor.mod no game starts. A result of the head that
 * `tage.ts` left for the same game content is reused; `--neu` starts anyway.
 */
const BETROFFEN = ['common/', 'events/', 'history/', 'tests/', 'descriptor.mod'];
const VERGLEICH = 'tools/pruefer/ablauf/spiel/main.json';
const BEISPIELE = 8;
const wurzel = process.cwd();

interface Vergleich {
  schema: 'spiel-main/1';
  stand: string;
  tage: number;
  laeufe: Aufnahme[];
  /** error.log lines of all recorded runs. */
  fehler: string[];
  /** Script tests with a FAIL line in any recorded run. */
  fail: string[];
  rot_gesehen?: unknown;
}

function istVergleich(x: unknown): x is Vergleich {
  return (
    istObjekt(x) &&
    x.schema === 'spiel-main/1' &&
    typeof x.stand === 'string' &&
    typeof x.tage === 'number' &&
    Array.isArray(x.laeufe) &&
    x.laeufe.length > 0 &&
    x.laeufe.every(istAufnahme) &&
    Array.isArray(x.fehler) &&
    x.fehler.every(z => typeof z === 'string') &&
    Array.isArray(x.fail) &&
    x.fail.every(z => typeof z === 'string')
  );
}

function wert(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
}

function basisStand(angabe: string | undefined): string {
  for (const ref of [angabe, 'refs/belege/main', 'origin/main'])
    if (ref !== undefined && gitOk(wurzel, 'rev-parse', '--verify', '-q', ref))
      return git(wurzel, 'rev-parse', ref).trim();
  throw new Error('Kein main-Stand gefunden (--basis <ref>, refs/belege/main oder origin/main)');
}

function geaendert(basis: string): string[] {
  const abzweig = git(wurzel, 'merge-base', basis, 'HEAD').trim();
  return git(wurzel, 'diff', '--name-only', abzweig, 'HEAD')
    .split('\n')
    .filter(d => BETROFFEN.some(p => d.startsWith(p)))
    .sort();
}

const vereinigung = (listen: string[][]) => [...new Set(listen.flat())].sort();

function lesenVergleich(): Vergleich {
  if (!fs.existsSync(VERGLEICH))
    throw new Error(`${VERGLEICH} fehlt: node tools/pruefer/ablauf/spiel/spiel.ts --aufnehmen`);
  const roh = lesenJson(VERGLEICH);
  if (!istVergleich(roh)) throw new Error(`${VERGLEICH}: unerwartete Form`);
  return roh;
}

function aufnehmen(tage: number): number {
  const laeufe: Aufnahme[] = [];
  for (const nr of [1, 2]) {
    const s = spielen(wurzel, wurzel, `main-${String(nr)}`, tage);
    if ('verschoben' in s) return verschiebe(s.verschoben);
    const fehler = mangel(s, tage);
    if (fehler.length > 0 || s.aufnahme.days_per_min === null) {
      console.log(`Beobachter: ROT, Aufnahme ${String(nr)} am main unbrauchbar:\n  ${fehler.join('\n  ')}`);
      return EXIT.rot;
    }
    laeufe.push(s.aufnahme);
    console.log(
      `Beobachter: Aufnahme ${String(nr)}: ${String(s.aufnahme.tage)} Spieltage, ${String(s.aufnahme.days_per_min)} days_per_min, ${String(s.aufnahme.fehler.length)} Fehlerzeilen, ${String(s.aufnahme.fail.length)} FAIL, ${ramText(s.aufnahme)}`,
    );
    kennzahl(s.aufnahme);
  }
  const [a, b] = laeufe;
  if (a !== undefined && b !== undefined) {
    const nurA = a.fehler.filter(z => !b.fehler.includes(z));
    const nurB = b.fehler.filter(z => !a.fehler.includes(z));
    console.log(
      `Beobachter: Fehlerzeilen nur im ersten Lauf ${String(nurA.length)}, nur im zweiten ${String(nurB.length)}`,
    );
    for (const z of [...nurA, ...nurB].slice(0, BEISPIELE)) console.log(`Beobachter:   ${z}`);
    console.log(
      `Beobachter: FAIL nur im ersten Lauf [${a.fail.filter(z => !b.fail.includes(z)).join(', ')}], nur im zweiten [${b.fail.filter(z => !a.fail.includes(z)).join(', ')}]`,
    );
  }
  const alt = fs.existsSync(VERGLEICH) ? lesenJson(VERGLEICH) : undefined;
  const neu: Vergleich = {
    schema: 'spiel-main/1',
    stand: git(wurzel, 'rev-parse', 'HEAD').trim(),
    tage,
    laeufe,
    fehler: vereinigung(laeufe.map(l => l.fehler)),
    fail: vereinigung(laeufe.map(l => l.fail)),
  };
  if (istObjekt(alt) && alt.rot_gesehen !== undefined) neu.rot_gesehen = alt.rot_gesehen;
  fs.writeFileSync(VERGLEICH, `${JSON.stringify(neu, null, 2)}\n`);
  console.log(`Beobachter: ${VERGLEICH} geschrieben`);
  return EXIT.gruen;
}

/** Marks of one run against the recording: new error.log lines and new FAIL names. */
function vergleiche(a: Aufnahme, v: Vergleich): { fehler: string[]; fail: string[] } {
  return { fehler: a.fehler.filter(z => !v.fehler.includes(z)), fail: a.fail.filter(z => !v.fail.includes(z)) };
}

/** Engine assertions and the Steam cloud name no script and differ between runs of the same main: a notice, never red. */
const ohneSkript = (zeile: string) => /^Important assertion failed|Could not obtain cloud file/.test(zeile);

function beurteile(a: Aufnahme, lauf: Lauf | undefined, tage: number, v: Vergleich): string[] {
  const fehler = lauf === undefined ? [] : mangel(lauf, tage);
  const neu = vergleiche(a, v);
  for (const z of neu.fehler.filter(ohneSkript).slice(0, BEISPIELE)) console.log(`Beobachter: Hinweis, neu: ${z}`);
  const skript = neu.fehler.filter(z => !ohneSkript(z));
  if (skript.length > 0)
    fehler.push(
      `${String(skript.length)} neue error.log-Zeilen gegen main (Stand ${v.stand.slice(0, 8)}):\n${skript
        .slice(0, BEISPIELE)
        .map(z => `Beobachter:   ${z}`)
        .join('\n')}`,
    );
  if (neu.fail.length > 0) fehler.push(`Script-Tests mit FAIL, die main nicht hat: ${neu.fail.join(', ')}`);
  return fehler;
}

function pruefe(tage: number, neu: boolean, mod: string, rotBeweisFuer?: string): number {
  const v = lesenVergleich();
  let a: Aufnahme | undefined;
  let s: Lauf | undefined;
  const schl = rotBeweisFuer === undefined ? schluessel(wurzel, tage) : undefined;
  if (!neu) {
    a = abgelegt(wurzel, schl);
    if (a !== undefined)
      console.log('Beobachter: Ergebnis des Kopfs aus dem Lauf von tage.ts, kein weiterer Spielstart');
  }
  if (a === undefined) {
    const lauf = spielen(wurzel, mod, 'kopf', tage);
    if ('verschoben' in lauf) return verschiebe(lauf.verschoben);
    s = lauf;
    a = lauf.aufnahme;
    if (mangel(lauf, tage).length === 0) ablegen(wurzel, schl, a);
  }
  const fehler = beurteile(a, s, tage, v);
  console.log(
    `Beobachter: ${String(a.tage)} Spieltage, ${String(a.fehler.length)} Fehlerzeilen, ${String(a.fail.length)} FAIL, ${String(a.days_per_min)} days_per_min, ${ramText(a)}, Profil bytegleich zurück: ${s?.ergebnis.profil?.gleich === undefined ? 'aus dem früheren Lauf' : s.ergebnis.profil.gleich ? 'ja' : 'NEIN'}`,
  );
  kennzahl(a);
  for (const f of fehler) console.log(`Beobachter: ROT ${f}`);
  if (fehler.length === 0) console.log('Beobachter: grün');
  if (rotBeweisFuer !== undefined && fehler.length > 0) merkeRot(rotBeweisFuer, a, v);
  return fehler.length > 0 ? EXIT.rot : EXIT.gruen;
}

function merkeRot(stand: string, a: Aufnahme, v: Vergleich): void {
  const neu = vergleiche(a, v);
  v.rot_gesehen = {
    stand,
    datum: new Date().toISOString().slice(0, 10),
    fehler: neu.fehler.slice(0, BEISPIELE),
    fail: neu.fail,
  };
  fs.writeFileSync(VERGLEICH, `${JSON.stringify(v, null, 2)}\n`);
  console.log(`Beobachter: rot_gesehen in ${VERGLEICH} eingetragen`);
}

function haupt(): number {
  const args = process.argv.slice(2);
  const stand = wert(args, '--stand');
  const gemessen = Number(wert(args, '--tage') ?? MESS_TAGE);
  if (!Number.isInteger(gemessen) || gemessen < 1)
    throw new Error('--tage: ganze Zahl der Messtage nach dem Startmonat');
  const tage = ANLAUF_TAGE + gemessen;
  if (args.includes('--aufnehmen')) return aufnehmen(tage);
  if (stand !== undefined) {
    const ziel = `${wurzel}.stand`;
    git(wurzel, 'worktree', 'add', '--detach', '-f', ziel, stand);
    try {
      const ereignis = wert(args, '--ausloesen');
      if (ereignis !== undefined) {
        if (!/^[\w.]+$/.test(ereignis)) throw new Error('--ausloesen: Ereignis-ID erwartet');
        // An event no AI path fires within the days of a run is fired at the start, in the worktree only (gitignored zz_md_run_*).
        const on = `on_actions = {
	on_startup = {
		effect = { every_country = { news_event = ${ereignis} } }
	}
}
`;
        fs.writeFileSync(path.join(ziel, 'common/on_actions/zz_md_run_ausloesen.txt'), on);
      }
      // The error.log of the load is complete after the first game day; a red proof needs no more.
      return pruefe(
        args.includes('--tage') ? tage : 1,
        true,
        path.resolve(ziel),
        git(wurzel, 'rev-parse', stand).trim(),
      );
    } finally {
      git(wurzel, 'worktree', 'remove', '--force', ziel);
    }
  }
  if (!args.includes('--erzwingen')) {
    const dateien = geaendert(basisStand(wert(args, '--basis')));
    if (dateien.length === 0) {
      console.log('Beobachter: nicht betroffen');
      return EXIT.gruen;
    }
    console.log(
      `Beobachter: betroffen (${String(dateien.length)} Dateien, zum Beispiel ${dateien.slice(0, 3).join(', ')})`,
    );
  }
  return pruefe(tage, args.includes('--neu'), wurzel);
}

try {
  process.exitCode = haupt();
} catch (fehler) {
  console.error(fehler instanceof Error ? fehler.message : String(fehler));
  process.exitCode = EXIT.bedienfehler;
}
