import { readFileSync } from 'node:fs';
import type { Knoten } from '@gameslop/paradox';
import { konfigEintraege } from '../../konfig.ts';
import type { Fehler, Fund, Kennungsart, Lesung } from '../kennungen.ts';
import { block, maskiere, ohneTexte, zeileVon } from '../text.ts';
import { ITERATOREN, MOTOR_TOKEN, TOKEN_ZIELE, VANILLA_SCHLUESSEL } from './listen.ts';

export interface Stelle {
  datei: string;
  zeile: number;
  /** Short form `set_x_flag = name`; the long form with `days` is not counted as unused. */
  kurz?: boolean;
}

export const kinder = (knoten: Knoten): readonly Knoten[] => (typeof knoten.wert === 'string' ? [] : knoten.wert);
export const kindWert = (knoten: Knoten, schluessel: string): string | undefined => {
  const kind = kinder(knoten).find(k => k.schluessel === schluessel);
  return typeof kind?.wert === 'string' ? kind.wert : undefined;
};
export const vergleich = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function fund(art: string, fehler: Fehler, kennung: string, stelle: Stelle, was: string): Fund {
  return { art, fehler, kennung, datei: stelle.datei, zeile: stelle.zeile, was };
}

function merke(sammlung: Map<string, Stelle[]>, name: string, stelle: Stelle): void {
  const liste = sammlung.get(name);
  if (liste === undefined) sammlung.set(name, [stelle]);
  else liste.push(stelle);
}

/** Visits every node with the keys of the blocks around it, innermost last. */
export function wandere(
  knoten: readonly Knoten[],
  besuch: (knoten: Knoten, umgebung: readonly string[]) => void,
  umgebung: string[] = [],
): void {
  for (const k of knoten) {
    besuch(k, umgebung);
    if (typeof k.wert !== 'string') {
      umgebung.push(k.schluessel);
      wandere(k.wert, besuch, umgebung);
      umgebung.pop();
    }
  }
}

// ---------------------------------------------------------------- flags

interface Flags {
  gesetzt: Map<string, Stelle[]>;
  benutzt: Map<string, Stelle[]>;
  geleert: Map<string, Stelle[]>;
}

const leereFlags = (): Flags => ({ gesetzt: new Map(), benutzt: new Map(), geleert: new Map() });

const FLAG_KNOTEN = /^(set|has|clr|modify)_(country|global|state)_flag$/;
const flagCache = new WeakMap<Lesung, Map<string, Flags>>();

function sammleFlags(lesung: Lesung): Map<string, Flags> {
  const vorhanden = flagCache.get(lesung);
  if (vorhanden !== undefined) return vorhanden;
  const je = new Map<string, Flags>(['country', 'global', 'state'].map(typ => [typ, leereFlags()]));
  for (const [datei, baum] of lesung.skripte)
    wandere(baum, k => {
      const treffer = FLAG_KNOTEN.exec(k.schluessel);
      if (treffer === null || k.op !== '=') return;
      const [, verb, typ] = treffer;
      const flags = je.get(typ ?? '');
      if (flags === undefined) return;
      const kurz = typeof k.wert === 'string';
      const name = typeof k.wert === 'string' ? k.wert : kindWert(k, 'flag');
      if (name === undefined || name === '') return;
      const stelle = { datei, zeile: k.zeile, kurz };
      if (verb === 'set') merke(flags.gesetzt, name, stelle);
      else if (verb === 'has' || (verb === 'modify' && !kurz)) merke(flags.benutzt, name, stelle);
      else if (verb === 'clr' && kurz) merke(flags.geleert, name, stelle);
    });
  flagCache.set(lesung, je);
  return je;
}

const SCOPE_KEYWORDS = ['ROOT', 'FROM', 'PREV', 'THIS', 'OWNER', 'CONTROLLER', 'CAPITAL'];
const SCOPE_TEIL = new RegExp(`@(?:${SCOPE_KEYWORDS.join('|')})(?![A-Za-z0-9])`);
const TAG_PLATZHALTER = '[A-Z][A-Z0-9_]{1,11}';

/** A flag such as `x_@ROOT_y` is set at runtime as `x_GER_y`: patterns that match those names. */
function dynamischeMuster(flags: Iterable<string>): RegExp[] {
  const muster: RegExp[] = [];
  for (const flag of flags)
    if (flag.includes('@') && SCOPE_TEIL.test(flag))
      muster.push(new RegExp(`^${flag.split(SCOPE_TEIL).map(maskiere).join(TAG_PLATZHALTER)}$`));
  return muster;
}

function ohnePaar(
  art: string,
  fehler: Fehler,
  kandidaten: Map<string, Stelle[]>,
  gegenstueck: Map<string, Stelle[]>,
  ausnahmen: ReadonlySet<string>,
  was: (name: string) => string,
): Fund[] {
  const muster = dynamischeMuster(gegenstueck.keys());
  const funde: Fund[] = [];
  for (const [name, stellen] of kandidaten) {
    if ([...ausnahmen].some(a => name.includes(a)) || gegenstueck.has(name) || muster.some(m => m.test(name))) continue;
    for (const stelle of stellen)
      if (fehler !== 'unbenutzt' || stelle.kurz) funde.push(fund(art, fehler, name, stelle, was(name)));
  }
  return funde;
}

function flagArt(
  art: string,
  typ: 'country' | 'global' | 'state',
  geleert: string,
  fehlt: string,
  unbenutzt: string,
): Kennungsart {
  return {
    art,
    pruefe(lesung) {
      const flags = sammleFlags(lesung).get(typ) ?? leereFlags();
      const liste = (schluessel: string): ReadonlySet<string> => konfigEintraege('validate_variables', schluessel);
      return [
        ...ohnePaar(art, 'fehlt', flags.geleert, flags.gesetzt, liste(geleert), n => `clr_${typ}_flag = ${n}`),
        ...ohnePaar(art, 'fehlt', flags.benutzt, flags.gesetzt, liste(fehlt), n => `has_${typ}_flag = ${n}`),
        ...ohnePaar(art, 'unbenutzt', flags.gesetzt, flags.benutzt, liste(unbenutzt), n => `set_${typ}_flag = ${n}`),
      ];
    },
  };
}

const flagLand = flagArt(
  'flag-country',
  'country',
  'flag_false_positives_country',
  'flag_false_positives_country',
  'flag_false_positives_country_unused',
);
const flagGlobal = flagArt(
  'flag-global',
  'global',
  'flag_false_positives_generic',
  'flag_false_positives_generic',
  'flag_false_positives_global',
);
const flagStaat = flagArt(
  'flag-state',
  'state',
  'flag_false_positives_generic',
  'flag_false_positives_generic',
  'flag_false_positives_generic',
);

// -------------------------------------------------------- event targets

interface TextStelle {
  datei: string;
  position: number;
}

