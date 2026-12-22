/**
 * Audits what one country's focuses hand out: per focus, per branch, and stacked.
 *
 *     node tools/werkzeuge/fokus/focus-reward-audit.ts --tag BRA
 *     node tools/werkzeuge/fokus/focus-reward-audit.ts --tag BRA --forks --focuses --top 20
 *     node tools/werkzeuge/fokus/focus-reward-audit.ts --tag BRA --paths --stack-limit 0.3
 *     node tools/werkzeuge/fokus/focus-reward-audit.ts --tag BRA --json
 *     node tools/werkzeuge/fokus/focus-reward-audit.ts --tag BRA --file path/to/tree.txt
 *
 * A tag's focuses are every `focus`, `shared_focus` and `joint_focus` block whose id starts with `TAG_`, in
 * `common/national_focus/*.txt` (or in the `--file` paths). Per focus, from `completion_reward`:
 *
 *     buildings    `add_building_construction` and `add_offsite_building`, plus the standard building effects of
 *                  `00_scripted_effects.txt` (name, building types and counts, and price are read from that file).
 *     money        constant `treasury_change` values committed by `modify_treasury_effect`, plus standard building
 *                  prices. A formula is listed as unquantified, not counted as 0.
 *     pp, stability, war support    `add_political_power` and friends.
 *     spirits      permanent, timed (`add_timed_idea` or `days`), removed, swapped.
 *     variables    `add_to_variable` on a variable that a `common/dynamic_modifiers` modifier reads, so its amount
 *                  lands on that modifier key.
 *     days         `cost` (10 when absent) times 7.
 *
 * Prerequisites give the graph. A branch is a root focus (no prerequisite) and every focus below it.
 * `mutually_exclusive` partners form forks, and a branch total is a min..max range over the valid paths, so
 * alternatives are never summed. `--forks` lists what every alternative of a fork leads to. Stacking sums the numeric
 * `modifier` values of the permanent spirits a branch can grant, plus dynamic modifier variable adds, and flags a
 * factor-style key (`_factor`, `_multiplier`, `_modifier`) whose best path passes `--stack-limit`. A spirit that a
 * focus on the path removes does not count, and one that several focuses on it grant counts once.
 *
 * Path choices. Three kinds of `available` gate also split a branch, and totals and stacking count only paths that
 * can happen:
 *
 *     path flag    A flag that a focus sets unconditionally (`set_global_flag`, `set_country_flag`) on an exclusive
 *                  arm, meaning the focus or an ancestor has a `mutually_exclusive` partner, and that another focus
 *                  gates with `has_global_flag` or `has_country_flag`. A focus that needs it (alone, in `AND`, or in
 *                  an `OR` of such tests) waits for a setter. A focus under `NOT = { has_..._flag = F }` is off the
 *                  table once a setter of F is.
 *     event option A flag that no focus sets and that the options of one event set between them, such as an
 *                  election whose options each set the winner's flag. A path takes one option of the event, so the
 *                  branch is totaled per option and the best (or lowest) wins. A flag that two events set, or that an
 *                  option and `immediate` both set, is no choice.
 *     leader       Each name in `has_country_leader = { name = X }` that a branch needs. A path has one leader, so
 *                  the branch is totaled per leader and the best (or lowest) wins.
 *
 * `--paths` lists them and `--json` has them under `paths`. A stacking row names the choice behind its sum.
 *
 * What this misses or approximates:
 *
 *     - Reward totals are unconditional. An `if` chain, a `random` block or a `random_list` contributes its richest
 *       branch to a separate conditional total, an upper bound shown by `--focuses` and kept out of branch totals.
 *       Stacking does include it.
 *     - Scripted effects other than the standard building ones are expanded only when named `TAG_...`. Any other
 *       effect is invisible, as is every `bypass` and `ai_will_do` block. An `available` counts only for the path
 *       choices above.
 *     - A flag with no focus setter, or set only outside an exclusive arm, gates nothing: an event, decision or
 *       on_action may set it, so it proves no path. That covers the game-rule AI path flags (`TAG_*_FOCUS_PATH`, read
 *       in `ai_will_do`). The exception is a flag that only the options of one event set. `clr_*_flag` is ignored. A
 *       path flag that an event also sets would wrongly gate its focuses.
 *     - An event choice is ignored if a decision, on_action or scripted effect also sets its flag. Setters elsewhere
 *       or built dynamically can still go unseen. A conditional setter cannot prove a choice. An option that sets no
 *       gate flag is not an alternative, and event chains are not followed.
 *     - The audit stops rather than reports partial totals if a branch has more than 4096 combinations of event
 *       options and leaders.
 *     - A gate counts only when every test in the `OR` is a flag or leader test, and a `NOT` only around a single
 *       test. An `OR` that mixes kinds (leaders, path flags, the flags of two events) is not read.
 *     - Leaders do not change over time in this model, so a branch that hands from one leader to the next is totaled
 *       as if the player had only one of them.
 *     - `NOT` ignores order: in game a focus can be taken before the setter it forbids, and a setter below the fork
 *       focus is optional. Here the focus is off the table whenever a setter on the path can be taken, so it never
 *       shares a path with one.
 *     - Forks resolve one at a time, so a fork whose arms differ by flag or leader gate is judged before the choice
 *       it depends on, and may miss the best path.
 *     - Blocks that switch to another country (`every_other_country`, another tag's block, ...) are skipped. `PREV`,
 *       `FROM` and variable scopes are not resolved.
 *     - An `every_*` loop, `for_each_loop`, `for_each_scope_loop` or `while_loop_effect` counts its effects once, and
 *       says so.
 *     - `mutually_exclusive` is read as symmetric. Partners joined only through a third focus are treated as one
 *       fork. A fork's alternatives include nested forks.
 *     - A prerequisite that names a focus outside the audited set is ignored. A focus under two roots counts in both
 *       branches.
 *     - Stacking reads `modifier` blocks only, not `research_bonus`, and ignores `validation_config.json` caps.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { parseArgs } from 'node:util';
import {
  formatF,
  formatG,
  jsonDumps,
  pyFloat,
  pyInt,
  pyRound,
  re,
  sortiert,
  vergleiche,
  type JsonWert,
} from '../../pruefer/py.ts';

const WURZEL = resolve(import.meta.dirname, '..', '..', '..');
const STANDARD_EFFEKTE = '00_scripted_effects.txt';
const STANDARD_KOSTEN = 10;
const TAGE_JE_KOSTEN = 7;
const GEIST_MODIFIKATOR_GRENZE = 5;
const MAX_WAHL_KOMBINATIONEN = 4096;
const FAKTOR_ENDUNGEN = ['_factor', '_multiplier', '_modifier'];
const FOKUS_BLOECKE = new Set(['focus', 'shared_focus', 'joint_focus']);
const STUMM = new Set(['limit', 'log', 'custom_effect_tooltip', 'effect_tooltip', 'tooltip', 'custom_trigger_tooltip']);
const EINFACHE_MENGEN = new Map<string, Menge>([
  ['add_political_power', 'pp'],
  ['add_stability', 'stability'],
  ['add_war_support', 'war_support'],
]);
const SCHLEIFEN = new Set(['for_each_loop', 'for_each_scope_loop', 'while_loop_effect']);
const FLAGGE_SETZEN = new Map([
  ['set_global_flag', 'global flag'],
  ['set_country_flag', 'country flag'],
]);
const FLAGGE_TESTEN = new Map([
  ['has_global_flag', 'global flag'],
  ['has_country_flag', 'country flag'],
]);
const TRIGGER_HUELLEN = new Set(['AND', 'custom_trigger_tooltip', 'hidden_trigger']);
const ANFUEHRER = 'leader ';
const TEMP_OPS = new Set([
  'set_temp_variable',
  'add_to_temp_variable',
  'subtract_from_temp_variable',
  'multiply_temp_variable',
  'divide_temp_variable',
  'modulo_temp_variable',
  'round_temp_variable',
  'clamp_temp_variable',
]);
const DYNAMISCHE_META = new Set(['icon', 'custom_modifier_tooltip']);
const OPERATOREN = new Set(['=', '<', '>', '<=', '>=', '!=']);

const TOKEN = re(String.raw`"[^"\n]*"|#[^\n]*|<=|>=|!=|[{}=<>]|[^\s{}=<>"#]+`);
const TAG_MUSTER = /^[A-Z][A-Z0-9]{2}$/;
const WORT = re(String.raw`[\w.@:-]+`);

/** A float in a Python report; a `bigint` stands for a Python int, which `json.dumps` writes without `.0`. */
type Zahl = number | bigint;

// --- parsing ---------------------------------------------------------------

/** One `key op value` entry, a bare token (op null), or a `key = { ... }` block. */
interface Knoten {
  key: string;
  op: string | null;
  value: string | Knoten[] | null;
  line: number;
}

type Wert = Knoten['value'];

function tokens(text: string): [string, number][] {
  const aus: [string, number][] = [];
  let zeile = 1;
  let umbruch = text.indexOf('\n');
  for (const t of TOKEN.finditer(text)) {
    const start = t.start();
    for (; umbruch !== -1 && umbruch < start; umbruch = text.indexOf('\n', umbruch + 1)) zeile++;
    const wort = t.g();
    if (!wort.startsWith('#')) aus.push([wort, zeile]);
  }
  return aus;
}

function block(toks: readonly [string, number][], start: number): [Knoten[], number] {
  const knoten: Knoten[] = [];
  const anzahl = toks.length;
  let i = start;
  while (i < anzahl) {
    const [token, zeile] = toks[i] ?? ['', 0];
    const naechstes = toks[i + 1]?.[0];
    const drittes = toks[i + 2]?.[0];
    if (token === '}') return [knoten, i + 1];
    if (token === '{') {
      const [inhalt, weiter] = block(toks, i + 1);
      knoten.push({ key: '', op: null, value: inhalt, line: zeile });
      i = weiter;
    } else if (naechstes !== undefined && OPERATOREN.has(naechstes)) {
      if (drittes === '{') {
        const [inhalt, weiter] = block(toks, i + 3);
        knoten.push({ key: token, op: naechstes, value: inhalt, line: zeile });
        i = weiter;
      } else if (drittes !== undefined && drittes !== '}') {
        knoten.push({ key: token, op: naechstes, value: drittes, line: zeile });
        i += 3;
      } else i += 2;
    } else {
      knoten.push({ key: token, op: null, value: null, line: zeile });
      i += 1;
    }
  }
  return [knoten, i];
}

