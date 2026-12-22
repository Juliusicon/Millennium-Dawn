import { readFileSync } from 'node:fs';
import type { Befund, Pruefer } from '../befund.ts';
import type { Knoten } from '../common-mistakes/quelle.ts';
import { pyFloat, re, sortiert, vergleiche } from '../py.ts';
import { relativ, sammle } from '../quellen.ts';
import { da } from '../da.ts';
import {
  erstesKind,
  ereignisListen,
  fremderBereich,
  fokusLaender,
  laender,
  ohneAnfuehrung,
  scriptNodes,
  VariantenKontext,
  wertVon,
  zweige,
  type Dlcs,
  type Land,
} from './kontext.ts';
import { bloecke, ohneKommentarZeichen, tiefeNull } from './text.ts';

const LITERAL = re(String.raw`[A-Za-z_][\w.-]*\Z`);
const ZUWEISUNG = re(String.raw`\b([A-Za-z_]\w*)\s*=`);
const EREIGNIS_ID = re(String.raw`\b[A-Za-z_]\w*\.\d+\b`);
const GEWICHT = re(String.raw`-?\d+(?:\.\d+)?\Z`);
const DATUM = re(String.raw`\d{4}\.\d{1,2}\.\d{1,2}\Z`);
const TAG = re(String.raw`[A-Z]{3}\Z`);
const HISTORIE = re(String.raw`history/countries/([A-Z]{3})(?:\s|\.)`);
const LEER = /\s+/u;
const VERBRAUCHER = new Map([
  ['add_equipment_production', 'version_name'],
  ['create_ship', 'equipment_variant'],
  ['add_equipment_to_stockpile', 'variant_name'],
]);
const METADATEN = new Set([
  'limit',
  'trigger',
  'available',
  'allowed',
  'visible',
  'ai_will_do',
  'ai_chance',
  'modifier',
  'effect_tooltip',
  'custom_effect_tooltip',
  'custom_trigger_tooltip',
]);
const EFFEKTE = new Set([
  'completion_reward',
  'complete_effect',
  'remove_effect',
  'timeout_effect',
  'cancel_effect',
  'immediate',
  'option',
  'effect',
  'project_output',
]);
const UND = new Set(['AND', 'hidden_trigger', 'custom_trigger_tooltip', 'custom_override_tooltip']);
const KATEGORIE = 'equipment-variant-unavailable';
const KONTEXT_ORDNER = [
  'common/decisions/categories/',
  'common/technologies/',
  'common/technology_tags/',
  'common/bookmarks/',
];
const SKRIPT = ['common/**/*.txt', 'events/**/*.txt', 'history/**/*.txt'];

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** FileOpener.open_text_file: strict UTF-8, BOM dropped, line endings kept. */
const liesStreng = (pfad: string): string => UTF8.decode(readFileSync(pfad));

const vereinige = <T>(ziel: Set<T>, quelle: Iterable<T>): Set<T> => {
  for (const x of quelle) ziel.add(x);
  return ziel;
};
const schnitt = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>): Set<T> => new Set([...a].filter(x => b.has(x)));
const schnittAller = <T>(mengen: readonly ReadonlySet<T>[]): Set<T> => {
  const [erste, ...rest] = mengen;
  if (erste === undefined) throw new TypeError('descriptor intersection of an empty list');
  return rest.reduce<Set<T>>((a, b) => schnitt(a, b), new Set(erste));
};

/** equipment_unlocks: equipment or module token -> the technologies whose `kind` list enables it. */
export function freischaltungen(text: string, art = 'enable_equipments'): Map<string, Set<string>> {
  const t = ohneKommentarZeichen(text);
  const ergebnis = new Map<string, Set<string>>();
  for (const behaelter of bloecke(t, 0, t.length)) {
    if (behaelter.name !== 'technologies') continue;
    for (const tech of bloecke(t, behaelter.lo, behaelter.hi))
      for (const eintrag of bloecke(t, tech.lo, tech.hi)) {
        if (eintrag.name !== art) continue;
        for (const ausruestung of tiefeNull(t, eintrag.lo, eintrag.hi).split(LEER)) {
          if (ausruestung === '' || !LITERAL.match(ausruestung)) continue;
          const techs = ergebnis.get(ausruestung) ?? new Set<string>();
          techs.add(tech.name);
          ergebnis.set(ausruestung, techs);
        }
      }
  }
  return ergebnis;
}