function sammleText(
  lesung: Lesung,
  muster: RegExp,
  ziel: Map<string, TextStelle[]>,
  nur: (datei: string) => boolean = () => true,
): void {
  for (const datei of lesung.texte.keys()) {
    if (!datei.endsWith('.txt') || !nur(datei)) continue;
    const text = lesung.bereinigt(datei);
    for (const treffer of text.matchAll(muster)) {
      const liste = ziel.get(treffer[1] ?? '');
      const stelle = { datei, position: treffer.index };
      if (liste === undefined) ziel.set(treffer[1] ?? '', [stelle]);
      else liste.push(stelle);
    }
  }
}

const ZIEL_NAME = '([^ \\n\\t\\r#"]+)';
const nichtAlias = (datei: string): boolean => !datei.includes('tag_aliases');
const alias = (datei: string): boolean => datei.includes('tag_aliases');

function stelleVon(lesung: Lesung, stelle: TextStelle): Stelle {
  return { datei: stelle.datei, zeile: zeileVon(lesung.bereinigt(stelle.datei), stelle.position) };
}

const eventTarget: Kennungsart = {
  art: 'event-target',
  pruefe(lesung) {
    const gesetzt = new Map<string, TextStelle[]>();
    const benutzt = new Map<string, TextStelle[]>();
    const geleert = new Map<string, TextStelle[]>();
    sammleText(lesung, new RegExp(`event_target:${ZIEL_NAME}`, 'g'), benutzt, nichtAlias);
    sammleText(lesung, /has_event_target = ([^ \n\t\r"]+)/g, benutzt, nichtAlias);
    sammleText(lesung, new RegExp(`global_event_target = ${ZIEL_NAME}`, 'g'), benutzt, alias);
    sammleText(lesung, new RegExp(`save_global_event_target_as = ${ZIEL_NAME}`, 'g'), gesetzt, nichtAlias);
    sammleText(lesung, new RegExp(`save_event_target_as = ${ZIEL_NAME}`, 'g'), gesetzt, nichtAlias);
    sammleText(lesung, new RegExp(`clear_global_event_target = ${ZIEL_NAME}`, 'g'), geleert);

    const fehlendeAusnahmen = konfigEintraege('validate_variables', 'missing_event_target_false_positives');
    const unbenutzteAusnahmen = konfigEintraege('validate_variables', 'unused_event_target_false_positives');
    const teilwort = (name: string, ausnahmen: ReadonlySet<string>): boolean =>
      [...ausnahmen].some(a => name.includes(a));
    const funde: Fund[] = [];
    for (const [name, stellen] of geleert)
      if (!gesetzt.has(name))
        for (const s of stellen)
          funde.push(fund(this.art, 'fehlt', name, stelleVon(lesung, s), `clear_global_event_target = ${name}`));
    for (const [name, stellen] of benutzt)
      if (!gesetzt.has(name) && !teilwort(name, fehlendeAusnahmen))
        for (const s of stellen)
          funde.push(fund(this.art, 'fehlt', name, stelleVon(lesung, s), `event_target:${name}`));

    const ungelesen = [...gesetzt.keys()].filter(n => !benutzt.has(n) && !teilwort(n, unbenutzteAusnahmen));
    if (ungelesen.length > 0) {
      const loks = [...lesung.oberflaeche.keys()]
        .filter(d => d.endsWith('.yml'))
        .map(d => lesung.bereinigt(d).toLowerCase());
      for (const name of ungelesen) {
        const klein = name.toLowerCase();
        const getter = [
          `[${klein}.getname`,
          `[${klein}.getadjective`,
          `[event_target:${klein}.getname`,
          `[event_target:${klein}.getadjective`,
        ];
        if (loks.some(text => getter.some(g => text.includes(g)))) continue;
        for (const s of gesetzt.get(name) ?? [])
          funde.push(fund(this.art, 'unbenutzt', name, stelleVon(lesung, s), `save_event_target_as = ${name}`));
      }
    }
    return funde;
  },
};

// --------------------------------------------------------------- tokens

const TOKEN_DATEI = 'common/synchronized_dynamic_tokens/MD_tokens.txt';
const TOKEN_ZEILE = /^[A-Za-z0-9_.-]+$/;
const TOKEN_BEZUG = new RegExp(`\\b(?:token:|(?:${TOKEN_ZIELE.join('|')})@)([A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)`, 'g');

const token: Kennungsart = {
  art: 'token',
  pruefe(lesung) {
    const angemeldet = new Set(
      lesung
        .bereinigt(TOKEN_DATEI)
        .split(/\r\n|\n|\r/)
        .map(z => z.trim())
        .filter(z => TOKEN_ZEILE.test(z)),
    );
    const bekannt = new Set(MOTOR_TOKEN);
    const funde: Fund[] = [];
    const dateien = [...lesung.texte.keys(), ...lesung.oberflaeche.keys()].filter(d => /\.(txt|yml|gui)$/.test(d));
    for (const datei of dateien) {
      const text = lesung.bereinigt(datei);
      if (!text.includes('token:') && !text.includes('@')) continue;
      const gesehen = new Set<string>();
      for (const treffer of text.matchAll(TOKEN_BEZUG)) {
        const name = treffer[1] ?? '';
        const danach = text[treffer.index + treffer[0].length];
        if (danach === '[' || danach === '$' || danach === ':') continue;
        if (angemeldet.has(name) || bekannt.has(name) || gesehen.has(name)) continue;
        gesehen.add(name);
        funde.push(fund(this.art, 'fehlt', name, { datei, zeile: zeileVon(text, treffer.index) }, treffer[0]));
      }
    }
    return funde;
  },
};

// -------------------------------------------------------------- defines

const MANIFEST = new URL('../../../validation/vanilla_defines.txt', import.meta.url);
const GRAFIK = 'NDefines_Graphics';
const LUA_KOMMENTAR_ODER_TEXT =
  /(?<lang>--)?\[(?<stufe>=*)\[.*?(?:\](\k<stufe>)\]|$)|(?<zeile>--[^\n]*)|"(?:\\(?:z\s*|.)|[^"\\\n])*"|'(?:\\(?:z\s*|.)|[^'\\\n])*'/gs;
const MD_DEFINE = /^(?<tabelle>NDefines(?:_Graphics)?)\.(?:(?<namensraum>\w+)\.)?(?<name>\w+)\s*=(?!=)/;

function vanillaDefines(): Map<string, Set<string>> {
  const namensraeume = new Map<string, Set<string>>();
  for (const roh of readFileSync(MANIFEST, 'utf8').split(/\r\n|\n|\r/)) {
    const zeile = roh.trim();
    if (zeile === '' || zeile.startsWith('#')) continue;
    const punkt = zeile.lastIndexOf('.');
    if (punkt <= 0 || punkt === zeile.length - 1) continue;
    const ns = zeile.slice(0, punkt);
    const menge = namensraeume.get(ns) ?? new Set<string>();
    menge.add(zeile.slice(punkt + 1));
    namensraeume.set(ns, menge);
  }
  return namensraeume;
}

const define: Kennungsart = {
  art: 'define',
  pruefe(lesung) {
    const vanilla = vanillaDefines();
    const grafik = new Map<string, Set<string>>();
    const spiel = new Map<string, Set<string>>();
    for (const [ns, namen] of vanilla)
      if (ns.startsWith(`${GRAFIK}.`)) grafik.set(ns.slice(GRAFIK.length + 1), namen);
      else spiel.set(ns, namen);
    for (const [ns, namen] of grafik) spiel.set(ns, namen);
    const alleNamen = new Set<string>();
    for (const namen of spiel.values()) for (const name of namen) alleNamen.add(name);

    const funde: Fund[] = [];
    const gesehen = new Set<string>();
    for (const [datei, lua] of [...lesung.defines].sort((x, y) => vergleich(x[0], y[0]))) {
      const code = lua.replace(LUA_KOMMENTAR_ODER_TEXT, treffer => {
        const umbrueche = '\n'.repeat(treffer.split('\n').length - 1);
        return treffer.startsWith('--') ? ` ${umbrueche}` : `""${umbrueche}`;
      });
      code.split('\n').forEach((zeile, index) => {
        const treffer = MD_DEFINE.exec(zeile.trim())?.groups;
        const tabelle = treffer?.['tabelle'];
        const name = treffer?.['name'];
        if (tabelle === undefined || name === undefined) return;
        const namensraum = treffer?.['namensraum'];
        const stelle = { datei, zeile: index + 1 };
        if (namensraum === undefined) {
          funde.push(fund(this.art, 'fehlt', `${tabelle}.${name}`, stelle, `${tabelle}.${name} has no namespace`));
          return;
        }
        const schluessel = `${namensraum}.${name}`;
        const gueltig = tabelle === GRAFIK ? grafik : spiel;
        if (!alleNamen.has(name))
          funde.push(fund(this.art, 'fehlt', schluessel, stelle, `${schluessel} does not exist in vanilla`));
        else if (!gueltig.get(namensraum)?.has(name))
          funde.push(
            fund(
              this.art,
              'fehlt',
              `${tabelle}.${schluessel}`,
              stelle,
              `${tabelle}.${schluessel} in the wrong namespace`,
            ),
          );
        if (gesehen.has(schluessel))
          funde.push(fund(this.art, 'doppelt', schluessel, stelle, `duplicate ${schluessel}`));
        else gesehen.add(schluessel);
      });
    }
    return funde;
  },
};

// ----------------------------------------------------- effect parameters

interface Vertrag {
  pflicht: readonly string[];
  optional: readonly string[];
}

const FESTE_VERTRAEGE: ReadonlyMap<string, Vertrag> = new Map([
  ['change_influence_percentage', { pflicht: ['percent_change'], optional: ['tag_index', 'influence_target'] }],
  ['change_domestic_influence_percentage', { pflicht: ['percent_change'], optional: ['influencer_index'] }],
  ['change_current_influencer_index_percentage', { pflicht: ['percent_change', 'influencer_index'], optional: [] }],
  ['steal_from_party', { pflicht: ['steal_party_index'], optional: [] }],
  ['remove_coalition_members_effect', { pflicht: ['remove_col_one'], optional: [] }],
  ['change_arab_spring_strength', { pflicht: ['temp_strength'], optional: [] }],
  ['add_hydroelectric_energy_production_effect', { pflicht: ['electric_addition', 'storage_addition'], optional: [] }],
  ['get_pol_distance', { pflicht: ['pol_dist_lookup_slot', 'pol_dist_source_index'], optional: [] }],
  ['configure_religious_setup', { pflicht: ['nation_to_copy_from'], optional: [] }],
  [
    'set_elections_with_frequency',
    { pflicht: ['election_freq'], optional: ['election_year_param', 'election_month_param'] },
  ],
]);

const ZEILEN = /\r\n|\n|\r/;
const PARAMETER_ZEILE = /^[-*]?\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:\((variable|optional|set by [^)]*)\)\s*)?[-:]/;
const UEBERSPRINGEN = new Set([
  'note',
  'purpose',
  'effect',
  'function',
  'output',
  'how',
  'example',
  'null',
  'none',
  'n',
  'a',
  'the',
  'this',
  'see',
  'usage',
]);