function parse(text: string): Knoten[] {
  const toks = tokens(text);
  const knoten: Knoten[] = [];
  let i = 0;
  while (i < toks.length) {
    const [inhalt, weiter] = block(toks, i);
    knoten.push(...inhalt);
    i = weiter;
  }
  return knoten;
}

/** Value of the first entry named `key`. */
function kind(knoten: readonly Knoten[], key: string): Wert {
  return knoten.find(k => k.key === key)?.value ?? null;
}


function zahl(wert: Wert): number | null {
  if (typeof wert !== 'string') return null;
  const x = pyFloat(wert);
  return x !== null && Number.isFinite(x) ? x : null;
}

function zeige(wert: Wert): string {
  if (wert === null) return '';
  if (typeof wert === 'string') return wert;
  const teile = wert.map(k => (k.op === null ? k.key : `${k.key} ${k.op} ${zeige(k.value)}`));
  return `{ ${teile.join(' ')} }`;
}

function pyRepr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  return q + s.replaceAll('\\', '\\\\').replaceAll(q, `\\${q}`).replaceAll('\n', '\\n') + q;
}

/** `str()` of a parsed value, as Python prints `None`, a token or a list of nodes. */
function pyStr(wert: Wert): string {
  if (wert === null) return 'None';
  if (typeof wert === 'string') return wert;
  const knoten = (k: Knoten): string =>
    `Node(key=${pyRepr(k.key)}, op=${k.op === null ? 'None' : pyRepr(k.op)}, value=${k.value === null ? 'None' : typeof k.value === 'string' ? pyRepr(k.value) : pyStr(k.value)}, line=${String(k.line)})`;
  return `[${wert.map(knoten).join(', ')}]`;
}

function ideenNamen(wert: Wert): string[] {
  if (typeof wert === 'string') return [wert];
  return (wert ?? []).filter(k => k.op === null).map(k => k.key);
}

/** The nodes, with each `if` / `else_if` / `else` chain as a list of its blocks. */
function* ketten(knoten: readonly Knoten[]): Generator<Knoten | Knoten[][]> {
  let i = 0;
  while (i < knoten.length) {
    const k = knoten[i];
    if (k === undefined) return;
    if ((k.key === 'if' || k.key === 'else_if' || k.key === 'else') && Array.isArray(k.value)) {
      const bloecke = [k.value];
      i++;
      for (let n = knoten[i]; n !== undefined; n = knoten[i]) {
        if ((n.key !== 'else_if' && n.key !== 'else') || !Array.isArray(n.value)) break;
        bloecke.push(n.value);
        i++;
      }
      yield bloecke;
    } else {
      yield k;
      i++;
    }
  }
}

function* alleKnoten(knoten: readonly Knoten[]): Generator<Knoten> {
  for (const k of knoten) {
    yield k;
    if (Array.isArray(k.value)) yield* alleKnoten(k.value);
  }
}

class Kodierfehler extends Error {}

function lies(pfad: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(pfad)).replace(/\r\n?/g, '\n');
  } catch (fehler) {
    if (fehler instanceof TypeError) throw new Kodierfehler(`${pfad}: ${fehler.message}`);
    throw fehler;
  }
}

/** `sorted(Path(ordner).glob("*.txt"))`; on Windows the order and the match ignore case, as `Path` does there. */
function txtDateien(ordner: string): string[] {
  let namen: string[];
  try {
    namen = readdirSync(ordner);
  } catch {
    return [];
  }
  const windows = process.platform === 'win32';
  const schluessel = (n: string): string => (windows ? n.toLowerCase() : n);
  return namen
    .filter(n => schluessel(n).endsWith('.txt') && statSync(join(ordner, n)).isFile())
    .sort((a, b) => vergleiche(schluessel(a), schluessel(b)))
    .map(n => join(ordner, n));
}

