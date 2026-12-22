/**
 * Reports focuses that draw in the same cell.
 *
 * A focus sits at its own `x`/`y` plus the `relative_position_id` chain above it, plus every `offset` whose trigger
 * passes right now. Branches that never share a cell in one game state can pile up in another, so overlaps are only
 * meaningful per scenario: which focus tree the country has, which focuses are completed, and what the date is. The
 * tree defaults to the file's own `focus_tree`, so a shared focus file or a file with several trees needs `--tree` to
 * decide `has_focus_tree`.
 *
 * Triggers are evaluated three-valued. An offset is applied only when its trigger is provably true, and a focus is
 * dropped only when its `allow_branch` is provably false, so an unrecognised trigger widens the report rather than
 * hiding a clash. Coordinates may be fractional; they are kept exact, so halves that add up to a whole column land on
 * it.
 *
 *     node tools/werkzeuge/fokus/focus-overlap-report.ts
 *     node tools/werkzeuge/fokus/focus-overlap-report.ts --completed POL_stay_on_track --date 2006.1.1
 *     node tools/werkzeuge/fokus/focus-overlap-report.ts --region 12,26,0,12 --map
 *     node tools/werkzeuge/fokus/focus-overlap-report.ts --adjacent --format json
 *     node tools/werkzeuge/fokus/focus-overlap-report.ts --file common/national_focus/06_AfricanUnion_shared.txt --tree nigeria_focus
 */
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { anweisungen, fokusBloecke, liesSkript } from '../../pruefer/skript.ts';
import { floatRepr, jsonDumps, pyInt, re, sortiert, vergleiche } from '../../pruefer/py.ts';

