import { scopeFrameKind } from '../common-mistakes/bloecke.ts';
import { parseScriptNodes, type Knoten, type Token } from '../common-mistakes/quelle.ts';
import { pyFloat, re, splitlines } from '../py.ts';
import { at, da } from '../da.ts';
import { ohneKommentarZeichen } from './text.ts';

const TOKEN = re(String.raw`"(?:\\.|[^"\\])*"|[{}]|[<>!]=?|=|[^\s{}=<>!]+`);
const DATUM = re(String.raw`(?:\d{4}\.\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\Z`);
const TAG = re(String.raw`[A-Z]{3}\Z`);
const ZAHL = re(String.raw`-?\d+(?:\.\d+)?\Z`);
const ZIFFERN = /^\p{Nd}+$/u;
const EREIGNIS_LISTE = re(String.raw`\b(?:random_events|events)\s*=\s*\{([^{}]*)\}`);
const EREIGNIS = re(String.raw`\b[A-Za-z_]\w*\.\d+\b`);
const HISTORIE = re(String.raw`([A-Z]{3})(?:\s|\.)`);
const HUELLEN = new Set(['AND', 'hidden_trigger', 'custom_trigger_tooltip', 'custom_override_tooltip']);
const VERBRAUCHER_ODER_ERZEUGER = new Set([
  'create_equipment_variant',
  'set_technology',
  'add_equipment_production',
  'create_ship',
  'add_equipment_to_stockpile',
]);
const UEBERSPRUNGEN = new Set([
  'trigger',
  'available',
  'allowed',
  'visible',
  'limit',
  'country',
  'ai_will_do',
  'ai_chance',
  'effect_tooltip',
  'custom_effect_tooltip',
]);

/** A country tag, or null for a country the analysis cannot name. */
export type Land = string | null;
/** DLC name -> whether the branch needs it owned. */
export type Dlcs = ReadonlyMap<string, boolean>;
/** Date as (year, month, day), compared element by element. */
type Datum = readonly number[];

/** `str.strip('"')`. */
export const ohneAnfuehrung = (s: string): string => s.replace(/^"+|"+$/g, '');

/** The first direct child named `key`. */
export const erstesKind = (knoten: Knoten, key: string): Knoten | undefined => knoten.children.find(k => k.key === key);

/** script_nodes: the statement tree of a script text, comments blanked. */
export function scriptNodes(text: string): Knoten[] {
  const tokens: Token[] = [];
  splitlines(ohneKommentarZeichen(text)).forEach((code, i) => {
    for (const t of TOKEN.alle(code)) tokens.push([t, i + 1]);
  });
  return parseScriptNodes(tokens, 0)[0];
}

/** value: the unquoted scalar of the first child `key`. */
export function wertVon(knoten: Knoten, key: string): string | null {
  const kind = erstesKind(knoten, key);
  return kind?.value ? ohneAnfuehrung(kind.value) : null;
}

/** event_pool_targets: event ids named in bare `events = { ... }` lists, which the node parser omits. */
export function ereignisListen(text: string): Set<string> {
  const ziele = new Set<string>();
  if (!text.includes('events')) return ziele;
  for (const block of EREIGNIS_LISTE.finditer(ohneKommentarZeichen(text)))
    for (const e of EREIGNIS.alle(block.g(1))) ziele.add(e);
  return ziele;
}

const schnitt = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>): Set<T> => new Set([...a].filter(x => b.has(x)));

/** countries: a bounded set of country tags the triggers pin down, or null for an unknown set. */
export function laender(knoten: readonly Knoten[]): Set<string> | null {
  let ergebnis: Set<string> | null = null;
  for (const k of knoten) {
    let gefunden: Set<string> | null = null;
    if ((k.key === 'tag' || k.key === 'original_tag') && k.value && k.op === '=') {
      const tag = ohneAnfuehrung(k.value);
      if (TAG.match(tag)) gefunden = new Set([tag]);
    } else if (HUELLEN.has(k.key)) gefunden = laender(k.children);
    else if (k.key === 'OR' && k.children.length > 0) {
      const arme = k.children.map(kind => laender([kind]));
      if (arme.every(arm => arm !== null)) gefunden = new Set(arme.flatMap(arm => [...arm]));
    }
    if (gefunden !== null) ergebnis = ergebnis === null ? gefunden : schnitt(ergebnis, gefunden);
  }
  return ergebnis;
}