/** Contracts written in `# Parameters:` comment blocks above scripted effect definitions. */
function entdeckteVertraege(text: string): Map<string, Vertrag> {
  const vertraege = new Map<string, Vertrag>();
  const zeilen = text.split(ZEILEN);
  let i = 0;
  while (i < zeilen.length) {
    if (!/^#\s*[Pp]arameters?\s*:/.test((zeilen[i] ?? '').trim())) {
      i++;
      continue;
    }
    const pflicht: string[] = [];
    const optional: string[] = [];
    let alle = 0;
    let j = i + 1;
    for (; j < zeilen.length; j++) {
      const zeile = (zeilen[j] ?? '').trim();
      if (!zeile.startsWith('#')) break;
      const innen = zeile.replace(/^#+/, '').trim();
      if (innen === '' || /^[-=*]+$/.test(innen)) continue;
      const temp = /set_temp_variable\s*=\s*\{\s*([A-Za-z][A-Za-z0-9_]*)\s*=/.exec(innen);
      if (temp !== null) {
        (innen.toLowerCase().includes('optional') ? optional : pflicht).push(temp[1] ?? '');
        alle++;
        continue;
      }
      const schlicht = PARAMETER_ZEILE.exec(innen);
      if (schlicht !== null && !UEBERSPRINGEN.has((schlicht[1] ?? '').toLowerCase())) {
        const art = schlicht[2] ?? '';
        alle++;
        if (art === 'variable') continue;
        (art.startsWith('set by') || innen.toLowerCase().includes('optional') ? optional : pflicht).push(
          schlicht[1] ?? '',
        );
      }
    }
    let k = j;
    while (k < zeilen.length && (zeilen[k] ?? '').trim() === '') k++;
    const kopf = k < zeilen.length ? /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*\{/.exec((zeilen[k] ?? '').trim()) : null;
    if (kopf !== null && alle > 0 && !FESTE_VERTRAEGE.has(kopf[1] ?? ''))
      vertraege.set(kopf[1] ?? '', { pflicht, optional });
    i = j;
  }
  return vertraege;
}

const nurOrdner = (datei: string, ordner: string): boolean =>
  datei.startsWith(`${ordner}/`) && !datei.slice(ordner.length + 1).includes('/');
const DEFINITION = /^([A-Za-z0-9_]+)\s*=\s*\{/gm;

/** Comment-free body of each scripted effect and trigger in `common/scripted_effects` and `common/scripted_triggers`. */
function koerper(lesung: Lesung): Map<string, string> {
  const koerper = new Map<string, string>();
  const dateien = [...lesung.texte.keys()].filter(d => nurOrdner(d, 'common/scripted_effects')).sort(vergleich);
  dateien.push(...[...lesung.texte.keys()].filter(d => nurOrdner(d, 'common/scripted_triggers')).sort(vergleich));
  for (const datei of dateien) {
    const text = ohneTexte(lesung.bereinigt(datei));
    for (const treffer of text.matchAll(DEFINITION)) {
      const inhalt = block(text, treffer.index);
      if (inhalt !== undefined && inhalt.koerper !== '') koerper.set(treffer[1] ?? '', inhalt.koerper);
    }
  }
  return koerper;
}

const TEMP_SCHREIBER = '(?:set_temp_variable(?:_to_random)?|add_to_temp_variable|subtract_from_temp_variable)';
const TEMP_ZIEL = '(?:var\\s*=\\s*)?([a-zA-Z_][a-zA-Z0-9_]*)';
const SET_TEMP = new RegExp(`\\b${TEMP_SCHREIBER}\\s*=\\s*\\{\\s*${TEMP_ZIEL}\\s*=?\\s*([^}]*?)\\s*\\}`, 'g');
const AUFRUF = /\b([A-Za-z][A-Za-z0-9_]*)\s*=\s*yes\b/g;
const BLOCK_AUF = /\b([A-Za-z0-9_]+)\s*=\s*\{/g;

const EFFEKT_BLOECKE = new Set([
  'completion_reward',
  'completion_reward_joint_originator',
  'completion_reward_joint_member',
  'select_effect',
  'immediate',
  'option',
  'complete_effect',
  'remove_effect',
  'timeout_effect',
  'cancel_effect',
  'bypass_effect',
  'effect',
  'on_add',
  'on_remove',
  'on_activate',
  'on_deactivate',
  'on_complete',
  'outcome_extra_execute',
]);
const BEREICHSWECHSEL = new Set(
  [
    ...ITERATOREN,
    'capital_scope',
    'owner',
    'controller',
    'overlord',
    'faction_leader',
    'ROOT',
    'PREV',
    'FROM',
    'var',
    'for_each_scope_loop',
    'while_loop_effect',
    'for_loop_effect',
    'for_each_loop',
  ].map(s => s.toLowerCase()),
);

/** Collapses multi-line temp variable writes to one line without moving later lines. */
function einzeilig(text: string): string {
  const teile: string[] = [];
  const muster = new RegExp(`\\b(${TEMP_SCHREIBER})\\s*=\\s*\\{`, 'g');
  const ziel = new RegExp(`\\s*${TEMP_ZIEL}`, 'y');
  const skalar = /^\s*(?:=|value\s*=)\s*([^\s{}=]+)\s*$/;
  let cursor = 0;
  for (let treffer = muster.exec(text); treffer !== null; treffer = muster.exec(text)) {
    const auf = treffer.index + treffer[0].length - 1;
    ziel.lastIndex = auf + 1;
    const name = ziel.exec(text);
    if (name === null) {
      teile.push(text.slice(cursor, muster.lastIndex));
      cursor = muster.lastIndex;
      continue;
    }
    let tiefe = 1;
    let ende = auf + 1;
    while (ende < text.length && tiefe > 0) {
      if (text[ende] === '{') tiefe++;
      else if (text[ende] === '}') tiefe--;
      ende++;
    }
    if (tiefe > 0 || !text.slice(auf, ende).includes('\n')) {
      teile.push(text.slice(cursor, muster.lastIndex));
      cursor = muster.lastIndex;
      continue;
    }
    const rest = skalar.exec(text.slice(ziel.lastIndex, ende - 1));
    teile.push(text.slice(cursor, treffer.index));
    teile.push(`${treffer[1] ?? ''} = { ${name[1] ?? ''} = ${rest?.[1] ?? '0'} }`);
    teile.push('\n'.repeat(text.slice(treffer.index, ende).split('\n').length - 1));
    cursor = ende;
    muster.lastIndex = ende;
  }
  teile.push(text.slice(cursor));
  return teile.join('');
}

type Zeichen = [
  art: 'set_temp' | 'add_temp' | 'call' | 'scope_open' | 'plain_open' | 'close',
  zeile: number,
  wert: string,
  rhs: string,
];

function zeichen(text: string): Zeichen[] {
  const liste: Zeichen[] = [];
  einzeilig(text)
    .split(ZEILEN)
    .forEach((roh, index) => {
      if (!roh.includes('{') && !roh.includes('}') && !roh.includes('yes')) return;
      const zeile = index + 1;
      const hier: { versatz: number; rang: number; z: Zeichen }[] = [];
      for (const m of roh.includes('_temp_variable') ? roh.matchAll(SET_TEMP) : [])
        hier.push({
          versatz: m.index,
          rang: 0,
          z: [
            m[0].startsWith('add_to') || m[0].startsWith('subtract_from') ? 'add_temp' : 'set_temp',
            zeile,
            m[1] ?? '',
            (m[2] ?? '').trim(),
          ],
        });
      for (const m of roh.includes('{') ? roh.matchAll(BLOCK_AUF) : []) {
        const name = m[1] ?? '';
        hier.push({
          versatz: m.index,
          rang: 1,
          z: [
            BEREICHSWECHSEL.has(name.toLowerCase()) || EFFEKT_BLOECKE.has(name) ? 'scope_open' : 'plain_open',
            zeile,
            name,
            '',
          ],
        });
      }
      for (const m of roh.matchAll(/\}/g)) hier.push({ versatz: m.index, rang: 0, z: ['close', zeile, '', ''] });
      for (const m of roh.includes('yes') ? roh.matchAll(AUFRUF) : [])
        hier.push({ versatz: m.index, rang: 0, z: ['call', zeile, m[1] ?? '', ''] });
      hier.sort(
        (a, b) =>
          a.versatz - b.versatz ||
          a.rang - b.rang ||
          vergleich(a.z[0], b.z[0]) ||
          vergleich(a.z[2], b.z[2]) ||
          vergleich(a.z[3], b.z[3]),
      );
      for (const eintrag of hier) liste.push(eintrag.z);
    });
  return liste;
}

const SCOPE_SCHLUESSEL = new Set([
  'ROOT',
  'THIS',
  'PREV',
  'FROM',
  'OWNER',
  'CONTROLLER',
  'OVERLORD',
  'CAPITAL',
  'FROMFROM',
  'PREVPREV',
]);
const ZAHL = /^-?\d+(\.\d+)?$/;

const ohneId = (wert: string): string => (wert.toLowerCase().endsWith('.id') ? wert.slice(0, -3) : wert);

function ungueltigerEinfluss(wert: string, tags: ReadonlySet<string>): boolean {
  const v = ohneId(wert.trim());
  if (v === '' || ZAHL.test(v) || /[:^.@]/.test(v) || SCOPE_SCHLUESSEL.has(v.toUpperCase())) return false;
  if (/^[A-Z][A-Z0-9_]{2}$/.test(v) || (/^[A-Za-z]{3}$/.test(v) && v !== v.toLowerCase())) return !tags.has(v);
  return false;
}

/** Country tags and tag aliases of the mod. */
function laenderTags(lesung: Lesung): Set<string> {
  const tags = new Set<string>();
  for (const [datei, baum] of lesung.skripte) {
    if (datei.startsWith('common/country_tags/') && datei.endsWith('.txt')) {
      for (const k of baum)
        if (typeof k.wert === 'string' && /^[A-Z0-9_]{3}$/.test(k.schluessel)) tags.add(k.schluessel);
    } else if (datei.startsWith('common/country_tag_aliases/') && datei.endsWith('.txt')) {
      for (const k of baum)
        if (typeof k.wert !== 'string' && /^[A-Za-z0-9_]{3}$/.test(k.schluessel)) tags.add(k.schluessel);
    }
  }
  return tags;
}

interface Vertraege {
  alle: Map<string, Vertrag>;
  deklariert: Map<string, Set<string>>;
  koerper: Map<string, string>;
}

function baueVertraege(lesung: Lesung): Vertraege {
  const alle = new Map<string, Vertrag>(FESTE_VERTRAEGE);
  const deklariert = new Map<string, Set<string>>();
  const deklariere = (name: string, vertrag: Vertrag): void => {
    for (const param of [...vertrag.pflicht, ...vertrag.optional]) {
      const menge = deklariert.get(param) ?? new Set<string>();
      menge.add(name);
      deklariert.set(param, menge);
    }
  };
  for (const [name, vertrag] of FESTE_VERTRAEGE) deklariere(name, vertrag);
  for (const datei of [...lesung.texte.keys()].filter(d => nurOrdner(d, 'common/scripted_effects')).sort(vergleich))
    for (const [name, vertrag] of entdeckteVertraege(lesung.texte.get(datei) ?? '')) {
      deklariere(name, vertrag);
      if (!alle.has(name) && vertrag.pflicht.length > 0) alle.set(name, vertrag);
    }
  return { alle, deklariert, koerper: koerper(lesung) };
}

/** All matches of a global pattern in `text` before `bis`, from `von`; the pattern's `lastIndex` is used up. */
function treffer(muster: RegExp, text: string, von: number, bis: number): RegExpExecArray[] {
  const abschnitt = text.slice(0, bis);
  muster.lastIndex = von;
  const liste: RegExpExecArray[] = [];
  for (let m = muster.exec(abschnitt); m !== null; m = muster.exec(abschnitt)) {
    liste.push(m);
    if (m[0] === '') muster.lastIndex++;
  }
  return liste;
}

const paramCache = new Map<string, { vor: RegExp; schreibt: RegExp }>();

function paramMuster(variable: string): { vor: RegExp; schreibt: RegExp } {
  let muster = paramCache.get(variable);
  if (muster === undefined) {
    const name = maskiere(variable);
    muster = {
      vor: new RegExp(`\\b${name}\\b`, 'g'),
      schreibt: new RegExp(
        `\\b(?:set_temp_variable|set_variable)\\s*=\\s*\\{\\s*(?:var\\s*=\\s*)?(${name})\\s*(?:=|value\\s*=)|\\bset_temp_variable_to_random\\s*=\\s*\\{\\s*var\\s*=\\s*(${name})\\b`,
        'dg',
      ),
    };
    paramCache.set(variable, muster);
  }
  return muster;
}

function liestSichSelbst(text: string, schreibStart: number, vor: RegExp): boolean {
  const inhalt = block(text, schreibStart);
  return inhalt !== undefined && treffer(vor, inhalt.koerper, 0, inhalt.koerper.length).length > 1;
}

/** For each declared parameter the scripted effects and triggers that read it (also through wrappers). */
function verbraucher(koerper: Map<string, string>, deklariert: Map<string, Set<string>>): Map<string, Set<string>> {
  const aufrufer = new Map<string, { name: string; position: number }[]>();
  for (const [name, inhalt] of koerper)
    for (const m of inhalt.matchAll(AUFRUF)) {
      const liste = aufrufer.get(m[1] ?? '') ?? [];
      liste.push({ name, position: m.index });
      aufrufer.set(m[1] ?? '', liste);
    }
  const woerter = new Map<string, string[]>();
  for (const [name, inhalt] of koerper)
    for (const wort of new Set(inhalt.match(/\w+/g)))
      if (deklariert.has(wort)) {
        const liste = woerter.get(wort) ?? [];
        liste.push(name);
        woerter.set(wort, liste);
      }
  const ergebnis = new Map<string, Set<string>>();
  for (const [variable, wirkungen] of deklariert) {
    const { vor, schreibt } = paramMuster(variable);
    const ersteSchrift = new Map<string, number>();
    const bekannt = new Set(wirkungen);
    for (const name of woerter.get(variable) ?? []) {
      const inhalt = koerper.get(name) ?? '';
      const schreibungen = new Map<number, number>();
      for (const w of treffer(schreibt, inhalt, 0, inhalt.length)) {
        const ziel = w.indices?.[1] ?? w.indices?.[2];
        if (ziel !== undefined) schreibungen.set(ziel[0], w.index);
      }
      let lesen: number | undefined;
      let schreiben: number | undefined;
      for (const o of treffer(vor, inhalt, 0, inhalt.length)) {
        const kopf = schreibungen.get(o.index);
        if (kopf === undefined || liestSichSelbst(inhalt, kopf, vor)) {
          if (lesen === undefined) lesen = o.index;
        } else if (schreiben === undefined && zaehle(inhalt, '{', kopf) === zaehle(inhalt, '}', kopf))
          schreiben = o.index;
        if (lesen !== undefined && schreiben !== undefined) break;
      }
      if (schreiben !== undefined) ersteSchrift.set(name, schreiben);
      if (lesen !== undefined && (schreiben === undefined || lesen < schreiben)) bekannt.add(name);
    }
    const warteschlange = [...bekannt];
    for (let name = warteschlange.pop(); name !== undefined; name = warteschlange.pop())
      for (const { name: aufruf, position } of aufrufer.get(name) ?? []) {
        const schrift = ersteSchrift.get(aufruf);
        if (!bekannt.has(aufruf) && (schrift === undefined || position < schrift)) {
          bekannt.add(aufruf);
          warteschlange.push(aufruf);
        }
      }
    ergebnis.set(variable, bekannt);
  }
  return ergebnis;
}

function zaehle(text: string, zeichen: string, bis: number): number {
  let n = 0;
  for (let i = text.indexOf(zeichen); i >= 0 && i < bis; i = text.indexOf(zeichen, i + 1)) n++;
  return n;
}

const EFFEKT_BEHAELTER = new RegExp(
  `\\b(?:${[...EFFEKT_BLOECKE].sort().join('|')}|effect_tooltip|\\w+_click)\\s*=\\s*\\{`,
  'g',
);
const ZIEL_VOR =
  /\b(?:set|add_to|subtract_from|multiply|divide|modulo|round|clamp)_(?:temp_)?variable(?:_to_random)?\s*=\s*\{\s*(?:var\s*=\s*)?$/;
const OEFFNER_FENSTER = 160;

function hatNeuschreibung(text: string, start: number, ende: number, vor: RegExp, schreibt: RegExp): boolean {
  const neu = treffer(schreibt, text, start, ende).map(w => w.index);
  if (neu.length === 0) return false;
  let ri = 0;
  let tiefe = 1;
  for (let i = start; i < ende; i++) {
    if (ri < neu.length && neu[ri] === i) {
      if (tiefe === 0) return !liestSichSelbst(text, i, vor);
      ri++;
      if (ri === neu.length) return false;
    }
    const c = text[i];
    if (c === '{') tiefe++;
    else if (c === '}') {
      tiefe--;
      if (tiefe < 0) return false;
    }
  }
  return false;
}

const setzerCache = new WeakMap<Map<string, Set<string>>, RegExp>();

/** A statement that hands one of the declared parameters a value; global, so callers set `lastIndex` themselves. */
function setzerRegex(verbrauch: Map<string, Set<string>>): RegExp {
  let muster = setzerCache.get(verbrauch);
  if (muster === undefined) {
    const namen = [...verbrauch.keys()].sort(vergleich).map(maskiere).join('|');
    muster = new RegExp(
      `\\b(?:set|add_to|subtract_from)_temp_variable\\s*=\\s*\\{\\s*(?:var\\s*=\\s*)?(${namen})\\s*(?:=|value\\s*=)`,
      'g',
    );
    setzerCache.set(verbrauch, muster);
  }
  return muster;
}

const aufrufCache = new Map<string, RegExp>();

function verbraucherAufrufe(variable: string, verbrauch: Map<string, Set<string>>): RegExp {
  let muster = aufrufCache.get(variable);
  if (muster === undefined) {
    const namen = [...(verbrauch.get(variable) ?? [])].sort(vergleich).map(maskiere).join('|');
    muster = new RegExp(`\\b(?:${namen})\\s*=\\s*yes\\b`, 'g');
    aufrufCache.set(variable, muster);
  }
  return muster;
}

function verwaisteSetzer(
  text: string,
  verbrauch: Map<string, Set<string>>,
): { variable: string; ueberschrieben: boolean; zeile: number }[] {
  const setzer = treffer(setzerRegex(verbrauch), text, 0, text.length);
  if (setzer.length === 0) return [];
  const spannen: [number, number][] = [];
  for (const m of text.matchAll(EFFEKT_BEHAELTER)) {
    const auf = m.index + m[0].length - 1;
    const inhalt = block(text, auf);
    if (inhalt !== undefined && inhalt.koerper !== '') spannen.push([auf + 1, inhalt.ende]);
  }
  const funde: { variable: string; ueberschrieben: boolean; zeile: number }[] = [];
  for (const m of setzer) {
    const variable = m[1] ?? '';
    let halterStart = -1;
    let halterEnde = -1;
    for (const [start, ende] of spannen)
      if (start <= m.index && m.index < ende && start > halterStart) {
        halterStart = start;
        halterEnde = ende;
      }
    if (halterStart < 0) continue;
    const { vor, schreibt } = paramMuster(variable);
    const setzerEnde = block(text, m.index)?.ende ?? -1;
    const nachSetzer = m.index + m[0].length;
    if (text.slice(nachSetzer, setzerEnde - 1).trim() === '0') continue;
    const nutzungen = treffer(verbraucherAufrufe(variable, verbrauch), text, nachSetzer, halterEnde).map(c => c.index);
    for (const o of treffer(vor, text, setzerEnde, halterEnde))
      if (!ZIEL_VOR.test(text.slice(Math.max(0, o.index - OEFFNER_FENSTER), o.index))) nutzungen.push(o.index);
    const ueberschrieben =
      nutzungen.length > 0 && hatNeuschreibung(text, nachSetzer, Math.min(...nutzungen), vor, schreibt);
    if (nutzungen.length === 0 || ueberschrieben)
      funde.push({ variable, ueberschrieben, zeile: zeileVon(text, m.index) });
  }
  return funde;
}

const vertragCache = new WeakMap<Lesung, Vertraege & { verbrauch: Map<string, Set<string>> }>();

function vertraege(lesung: Lesung): Vertraege & { verbrauch: Map<string, Set<string>> } {
  let ergebnis = vertragCache.get(lesung);
  if (ergebnis === undefined) {
    const basis = baueVertraege(lesung);
    ergebnis = { ...basis, verbrauch: verbraucher(basis.koerper, basis.deklariert) };
    vertragCache.set(lesung, ergebnis);
  }
  return ergebnis;
}

const AUFRUFER_ORDNER = /^(common|events|history)\/.*\.txt$/;

/** Calls of scripted effects with a contract: the temp variables set before the call and in the setters never read. */
function effektAufrufe(lesung: Lesung): { parameter: Fund[]; tags: Fund[] } {
  const { alle, deklariert, verbrauch } = vertraege(lesung);
  const tags = laenderTags(lesung);
  const parameter: Fund[] = [];
  const einfluss: Fund[] = [];
  const vertragsMuster = new RegExp([...alle.keys()].map(maskiere).join('|'));
  const setzerMuster = new RegExp(setzerRegex(verbrauch).source);
  for (const datei of [...lesung.texte.keys()].filter(d => AUFRUFER_ORDNER.test(d)).sort(vergleich)) {
    const roh = lesung.texte.get(datei) ?? '';
    const mitAufruf = vertragsMuster.test(roh);
    const mitSetzer = roh.includes('_temp_variable') && setzerMuster.test(roh);
    if (!mitAufruf && !mitSetzer) continue;
    const text = ohneTexte(lesung.bereinigt(datei));
    if (mitAufruf && vertragsMuster.test(text)) {
      const rahmen: { bereichsWechsel: boolean; temps: Map<string, string>; tiefe: number }[] = [
        { bereichsWechsel: false, temps: new Map(), tiefe: 0 },
      ];
      for (const [art, zeile, wert, rhs] of zeichen(text)) {
        const oben = rahmen.at(-1);
        if (oben === undefined) break;
        if (art === 'scope_open') rahmen.push({ bereichsWechsel: true, temps: new Map(), tiefe: 0 });
        else if (art === 'plain_open') oben.tiefe++;
        else if (art === 'close') {
          if (oben.tiefe > 0) oben.tiefe--;
          else if (rahmen.length > 1) rahmen.pop();
        } else if (art === 'set_temp' || art === 'add_temp') {
          oben.temps.set(wert, rhs);
          if ((wert === 'tag_index' || wert === 'influence_target') && ungueltigerEinfluss(rhs, tags))
            einfluss.push(
              fund(
                'tag',
                'fehlt',
                `${datei} ${wert} = ${rhs}`,
                { datei, zeile },
                `${wert} = ${rhs} is no country tag or alias`,
              ),
            );
        } else {
          const vertrag = alle.get(wert);
          if (vertrag === undefined) continue;
          const sichtbar = new Set(rahmen.flatMap(r => [...r.temps.keys()]));
          for (const param of vertrag.pflicht)
            if (!sichtbar.has(param))
              parameter.push(
                fund(
                  'effekt-parameter',
                  'fehlt',
                  `${datei} ${wert} ${param}`,
                  { datei, zeile },
                  `${wert} called without temp variable ${param}`,
                ),
              );
        }
      }
    }
    if (mitSetzer)
      for (const { variable, ueberschrieben, zeile } of verwaisteSetzer(text, verbrauch)) {
        const besitzer = [...(deklariert.get(variable) ?? [])].sort(vergleich)[0] ?? '';
        parameter.push(
          fund(
            'effekt-parameter',
            'unbenutzt',
            `${datei} ${variable}`,
            { datei, zeile },
            ueberschrieben
              ? `${variable} is overwritten before ${besitzer} reads it`
              : `${variable} is set and never read (${besitzer})`,
          ),
        );
      }
  }
  return { parameter, tags: einfluss };
}

const effektCache = new WeakMap<Lesung, { parameter: Fund[]; tags: Fund[] }>();
const aufrufe = (lesung: Lesung): { parameter: Fund[]; tags: Fund[] } => {
  let ergebnis = effektCache.get(lesung);
  if (ergebnis === undefined) {
    ergebnis = effektAufrufe(lesung);
    effektCache.set(lesung, ergebnis);
  }
  return ergebnis;
};

const effektParameter: Kennungsart = { art: 'effekt-parameter', pruefe: lesung => aufrufe(lesung).parameter };
const tagArt: Kennungsart = { art: 'tag', pruefe: lesung => aufrufe(lesung).tags };

// ------------------------------------------- localisation of script usages

const SPIELER_ORDNER: readonly { ordner: string; rekursiv: boolean }[] = [
  { ordner: 'common/decisions', rekursiv: true },
  { ordner: 'common/national_focus', rekursiv: false },
  { ordner: 'common/ideas', rekursiv: false },
  { ordner: 'common/military_industrial_organization', rekursiv: true },
  { ordner: 'common/operations', rekursiv: false },
  { ordner: 'common/special_projects', rekursiv: true },
  { ordner: 'common/scripted_diplomatic_actions', rekursiv: false },
  { ordner: 'common/characters', rekursiv: false },
  { ordner: 'common/continuous_focus', rekursiv: false },
  { ordner: 'common/doctrines', rekursiv: true },
  { ordner: 'common/factions', rekursiv: true },
  { ordner: 'common/focus_inlay_windows', rekursiv: false },
  { ordner: 'common/intelligence_agencies', rekursiv: false },
  { ordner: 'common/intelligence_agency_upgrades', rekursiv: true },
  { ordner: 'common/occupation_laws', rekursiv: false },
  { ordner: 'common/raids', rekursiv: false },
  { ordner: 'common/resistance_activity', rekursiv: false },
  { ordner: 'common/technology_sharing', rekursiv: false },
  { ordner: 'common/unit_medals', rekursiv: false },
  { ordner: 'common/wargoals', rekursiv: false },
];
const ANFORDERUNGSBLOECKE = new Set(['available', 'cancel_trigger', 'bypass']);
const TOOLTIP_HUELLEN = new Set(['custom_trigger_tooltip', 'hidden_trigger', 'custom_override_tooltip']);
const TOOLTIP_AUFRUF = new Set(['custom_trigger_tooltip', 'custom_override_tooltip']);
const TOOLTIP_SCHLUESSEL = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const FLAG_NAME = /^[A-Za-z_][A-Za-z0-9_.@]*$/;
const VARIABLEN_EFFEKTE = new Set([
  'set_variable',
  'add_to_variable',
  'subtract_from_variable',
  'multiply_variable',
  'divide_variable',
  'clamp_variable',
]);

type Anforderung =
  { art: 'flag'; typ: string; name: string } | { art: 'tooltip'; schluessel: string; negiert: boolean };

const negativerSchluessel = (knoten: Knoten): string | undefined => {
  const nicht = kindWert(knoten, 'not_tooltip');
  const tooltip = kindWert(knoten, 'tooltip');
  const schluessel = nicht !== undefined && TOOLTIP_SCHLUESSEL.test(nicht) ? nicht : undefined;
  return schluessel ?? (tooltip !== undefined && TOOLTIP_SCHLUESSEL.test(tooltip) ? `${tooltip}_NOT` : undefined);
};

const flagEintrag = (k: Knoten): { typ: string; name: string } | undefined => {
  const m = /^has_(country|global)_flag$/.exec(k.schluessel);
  if (m === null || k.op !== '=') return undefined;
  const name = typeof k.wert === 'string' ? k.wert : kindWert(k, 'flag');
  return name !== undefined && FLAG_NAME.test(name) && !name.includes('@') ? { typ: m[1] ?? '', name } : undefined;
};

/** Requirement lines a scripted trigger renders itself, resolved through the triggers it calls. */
function triggerAnforderungen(lesung: Lesung): Map<string, Anforderung[]> {
  const definitionen = new Map<string, Knoten[]>();
  for (const [datei, baum] of lesung.skripte)
    if (datei.startsWith('common/scripted_triggers/') && datei.endsWith('.txt'))
      for (const k of baum)
        if (typeof k.wert !== 'string' && k.schluessel !== '')
          definitionen.set(k.schluessel, [...(definitionen.get(k.schluessel) ?? []), k]);
  const direkt = new Map<string, { items: Anforderung[]; aufrufe: { name: string; negiert: boolean }[] }>();
  for (const [name, knoten] of definitionen) {
    const items: Anforderung[] = [];
    const ruft: { name: string; negiert: boolean }[] = [];
    for (const k of knoten)
      wandere(kinder(k), (n, umgebung) => {
        if (umgebung.some(u => TOOLTIP_HUELLEN.has(u))) return;
        const negiert = umgebung.filter(u => u === 'NOT').length % 2 === 1;
        const flag = flagEintrag(n);
        if (flag !== undefined) items.push({ art: 'flag', ...flag });
        else if (TOOLTIP_AUFRUF.has(n.schluessel) && n.op === '=' && typeof n.wert !== 'string') {
          const schluessel = negativerSchluessel(n);
          if (schluessel !== undefined) items.push({ art: 'tooltip', schluessel, negiert });
        } else if (
          typeof n.wert === 'string' &&
          (n.wert === 'yes' || n.wert === 'no') &&
          definitionen.has(n.schluessel)
        )
          ruft.push({ name: n.schluessel, negiert: negiert !== (n.wert === 'no') });
      });
    direkt.set(name, { items, aufrufe: ruft });
  }
  const aufgeloest = new Map<string, Anforderung[]>();
  const loese = (name: string, aktiv: ReadonlySet<string>): Anforderung[] => {
    const bekannt = aufgeloest.get(name);
    if (bekannt !== undefined) return bekannt;
    if (aktiv.has(name)) return [];
    const { items, aufrufe: ruft } = direkt.get(name) ?? { items: [], aufrufe: [] };
    const aus = [...items];
    for (const aufruf of ruft)
      for (const item of loese(aufruf.name, new Set([...aktiv, name])))
        aus.push(item.art === 'tooltip' ? { ...item, negiert: item.negiert !== aufruf.negiert } : item);
    aufgeloest.set(name, aus);
    return aus;
  };
  for (const name of direkt.keys()) loese(name, new Set());
  return aufgeloest;
}

function innersterAnspruch(umgebung: readonly string[]): { block: string; negiert: boolean } | undefined {
  let negiert = false;
  for (let i = umgebung.length - 1; i >= 0; i--) {
    const u = umgebung[i] ?? '';
    if (TOOLTIP_HUELLEN.has(u)) return undefined;
    if (ANFORDERUNGSBLOECKE.has(u)) return { block: u, negiert };
    if (u === 'NOT') negiert = !negiert;
  }
  return undefined;
}

const istSpielerDatei = (datei: string): boolean =>
  datei.endsWith('.txt') &&
  SPIELER_ORDNER.some(
    ({ ordner, rekursiv }) =>
      datei.startsWith(`${ordner}/`) && (rekursiv || !datei.slice(ordner.length + 1).includes('/')),
  );

const SCHLUESSEL_ZEILE = /^[ \t]*([\w.-]+)\s*:/gm;

/** Keys of the English localisation, as the old validators read them, plus the vanilla keys the mod reuses. */
function englischeSchluessel(lesung: Lesung): Set<string> {
  const schluessel = new Set(VANILLA_SCHLUESSEL);
  for (const [datei, text] of lesung.oberflaeche)
    if (datei.endsWith('.yml')) for (const m of text.matchAll(SCHLUESSEL_ZEILE)) schluessel.add(m[1] ?? '');
  return schluessel;
}

const KI_TORE = ['visible', 'available', 'allowed'];
const istKiJa = (k: Knoten): boolean => k.schluessel === 'is_ai' && k.op === '=' && k.wert === 'yes';

/** A decision or category that only the AI ever sees: an unconditional `is_ai = yes` in its `visible`, `available` or `allowed`. */
const nurKi = (knoten: Knoten): boolean =>
  kinder(knoten).some(tor => KI_TORE.includes(tor.schluessel) && kinder(tor).some(istKiJa));

/** The script a human player can read a requirement in: without AI-only decisions and `if` branches. */
function ohneKi(knoten: readonly Knoten[], kategorien: ReadonlySet<string>, entscheidungen: boolean): Knoten[] {
  const aus: Knoten[] = [];
  for (const k of knoten) {
    if (typeof k.wert === 'string') {
      aus.push(k);
      continue;
    }
    if (entscheidungen && kategorien.has(k.schluessel)) continue;
    if (
      (k.schluessel === 'if' || k.schluessel === 'else_if') &&
      kinder(k).some(l => l.schluessel === 'limit' && kinder(l).some(istKiJa))
    )
      continue;
    aus.push({ ...k, wert: entscheidungen ? ohneKiEntscheidungen(k, kategorien) : ohneKi(k.wert, kategorien, false) });
  }
  return aus;
}

function ohneKiEntscheidungen(kategorie: Knoten, kategorien: ReadonlySet<string>): Knoten[] {
  return kinder(kategorie)
    .filter(entscheidung => typeof entscheidung.wert === 'string' || !nurKi(entscheidung))
    .map(entscheidung =>
      typeof entscheidung.wert === 'string'
        ? entscheidung
        : { ...entscheidung, wert: ohneKi(entscheidung.wert, kategorien, false) },
    );
}

/** Keys that the engine shows the player: flags and negated trigger tooltips in requirements, tooltips of variable effects. */
export function lokalisierungSkript(lesung: Lesung): Fund[] {
  const art = 'lokalisierung';
  const funde: Fund[] = [];
  const bekannt = englischeSchluessel(lesung);
  const fehlt = (schluessel: string, stelle: Stelle, was: string): void => {
    if (!bekannt.has(schluessel)) funde.push(fund(art, 'fehlt', schluessel, stelle, was));
  };
  const anforderungen = triggerAnforderungen(lesung);
  const kiKategorien = new Set<string>();
  for (const [datei, baum] of lesung.skripte)
    if (datei.startsWith('common/decisions/categories/'))
      for (const k of baum) if (typeof k.wert !== 'string' && nurKi(k)) kiKategorien.add(k.schluessel);
  for (const [datei, baum] of lesung.skripte) {
    if (!datei.endsWith('.txt')) continue;
    if (datei.startsWith('common/') || datei.startsWith('events/'))
      wandere(baum, (k, umgebung) => {
        if (!VARIABLEN_EFFEKTE.has(k.schluessel) || k.op !== '=' || umgebung.includes('hidden_effect')) return;
        const tooltip = kindWert(k, 'tooltip');
        if (tooltip !== undefined && TOOLTIP_SCHLUESSEL.test(tooltip))
          fehlt(tooltip, { datei, zeile: k.zeile }, `tooltip = ${tooltip}`);
      });
    if (istSpielerDatei(datei))
      wandere(
        ohneKi(baum, kiKategorien, datei.startsWith('common/decisions/') && !datei.includes('/categories/')),
        (k, umgebung) => {
          const stelle = { datei, zeile: k.zeile };
          const flag = flagEintrag(k);
          if (flag !== undefined) {
            if (innersterAnspruch(umgebung) !== undefined)
              fehlt(flag.name, stelle, `has_${flag.typ}_flag = ${flag.name} in a requirement`);
          } else if (TOOLTIP_AUFRUF.has(k.schluessel) && k.op === '=' && typeof k.wert !== 'string') {
            const schluessel = negativerSchluessel(k);
            if (schluessel !== undefined && innersterAnspruch(umgebung)?.negiert)
              fehlt(schluessel, stelle, `negated tooltip ${schluessel}`);
          } else if (
            typeof k.wert === 'string' &&
            (k.wert === 'yes' || k.wert === 'no') &&
            anforderungen.has(k.schluessel)
          ) {
            const kontext = innersterAnspruch(umgebung);
            if (kontext === undefined) return;
            const negiert = kontext.negiert !== (k.wert === 'no');
            for (const item of anforderungen.get(k.schluessel) ?? []) {
              if (item.art === 'flag')
                fehlt(item.name, stelle, `has_${item.typ}_flag = ${item.name} via ${k.schluessel}`);
              else if (item.negiert !== negiert)
                fehlt(item.schluessel, stelle, `negated tooltip ${item.schluessel} via ${k.schluessel}`);
            }
          }
        },
      );
    if (datei.startsWith('common/scripted_triggers/'))
      for (const k of baum)
        if (/^DIPLOMACY_[A-Z_]+_ENABLE_TRIGGER$/.test(k.schluessel))
          for (const item of anforderungen.get(k.schluessel) ?? [])
            if (item.art === 'tooltip' && item.negiert)
              fehlt(item.schluessel, { datei, zeile: k.zeile }, `negated tooltip ${item.schluessel}`);
  }
  return funde;
}

export const SKRIPT_ARTEN: readonly Kennungsart[] = [
  flagLand,
  flagGlobal,
  flagStaat,
  eventTarget,
  token,
  effektParameter,
  tagArt,
  define,
];