/** `Path(ordner).rglob("*.txt")`. */
function txtDateienTief(ordner: string): string[] {
  let eintraege;
  try {
    eintraege = readdirSync(ordner, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  const windows = process.platform === 'win32';
  return eintraege
    .filter(e => e.isFile() && (windows ? e.name.toLowerCase() : e.name).endsWith('.txt'))
    .map(e => join(e.parentPath, e.name));
}

// --- standard building effects ----------------------------------------------

interface StandardEffekt {
  gebaeude: Map<string, number>;
  preis: number;
}

function addiere(ziel: Map<string, number>, mengen: ReadonlyMap<string, number>): void {
  for (const [k, m] of mengen) ziel.set(k, (ziel.get(k) ?? 0) + m);
}

const summe = (werte: Iterable<number>): number => {
  let s = 0;
  for (const w of werte) s += w;
  return s;
};

/** Levels one call of an effect body builds: an if/else chain counts its richest branch, a loop over N states N times. */
function zaehleGebaeude(knoten: readonly Knoten[], faktor = 1): Map<string, number> {
  const gesamt = new Map<string, number>();
  for (const teil of ketten(knoten)) {
    if (Array.isArray(teil)) {
      let bester: Map<string, number> | null = null;
      for (const b of teil) {
        const z = zaehleGebaeude(b, faktor);
        if (bester === null || summe(z.values()) > summe(bester.values())) bester = z;
      }
      if (bester !== null) addiere(gesamt, bester);
    } else if (teil.key !== 'limit' && Array.isArray(teil.value)) {
      if (teil.key === 'add_building_construction') {
        const art = kind(teil.value, 'type');
        const stufe = zahl(kind(teil.value, 'level'));
        if (typeof art === 'string') gesamt.set(art, (gesamt.get(art) ?? 0) + faktor * (stufe ?? 1));
      } else {
        const gewaehlt = zahl(kind(teil.value, 'random_select_amount'));
        addiere(gesamt, zaehleGebaeude(teil.value, faktor * (gewaehlt || 1)));
      }
    }
  }
  return gesamt;
}

/** The first constant `treasury_change` an effect body sets. */
function standardPreis(knoten: readonly Knoten[]): number {
  for (const k of alleKnoten(knoten))
    if (k.key === 'set_temp_variable' && Array.isArray(k.value)) {
      const preis = zahl(kind(k.value, 'treasury_change'));
      if (preis !== null) return preis;
    }
  return 0;
}

function standardEffekte(knoten: readonly Knoten[]): Map<string, StandardEffekt> {
  const tabelle = new Map<string, StandardEffekt>();
  for (const k of knoten)
    if (Array.isArray(k.value)) {
      const gebaeude = zaehleGebaeude(k.value);
      if (gebaeude.size > 0) tabelle.set(k.key, { gebaeude, preis: standardPreis(k.value) });
    }
  return tabelle;
}

// --- context: effects, dynamic modifier variables, ideas ---------------------

interface Kontext {
  tag: string;
  standard: Map<string, StandardEffekt>;
  tagEffekte: Map<string, Knoten[]>;
  variablen: Map<string, string[]>;
}

function ladeKontext(wurzel: string, tag: string): Kontext {
  let standard = new Map<string, StandardEffekt>();
  const tagEffekte = new Map<string, Knoten[]>();
  for (const pfad of txtDateien(join(wurzel, 'common', 'scripted_effects'))) {
    const text = lies(pfad);
    const istStandard = basename(pfad) === STANDARD_EFFEKTE;
    if (!istStandard && !text.includes(`${tag}_`)) continue;
    const knoten = parse(text);
    if (istStandard) standard = standardEffekte(knoten);
    for (const k of knoten) if (Array.isArray(k.value) && k.key.startsWith(`${tag}_`)) tagEffekte.set(k.key, k.value);
  }
  if (standard.size === 0)
    process.stderr.write(
      `warning: no standard building effects found in common/scripted_effects/${STANDARD_EFFEKTE} under ${pfadText(wurzel)}\n`,
    );
  return { tag, standard, tagEffekte, variablen: dynamischeVariablen(wurzel) };
}

function dynamischeVariablen(wurzel: string): Map<string, string[]> {
  const variablen = new Map<string, string[]>();
  for (const pfad of txtDateien(join(wurzel, 'common', 'dynamic_modifiers')))
    for (const modifikator of parse(lies(pfad))) {
      const eintraege = Array.isArray(modifikator.value) ? modifikator.value : [];
      for (const e of eintraege) {
        const wert = e.value;
        if (
          typeof wert === 'string' &&
          !DYNAMISCHE_META.has(e.key) &&
          zahl(wert) === null &&
          wert !== 'yes' &&
          wert !== 'no' &&
          !wert.startsWith('"')
        ) {
          const leser = variablen.get(wert) ?? [];
          variablen.set(wert, leser);
          if (!leser.includes(e.key)) leser.push(e.key);
        }
      }
    }
  return variablen;
}

interface Idee {
  modifikatoren: Map<string, number>;
  anzahl: number;
}

/** The named ideas, parsing only the idea files that mention one of them. */
function ladeIdeen(wurzel: string, namen: ReadonlySet<string>): Map<string, Idee> {
  const gefunden = new Map<string, Idee>();
  for (const pfad of txtDateien(join(wurzel, 'common', 'ideas'))) {
    const text = lies(pfad);
    if (!WORT.alle(text).some(w => namen.has(w))) continue;
    for (const idee of ideenDefinitionen(parse(text)))
      if (namen.has(idee.key) && Array.isArray(idee.value)) {
        const b = kind(idee.value, 'modifier');
        const eintraege = Array.isArray(b) ? b : [];
        const modifikatoren = new Map<string, number>();
        for (const e of eintraege) {
          const menge = zahl(e.value);
          if (menge !== null) modifikatoren.set(e.key, menge);
        }
        gefunden.set(idee.key, { modifikatoren, anzahl: eintraege.length });
      }
  }
  return gefunden;
}

/** Each idea of `ideas = { category = { idea = { ... } } }`. */
function* ideenDefinitionen(knoten: readonly Knoten[]): Generator<Knoten> {
  for (const oben of knoten)
    if (oben.key === 'ideas' && Array.isArray(oben.value))
      for (const kategorie of oben.value) if (Array.isArray(kategorie.value)) yield* kategorie.value;
}

// --- rewards ------------------------------------------------------------------

type Menge = 'money' | 'pp' | 'stability' | 'war_support';

class Belohnung {
  gebaeude = new Map<string, number>();
  money = 0;
  pp = 0;
  stability = 0;
  war_support = 0;
  dauerhaft: string[] = [];
  befristet: [string, number | null][] = [];
  entfernt: string[] = [];
  tausch: [string, string][] = [];
  variablen = new Map<string, number>();
  unbeziffert: string[] = [];
  flaggen = new Set<string>();

  /** Rough size, only to pick the richest branch of a chain or random_list. */
  gewicht(): number {
    const geister = this.dauerhaft.length + this.befristet.length + this.entfernt.length;
    return (
      summe(this.gebaeude.values()) +
      Math.abs(this.money) / 10 +
      Math.abs(this.pp) / 10 +
      3 * geister +
      this.variablen.size
    );
  }

  verbinde(andere: Belohnung): void {
    addiere(this.gebaeude, andere.gebaeude);
    addiere(this.variablen, andere.variablen);
    this.money += andere.money;
    this.pp += andere.pp;
    this.stability += andere.stability;
    this.war_support += andere.war_support;
    this.dauerhaft.push(...andere.dauerhaft);
    this.befristet.push(...andere.befristet);
    this.entfernt.push(...andere.entfernt);
    this.tausch.push(...andere.tausch);
    this.unbeziffert.push(...andere.unbeziffert);
    for (const f of andere.flaggen) this.flaggen.add(f);
  }
}

/** Whether a scope key leaves the audited country. */
function anderesLand(key: string, tag: string): boolean {
  if (TAG_MUSTER.test(key)) return key !== tag;
  return (key.startsWith('every_') || key.startsWith('random_')) && (key.includes('countr') || key.includes('faction'));
}

/** Walks one `completion_reward`: `immer` gets unconditional effects, `vielleicht` those in an if chain or random_list. */
class Gang {
  readonly immer = new Belohnung();
  readonly vielleicht = new Belohnung();
  offen: number | string | null = null;
  readonly ktx: Kontext;
  ohneZahlung: boolean;
  stapel: readonly string[];

  constructor(ktx: Kontext, stapel: readonly string[] = [], ohneZahlung = false) {
    this.ktx = ktx;
    this.stapel = stapel;
    this.ohneZahlung = ohneZahlung;
  }

  laufe(knoten: readonly Knoten[], bedingt = false): void {
    for (const teil of ketten(knoten)) {
      if (Array.isArray(teil)) this.reichster(teil);
      else this.anweisung(teil, bedingt);
    }
  }

  reichster(bloecke: readonly (readonly Knoten[])[]): void {
    let bester: Belohnung | null = null;
    for (const b of bloecke) {
      const unter = new Gang(this.ktx, this.stapel, this.ohneZahlung);
      unter.laufe(b, true);
      if (bester === null || unter.vielleicht.gewicht() > bester.gewicht()) bester = unter.vielleicht;
    }
    if (bester !== null) this.vielleicht.verbinde(bester);
  }

  anweisung(k: Knoten, bedingt: boolean): void {
    const { key, value } = k;
    const ziel = bedingt ? this.vielleicht : this.immer;
    if (STUMM.has(key) || key === '') return;
    const standard = this.ktx.standard.get(key);
    const menge = EINFACHE_MENGEN.get(key);
    const flagge = FLAGGE_SETZEN.get(key);
    const tagEffekt = this.ktx.tagEffekte.get(key);
    if (key === 'add_building_construction' || key === 'add_offsite_building') {
      if (Array.isArray(value)) gebaeudeHinzu(ziel, value, key === 'add_offsite_building' ? 'offsite_' : '');
    } else if (standard !== undefined) {
      addiere(ziel.gebaeude, standard.gebaeude);
      if (!this.ohneZahlung) ziel.money += standard.preis;
    } else if (menge !== undefined) {
      const betrag = zahl(value);
      if (betrag === null) ziel.unbeziffert.push(`${key} = ${zeige(value)}`);
      else ziel[menge] += betrag;
    } else if (key === 'add_ideas' || key === 'add_idea') {
      if (Array.isArray(value) && kind(value, 'days') !== null)
        ziel.befristet.push([pyStr(kind(value, 'idea')), zahl(kind(value, 'days'))]);
      else ziel.dauerhaft.push(...ideenNamen(value));
    } else if (key === 'add_timed_idea' && Array.isArray(value)) {
      ziel.befristet.push([pyStr(kind(value, 'idea')), zahl(kind(value, 'days'))]);
    } else if (key === 'swap_ideas' && Array.isArray(value)) {
      const alt = kind(value, 'remove_idea');
      const neu = kind(value, 'add_idea');
      if (typeof alt === 'string') ziel.entfernt.push(alt);
      if (typeof neu === 'string') ziel.dauerhaft.push(neu);
      if (typeof alt === 'string' && typeof neu === 'string') ziel.tausch.push([alt, neu]);
    } else if (key === 'remove_ideas' || key === 'remove_idea') {
      ziel.entfernt.push(...ideenNamen(value));
    } else if (flagge !== undefined) {
      const name = flaggenName(value);
      if (name) ziel.flaggen.add(`${flagge} ${name}`);
    } else if (key === 'add_to_variable' || key === 'subtract_from_variable') {
      if (Array.isArray(value)) this.variablenHinzu(ziel, key, value);
    } else if (TEMP_OPS.has(key) && Array.isArray(value)) {
      this.tempVariable(key, value, bedingt);
    } else if (key === 'modify_treasury_effect') {
      this.zahle(ziel);
    } else if (key === 'random_list' && Array.isArray(value)) {
      this.reichster(value.flatMap(n => (Array.isArray(n.value) ? [n.value] : [])));
    } else if (key === 'random' && Array.isArray(value)) {
      this.reichster([value]);
    } else if (Array.isArray(value)) {
      this.bereich(key, value, bedingt, ziel);
    } else if (tagEffekt !== undefined && !this.stapel.includes(key)) {
      this.stapel = [...this.stapel, key];
      this.laufe(tagEffekt, bedingt);
      this.stapel = this.stapel.slice(0, -1);
    }
  }

  bereich(key: string, inhalt: readonly Knoten[], bedingt: boolean, ziel: Belohnung): void {
    if (anderesLand(key, this.ktx.tag)) return;
    const vorher = ziel.gewicht();
    this.laufe(inhalt, bedingt);
    const notiz = `${key} loop counted once`;
    if (
      (key.startsWith('every_') || SCHLEIFEN.has(key)) &&
      ziel.gewicht() > vorher &&
      !ziel.unbeziffert.includes(notiz)
    )
      ziel.unbeziffert.push(notiz);
  }

  variablenHinzu(ziel: Belohnung, key: string, eintraege: readonly Knoten[]): void {
    const vorzeichen = key === 'subtract_from_variable' ? -1 : 1;
    for (const e of eintraege) {
      if (!this.ktx.variablen.has(e.key)) continue;
      const betrag = zahl(e.value);
      if (betrag === null) ziel.unbeziffert.push(`${e.key} ${zeige(e.value)}`);
      else ziel.variablen.set(e.key, (ziel.variablen.get(e.key) ?? 0) + vorzeichen * betrag);
    }
  }

  tempVariable(op: string, eintraege: readonly Knoten[], bedingt: boolean): void {
    for (const e of eintraege) {
      const betrag = zahl(e.value);
      if (e.key === 'skip_payment' && op === 'set_temp_variable' && !bedingt)
        this.ohneZahlung = betrag !== null && betrag !== 0;
      else if (e.key !== 'treasury_change') continue;
      else if (op === 'set_temp_variable') this.offen = betrag ?? zeige(e.value);
      else if (
        (op === 'add_to_temp_variable' || op === 'subtract_from_temp_variable') &&
        betrag !== null &&
        typeof this.offen !== 'string'
      )
        this.offen = (this.offen || 0) + (op === 'add_to_temp_variable' ? 1 : -1) * betrag;
      else this.offen = `${op} ${zeige(e.value)}`;
    }
  }

  zahle(ziel: Belohnung): void {
    const offen = this.offen;
    this.offen = null;
    if (typeof offen === 'number') ziel.money += offen;
    else if (offen !== null) ziel.unbeziffert.push(`money ${offen}`);
  }
}

function gebaeudeHinzu(ziel: Belohnung, inhalt: readonly Knoten[], praefix: string): void {
  const art = kind(inhalt, 'type');
  if (typeof art !== 'string') return;
  const stufe = kind(inhalt, 'level');
  let menge = stufe === null ? 1 : zahl(stufe);
  if (menge === null) {
    ziel.unbeziffert.push(`${art} level ${zeige(stufe)}`);
    menge = 1;
  }
  ziel.gebaeude.set(praefix + art, (ziel.gebaeude.get(praefix + art) ?? 0) + menge);
}

// --- focuses and the prerequisite graph -----------------------------------------

/** The flag of `set_x_flag = NAME` or `has_x_flag = { flag = NAME ... }`. */
function flaggenName(wert: Wert): string | null {
  const name = Array.isArray(wert) ? kind(wert, 'flag') : wert;
  return typeof name === 'string' ? name : null;
}

/** `global flag X`, `country flag X` or `leader NAME` for such a test, else null. */
function schranke(k: Knoten): string | null {
  const test = FLAGGE_TESTEN.get(k.key);
  const flagge = test === undefined ? null : flaggenName(k.value);
  if (test !== undefined && flagge) return `${test} ${flagge}`;
  if (k.key === 'has_country_leader' && Array.isArray(k.value)) {
    const name = kind(k.value, 'name');
    return typeof name === 'string' ? ANFUEHRER + name.replace(/^"+|"+$/g, '') : null;
  }
  return null;
}

/** What an `available` demands: token sets of which one must hold, and tokens that must not. */
function liesSchranken(knoten: readonly Knoten[]): [Set<string>[], Set<string>] {
  const braucht: Set<string>[] = [];
  const verbietet = new Set<string>();
  for (const k of knoten) {
    const wert = k.value;
    const token = schranke(k);
    if (token) braucht.push(new Set([token]));
    else if (!Array.isArray(wert)) continue;
    else if (TRIGGER_HUELLEN.has(k.key)) {
      const [innenBraucht, innenVerbietet] = liesSchranken(wert);
      braucht.push(...innenBraucht);
      for (const t of innenVerbietet) verbietet.add(t);
    } else if (k.key === 'OR') {
      const toks = wert.map(schranke).filter((t): t is string => Boolean(t));
      if (toks.length > 0 && toks.length === wert.length) braucht.push(new Set(toks));
    } else if (k.key === 'NOT' && wert.length === 1) {
      const einzig = wert[0];
      const t = einzig === undefined ? null : schranke(einzig);
      if (t) verbietet.add(t);
    }
  }
  return [braucht, verbietet];
}

interface Fokus {
  id: string;
  datei: string;
  zeile: number;
  kosten: number;
  voraussetzungen: string[][];
  exklusiv: string[];
  braucht: Set<string>[];
  verbietet: Set<string>;
  immer: Belohnung;
  vielleicht: Belohnung;
}

const tage = (f: Fokus): number => f.kosten * TAGE_JE_KOSTEN;

function fokusIds(bloecke: readonly Wert[]): string[][] {
  return bloecke.flatMap(b =>
    Array.isArray(b) ? [b.flatMap(n => (n.key === 'focus' && typeof n.value === 'string' ? [n.value] : []))] : [],
  );
}

function* tagFokusBloecke(knoten: readonly Knoten[], tag: string): Generator<Knoten> {
  for (const k of knoten) {
    if (!Array.isArray(k.value)) continue;
    if (k.key === 'focus_tree') yield* tagFokusBloecke(k.value, tag);
    else if (FOKUS_BLOECKE.has(k.key)) {
      const id = kind(k.value, 'id');
      if (typeof id === 'string' && id.startsWith(`${tag}_`)) yield k;
    }
  }
}

function baueFokus(k: Knoten, datei: string, ktx: Kontext): Fokus {
  const inhalt = Array.isArray(k.value) ? k.value : [];
  const kosten = zahl(kind(inhalt, 'cost'));
  const gang = new Gang(ktx);
  const belohnung = kind(inhalt, 'completion_reward');
  if (Array.isArray(belohnung)) gang.laufe(belohnung);
  const verfuegbar = kind(inhalt, 'available');
  const [braucht, verbietet] = liesSchranken(Array.isArray(verfuegbar) ? verfuegbar : []);
  return {
    id: pyStr(kind(inhalt, 'id')),
    datei,
    zeile: k.line,
    kosten: kosten ?? STANDARD_KOSTEN,
    voraussetzungen: fokusIds(inhalt.filter(n => n.key === 'prerequisite').map(n => n.value)),
    exklusiv: fokusIds(inhalt.filter(n => n.key === 'mutually_exclusive').map(n => n.value)).flat(),
    braucht,
    verbietet,
    immer: gang.immer,
    vielleicht: gang.vielleicht,
  };
}

/** `str(Path)`: Windows separators, no `.` parts, no trailing separator. */
function pfadText(pfad: string): string {
  if (process.platform !== 'win32') return pfad;
  const n = win32.normalize(pfad);
  return n.length > 3 && n.endsWith('\\') ? n.slice(0, -1) : n;
}

function anzeigePfad(pfad: string, wurzel: string): string {
  const rel = relative(resolve(wurzel), resolve(pfad));
  if (rel.startsWith('..') || isAbsolute(rel)) return pfadText(pfad);
  return rel.replaceAll('\\', '/');
}

function liesFokusse(wurzel: string, tag: string, dateien: readonly string[], ktx: Kontext): [string[], Fokus[]] {
  const pfade = dateien.length > 0 ? dateien : txtDateien(join(wurzel, 'common', 'national_focus'));
  const benutzt: string[] = [];
  const fokusse = new Map<string, Fokus>();
  for (const pfad of pfade) {
    const text = lies(pfad);
    if (!text.includes(`${tag}_`)) continue;
    const gefunden = [...tagFokusBloecke(parse(text), tag)].map(k => baueFokus(k, anzeigePfad(pfad, wurzel), ktx));
    if (gefunden.length > 0) benutzt.push(anzeigePfad(pfad, wurzel));
    for (const f of gefunden) if (!fokusse.has(f.id)) fokusse.set(f.id, f);
  }
  return [benutzt, [...fokusse.values()]];
}

interface EreignisOption {
  label: string;
  flaggen: Set<string>;
}

const istAnfuehrer = (token: string): boolean => token.startsWith(ANFUEHRER);

const beideBelohnungen = (f: Fokus): Belohnung[] => [f.immer, f.vielleicht];

/** Flags that a focus tests in `available` and no focus sets. */
function offeneFlaggen(fokusse: readonly Fokus[]): Set<string> {
  const gesetzt = new Set(fokusse.flatMap(f => beideBelohnungen(f).flatMap(b => [...b.flaggen])));
  const getestet = new Set(fokusse.flatMap(f => [...f.verbietet, ...f.braucht.flatMap(b => [...b])]));
  return new Set([...getestet].filter(t => !istAnfuehrer(t) && !gesetzt.has(t)));
}

function* ereignisSetzer(knoten: readonly Knoten[], sicher: boolean): Generator<[string, boolean]> {
  for (const k of knoten) {
    const art = FLAGGE_SETZEN.get(k.key);
    const name = art === undefined ? null : flaggenName(k.value);
    if (art !== undefined && name) yield [`${art} ${name}`, sicher];
    else if (Array.isArray(k.value) && !STUMM.has(k.key))
      yield* ereignisSetzer(k.value, sicher && k.key === 'hidden_effect');
  }
}

/** Flag, event id, option position and label of each wanted setter. Position 0 proves no choice. */
function* ereignisFlaggenStellen(
  knoten: readonly Knoten[],
  gesucht: ReadonlySet<string>,
): Generator<[string, string, number, string]> {
  for (const ereignis of knoten) {
    if (!Array.isArray(ereignis.value)) continue;
    const id = kind(ereignis.value, 'id');
    if (typeof id !== 'string') continue;
    let optionen = 0;
    for (const teil of ereignis.value) {
      if (!['option', 'immediate', 'after'].includes(teil.key) || !Array.isArray(teil.value)) continue;
      let label = '';
      if (teil.key === 'option') {
        optionen++;
        const name = kind(teil.value, 'name');
        label = typeof name === 'string' ? name : `${id} option ${String(optionen)}`;
      }
      for (const [token, sicher] of ereignisSetzer(teil.value, teil.key === 'option'))
        if (gesucht.has(token)) yield [token, id, sicher ? optionen : 0, label];
    }
  }
}

const letztesWort = (token: string): string => token.slice(token.lastIndexOf(' ') + 1);

/** Per event, its options that exclusively set flags used by focus gates. */
function liesEreignisWahlen(wurzel: string, fokusse: readonly Fokus[]): EreignisOption[][] {
  const gesucht = offeneFlaggen(fokusse);
  let namen = new Set([...gesucht].map(letztesWort));
  const stellen = new Map<string, Map<string, [string, number, string]>>();
  for (const pfad of gesucht.size > 0 ? txtDateien(join(wurzel, 'events')) : []) {
    const text = lies(pfad);
    if (!WORT.alle(text).some(w => namen.has(w))) continue;
    for (const [token, id, index, label] of ereignisFlaggenStellen(parse(text), gesucht)) {
      const orte = stellen.get(token) ?? new Map<string, [string, number, string]>();
      stellen.set(token, orte);
      orte.set(JSON.stringify([id, index, label]), [id, index, label]);
    }
  }
  namen = new Set([...stellen.keys()].map(letztesWort));
  if (namen.size === 0) return [];
  for (const ordner of ['decisions', 'on_actions', 'scripted_effects'])
    for (const pfad of txtDateienTief(join(wurzel, 'common', ordner))) {
      const text = lies(pfad);
      if ([...namen].some(n => text.includes(n)))
        for (const [token] of ereignisSetzer(parse(text), false)) stellen.delete(token);
    }
  const ereignisse = new Map<string, Map<string, { index: number; label: string; flaggen: Set<string> }>>();
  for (const [token, orte] of stellen) {
    const liste = [...orte.values()];
    if (new Set(liste.map(([id]) => id)).size === 1 && liste.every(([, index]) => index !== 0))
      for (const [id, index, label] of liste) {
        const optionen =
          ereignisse.get(id) ?? new Map<string, { index: number; label: string; flaggen: Set<string> }>();
        ereignisse.set(id, optionen);
        const schluessel = JSON.stringify([index, label]);
        const option = optionen.get(schluessel) ?? { index, label, flaggen: new Set<string>() };
        optionen.set(schluessel, option);
        option.flaggen.add(token);
      }
  }
  return [...ereignisse]
    .sort(([a], [b]) => vergleiche(a, b))
    .map(([, optionen]) =>
      [...optionen.values()]
        .sort((a, b) => a.index - b.index || vergleiche(a.label, b.label))
        .map(o => ({ label: o.label, flaggen: o.flaggen })),
    )
    .filter(optionen => optionen.length > 1);
}

/** One way to settle an exclusive choice, such as a leader or an event option. */
interface Alt {
  tokens: string[];
  ausgeschlossen: Set<string>;
}

interface Zweig {
  wurzel: string;
  mitglieder: string[];
  innen: Set<string>;
  gabeln: string[][];
  wahlen: Alt[][];
}

interface Auswahl {
  fokusse: Set<string>;
  wahl: string[];
}

class ZuVieleWahlen extends Error {}

const schneidet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some(x => b.has(x));

/** Python's `<` on two lists of strings. */
function listenVergleich(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = vergleiche(a[i] ?? '', b[i] ?? '');
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

function* produkt<T>(gruppen: readonly (readonly T[])[]): Generator<T[]> {
  if (gruppen.length === 0) {
    yield [];
    return;
  }
  const [erste = [], ...rest] = gruppen;
  for (const x of erste) for (const r of produkt(rest)) yield [x, ...r];
}

/** `max` (or `min`) by key; the first of equal keys wins, as in Python. */
function bestes<T>(werte: readonly T[], schluessel: (w: T) => number, groesstes: boolean): T {
  let bester: T | undefined;
  let besterWert = 0;
  for (const w of werte) {
    const s = schluessel(w);
    if (bester === undefined || (groesstes ? s > besterWert : s < besterWert)) {
      bester = w;
      besterWert = s;
    }
  }
  if (bester === undefined) throw new Error('bestes() of an empty sequence');
  return bester;
}

class Graph {
  readonly bloecke = new Map<string, string[][]>();
  readonly tiefe = new Map<string, number>();
  readonly vorfahren = new Map<string, Set<string>>();
  readonly zweige: Zweig[] = [];
  readonly wurzelnVon = new Map<string, string[]>();
  readonly nachId = new Map<string, Fokus>();
  readonly setzer = new Map<string, string[]>();
  readonly schranken = new Map<string, string[]>();
  pfadFlaggen = new Map<string, string[]>();
  flaggenBraucht = new Map<string, Set<string>[]>();
  flaggenVerbietet = new Map<string, string[]>();
  gesperrt = false;
  verbieter: string[] = [];
  gruppen: Set<string>[][] = [];
  readonly optionsLabels = new Map<string, string[]>();

  constructor(fokusse: readonly Fokus[], ereignisse: readonly (readonly EreignisOption[])[]) {
    const bekannt = new Set(fokusse.map(f => f.id));
    for (const f of fokusse)
      this.bloecke.set(
        f.id,
        f.voraussetzungen.map(b => b.filter(p => bekannt.has(p))).filter(b => b.length > 0),
      );
    for (const f of fokusse) this.#tiefe(f.id, new Set());
    const ordnung = [...bekannt].sort((a, b) => this.tiefeVon(a) - this.tiefeVon(b) || vergleiche(a, b));
    for (const id of ordnung) {
      const vorfahren = new Set<string>();
      this.vorfahren.set(id, vorfahren);
      for (const b of this.bloeckeVon(id))
        for (const eltern of b) {
          for (const v of this.vorfahren.get(eltern) ?? []) vorfahren.add(v);
          vorfahren.add(eltern);
        }
    }
    const komponenten = Graph.#exklusiveKomponenten(fokusse, bekannt);
    this.#liesSchranken(fokusse, new Set(komponenten.flat()), ereignisse);
    for (const wurzel of ordnung.filter(id => this.bloeckeVon(id).length === 0)) {
      const mitglieder = ordnung.filter(id => id === wurzel || this.vorfahrenVon(id).has(wurzel));
      const innen = new Set(mitglieder);
      for (const m of mitglieder) {
        const wurzeln = this.wurzelnVon.get(m) ?? [];
        this.wurzelnVon.set(m, wurzeln);
        wurzeln.push(wurzel);
      }
      const gabeln = komponenten.map(k => k.filter(m => innen.has(m))).filter(a => a.length > 1);
      const minTiefe = (g: readonly string[]): number => Math.min(...g.map(m => this.tiefeVon(m)));
      gabeln.sort((a, b) => minTiefe(b) - minTiefe(a) || vergleiche(a[0] ?? '', b[0] ?? ''));
      const wahlen = this.#wahlen(mitglieder);
      const kombinationen = wahlen.reduce((p, w) => p * w.length, 1);
      if (kombinationen > MAX_WAHL_KOMBINATIONEN)
        throw new ZuVieleWahlen(
          `${wurzel} has ${String(kombinationen)} choice combinations (limit: ${String(MAX_WAHL_KOMBINATIONEN)})`,
        );
      this.zweige.push({ wurzel, mitglieder, innen, gabeln, wahlen });
    }
  }

  tiefeVon(id: string): number {
    return this.tiefe.get(id) ?? 0;
  }

  bloeckeVon(id: string): string[][] {
    return this.bloecke.get(id) ?? [];
  }

  vorfahrenVon(id: string): Set<string> {
    return this.vorfahren.get(id) ?? new Set();
  }

  fokus(id: string): Fokus {
    const f = this.nachId.get(id);
    if (f === undefined) throw new Error(`unknown focus ${id}`);
    return f;
  }

  /** Sorts the `available` gates into exclusive choices and path flags. */
  #liesSchranken(
    fokusse: readonly Fokus[],
    gegabelt: ReadonlySet<string>,
    ereignisse: readonly (readonly EreignisOption[])[],
  ): void {
    const anhaengen = (karte: Map<string, string[]>, k: string, w: string): void => {
      const liste = karte.get(k) ?? [];
      karte.set(k, liste);
      liste.push(w);
    };
    for (const f of fokusse) {
      this.nachId.set(f.id, f);
      for (const t of sortiert(f.immer.flaggen)) anhaengen(this.setzer, t, f.id);
      for (const t of sortiert(new Set([...f.braucht.flatMap(b => [...b]), ...f.verbietet])))
        anhaengen(this.schranken, t, f.id);
    }
    this.pfadFlaggen = new Map(
      [...this.setzer]
        .sort(([a], [b]) => vergleiche(a, b))
        .filter(
          ([t, setzer]) =>
            this.schranken.has(t) &&
            setzer.some(s => gegabelt.has(s) || [...this.vorfahrenVon(s)].some(v => gegabelt.has(v))),
        ),
    );
    for (const f of fokusse) {
      this.flaggenBraucht.set(
        f.id,
        f.braucht.filter(b => [...b].every(t => this.pfadFlaggen.has(t)) && !schneidet(b, f.immer.flaggen)),
      );
      this.flaggenVerbietet.set(
        f.id,
        [...f.verbietet].filter(t => this.pfadFlaggen.has(t)),
      );
    }
    this.gesperrt = [...this.flaggenBraucht.values()].some(b => b.length > 0);
    this.verbieter = [...this.flaggenVerbietet].filter(([, t]) => t.length > 0).map(([f]) => f);
    const anfuehrer = sortiert([...this.schranken.keys()].filter(istAnfuehrer));
    this.gruppen = [anfuehrer.map(t => new Set([t]))];
    for (const ereignis of ereignisse) {
      this.gruppen.push(ereignis.map(o => o.flaggen));
      for (const option of ereignis) for (const t of option.flaggen) anhaengen(this.optionsLabels, t, option.label);
    }
  }

  /** The exclusive choices a branch depends on, each with the focuses that every alternative rules out. */
  #wahlen(mitglieder: readonly string[]): Alt[][] {
    const wahlen: Alt[][] = [];
    for (const gruppe of this.gruppen) {
      const toks = new Set(gruppe.flatMap(a => [...a]));
      const braucht = new Map(
        mitglieder.map(m => [m, this.fokus(m).braucht.filter(b => [...b].every(t => toks.has(t)))] as const),
      );
      const benoetigt = new Set([...braucht.values()].flatMap(bs => bs.flatMap(b => [...b])));
      const eindeutig = new Map<string, string[]>();
      for (const a of gruppe)
        if (schneidet(a, benoetigt)) {
          const liste = sortiert(a);
          eindeutig.set(JSON.stringify(liste), liste);
        }
      const alternativen = [...eindeutig.values()].sort(listenVergleich);
      if (alternativen.length > 1)
        wahlen.push(
          alternativen.map(liste => {
            const alt = new Set(liste);
            return {
              tokens: liste,
              ausgeschlossen: new Set(
                mitglieder.filter(
                  m => schneidet(this.fokus(m).verbietet, alt) || (braucht.get(m) ?? []).some(b => !schneidet(b, alt)),
                ),
              ),
            };
          }),
        );
    }
    return wahlen;
  }

  #tiefe(id: string, spur: ReadonlySet<string>): number {
    const bekannt = this.tiefe.get(id);
    if (bekannt !== undefined) return bekannt;
    if (spur.has(id)) return 0;
    const weiter = new Set([...spur, id]);
    let tiefe = -1;
    for (const b of this.bloeckeVon(id)) for (const p of b) tiefe = Math.max(tiefe, this.#tiefe(p, weiter));
    this.tiefe.set(id, tiefe + 1);
    return tiefe + 1;
  }

  static #exklusiveKomponenten(fokusse: readonly Fokus[], bekannt: ReadonlySet<string>): string[][] {
    const eltern = new Map([...bekannt].map(i => [i, i]));
    const finde = (start: string): string => {
      let i = start;
      for (let p = eltern.get(i) ?? i; p !== i; p = eltern.get(i) ?? i) {
        const gp = eltern.get(p) ?? p;
        eltern.set(i, gp);
        i = gp;
      }
      return i;
    };
    for (const f of fokusse)
      for (const andere of f.exklusiv) if (bekannt.has(andere)) eltern.set(finde(f.id), finde(andere));
    const gruppen = new Map<string, string[]>();
    for (const id of sortiert(bekannt)) {
      const w = finde(id);
      const g = gruppen.get(w) ?? [];
      gruppen.set(w, g);
      g.push(id);
    }
    return [...gruppen.values()].filter(g => g.length > 1);
  }

  /** Focuses of the branch a player can take when `aus` are off the table. */
  erreiche(zweig: Zweig, aus: ReadonlySet<string>): Set<string> {
    const weg = new Set(aus);
    for (;;) {
      const erreicht = new Set<string>();
      let wuchs = true;
      while (wuchs) {
        wuchs = false;
        for (const id of zweig.mitglieder)
          if (!erreicht.has(id) && !weg.has(id) && this.#offen(id, zweig, erreicht)) {
            erreicht.add(id);
            wuchs = true;
          }
        wuchs &&= this.gesperrt;
      }
      const verboten = this.verbieter.filter(f => this.#verboten(f, erreicht));
      if (verboten.length === 0) return erreicht;
      for (const f of verboten) weg.add(f);
    }
  }

  #offen(id: string, zweig: Zweig, erreicht: ReadonlySet<string>): boolean {
    return (
      this.bloeckeVon(id).every(b => b.some(p => erreicht.has(p) || !zweig.innen.has(p))) &&
      (this.flaggenBraucht.get(id) ?? []).every(b =>
        [...b].some(t => (this.setzer.get(t) ?? []).some(s => erreicht.has(s) || !zweig.innen.has(s))),
      )
    );
  }

  #verboten(id: string, erreicht: ReadonlySet<string>): boolean {
    return (
      erreicht.has(id) &&
      (this.flaggenVerbietet.get(id) ?? []).some(t =>
        (this.setzer.get(t) ?? []).some(s => erreicht.has(s) && s !== id && !this.vorfahrenVon(s).has(id)),
      )
    );
  }

  /** The path with the highest (or lowest) total score, and what it chose. */
  waehlePfad(zweig: Zweig, punkte: ReadonlyMap<string, number>, groesstes: boolean): Auswahl {
    const auswahlen: Auswahl[] = [];
    for (const kombi of produkt(zweig.wahlen)) {
      const aus = new Set(kombi.flatMap(a => [...a.ausgeschlossen]));
      const fokusse = this.#loeseGabeln(zweig, punkte, groesstes, aus);
      const flaggen = [...this.pfadFlaggen].filter(([, s]) => s.some(x => fokusse.has(x))).map(([t]) => t);
      auswahlen.push({ fokusse, wahl: [...kombi.flatMap(a => a.tokens), ...flaggen] });
    }
    return bestes(auswahlen, a => summe([...a.fokusse].map(f => punkte.get(f) ?? 0)), groesstes);
  }

  /** Forks resolve deepest first, each to its best alternative given the forks already settled. */
  #loeseGabeln(zweig: Zweig, punkte: ReadonlyMap<string, number>, groesstes: boolean, aus: Set<string>): Set<string> {
    for (const gabel of zweig.gabeln) {
      const erreicht = this.erreiche(zweig, aus);
      const lebend = gabel.filter(m => erreicht.has(m));
      if (lebend.length < 2) continue;
      const ohne = (m: string): Set<string> => new Set([...aus, ...gabel.filter(g => g !== m)]);
      const bester = bestes(
        lebend,
        m => summe([...this.erreiche(zweig, ohne(m))].map(f => punkte.get(f) ?? 0)),
        groesstes,
      );
      for (const g of gabel) if (g !== bester) aus.add(g);
    }
    return this.erreiche(zweig, aus);
  }

  /** Every path choice the audit applies: path flags, then event options and leaders. */
  pfadZeilen(): Map<string, JsonWert>[] {
    const zeilen = [...this.pfadFlaggen].map(([token, setzer]) =>
      zeile(
        token,
        'flag',
        setzer,
        this.schranken.get(token)?.length ?? 0,
        setzer.flatMap(s => this.wurzelnVon.get(s) ?? []),
      ),
    );
    const gewaehlt = new Map<string, Set<string>>();
    for (const zweig of this.zweige)
      for (const gruppe of zweig.wahlen)
        for (const alt of gruppe)
          for (const t of alt.tokens) {
            const wurzeln = gewaehlt.get(t) ?? new Set<string>();
            gewaehlt.set(t, wurzeln);
            wurzeln.add(zweig.wurzel);
          }
    for (const [token, wurzeln] of [...gewaehlt].sort(([a], [b]) => vergleiche(a, b)))
      zeilen.push(
        zeile(
          token,
          istAnfuehrer(token) ? 'leader' : 'event',
          this.optionsLabels.get(token) ?? [],
          this.schranken.get(token)?.length ?? 0,
          [...wurzeln],
        ),
      );
    return zeilen;
  }

  /** For each focus of a fork, what only taking it opens up. */
  alternativen(zweig: Zweig, gabel: readonly string[]): Map<string, Set<string>> {
    const ohneGabel = this.erreiche(zweig, new Set(gabel));
    const alle = this.erreiche(zweig, new Set());
    return new Map(
      gabel
        .filter(m => alle.has(m))
        .map(m => {
          const mit = this.erreiche(zweig, new Set(gabel.filter(g => g !== m)));
          return [m, new Set([...mit].filter(f => !ohneGabel.has(f)))] as const;
        }),
    );
  }
}