/** Whether a `<key> = { ... }` block leaves the country scope for an unknown country. */
export const fremderBereich = (key: string): boolean =>
  scopeFrameKind(key) === 'foreign' ||
  ['random_', 'every_', 'FROM', 'PREV'].some(p => key.startsWith(p)) ||
  key === 'owner' ||
  key === 'controller' ||
  key === 'overlord' ||
  ZIFFERN.test(key);

/** focus_countries: the countries a focus tree's `country` weights can pick, or null. */
export function fokusLaender(knoten: Knoten): Set<string> | null {
  const land = erstesKind(knoten, 'country');
  if (!land || wertVon(land, 'factor') !== '0') return null;
  const ergebnis = new Set<string>();
  for (const modifier of land.children) {
    if (modifier.key !== 'modifier') continue;
    const add = wertVon(modifier, 'add');
    if (add === null || !ZAHL.match(add)) return null;
    if (da(pyFloat(add)) <= 0) continue;
    const tags = laender(modifier.children);
    if (tags === null) return null;
    for (const t of tags) ergebnis.add(t);
  }
  return ergebnis.size > 0 ? ergebnis : null;
}

/** dlc_truth: true, false, or null where a predicate other than DLC ownership or a constant decides. */
export function dlcWahrheit(knoten: readonly Knoten[], dlcs: Dlcs): boolean | null {
  const ergebnisse = knoten.map((k): boolean | null => {
    if (k.op !== '=') return null;
    if (k.key === 'has_dlc' && k.value) return dlcs.get(ohneAnfuehrung(k.value)) ?? null;
    if (k.key === 'always') return k.value === 'yes' ? true : k.value === 'no' ? false : null;
    if (HUELLEN.has(k.key)) return dlcWahrheit(k.children, dlcs);
    if (k.key === 'OR' || k.key === 'NOT') {
      const arme = k.children.map(kind => dlcWahrheit([kind], dlcs));
      const wert = arme.includes(true) ? true : arme.includes(null) ? null : false;
      return k.key === 'NOT' && wert !== null ? !wert : wert;
    }
    return null;
  });
  return ergebnisse.includes(false) ? false : ergebnisse.includes(null) ? null : true;
}

/** An ordinary node, or every arm an if/else chain can take. */
export type Zweig = Knoten | Knoten[][];

const istVerzweigung = (k: Knoten): boolean => k.key === 'else_if' || k.key === 'else';

/** branches: the nodes in order, each if/else chain replaced by its reachable arms under `dlcs`. */
export function* zweige(knoten: readonly Knoten[], dlcs: Dlcs): Generator<Zweig> {
  let index = 0;
  while (index < knoten.length) {
    let k = at(knoten, index);
    index++;
    if (k.key !== 'if') {
      yield k;
      continue;
    }
    const ausgaenge: Knoten[][] = [];
    let erreichbar = true;
    let verschachtelt: Knoten[] = [];
    for (;;) {
      const arm: Knoten[] = [];
      const eigene: Knoten[] = [];
      let innen = false;
      for (const kind of k.children) {
        if (istVerzweigung(kind)) {
          (innen ? arm : eigene).push(kind);
          continue;
        }
        if (kind.key !== 'limit') arm.push(kind);
        innen = kind.key === 'if';
      }
      const limit = erstesKind(k, 'limit');
      const wahr = limit ? dlcWahrheit(limit.children, dlcs) : null;
      if (erreichbar && wahr !== false) ausgaenge.push(arm);
      erreichbar = erreichbar && wahr !== true;
      verschachtelt = [...eigene, ...verschachtelt];
      const naechster = verschachtelt.shift();
      if (naechster !== undefined) k = naechster;
      else if (index < knoten.length && istVerzweigung(at(knoten, index))) {
        k = at(knoten, index);
        index++;
      } else {
        if (erreichbar) ausgaenge.push([]);
        break;
      }
      if (k.key === 'else') {
        if (erreichbar) ausgaenge.push(k.children);
        break;
      }
    }
    yield ausgaenge;
  }
}