/** _guaranteed: technologies a conjunctive trigger requires; an OR needs them in every arm. */
function gesichert(knoten: readonly Knoten[], dlcs: Dlcs = new Map()): Set<string> {
  const bekannt = new Set<string>();
  for (const k of zweige(knoten, dlcs)) {
    if (Array.isArray(k)) vereinige(bekannt, schnittAller(k.map(arm => gesichert(arm, dlcs))));
    else if (k.key === 'has_tech' && k.value && k.op === '=') bekannt.add(ohneAnfuehrung(k.value));
    else if (UND.has(k.key)) vereinige(bekannt, gesichert(k.children, dlcs));
    else if (k.key === 'OR' && k.children.length > 0)
      vereinige(bekannt, schnittAller(k.children.map(kind => gesichert([kind], dlcs))));
  }
  return bekannt;
}

function wennFalsch(knoten: readonly Knoten[]): Set<string> {
  const [nicht] = knoten;
  if (knoten.length === 1 && nicht?.key === 'NOT')
    return nicht.children.length === 1 ? gesichert(nicht.children) : new Set();
  return new Set();
}

/** The DLC requirements every technology shares, same name and same value. */
function gemeinsameDlcs(anforderungen: readonly Dlcs[]): Map<string, boolean> {
  const [erste, ...rest] = anforderungen;
  return new Map([...(erste ?? [])].filter(([dlc, wert]) => rest.every(a => a.get(dlc) === wert)));
}

type Aufgeschoben = readonly [techs: ReadonlySet<string>, pfad: string, zeile: number];

class Fluss {
  readonly techs: Set<string>;
  readonly offen: Map<string, Aufgeschoben>;
  tore: readonly Knoten[];
  readonly entfernt: Set<string>;
  constructor(
    techs = new Set<string>(),
    offen = new Map<string, Aufgeschoben>(),
    tore: readonly Knoten[] = [],
    entfernt = new Set<string>(),
  ) {
    this.techs = techs;
    this.offen = offen;
    this.tore = tore;
    this.entfernt = entfernt;
  }
  kopie(): Fluss {
    return new Fluss(new Set(this.techs), new Map(this.offen), this.tore, new Set(this.entfernt));
  }
}

const trifft = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some(x => b.has(x));

function verbinde(zustaende: readonly Fluss[]): Fluss {
  const offen = new Map<string, Aufgeschoben>();
  for (const z of zustaende) for (const [k, a] of z.offen) if (!trifft(a[0], z.techs)) offen.set(k, a);
  const erster = da(zustaende[0]);
  return new Fluss(
    schnittAller(zustaende.map(z => z.techs)),
    offen,
    erster.tore.filter(tor => zustaende.every(z => z.tore.includes(tor))),
    zustaende.reduce((a, z) => vereinige(a, z.entfernt), new Set<string>()),
  );
}

type Fund = readonly [meldung: string, datei: string, zeile: number];

const fundOrdnung = (a: Fund, b: Fund): number => vergleiche(a[1], b[1]) || a[2] - b[2] || vergleiche(a[0], b[0]);

const variantenSchluessel = (art: string | null, name: string | null): string => JSON.stringify([art, name]);