function zeile(
  token: string,
  art: string,
  setzer: readonly string[],
  schranken: number,
  zweige: readonly string[],
): Map<string, JsonWert> {
  return new Map<string, JsonWert>([
    ['choice', token],
    ['kind', art],
    ['setters', [...setzer]],
    ['gates', BigInt(schranken)],
    ['branches', sortiert(new Set(zweige))],
  ]);
}

// --- report -----------------------------------------------------------------------

/** A per-focus metric; `ganz` says whether Python computes it as an int. */
interface Mass {
  wert: (f: Fokus) => number;
  ganz: (f: Fokus) => boolean;
}

const MASSE = new Map<string, Mass>([
  ['buildings', { wert: f => summe(f.immer.gebaeude.values()), ganz: f => f.immer.gebaeude.size === 0 }],
  ['money', { wert: f => f.immer.money, ganz: () => false }],
  ['pp', { wert: f => f.immer.pp, ganz: () => false }],
  ['stability', { wert: f => f.immer.stability, ganz: () => false }],
  ['war_support', { wert: f => f.immer.war_support, ganz: () => false }],
  ['spirits', { wert: f => f.immer.dauerhaft.length - f.immer.entfernt.length, ganz: () => true }],
  ['timed', { wert: f => f.immer.befristet.length, ganz: () => true }],
  ['days', { wert: tage, ganz: () => false }],
]);