const STANDARD_DATEI = 'common/national_focus/05_poland.txt';
const ZAHL = re(String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`);

type Datum = readonly [number, number, number];
type Region = readonly [number, number, number, number];

/** An exact decimal `ziffern * 10 ** -stellen`, as Python's `Decimal` keeps a coordinate. */
class Koordinate {
  static readonly NULL = new Koordinate(0n, 0);
  readonly ziffern: bigint;
  readonly stellen: number;
  constructor(ziffern: bigint, stellen: number) {
    let z = ziffern;
    let s = stellen;
    while (s > 0 && z % 10n === 0n) {
      z /= 10n;
      s--;
    }
    this.ziffern = z;
    this.stellen = s;
  }
  static aus(text: string): Koordinate {
    const [ganz = '', bruch = ''] = text.replace(/^\+/, '').split('.');
    const negativ = ganz.startsWith('-');
    const betrag = BigInt(`${ganz.replace('-', '')}${bruch}` || '0');
    return new Koordinate(negativ ? -betrag : betrag, bruch.length);
  }
  #auf(stellen: number): bigint {
    return this.ziffern * 10n ** BigInt(stellen - this.stellen);
  }
  plus(b: Koordinate): Koordinate {
    const s = Math.max(this.stellen, b.stellen);
    return new Koordinate(this.#auf(s) + b.#auf(s), s);
  }
  minus(b: Koordinate): Koordinate {
    const s = Math.max(this.stellen, b.stellen);
    return new Koordinate(this.#auf(s) - b.#auf(s), s);
  }
  vergleiche(b: Koordinate): number {
    const s = Math.max(this.stellen, b.stellen);
    const d = this.#auf(s) - b.#auf(s);
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  }
  get schluessel(): string {
    return `${this.ziffern.toString()}e-${this.stellen}`;
  }
  /** `_json_number`: an int for a whole value, else the nearest float. */
  get json(): bigint | number {
    if (this.stellen === 0) return this.ziffern;
    return Number(this.schluessel);
  }
}

const zahlText = (w: bigint | number): string => (typeof w === 'bigint' ? w.toString() : floatRepr(w));

interface Versatz {
  dx: Koordinate;
  dy: Koordinate;
  trigger: string;
}

interface Fokus {
  id: string;
  zeile: number;
  x: Koordinate;
  y: Koordinate;
  relativZu: string | null;
  allowBranch: string | null;
  versaetze: Versatz[];
  voraussetzungen: string[][];
}

interface Szenario {
  tag: string;
  erledigt: ReadonlySet<string>;
  datum: Datum | null;
  baum: string | null;
}

type Lage = readonly [Koordinate, Koordinate];

class Eingabefehler extends Error {}

function datumAus(wert: string): Datum {
  const teile = wert.split('.');
  if (teile.length !== 3 || !teile.every(t => /^\d+$/.test(t)))
    throw new Eingabefehler(`expected a YYYY.M.D date, got '${wert}'`);
  return [Number(teile[0]), Number(teile[1]), Number(teile[2])];
}

function koordinateAus(wert: string): Koordinate {
  if (ZAHL.match(wert)?.end() !== wert.length) throw new Eingabefehler(`expected a number, got '${wert}'`);
  return Koordinate.aus(wert);
}

/** The id of the only `focus_tree` in `text`; null for none or several. */
function baumDerDatei(text: string): string | null {
  const ids: string[] = [];
  for (const [schluessel, , , block] of anweisungen(text))
    if (schluessel === 'focus_tree' && block !== null)
      for (const [name, , wert] of anweisungen(block)) if (name === 'id' && wert !== null) ids.push(wert);
  return ids.length === 1 ? (ids[0] ?? null) : null;
}

function fokusseAus(text: string): Map<string, Fokus> {
  const fokusse = new Map<string, Fokus>();
  for (const [id, , zeile, body] of fokusBloecke(text))
    if (!fokusse.has(id)) fokusse.set(id, baueFokus(id, zeile, body));
  return fokusse;
}

function baueFokus(id: string, zeile: number, body: string): Fokus {
  const fokus: Fokus = {
    id,
    zeile,
    x: Koordinate.NULL,
    y: Koordinate.NULL,
    relativZu: null,
    allowBranch: null,
    versaetze: [],
    voraussetzungen: [],
  };
  for (const [schluessel, , wert, block] of anweisungen(body)) {
    if (schluessel === 'x' && wert !== null) fokus.x = koordinateAus(wert);
    else if (schluessel === 'y' && wert !== null) fokus.y = koordinateAus(wert);
    else if (schluessel === 'relative_position_id' && wert !== null) fokus.relativZu = wert;
    else if (schluessel === 'allow_branch' && block !== null) fokus.allowBranch = block;
    else if (schluessel === 'offset' && block !== null) fokus.versaetze.push(baueVersatz(block));
    else if (schluessel === 'prerequisite' && block !== null) {
      const gruppe = [...anweisungen(block)].flatMap(([name, , w]) => (name === 'focus' && w !== null ? [w] : []));
      if (gruppe.length > 0) fokus.voraussetzungen.push(gruppe);
    }
  }
  return fokus;
}

function baueVersatz(block: string): Versatz {
  const versatz: Versatz = { dx: Koordinate.NULL, dy: Koordinate.NULL, trigger: '' };
  for (const [schluessel, , wert, innen] of anweisungen(block)) {
    if (schluessel === 'x' && wert !== null) versatz.dx = koordinateAus(wert);
    else if (schluessel === 'y' && wert !== null) versatz.dy = koordinateAus(wert);
    else if (schluessel === 'trigger' && innen !== null) versatz.trigger = innen;
  }
  return versatz;
}

/** Three-valued AND over the statements of a trigger body. */
function werte(body: string, szenario: Szenario): boolean | null {
  let unbekannt = false;
  for (const [schluessel, operator, wert, block] of anweisungen(body)) {
    const ergebnis = werteAnweisung(schluessel, operator, wert, block, szenario);
    if (ergebnis === false) return false;
    if (ergebnis === null) unbekannt = true;
  }
  return unbekannt ? null : true;
}

function werteAnweisung(
  schluessel: string,
  operator: string,
  wert: string | null,
  block: string | null,
  szenario: Szenario,
): boolean | null {
  if (block !== null) {
    if (schluessel === 'OR') return werteOder(block, szenario);
    if (schluessel === 'NOT') {
      const innen = werte(block, szenario);
      return innen === null ? null : !innen;
    }
    if (schluessel === 'AND' || schluessel === 'hidden_trigger' || schluessel === 'custom_trigger_tooltip')
      return werte(block, szenario);
    return null;
  }
  if (wert === null) return null;
  switch (schluessel) {
    case 'has_completed_focus':
      return szenario.erledigt.has(wert);
    case 'date':
      return werteDatum(operator, wert, szenario);
    case 'tag':
    case 'original_tag':
      return wert === szenario.tag;
    case 'has_focus_tree':
      return szenario.baum === null ? null : wert === szenario.baum;
    case 'always':
      return wert === 'yes';
    default:
      return null;
  }
}

function werteOder(block: string, szenario: Szenario): boolean | null {
  let unbekannt = false;
  for (const [schluessel, operator, wert, innen] of anweisungen(block)) {
    const ergebnis = werteAnweisung(schluessel, operator, wert, innen, szenario);
    if (ergebnis === true) return true;
    if (ergebnis === null) unbekannt = true;
  }
  return unbekannt ? null : false;
}

function datumVergleich(a: Datum, b: Datum): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function werteDatum(operator: string, wert: string, szenario: Szenario): boolean | null {
  if (szenario.datum === null) return null;
  let schwelle: Datum;
  try {
    schwelle = datumAus(wert);
  } catch {
    return null;
  }
  if (operator === '>') return datumVergleich(szenario.datum, schwelle) > 0;
  if (operator === '<') return datumVergleich(szenario.datum, schwelle) < 0;
  return null;
}

function lagen(fokusse: ReadonlyMap<string, Fokus>, szenario: Szenario): Map<string, Lage> {
  const loese = (id: string, gesehen: ReadonlySet<string>): Lage => {
    const fokus = fokusse.get(id);
    if (fokus === undefined) throw new Error(`unknown focus ${id}`);
    let x = fokus.x;
    let y = fokus.y;
    for (const versatz of fokus.versaetze)
      if (werte(versatz.trigger, szenario) === true) {
        x = x.plus(versatz.dx);
        y = y.plus(versatz.dy);
      }
    const eltern = fokus.relativZu;
    if (eltern !== null && fokusse.has(eltern) && !gesehen.has(eltern)) {
      const [ex, ey] = loese(eltern, new Set([...gesehen, id]));
      return [ex.plus(x), ey.plus(y)];
    }
    return [x, y];
  };
  return new Map([...fokusse.keys()].map(id => [id, loese(id, new Set())]));
}

/** A focus is hidden when its own `allow_branch` fails, and so is everything only reachable through it. */
function sichtbarkeit(fokusse: ReadonlyMap<string, Fokus>, szenario: Szenario): Map<string, boolean> {
  const sichtbar = new Map<string, boolean>();
  const loese = (id: string, stapel: ReadonlySet<string>): boolean => {
    const bekannt = sichtbar.get(id);
    if (bekannt !== undefined) return bekannt;
    const fokus = fokusse.get(id);
    if (stapel.has(id) || fokus === undefined) return true;
    let gezeigt = fokus.allowBranch === null || werte(fokus.allowBranch, szenario) !== false;
    if (gezeigt) {
      const weiter = new Set([...stapel, id]);
      gezeigt = fokus.voraussetzungen.every(gruppe => gruppe.some(eltern => loese(eltern, weiter)));
    }
    sichtbar.set(id, gezeigt);
    return gezeigt;
  };
  for (const id of fokusse.keys()) loese(id, new Set());
  return sichtbar;
}

function regionAus(wert: string): Region {
  const teile = wert.split(',');
  if (teile.length !== 4) throw new Eingabefehler(`expected x0,x1,y0,y1, got '${wert}'`);
  const zahlen = teile.map(t => {
    try {
      return pyInt(t);
    } catch {
      throw new Eingabefehler(`invalid literal for int() with base 10: '${t}'`);
    }
  });
  return [zahlen[0] ?? 0, zahlen[1] ?? 0, zahlen[2] ?? 0, zahlen[3] ?? 0];
}

function inRegion([x, y]: Lage, region: Region | null): boolean {
  if (region === null) return true;
  const k = (z: number): Koordinate => new Koordinate(BigInt(z), 0);
  const [x0, x1, y0, y1] = region;
  return k(x0).vergleiche(x) <= 0 && x.vergleiche(k(x1)) <= 0 && k(y0).vergleiche(y) <= 0 && y.vergleiche(k(y1)) <= 0;
}

interface Bild {
  fokusse: ReadonlyMap<string, Fokus>;
  lagen: ReadonlyMap<string, Lage>;
  sichtbar: ReadonlyMap<string, boolean>;
  region: Region | null;
}

const lageVon = (bild: Bild, id: string): Lage => bild.lagen.get(id) ?? [Koordinate.NULL, Koordinate.NULL];

function gezeigte(bild: Bild): string[] {
  return [...bild.fokusse.keys()].filter(
    id => bild.sichtbar.get(id) === true && inRegion(lageVon(bild, id), bild.region),
  );
}

function kollisionen(bild: Bild): [Lage, string[]][] {
  const zellen = new Map<string, [Lage, string[]]>();
  for (const id of gezeigte(bild)) {
    const lage = lageVon(bild, id);
    const schluessel = `${lage[0].schluessel},${lage[1].schluessel}`;
    const zelle = zellen.get(schluessel);
    if (zelle === undefined) zellen.set(schluessel, [lage, [id]]);
    else zelle[1].push(id);
  }
  return [...zellen.values()]
    .filter(([, ids]) => ids.length > 1)
    .sort(([a], [b]) => a[0].vergleiche(b[0]) || a[1].vergleiche(b[1]));
}

function nachbarn(bild: Bild): [Koordinate, string, string][] {
  const reihen = new Map<string, [Koordinate, [Koordinate, string][]]>();
  for (const id of gezeigte(bild)) {
    const [x, y] = lageVon(bild, id);
    const reihe = reihen.get(y.schluessel);
    if (reihe === undefined) reihen.set(y.schluessel, [y, [[x, id]]]);
    else reihe[1].push([x, id]);
  }
  const eins = new Koordinate(1n, 0);
  const paare: [Koordinate, string, string][] = [];
  for (const [y, eintraege] of [...reihen.values()].sort(([a], [b]) => a.vergleiche(b))) {
    eintraege.sort(([ax, ai], [bx, bi]) => ax.vergleiche(bx) || vergleiche(ai, bi));
    for (let i = 0; i + 1 < eintraege.length; i++) {
      const links = eintraege[i];
      const rechts = eintraege[i + 1];
      if (links !== undefined && rechts !== undefined && rechts[0].minus(links[0]).vergleiche(eins) === 0)
        paare.push([y, links[1], rechts[1]]);
    }
  }
  return paare;
}

type Eintrag = {
  id: string;
  line: bigint;
  x: bigint | number;
  y: bigint | number;
};

type Bericht = {
  scenario: { tag: string; focus_tree: string | null; completed: string[]; date: string | null };
  focuses: bigint;
  visible: bigint;
  collisions: { x: bigint | number; y: bigint | number; focuses: Eintrag[] }[];
  adjacent?: { y: bigint | number; left: Eintrag; right: Eintrag }[];
  map?: Eintrag[];
};

function baueBericht(bild: Bild, szenario: Szenario, nebeneinander: boolean, karte: boolean): Bericht {
  const eintrag = (id: string): Eintrag => {
    const [x, y] = lageVon(bild, id);
    return { id, line: BigInt(bild.fokusse.get(id)?.zeile ?? 0), x: x.json, y: y.json };
  };
  const bericht: Bericht = {
    scenario: {
      tag: szenario.tag,
      focus_tree: szenario.baum,
      completed: sortiert(szenario.erledigt),
      date: szenario.datum === null ? null : szenario.datum.join('.'),
    },
    focuses: BigInt(bild.fokusse.size),
    visible: BigInt([...bild.sichtbar.values()].filter(Boolean).length),
    collisions: kollisionen(bild).map(([zelle, ids]) => ({
      x: zelle[0].json,
      y: zelle[1].json,
      focuses: ids.map(eintrag),
    })),
  };
  if (nebeneinander)
    bericht.adjacent = nachbarn(bild).map(([y, links, rechts]) => ({
      y: y.json,
      left: eintrag(links),
      right: eintrag(rechts),
    }));
  if (karte) {
    const lage = (id: string): Lage => lageVon(bild, id);
    bericht.map = gezeigte(bild)
      .sort((a, b) => lage(a)[1].vergleiche(lage(b)[1]) || lage(a)[0].vergleiche(lage(b)[0]))
      .map(eintrag);
  }
  return bericht;
}

const links = (s: string, breite: number): string => s.padEnd(breite);
const rechts = (s: string, breite: number): string => s.padStart(breite);

function alsText(bericht: Bericht): string {
  const s = bericht.scenario;
  const zeilen = [
    `Scenario: tag=${s.tag} tree=${s.focus_tree || '-'} completed=${s.completed.join(',') || '-'} date=${s.date || '-'}`,
    `Focuses: ${bericht.focuses.toString()} total, ${bericht.visible.toString()} visible`,
    '',
    `Overlapping cells (${String(bericht.collisions.length)}):`,
  ];
  for (const kollision of bericht.collisions) {
    let kopf = `  (${zahlText(kollision.x)},${zahlText(kollision.y)})`;
    for (const fokus of kollision.focuses) {
      zeilen.push(`${links(kopf, 12)} ${fokus.id} (l${fokus.line.toString()})`);
      kopf = '';
    }
  }
  if (bericht.adjacent !== undefined) {
    zeilen.push('', `Adjacent columns (${String(bericht.adjacent.length)}):`);
    for (const paar of bericht.adjacent)
      zeilen.push(
        `  y=${links(zahlText(paar.y), 4)} x=${zahlText(paar.left.x)} ${paar.left.id} (l${paar.left.line.toString()})  <->  x=${zahlText(paar.right.x)} ${paar.right.id} (l${paar.right.line.toString()})`,
      );
  }
  if (bericht.map !== undefined) {
    zeilen.push('', `Visible focuses (${String(bericht.map.length)}):`);
    for (const fokus of bericht.map)
      zeilen.push(
        `  (${rechts(zahlText(fokus.x), 3)},${rechts(zahlText(fokus.y), 3)}) ${fokus.id} (l${fokus.line.toString()})`,
      );
  }
  return zeilen.join('\n');
}

const NUTZUNG =
  'usage: focus-overlap-report.ts [-h] [--file FILE] [--tag TAG] [--tree TREE_ID] [--completed FOCUS_ID] [--date DATE] [--region REGION] [--adjacent] [--map] [--format {text,json}]';

const HILFE = `${NUTZUNG}

Report focuses that share a cell in a given game state.

options:
  -h, --help            show this help message and exit
  --file FILE           focus tree file to read
  --tag TAG             country the tree is read as
  --tree TREE_ID        focus tree the country has, for has_focus_tree (default: the file's focus_tree when it defines exactly one)
  --completed FOCUS_ID  focus treated as completed (repeatable)
  --date DATE           in-game date, e.g. 2006.1.1
  --region REGION       limit output to x0,x1,y0,y1
  --adjacent            also list visible focuses one column apart
  --map                 list every visible focus and its cell
  --format {text,json}`;

function abbruch(meldung: string): never {
  process.stderr.write(`${NUTZUNG}\n${basename(import.meta.filename)}: error: ${meldung}\n`);
  process.exit(2);
}

function main(argv: string[]): number {
  let werteAus;
  try {
    werteAus = parseArgs({
      args: argv,
      options: {
        help: { type: 'boolean', short: 'h' },
        file: { type: 'string', default: STANDARD_DATEI },
        tag: { type: 'string', default: 'POL' },
        tree: { type: 'string' },
        completed: { type: 'string', multiple: true, default: [] },
        date: { type: 'string' },
        region: { type: 'string' },
        adjacent: { type: 'boolean', default: false },
        map: { type: 'boolean', default: false },
        format: { type: 'string', default: 'text' },
      },
    }).values;
  } catch (fehler) {
    abbruch(fehler instanceof Error ? fehler.message : String(fehler));
  }
  if (werteAus.help === true) {
    process.stdout.write(`${HILFE}\n`);
    return 0;
  }
  if (werteAus.format !== 'text' && werteAus.format !== 'json')
    abbruch(`argument --format: invalid choice: '${werteAus.format}' (choose from text, json)`);
  let szenario: Szenario;
  let region: Region | null;
  try {
    szenario = {
      tag: werteAus.tag,
      erledigt: new Set(werteAus.completed),
      datum: werteAus.date ? datumAus(werteAus.date) : null,
      baum: werteAus.tree ?? null,
    };
    region = werteAus.region ? regionAus(werteAus.region) : null;
  } catch (fehler) {
    if (fehler instanceof Eingabefehler) abbruch(fehler.message);
    throw fehler;
  }
  const text = liesSkript(werteAus.file);
  szenario.baum ??= baumDerDatei(text);
  const fokusse = fokusseAus(text);
  const bild: Bild = { fokusse, lagen: lagen(fokusse, szenario), sichtbar: sichtbarkeit(fokusse, szenario), region };
  const bericht = baueBericht(bild, szenario, werteAus.adjacent, werteAus.map);
  process.stdout.write(`${werteAus.format === 'json' ? jsonDumps(bericht) : alsText(bericht)}\n`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