/** check_variant_availability: findings for variants consumed before their unlock is assured. */
export function pruefeVerfuegbarkeit(
  knoten: readonly Knoten[],
  freigaben: ReadonlyMap<string, ReadonlySet<string>>,
  kontext: VariantenKontext,
  historienLand: string | null,
  quellPfad: string,
): Fund[] {
  const funde = new Map<string, Fund>();
  const quellen = [quellPfad];
  const aktiv = new Set<string>();
  const quelle = (): string => da(quellen[quellen.length - 1]);

  const lauf = (liste: readonly Knoten[], start: Fluss, land: Land, wurzel: Land): Fluss => {
    let zustand = start;
    let index = 0;
    while (index < liste.length) {
      const k = da(liste[index]);
      index++;
      if (METADATEN.has(k.key)) continue;
      const effekt = kontext.effekte.get(k.key);
      if (effekt !== undefined) {
        if (!aktiv.has(k.key)) {
          aktiv.add(k.key);
          quellen.push(effekt[0]);
          try {
            zustand = lauf(effekt[1], zustand, land, wurzel);
          } finally {
            quellen.pop();
            aktiv.delete(k.key);
          }
        }
      } else if (k.key === 'if') {
        const ausgaenge: Fluss[] = [];
        const rest = zustand.kopie();
        let zweig = k;
        for (;;) {
          const limit = erstesKind(zweig, 'limit');
          const bedingungen = limit ? limit.children : [];
          const gewaehlt = rest.kopie();
          vereinige(gewaehlt.techs, gesichert(bedingungen));
          gewaehlt.tore = [...gewaehlt.tore, ...bedingungen];
          ausgaenge.push(lauf(zweig.children, gewaehlt, land, wurzel));
          vereinige(rest.techs, wennFalsch(bedingungen));
          const naechster = liste[index];
          if (naechster === undefined || (naechster.key !== 'else_if' && naechster.key !== 'else')) {
            ausgaenge.push(rest);
            break;
          }
          zweig = naechster;
          index++;
          if (zweig.key === 'else') {
            ausgaenge.push(lauf(zweig.children, rest, land, wurzel));
            break;
          }
        }
        zustand = verbinde(ausgaenge);
      } else if (k.key === 'set_technology') {
        for (const tech of k.children) {
          if (tech.value === '1') {
            zustand.techs.add(tech.key);
            zustand.entfernt.delete(tech.key);
          } else if (tech.value === '0') {
            zustand.techs.delete(tech.key);
            zustand.entfernt.add(tech.key);
          }
        }
      } else if (k.key === 'create_equipment_variant') {
        const art = wertVon(k, 'type');
        const name = wertVon(k, 'name');
        if (!art || !name || /[[\]$]/.test(name)) continue;
        const schluessel = variantenSchluessel(art, name);
        const techs = freigaben.get(art);
        if (techs && techs.size > 0) {
          const dlcs = gemeinsameDlcs([...techs].map(t => kontext.techDlcs.get(t) ?? new Map<string, boolean>()));
          const bekannt = gesichert(zustand.tore, dlcs);
          if (land !== historienLand) vereinige(bekannt, kontext.historie(land, dlcs));
          for (const t of techs) if (bekannt.has(t) && !zustand.entfernt.has(t)) zustand.techs.add(t);
        }
        if (wertVon(k, 'allow_without_tech') === 'yes' || (techs && trifft(techs, zustand.techs)))
          zustand.offen.delete(schluessel);
        else if (techs && techs.size > 0) zustand.offen.set(schluessel, [techs, quelle(), k.line]);
      } else if (VERBRAUCHER.has(k.key)) {
        const herkunft = k.key === 'add_equipment_production' ? erstesKind(k, 'equipment') : k;
        if (herkunft === undefined) continue;
        const ersteller = wertVon(herkunft, k.key === 'add_equipment_to_stockpile' ? 'producer' : 'creator');
        if (ersteller && ersteller !== land && ersteller !== 'THIS' && !(ersteller === 'ROOT' && land === wurzel))
          continue;
        const art = wertVon(herkunft, 'type');
        const name = wertVon(herkunft, da(VERBRAUCHER.get(k.key)));
        const aufgeschoben = zustand.offen.get(variantenSchluessel(art, name));
        if (aufgeschoben && !trifft(aufgeschoben[0], zustand.techs)) {
          const erstellung = aufgeschoben[1] ? `${aufgeschoben[1]}:${aufgeschoben[2]}` : `line ${aufgeschoben[2]}`;
          const fund: Fund = [
            `${k.key} uses "${String(name)}" (${String(art)}) created at ${erstellung} without assured technology ` +
              `(${sortiert(aufgeschoben[0]).join(', ')}). Grant or require the ` +
              'technology, or use allow_without_tech = yes before consuming the variant.',
            quelle(),
            k.line,
          ];
          funde.set(JSON.stringify(fund), fund);
        }
      } else if (
        k.key === 'hidden_effect' ||
        k.key === 'THIS' ||
        k.key === land ||
        (k.key === 'ROOT' && land === wurzel)
      )
        zustand = lauf(k.children, zustand, land, wurzel);
      else if (k.key === 'random' || k.key === 'while') {
        const bedingt = zustand.kopie();
        const limit = erstesKind(k, 'limit');
        if (limit) vereinige(bedingt.techs, gesichert(limit.children));
        zustand = verbinde([zustand, lauf(k.children, bedingt, land, wurzel)]);
      } else if (k.key === 'random_list') {
        const ausgaenge: Fluss[] = [];
        let sicherGewaehlt = false;
        for (const ausgang of k.children) {
          if (ausgang.value !== null || METADATEN.has(ausgang.key)) continue;
          const gewicht = GEWICHT.match(ausgang.key) ? da(pyFloat(ausgang.key)) : null;
          const veraendert = erstesKind(ausgang, 'modifier') !== undefined;
          if (gewicht !== null && gewicht <= 0 && !veraendert) continue;
          const ausloeser = erstesKind(ausgang, 'trigger');
          const gewaehlt = zustand.kopie();
          if (ausloeser) vereinige(gewaehlt.techs, gesichert(ausloeser.children));
          ausgaenge.push(lauf(ausgang.children, gewaehlt, land, wurzel));
          if (gewicht !== null && gewicht > 0 && !veraendert && !ausloeser) sicherGewaehlt = true;
        }
        if (!sicherGewaehlt) ausgaenge.push(zustand);
        zustand = verbinde(ausgaenge);
      } else if (k.key === 'country_event' || k.key === 'news_event') {
        const ereignis = new Fluss();
        const ausloeser = erstesKind(k, 'trigger');
        const tags = ausloeser ? laender(ausloeser.children) : null;
        if (ausloeser) {
          vereinige(ereignis.techs, gesichert(ausloeser.children));
          ereignis.tore = ausloeser.children;
        }
        const id = wertVon(k, 'id');
        const empfaenger: ReadonlySet<Land> =
          tags ?? (id !== null ? kontext.ereignisLaender.get(id) : undefined) ?? new Set(['ROOT']);
        for (const e of empfaenger) {
          let gewaehlt = ereignis.kopie();
          const sofort = erstesKind(k, 'immediate');
          if (sofort) gewaehlt = lauf(sofort.children, gewaehlt, e, e);
          for (const kind of k.children) if (kind.key !== 'immediate') lauf([kind], gewaehlt.kopie(), e, e);
        }
      } else if (historienLand && DATUM.match(k.key)) zustand = lauf(k.children, zustand, land, wurzel);
      else if (k.children.length > 0) {
        const geerbt = EFFEKTE.has(k.key) ? zustand.kopie() : new Fluss();
        for (const tor of k.children)
          if (tor.key === 'available' || tor.key === 'trigger' || tor.key === 'limit') {
            vereinige(geerbt.techs, gesichert(tor.children));
            geerbt.tore = [...geerbt.tore, ...tor.children];
          }
        let bereich: Land = land;
        if (k.key === 'ROOT') bereich = wurzel;
        else if (TAG.match(k.key)) bereich = k.key;
        else if (fremderBereich(k.key)) bereich = null;
        let tags: ReadonlySet<Land> | null = laender(geerbt.tore);
        if (k.key === 'focus_tree') tags = fokusLaender(k);
        else if (kontext.kategorien.has(k.key)) tags = kontext.kategorien.get(k.key) ?? null;
        for (const e of tags ?? new Set([bereich]))
          lauf(k.children, geerbt.kopie(), e, k.key === 'focus_tree' ? e : wurzel);
      }
    }
    return zustand;
  };

  lauf(knoten, new Fluss(), historienLand ?? 'ROOT', historienLand ?? 'ROOT');
  return [...funde.values()].sort(fundOrdnung);
}