function mass(name: string): Mass {
  const m = MASSE.get(name);
  if (m === undefined) throw new Error(`unknown metric ${name}`);
  return m;
}

/** Python's `sum()` of a metric: an int when every term is one (or there is none), else a float. */
function massSumme(m: Mass, fokusse: readonly Fokus[]): Zahl {
  const s = summe(fokusse.map(m.wert));
  return fokusse.every(m.ganz) ? BigInt(s) : s;
}

const istFaktor = (key: string): boolean => FAKTOR_ENDUNGEN.some(e => key.endsWith(e));

interface StapelZeile {
  key: string;
  sum: number;
  from: [string, number][];
  path: string[];
}

function stapelZeilen(
  graph: Graph,
  zweig: Zweig,
  ideen: ReadonlyMap<string, Idee>,
  ktx: Kontext,
  grenze: number,
): StapelZeile[] {
  const getauscht = new Set(zweig.mitglieder.flatMap(id => beideBelohnungen(graph.fokus(id)).flatMap(b => b.entfernt)));
  const geber = new Map<string, Set<string>>();
  const teile = new Map<string, Map<string, [string, number, boolean][]>>();
  const teilHinzu = (key: string, id: string, eintrag: [string, number, boolean]): void => {
    const jeFokus = teile.get(key) ?? new Map<string, [string, number, boolean][]>();
    teile.set(key, jeFokus);
    const liste = jeFokus.get(id) ?? [];
    jeFokus.set(id, liste);
    liste.push(eintrag);
  };
  for (const id of zweig.mitglieder)
    for (const b of beideBelohnungen(graph.fokus(id))) {
      for (const idee of b.dauerhaft) {
        const info = ideen.get(idee);
        if (info === undefined) continue;
        const g = geber.get(idee) ?? new Set<string>();
        geber.set(idee, g);
        g.add(id);
        for (const [key, menge] of info.modifikatoren) teilHinzu(key, id, [idee, menge, true]);
      }
      for (const [variable, menge] of b.variablen)
        for (const key of ktx.variablen.get(variable) ?? []) teilHinzu(key, id, [variable, menge, false]);
    }

  const zaehle = (key: string, pfad: ReadonlySet<string>): [number, [string, number][]] => {
    const auslassen = new Set([...pfad].flatMap(f => beideBelohnungen(graph.fokus(f)).flatMap(b => b.entfernt)));
    const quellen: [string, number][] = [];
    for (const id of zweig.mitglieder) {
      if (!pfad.has(id)) continue;
      for (const [quelle, menge, istIdee] of teile.get(key)?.get(id) ?? []) {
        if (istIdee) {
          if (auslassen.has(quelle)) continue;
          auslassen.add(quelle);
        }
        quellen.push([quelle, menge]);
      }
    }
    return [summe(quellen.map(([, m]) => m)), quellen.toSorted((a, b) => Math.abs(b[1]) - Math.abs(a[1]))];
  };

  const zeilen: StapelZeile[] = [];
  for (const key of sortiert(teile.keys())) {
    const jeFokus = teile.get(key) ?? new Map<string, [string, number, boolean][]>();
    const mengen = [...jeFokus.values()].flatMap(e => e.map(([, m]) => m));
    if (!istFaktor(key) || (summe(mengen.filter(m => m > 0)) <= grenze && summe(mengen.filter(m => m < 0)) >= -grenze))
      continue;
    const punkte = new Map(
      [...jeFokus].map(([id, eintraege]) => [
        id,
        summe(
          eintraege
            .filter(
              ([quelle, , istIdee]) =>
                !istIdee ||
                (!getauscht.has(quelle) && !schneidet(graph.vorfahrenVon(id), geber.get(quelle) ?? new Set())),
            )
            .map(([, m]) => m),
        ),
      ]),
    );
    const ergebnisse: [number, [string, number][], string[]][] = [true, false].map(groesstes => {
      const auswahl = graph.waehlePfad(zweig, punkte, groesstes);
      return [...zaehle(key, auswahl.fokusse), auswahl.wahl];
    });
    const [gesamt, quellen, wahl] = bestes(ergebnisse, e => Math.abs(e[0]), true);
    if (Math.abs(gesamt) > grenze) zeilen.push({ key, sum: gesamt, from: quellen, path: wahl });
  }
  return zeilen;
}