const datumVon = (key: string): number[] => key.split('.').map(Number);

function vergleicheDatum(a: Datum, b: Datum): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (at(a, i) !== at(b, i)) return at(a, i) - at(b, i);
  return a.length - b.length;
}

/** A scripted effect: its file and body. */
export type Effekt = readonly [pfad: string, koerper: Knoten[]];

/** starting_techs: the technologies a country history surely holds at `start`. */
export function startTechnologien(
  knoten: readonly Knoten[],
  dlcs: Dlcs,
  start: Datum,
  bekannt: ReadonlySet<string> = new Set(),
  effekte: ReadonlyMap<string, Effekt> = new Map(),
  aktiv: ReadonlySet<string> = new Set(),
): Set<string> {
  let wissen = new Set(bekannt);
  const datiert = knoten.filter(k => DATUM.match(k.key));
  const geordnet = [
    ...knoten.filter(k => !DATUM.match(k.key)),
    ...datiert.sort((a, b) => vergleicheDatum(datumVon(a.key), datumVon(b.key))),
  ];
  for (const k of zweige(geordnet, dlcs)) {
    if (Array.isArray(k)) {
      const ausgaenge = k.map(arm => startTechnologien(arm, dlcs, start, wissen, effekte, aktiv));
      wissen = ausgaenge.reduce((a, b) => schnitt(a, b));
    } else if (effekte.has(k.key)) {
      if (!aktiv.has(k.key))
        wissen = startTechnologien(da(effekte.get(k.key))[1], dlcs, start, wissen, effekte, new Set([...aktiv, k.key]));
    } else if (k.key === 'set_technology') {
      for (const tech of k.children) {
        if (tech.value === '1') wissen.add(tech.key);
        else if (tech.value === '0') wissen.delete(tech.key);
      }
    } else if (k.key === 'hidden_effect') wissen = startTechnologien(k.children, dlcs, start, wissen, effekte, aktiv);
    else if (DATUM.match(k.key) && start.length > 0) {
      if (vergleicheDatum(datumVon(k.key).slice(0, 3), start) <= 0)
        wissen = startTechnologien(k.children, dlcs, start, wissen, effekte, aktiv);
    }
  }
  return wissen;
}

/** Where an event's recipients come from: a fixed set, or the recipients of the calling event. */
type Herkunft = ReadonlySet<Land> | string;

const UNBEKANNT: ReadonlySet<Land> = new Set([null]);

function bereichsLand(key: string, aktuell: Herkunft, wurzel: Herkunft): Herkunft {
  if (key === 'ROOT') return wurzel;
  if (TAG.match(key)) return new Set([key]);
  if (fremderBereich(key)) return UNBEKANNT;
  return aktuell;
}