function kontextAufbauen(mod: string): VariantenKontext {
  const kontext = new VariantenKontext();
  for (const pfad of sammle(mod, ['common/scripted_effects/**/*.txt']))
    kontext.dokumente.set(relativ(mod, pfad), scriptNodes(liesStreng(pfad)));
  const effektNamen = new Set<string>();
  for (const knoten of kontext.dokumente.values()) for (const k of knoten) if (k.value === null) effektNamen.add(k.key);
  for (const pfad of sammle(mod, SKRIPT)) {
    const rel = relativ(mod, pfad);
    const text = liesStreng(pfad);
    if (kontext.dokumente.has(rel)) {
      vereinige(kontext.unbekannteEreignisse, ereignisListen(text));
      continue;
    }
    if (
      ['create_equipment_variant', 'country_event', 'news_event', 'set_technology'].some(t => text.includes(t)) ||
      ZUWEISUNG.alle(text).some(n => effektNamen.has(n)) ||
      EREIGNIS_ID.test(text) ||
      KONTEXT_ORDNER.some(o => rel.startsWith(o))
    ) {
      kontext.dokumente.set(rel, scriptNodes(text));
      vereinige(kontext.unbekannteEreignisse, ereignisListen(text));
    }
  }
  kontext.indiziere();
  return kontext;
}

/** Equipment variants consumed before their unlock is assured (validate_equipment_variants.py). */
export const equipmentVariants: Pruefer = {
  titel: 'EQUIPMENT VARIANT AVAILABILITY',
  pruefe(mod: string): Befund[] {
    const freigaben = new Map<string, Set<string>>();
    for (const pfad of sammle(mod, ['common/technologies/**/*.txt']))
      for (const [ausruestung, techs] of freischaltungen(liesStreng(pfad)))
        freigaben.set(ausruestung, vereinige(freigaben.get(ausruestung) ?? new Set(), techs));
    const kontext = kontextAufbauen(mod);
    const funde = new Map<string, Fund>();
    for (const pfad of sammle(mod, SKRIPT)) {
      const rel = relativ(mod, pfad);
      if (rel.startsWith('common/scripted_effects/')) continue;
      const text = liesStreng(pfad);
      if (!text.includes('create_equipment_variant') && !ZUWEISUNG.alle(text).some(n => kontext.effekte.has(n)))
        continue;
      const land = HISTORIE.match(rel)?.g(1) ?? null;
      for (const fund of pruefeVerfuegbarkeit(da(kontext.dokumente.get(rel)), freigaben, kontext, land, rel))
        funde.set(JSON.stringify(fund), fund);
    }
    return [...funde.values()].sort(fundOrdnung).map(([message, file, line]) => ({
      severity: 'error',
      category: KATEGORIE,
      message,
      file,
      line,
    }));
  },
};