interface ArmZeile {
  focus: string;
  focuses: number;
  summen: Map<string, Zahl>;
}

interface ZweigZeile {
  root: string;
  focuses: number;
  metrics: Map<string, { min: Zahl; max: Zahl }>;
  forks: ArmZeile[][];
  stacking: StapelZeile[];
}

function zweigZeilen(graph: Graph, ideen: ReadonlyMap<string, Idee>, ktx: Kontext, grenze: number): ZweigZeile[] {
  return graph.zweige.map(zweig => {
    const metriken = new Map<string, { min: Zahl; max: Zahl }>();
    for (const [name, m] of MASSE) {
      const punkte = new Map(zweig.mitglieder.map(id => [id, m.wert(graph.fokus(id))]));
      const [min, max] = [false, true].map(groesstes =>
        massSumme(
          m,
          [...graph.waehlePfad(zweig, punkte, groesstes).fokusse].map(id => graph.fokus(id)),
        ),
      );
      metriken.set(name, { min: min ?? 0, max: max ?? 0 });
    }
    const gabeln: ArmZeile[][] = [];
    for (const gabel of zweig.gabeln) {
      const arme = graph.alternativen(zweig, gabel);
      if (arme.size > 1)
        gabeln.push(
          [...arme].map(([focus, arm]) => ({
            focus,
            focuses: arm.size,
            summen: armSummen([...arm].map(id => graph.fokus(id))),
          })),
        );
    }
    return {
      root: zweig.wurzel,
      focuses: zweig.mitglieder.length,
      metrics: metriken,
      forks: gabeln,
      stacking: stapelZeilen(graph, zweig, ideen, ktx, grenze),
    };
  });
}