const dlcSchluessel = (dlcs: Dlcs): string =>
  JSON.stringify([...dlcs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** VariantContext: what the mod says about countries, events and technologies around each variant. */
export class VariantenKontext {
  readonly dokumente = new Map<string, Knoten[]>();
  readonly historien = new Map<string, Knoten[]>();
  effekte = new Map<string, Effekt>();
  readonly kategorien = new Map<string, Set<string> | null>();
  ereignisLaender = new Map<string, Set<Land>>();
  readonly unbekannteEreignisse = new Set<string>();
  readonly techDlcs = new Map<string, Map<string, boolean>>();
  start: Datum = [];
  readonly #historienCache = new Map<string, Set<string>>();

  /** history: technologies `land` surely starts with under `dlcs`. */
  historie(land: Land, dlcs: Dlcs): Set<string> {
    const schluessel = JSON.stringify([land, dlcSchluessel(dlcs)]);
    let wissen = this.#historienCache.get(schluessel);
    if (wissen === undefined) {
      wissen = startTechnologien(
        (land !== null ? this.historien.get(land) : undefined) ?? [],
        dlcs,
        this.start,
        new Set(),
        this.effekte,
      );
      this.#historienCache.set(schluessel, wissen);
    }
    return wissen;
  }

  /** index: resolve effects, folders, bookmarks and event recipients through every known caller. */
  indiziere(): void {
    const definitionen = new Map<string, Knoten>();
    const ordner = new Map<string, Knoten[]>();
    const daten: Datum[] = [];
    for (const [pfad, knoten] of this.dokumente) {
      if (pfad.startsWith('history/countries/')) {
        const m = HISTORIE.match(at(pfad.split('/'), pfad.split('/').length - 1));
        if (m) this.historien.set(m.g(1), knoten);
      }
      for (const k of knoten) {
        if (pfad.startsWith('events/') && (k.key === 'country_event' || k.key === 'news_event')) {
          const ereignis = wertVon(k, 'id');
          if (ereignis) definitionen.set(ereignis, k);
        } else if (pfad.startsWith('common/scripted_effects/') && k.value === null)
          this.effekte.set(k.key, [pfad, k.children]);
        else if (pfad.startsWith('common/decisions/categories/')) {
          const erlaubt = erstesKind(k, 'allowed');
          this.kategorien.set(k.key, erlaubt ? laender(erlaubt.children) : null);
        } else if (k.key === 'technology_folders') {
          for (const o of k.children) {
            const verfuegbar = erstesKind(o, 'available');
            ordner.set(o.key, verfuegbar ? verfuegbar.children : []);
          }
        } else if (k.key === 'bookmarks') {
          for (const lesezeichen of k.children) {
            const datum = wertVon(lesezeichen, 'date');
            if (datum && DATUM.match(datum)) daten.push(datumVon(datum).slice(0, 3));
          }
        }
      }
    }
    this.#effekteBeschneiden();
    this.start = daten.length > 0 ? daten.reduce((a, b) => (vergleicheDatum(b, a) < 0 ? b : a)) : [];
    for (const knoten of this.dokumente.values())
      for (const k of knoten) if (k.key === 'technologies') for (const tech of k.children) this.#techDlc(tech, ordner);
    this.ereignisLaender = this.#empfaenger(definitionen);
  }

  #effekteBeschneiden(): void {
    const aufrufer = new Map<string, Set<string>>([...this.effekte.keys()].map(n => [n, new Set<string>()]));
    const relevant = new Set<string>();
    for (const [name, [, koerper]] of this.effekte) {
      const offen = [...koerper];
      for (let k = offen.pop(); k !== undefined; k = offen.pop()) {
        aufrufer.get(k.key)?.add(name);
        if (VERBRAUCHER_ODER_ERZEUGER.has(k.key)) relevant.add(name);
        offen.push(...k.children);
      }
    }
    const offen = [...relevant];
    for (let name = offen.pop(); name !== undefined; name = offen.pop())
      for (const a of da(aufrufer.get(name)))
        if (!relevant.has(a)) {
          relevant.add(a);
          offen.push(a);
        }
    this.effekte = new Map([...this.effekte].filter(([name]) => relevant.has(name)));
  }

  #techDlc(tech: Knoten, ordner: ReadonlyMap<string, Knoten[]>): void {
    const o = erstesKind(tech, 'folder');
    const tore = o ? (ordner.get(wertVon(o, 'name') ?? '') ?? []) : [];
    const dlcs = new Map<string, boolean>();
    for (const tor of tore) {
      if (tor.key === 'has_dlc' && tor.value && tor.op === '=') dlcs.set(ohneAnfuehrung(tor.value), true);
      else if (tor.key === 'NOT' && tor.children.length === 1) {
        const kind = at(tor.children, 0);
        if (kind.key === 'has_dlc' && kind.value && kind.op === '=') dlcs.set(ohneAnfuehrung(kind.value), false);
      }
    }
    this.techDlcs.set(tech.key, dlcs);
  }

  #empfaenger(definitionen: ReadonlyMap<string, Knoten>): Map<string, Set<Land>> {
    const aufrufer = new Map<string, Herkunft[]>([...definitionen.keys()].map(e => [e, []]));
    for (const e of this.unbekannteEreignisse) aufrufer.get(e)?.push(UNBEKANNT);
    const definitionVon = new Map<Knoten, string>([...definitionen].map(([e, k]) => [k, e]));
    const besuche = (knoten: readonly Knoten[], aktuell: Herkunft, wurzel: Herkunft): void => {
      for (const k of knoten) {
        if (UEBERSPRUNGEN.has(k.key)) continue;
        if (k.key === 'random_list') {
          for (const ausgang of k.children) besuche(ausgang.children, aktuell, wurzel);
          continue;
        }
        let gewaehlt = bereichsLand(k.key, aktuell, wurzel);
        const definition = definitionVon.get(k);
        if (definition !== undefined) {
          const ausloeser = erstesKind(k, 'trigger');
          const tags = ausloeser ? laender(ausloeser.children) : null;
          gewaehlt = tags !== null ? tags : definition;
          besuche(k.children, gewaehlt, gewaehlt);
          continue;
        }
        if (k.key === 'focus_tree') gewaehlt = fokusLaender(k) ?? UNBEKANNT;
        else if (this.kategorien.has(k.key)) {
          const tags = this.kategorien.get(k.key);
          gewaehlt = tags && tags.size > 0 ? tags : UNBEKANNT;
        }
        const erlaubt = erstesKind(k, 'allowed');
        const tags = erlaubt ? laender(erlaubt.children) : null;
        if (tags !== null) gewaehlt = tags;
        if (k.key === 'country_event' || k.key === 'news_event') {
          const ziel = k.value ? ohneAnfuehrung(k.value) : wertVon(k, 'id');
          if (ziel !== null) aufrufer.get(ziel)?.push(gewaehlt);
          continue;
        }
        if (k.value && k.key !== 'id') aufrufer.get(ohneAnfuehrung(k.value))?.push(UNBEKANNT);
        if (k.value === null) aufrufer.get(k.key)?.push(UNBEKANNT);
        besuche(k.children, gewaehlt, k.key === 'focus_tree' ? gewaehlt : wurzel);
      }
    };
    for (const knoten of this.dokumente.values()) besuche(knoten, UNBEKANNT, UNBEKANNT);
    const aufgeloest = new Map<string, Set<Land>>([...aufrufer.keys()].map(e => [e, new Set<Land>()]));
    for (const [e, k] of definitionen) {
      const ausloeser = erstesKind(k, 'trigger');
      const tags = ausloeser ? laender(ausloeser.children) : null;
      if (tags !== null) aufrufer.set(e, [tags]);
      else if (wertVon(k, 'is_triggered_only') !== 'yes' || da(aufrufer.get(e)).length === 0)
        da(aufrufer.get(e)).push(UNBEKANNT);
    }
    for (const auffuellen of [false, true]) {
      if (auffuellen) for (const tags of aufgeloest.values()) if (tags.size === 0) tags.add(null);
      let geaendert = true;
      while (geaendert) {
        geaendert = false;
        for (const [e, quellen] of aufrufer) {
          const ziel = da(aufgeloest.get(e));
          for (const quelle of quellen) {
            const tags = typeof quelle === 'string' ? (aufgeloest.get(quelle) ?? UNBEKANNT) : quelle;
            for (const t of tags)
              if (!ziel.has(t)) {
                ziel.add(t);
                geaendert = true;
              }
          }
        }
      }
    }
    return aufgeloest;
  }
}