function armSummen(fokusse: readonly Fokus[]): Map<string, Zahl> {
  return new Map(['buildings', 'money', 'pp', 'spirits', 'days'].map(n => [n, massSumme(mass(n), fokusse)]));
}

interface AusreisserZeile {
  focus: string;
  value: number;
  days: number;
  per_day: number;
  types?: Map<string, number>;
}

interface GeistZeile {
  idea: string;
  modifiers: number;
  focus: string;
}

function gewaehrteIdeen(fokusse: readonly Fokus[]): Set<string> {
  return new Set(
    fokusse.flatMap(f => beideBelohnungen(f).flatMap(b => [...b.dauerhaft, ...b.befristet.map(([n]) => n)])),
  );
}

function ausreisser(
  fokusse: readonly Fokus[],
  ideen: ReadonlyMap<string, Idee>,
  oben: number,
): [Map<string, AusreisserZeile[]>, GeistZeile[]] {
  const masse: [string, (b: Belohnung) => number][] = [
    ['buildings_per_day', b => summe(b.gebaeude.values())],
    ['money_per_day', b => b.money],
    ['pp_per_day', b => b.pp],
  ];
  const ergebnis = new Map<string, AusreisserZeile[]>();
  for (const [name, messe] of masse) {
    const gereiht = fokusse
      .filter(f => messe(f.immer) > 0 && tage(f) > 0)
      .sort((a, b) => messe(b.immer) / tage(b) - messe(a.immer) / tage(a) || vergleiche(a.id, b.id));
    ergebnis.set(
      name,
      gereiht.slice(0, oben).map(f => {
        const zeile: AusreisserZeile = {
          focus: f.id,
          value: messe(f.immer),
          days: tage(f),
          per_day: messe(f.immer) / tage(f),
        };
        if (name === 'buildings_per_day') zeile.types = sortierteKarte(f.immer.gebaeude);
        return zeile;
      }),
    );
  }
  const geister = new Map<string, GeistZeile>();
  for (const f of fokusse)
    for (const b of beideBelohnungen(f))
      for (const idee of [...b.dauerhaft, ...b.befristet.map(([n]) => n)]) {
        const info = ideen.get(idee);
        if (info !== undefined && info.anzahl > GEIST_MODIFIKATOR_GRENZE && !geister.has(idee))
          geister.set(idee, { idea: idee, modifiers: info.anzahl, focus: f.id });
      }
  return [ergebnis, [...geister.values()].sort((a, b) => b.modifiers - a.modifiers || vergleiche(a.idea, b.idea))];
}

const sortierteKarte = (karte: ReadonlyMap<string, number>): Map<string, number> =>
  new Map([...karte].sort(([a], [b]) => vergleiche(a, b)));

interface Bericht {
  tag: string;
  dateien: string[];
  grenze: number;
  ktx: Kontext;
  nichtGefunden: string[];
  fokusse: Fokus[];
  wurzelnVon: ReadonlyMap<string, string[]>;
  pfade: Map<string, JsonWert>[];
  zweige: ZweigZeile[];
  ausreisser: Map<string, AusreisserZeile[]>;
  geister: GeistZeile[];
}

function baueBericht(
  tag: string,
  dateien: string[],
  fokusse: Fokus[],
  ereignisse: readonly (readonly EreignisOption[])[],
  ktx: Kontext,
  ideen: ReadonlyMap<string, Idee>,
  grenze: number,
  oben: number,
): Bericht {
  const graph = new Graph(fokusse, ereignisse);
  const [liste, geister] = ausreisser(fokusse, ideen, oben);
  return {
    tag,
    dateien,
    grenze,
    ktx,
    nichtGefunden: sortiert([...gewaehrteIdeen(fokusse)].filter(i => !ideen.has(i))),
    fokusse,
    wurzelnVon: graph.wurzelnVon,
    pfade: graph.pfadZeilen(),
    zweige: zweigZeilen(graph, ideen, ktx, grenze),
    ausreisser: liste,
    geister,
  };
}

// --- JSON ---------------------------------------------------------------------------

/** A float as `rounded()` leaves it for JSON; ints pass through. */
const rund = (x: Zahl): Zahl => (typeof x === 'bigint' ? x : pyRound(x, 4));

function belohnungJson(b: Belohnung): JsonWert {
  return new Map<string, JsonWert>([
    ['buildings', new Map([...sortierteKarte(b.gebaeude)].map(([k, v]) => [k, rund(v)]))],
    ['money', rund(b.money)],
    ['pp', rund(b.pp)],
    ['stability', rund(b.stability)],
    ['war_support', rund(b.war_support)],
    ['permanent', [...b.dauerhaft]],
    ['timed', b.befristet.map(([idea, days]) => ({ idea, days: days === null ? null : rund(days) }))],
    ['removed', [...b.entfernt]],
    ['swaps', b.tausch.map(([von, zu]) => ({ from: von, to: zu }))],
    ['variables', new Map([...b.variablen].map(([k, v]) => [k, rund(v)]))],
    ['unquantified', [...b.unbeziffert]],
    ['flags', sortiert(b.flaggen)],
  ]);
}

function berichtJson(r: Bericht): JsonWert {
  return new Map<string, JsonWert>([
    ['tag', r.tag],
    ['files', r.dateien],
    ['stack_limit', rund(r.grenze)],
    ['standard_effects', BigInt(r.ktx.standard.size)],
    ['tag_effects', BigInt(r.ktx.tagEffekte.size)],
    ['dynamic_variables', BigInt(r.ktx.variablen.size)],
    ['ideas_not_found', r.nichtGefunden],
    [
      'focuses',
      r.fokusse.map(
        f =>
          new Map<string, JsonWert>([
            ['id', f.id],
            ['file', f.datei],
            ['line', BigInt(f.zeile)],
            ['cost', rund(f.kosten)],
            ['days', rund(tage(f))],
            ['branches', r.wurzelnVon.get(f.id) ?? []],
            ['prerequisites', f.voraussetzungen],
            ['mutually_exclusive', f.exklusiv],
            ['requires', f.braucht.map(b => sortiert(b))],
            ['forbids', sortiert(f.verbietet)],
            ['reward', belohnungJson(f.immer)],
            ['conditional', belohnungJson(f.vielleicht)],
          ]),
      ),
    ],
    ['paths', r.pfade],
    [
      'branches',
      r.zweige.map(
        z =>
          new Map<string, JsonWert>([
            ['root', z.root],
            ['focuses', BigInt(z.focuses)],
            ['metrics', new Map([...z.metrics].map(([n, b]) => [n, { min: rund(b.min), max: rund(b.max) }]))],
            [
              'forks',
              z.forks.map(gabel =>
                gabel.map(
                  arm =>
                    new Map<string, JsonWert>([
                      ['focus', arm.focus],
                      ['focuses', BigInt(arm.focuses)],
                      ...[...arm.summen].map(([n, w]): [string, JsonWert] => [n, rund(w)]),
                    ]),
                ),
              ),
            ],
            [
              'stacking',
              z.stacking.map(s => ({
                key: s.key,
                sum: rund(s.sum),
                from: s.from.map(([q, m]) => [q, rund(m)]),
                path: s.path,
              })),
            ],
          ]),
      ),
    ],
    [
      'outliers',
      new Map<string, JsonWert>([
        ...[...r.ausreisser].map(([name, zeilen]): [string, JsonWert] => [
          name,
          zeilen.map(z => {
            const m = new Map<string, JsonWert>([
              ['focus', z.focus],
              ['value', rund(z.value)],
              ['days', rund(z.days)],
              ['per_day', rund(z.per_day)],
            ]);
            if (z.types !== undefined) m.set('types', new Map([...z.types].map(([k, v]) => [k, rund(v)])));
            return m;
          }),
        ]),
        ['spirits', r.geister.map(g => ({ idea: g.idea, modifiers: BigInt(g.modifiers), focus: g.focus }))],
      ]),
    ],
  ]);
}

// --- text ---------------------------------------------------------------------------

const fmt = (x: Zahl): string => formatG(Number(x));

function spanne(b: { min: Zahl; max: Zahl }): string {
  const tief = fmt(b.min);
  const hoch = fmt(b.max);
  return tief === hoch ? tief : `${tief}..${hoch}`;
}

function tabelle(zeilen: readonly (readonly string[])[]): string[] {
  const breiten = (zeilen[0] ?? []).map((_, i) => Math.max(...zeilen.map(z => (z[i] ?? '').length)));
  return zeilen.map(z =>
    z.map((c, i) => (i === 0 ? c.padEnd(breiten[i] ?? 0) : c.padStart(breiten[i] ?? 0))).join('  '),
  );
}

function belohnungText(b: Belohnung): string {
  const getauscht = new Map(b.tausch.map(([von, zu]) => [von, zu]));
  const ersetzt = new Map(b.tausch.map(([von, zu]) => [zu, von]));
  const teile: string[] = [];
  if (b.gebaeude.size > 0)
    teile.push(`buildings ${[...sortierteKarte(b.gebaeude)].map(([k, v]) => `${k} ${fmt(v)}`).join(', ')}`);
  const mengen: [string, Menge][] = [
    ['money', 'money'],
    ['pp', 'pp'],
    ['stability', 'stability'],
    ['war support', 'war_support'],
  ];
  for (const [label, name] of mengen) if (b[name] !== 0) teile.push(`${label} ${formatG(b[name], true)}`);
  if (b.dauerhaft.length > 0)
    teile.push(
      `spirits ${b.dauerhaft.map(i => (ersetzt.has(i) ? `${i} (replaces ${ersetzt.get(i) ?? ''})` : i)).join(', ')}`,
    );
  if (b.befristet.length > 0)
    teile.push(`timed ${b.befristet.map(([idee, d]) => `${idee} ${fmt(d || 0)}d`).join(', ')}`);
  const verloren = b.entfernt.filter(i => !getauscht.has(i));
  if (verloren.length > 0) teile.push(`removes ${verloren.join(', ')}`);
  if (b.variablen.size > 0)
    teile.push(`variables ${[...b.variablen].map(([k, v]) => `${k} ${formatG(v, true)}`).join(', ')}`);
  if (b.unbeziffert.length > 0) teile.push(`unquantified: ${b.unbeziffert.join('; ')}`);
  return teile.join('; ');
}

function alsText(r: Bericht, gabeln: boolean, fokusse: boolean, pfade: boolean): string {
  const zeilen = [
    `${r.tag} focus reward audit (${r.dateien.join(', ')})`,
    `  ${String(r.fokusse.length)} focuses, ${String(r.ktx.standard.size)} standard building effects, ${String(r.ktx.tagEffekte.size)} tag effects, ${String(r.ktx.variablen.size)} dynamic modifier variables`,
    '  Totals count unconditional rewards. A range spans the valid paths through exclusive forks.',
  ];
  const offen = r.fokusse.filter(f => f.immer.unbeziffert.length > 0 || f.vielleicht.unbeziffert.length > 0).length;
  if (offen > 0)
    zeilen.push(`  unquantified rewards in ${String(offen)} focuses (formulas, state loops); --focuses shows them`);
  if (r.nichtGefunden.length > 0)
    zeilen.push(
      `  ${String(r.nichtGefunden.length)} granted ideas not found in common/ideas: ${r.nichtGefunden.slice(0, 8).join(', ')}`,
    );
  const namen = [...MASSE.keys()];
  const reihen = [
    ['branch', 'focuses', ...namen],
    ...r.zweige.map(z => [
      z.root,
      String(z.focuses),
      ...namen.map(n => spanne(z.metrics.get(n) ?? { min: 0n, max: 0n })),
    ]),
  ];
  zeilen.push('', '== branches ==', ...tabelle(reihen));
  if (gabeln) {
    zeilen.push('', '== forks (what each alternative leads to) ==');
    for (const z of r.zweige)
      for (const gabel of z.forks) {
        const arme = gabel
          .map(a => {
            const s = (n: string): string => fmt(a.summen.get(n) ?? 0);
            return `${a.focus} [${String(a.focuses)} focuses, buildings ${s('buildings')}, money ${s('money')}, pp ${s('pp')}, spirits ${s('spirits')}]`;
          })
          .join(' | ');
        zeilen.push(`  ${z.root}: ${arme}`);
      }
  }
  if (pfade) {
    zeilen.push('', '== paths (choices that exclude each other) ==');
    for (const p of r.pfade) {
      const feld = (k: string): JsonWert | undefined => p.get(k);
      const setzer = feld('setters');
      const liste = Array.isArray(setzer) ? setzer.map(String) : [];
      const wahl = feld('choice');
      const schranken = feld('gates');
      const zweige = feld('branches');
      zeilen.push(
        `  ${typeof wahl === 'string' ? wahl : ''}: ${liste.length > 0 ? `set by ${liste.join(', ')}; ` : ''}gates ${typeof schranken === 'bigint' ? schranken.toString() : ''} focuses; branches ${Array.isArray(zweige) ? zweige.map(String).join(', ') : ''}`,
      );
    }
    if (r.pfade.length === 0) zeilen.push('  none');
  }
  zeilen.push('', `== stacking over ${fmt(r.grenze)} ==`);
  const markiert = r.zweige.flatMap(z => z.stacking.map(s => [z.root, s] as const));
  for (const [wurzel, s] of markiert) {
    const quellen = s.from
      .slice(0, 6)
      .map(([n, m]) => `${n} ${formatG(m, true)}`)
      .join(', ');
    const wahl = s.path.length > 0 ? `  [${s.path.join(', ')}]` : '';
    zeilen.push(`  ${wurzel}: ${s.key} ${formatG(s.sum, true)}  <- ${quellen}${wahl}`);
  }
  if (markiert.length === 0) zeilen.push('  none');
  zeilen.push('', '== outliers ==');
  for (const [name, liste] of r.ausreisser) {
    zeilen.push(`  ${name.replaceAll('_', ' ')}:`);
    for (const z of liste) {
      const arten = [...(z.types ?? new Map<string, number>())].map(([k, v]) => `${k} ${fmt(v)}`).join(', ');
      zeilen.push(
        `    ${z.focus}  ${fmt(z.value)} over ${fmt(z.days)}d = ${formatF(z.per_day, 4)}/day${arten ? `  (${arten})` : ''}`,
      );
    }
    if (liste.length === 0) zeilen.push('    none');
  }
  zeilen.push('  spirits:');
  for (const g of r.geister) zeilen.push(`    ${g.idea}  ${String(g.modifiers)} modifiers  (${g.focus})`);
  if (r.geister.length === 0) zeilen.push('    none');
  if (fokusse) {
    zeilen.push('', '== focuses ==');
    for (const f of r.fokusse) {
      const text = belohnungText(f.immer);
      const vielleicht = belohnungText(f.vielleicht);
      if (text || vielleicht)
        zeilen.push(`  ${f.id}  ${fmt(tage(f))}d  ${text}${vielleicht ? `  [conditional: ${vielleicht}]` : ''}`);
    }
  }
  return zeilen.join('\n');
}

// --- main ---------------------------------------------------------------------------

const NUTZUNG =
  'usage: focus-reward-audit.ts [-h] --tag TAG [--file PATH] [--root ROOT] [--stack-limit STACK_LIMIT] [--top TOP] [--forks] [--focuses] [--paths] [--json]';

const HILFE = `${NUTZUNG}

Audit what a country's focus rewards hand out, per focus, per branch, and stacked

options:
  -h, --help            show this help message and exit
  --tag TAG             country tag, such as BRA
  --file PATH           focus file to read, repeatable (default: every common/national_focus file)
  --root ROOT           mod root (default: repo root)
  --stack-limit STACK_LIMIT
                        flag a factor-style modifier whose summed permanent bonus passes this
  --top TOP             rows per outlier list (default: 10)
  --forks               also list what each fork alternative leads to
  --focuses             also list every focus's rewards
  --paths               also list the path flags, event options and leaders that split a branch
  --json                emit JSON, not text`;

function nutzungsfehler(meldung: string): never {
  process.stderr.write(`${NUTZUNG}\n${basename(import.meta.filename)}: error: ${meldung}\n`);
  process.exit(2);
}

function fehler(meldung: string): never {
  process.stderr.write(`${meldung}\n`);
  process.exit(1);
}

function main(argv: string[]): void {
  let w;
  try {
    w = parseArgs({
      args: argv,
      options: {
        help: { type: 'boolean', short: 'h' },
        tag: { type: 'string' },
        file: { type: 'string', multiple: true, default: [] },
        root: { type: 'string', default: WURZEL },
        'stack-limit': { type: 'string', default: '0.20' },
        top: { type: 'string', default: '10' },
        forks: { type: 'boolean', default: false },
        focuses: { type: 'boolean', default: false },
        paths: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    }).values;
  } catch (e) {
    nutzungsfehler(e instanceof Error ? e.message : String(e));
  }
  if (w.help === true) {
    process.stdout.write(`${HILFE}\n`);
    return;
  }
  if (w.tag === undefined) nutzungsfehler('the following arguments are required: --tag');
  const grenze = pyFloat(w['stack-limit']);
  if (grenze === null) nutzungsfehler(`argument --stack-limit: invalid float value: '${w['stack-limit']}'`);
  let oben: number;
  try {
    oben = pyInt(w.top);
  } catch {
    nutzungsfehler(`argument --top: invalid int value: '${w.top}'`);
  }
  const tag = w.tag.toUpperCase();
  const wurzel = w.root;

  let ktx: Kontext;
  let dateien: string[];
  let fokusse: Fokus[];
  let ideen: Map<string, Idee>;
  let ereignisse: EreignisOption[][];
  try {
    ktx = ladeKontext(wurzel, tag);
    [dateien, fokusse] = liesFokusse(wurzel, tag, w.file, ktx);
    if (fokusse.length === 0) fehler(`error: no ${tag}_ focuses found under ${pfadText(wurzel)}`);
    ideen = ladeIdeen(wurzel, gewaehrteIdeen(fokusse));
    ereignisse = liesEreignisWahlen(wurzel, fokusse);
  } catch (e) {
    if (e instanceof Kodierfehler) fehler(`error: input is not valid UTF-8: ${e.message}`);
    if (e instanceof Error && 'code' in e && 'path' in e) {
      const pfad = pfadText(String(e.path));
      if (e.code === 'ENOENT') fehler(`error: file not found: ${pfad}`);
      fehler(`error: cannot read ${pfad}: ${e.message}`);
    }
    throw e;
  }
  let bericht: Bericht;
  try {
    bericht = baueBericht(tag, dateien, fokusse, ereignisse, ktx, ideen, grenze, oben);
  } catch (e) {
    if (e instanceof ZuVieleWahlen) fehler(`error: ${e.message}`);
    throw e;
  }
  process.stdout.write(`${w.json ? jsonDumps(berichtJson(bericht)) : alsText(bericht, w.forks, w.focuses, w.paths)}\n`);
}

main(process.argv.slice(2));
