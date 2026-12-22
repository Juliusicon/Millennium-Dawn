import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { re, sortiert, splitlines } from '../py.ts';
import { alleDateien, liesText, listeDateien, ohneKommentare } from '../quellen.ts';
import { blockBody, codeForDepth, directChildMatches } from './quelle.ts';

const RE_COMPLETE_FOCUS = re(String.raw`\bcomplete_national_focus\s*=\s*([\w-]+)`);
const RE_UNLOCK_FOCUS = re(String.raw`\bunlock_national_focus\s*=\s*([\w-]+)`);
const RE_ACTIVATE_DECISION = re(String.raw`\bactivate_decision\s*=\s*([\w-]+)`);
const RE_SET_NATION_FLAG = re(String.raw`set_country_flag\s*=\s*(?:\{\s*flag\s*=\s*)?(\w+_nation_flag)\b`);
const RE_BLOCK_ENTRY = re(String.raw`(\w+)\s*=\s*\{`);
const RE_ARCHETYPE = re(String.raw`\barchetype\s*=\s*([A-Za-z_]\w*)`);
const RE_TAB_ENTRY = re(String.raw`^\t(\w+)\s*=\s*\{`, { multiline: true });
const RE_WORD_BLOCK_LINE = re(String.raw`^(\w+)\s*=\s*\{`, { multiline: true });
const RE_EVENT_DEFINITION_OPEN = re(String.raw`\b(?:country_event|news_event)\s*=\s*\{`);
const RE_BRACE = re(String.raw`[{}]`);
const RE_EVENT_ID = re(String.raw`\bid\s*=\s*([\w.]+)`);
const RE_EVENT_DEFINITION_MARKER = re(String.raw`\b(?:title|is_triggered_only|option)\s*=`);
const RE_ENUM_OPEN = re(String.raw`\bscript_enum_equipment_bonus_type\s*=\s*\{`);
const RE_NAME = re(String.raw`[A-Za-z_]\w*`);
const RE_IDEA_CATEGORIES = re(String.raw`idea_categories\s*=\s*\{`);
const RE_HIDDEN = re(String.raw`\bhidden\s*=\s*yes\b`);
const RE_SLOT = re(String.raw`\bslot\s*=`);
const RE_CHARACTER_SLOT = re(String.raw`\bcharacter_slot\s*=`);

const lies = (pfad: string): string | null => {
  try {
    return liesText(pfad);
  } catch {
    return null;
  }
};

/** Concatenated text of every .txt directly under the given mod directory (_read_dir_text). */
function dirText(mod: string, ...teile: string[]): string | null {
  const ordner = join(mod, ...teile);
  let namen: string[];
  try {
    namen = sortiert(readdirSync(ordner));
  } catch {
    return null;
  }
  return namen
    .filter(n => n.endsWith('.txt'))
    .flatMap(n => {
      const text = lies(join(ordner, n));
      return text === null ? [] : [text];
    })
    .join('\n');
}

/** Tokens script_enum_equipment_bonus_type accepts, from common/script_enums.txt, or null when unreadable. */
export function readEquipmentBonusEnum(mod: string): Set<string> | null {
  let text: string;
  try {
    text = ohneKommentare(liesText(join(mod, 'common', 'script_enums.txt')).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const m = RE_ENUM_OPEN.search(text);
  return m === null ? null : new Set(RE_NAME.alle(blockBody(text, m.end())));
}

/** Every equipment id the engine ends up with from common/units/equipment/, clones included, or null. */
export function readEquipmentNames(mod: string): Set<string> | null {
  const roh = dirText(mod, 'common', 'units', 'equipment');
  if (roh === null) return null;
  const text = ohneKommentare(roh);
  const declared = new Set<string>();
  const clones = new Map<string, string>();
  for (const block of directChildMatches(text, RE_BLOCK_ENTRY)) {
    const art = block.g(1);
    if (art !== 'equipments' && art !== 'duplicate_archetypes') continue;
    const body = blockBody(text, block.end());
    for (const entry of directChildMatches(body, RE_BLOCK_ENTRY)) {
      declared.add(entry.g(1));
      if (art === 'duplicate_archetypes') {
        const base = RE_ARCHETYPE.search(blockBody(body, entry.end()));
        if (base) clones.set(entry.g(1), base.g(1));
      }
    }
  }
  const alle = new Set(declared);
  for (const [clone, base] of clones)
    for (const name of declared) if (name.startsWith(`${base}_`)) alle.add(clone + name.slice(base.length));
  return alle;
}

/** The ids common/decisions/, common/opinion_modifiers/ and common/modifiers/ define. */
function tabEintraege(mod: string, ordner: string): Set<string> | null {
  const text = dirText(mod, 'common', ordner);
  return text === null ? null : new Set(RE_TAB_ENTRY.alle(text));
}

/** Definition block texts for country_event/news_event in content (_iter_event_definitions). */
export function* iterEventDefinitions(content: string): Generator<string> {
  const blank = splitlines(content).map(codeForDepth).join('\n');
  let blockEnde = 0;
  for (const offen of RE_EVENT_DEFINITION_OPEN.finditer(blank)) {
    if (offen.start() < blockEnde) continue;
    let tiefe = 0;
    for (const klammer of RE_BRACE.finditer(blank, offen.end() - 1)) {
      if (klammer.g() === '{') tiefe++;
      else {
        tiefe--;
        if (tiefe === 0) {
          blockEnde = klammer.end();
          yield blank.slice(offen.start(), blockEnde);
          break;
        }
      }
    }
  }
}

/** Idea categories nobody can pick (hidden, or without slot and character slot), from common/idea_tags/. */
function nonSelectableIdeaCategories(mod: string): Set<string> {
  const namen = new Set<string>();
  for (const datei of listeDateien(join(mod, 'common', 'idea_tags'), ['.txt'], false)) {
    let text: string;
    try {
      text = readFileSync(datei, 'utf8')
        .replace(/\r\n?/g, '\n')
        .replace(/#[^\n]*/g, '');
    } catch {
      continue;
    }
    const m = RE_IDEA_CATEGORIES.search(text);
    if (m === null) continue;
    const [ende, balanciert] = blockEndeOhneText(text, m.end());
    const kategorien = balanciert ? text.slice(m.end(), ende - 1) : text.slice(m.end());
    let pos = 0;
    for (;;) {
      const kat = RE_BLOCK_ENTRY.search(kategorien.slice(pos));
      if (kat === null) break;
      const katStart = pos + kat.end();
      const [katEnde, katBalanciert] = blockEndeOhneText(kategorien, katStart);
      const body = katBalanciert ? kategorien.slice(katStart, katEnde - 1) : kategorien.slice(katStart);
      if (RE_HIDDEN.test(body) || (!RE_SLOT.test(body) && !RE_CHARACTER_SLOT.test(body))) namen.add(kat.g(1));
      pos = katEnde;
    }
  }
  return namen.size > 0 ? namen : new Set(['country', 'hidden_ideas']);
}

function blockEndeOhneText(text: string, start: number): [number, boolean] {
  let tiefe = 1;
  let pos = start;
  for (;;) {
    const zu = text.indexOf('}', pos);
    if (zu === -1) return [text.length, false];
    for (let i = text.indexOf('{', pos); i >= 0 && i < zu; i = text.indexOf('{', i + 1)) tiefe++;
    tiefe--;
    if (tiefe === 0) return [zu + 1, true];
    pos = zu + 1;
  }
}

/** Everything the checks read besides the file they check: the reference sets and the definitions under common/. */
export class Kontext {
  readonly mod: string;
  readonly fokusse: Set<string>;
  readonly entscheidungen: Set<string>;
  readonly nationFlaggen: Set<string>;
  readonly aiDailyAllowlist: Set<string>;
  /** Event id -> definition text, for tests; null reads events/ below the mod. */
  readonly eventBlocks: Map<string, string> | null;

  constructor(
    mod: string,
    refs: { fokusse: Set<string>; entscheidungen: Set<string>; nationFlaggen: Set<string> },
    aiDailyAllowlist: Set<string>,
    eventBlocks: Map<string, string> | null = null,
  ) {
    this.mod = mod;
    this.fokusse = refs.fokusse;
    this.entscheidungen = refs.entscheidungen;
    this.nationFlaggen = refs.nationFlaggen;
    this.aiDailyAllowlist = aiDailyAllowlist;
    this.eventBlocks = eventBlocks;
  }

  #enum?: Set<string> | null;
  #equipment?: Set<string> | null;
  #decisions?: Set<string> | null;
  #opinion?: Set<string> | null;
  #static?: Set<string> | null;
  #ideas?: Set<string>;
  #index?: Map<string, string>;
  readonly #bloecke = new Map<string, Map<string, string>>();

  equipmentBonusEnum(): Set<string> | null {
    if (this.#enum === undefined) this.#enum = readEquipmentBonusEnum(this.mod);
    return this.#enum;
  }
  equipmentNames(): Set<string> | null {
    if (this.#equipment === undefined) this.#equipment = readEquipmentNames(this.mod);
    return this.#equipment;
  }
  decisionIds(): Set<string> | null {
    if (this.#decisions === undefined) this.#decisions = tabEintraege(this.mod, 'decisions');
    return this.#decisions;
  }
  opinionModifierNames(): Set<string> | null {
    if (this.#opinion === undefined) this.#opinion = tabEintraege(this.mod, 'opinion_modifiers');
    return this.#opinion;
  }
  staticModifierNames(): Set<string> | null {
    if (this.#static === undefined) {
      const text = dirText(this.mod, 'common', 'modifiers');
      this.#static = text === null ? null : new Set(RE_WORD_BLOCK_LINE.alle(text));
    }
    return this.#static;
  }
  ideaCategories(): Set<string> {
    this.#ideas ??= nonSelectableIdeaCategories(this.mod);
    return this.#ideas;
  }
  #eventIndex(): Map<string, string> {
    if (this.#index === undefined) {
      const index = new Map<string, string>();
      for (const datei of alleDateien(join(this.mod, 'events'))) {
        if (!datei.endsWith('.txt')) continue;
        const text = lies(datei);
        if (text === null) continue;
        for (const block of iterEventDefinitions(text)) {
          if (!RE_EVENT_DEFINITION_MARKER.search(block)) continue;
          const id = RE_EVENT_ID.search(block);
          if (id && !index.has(id.g(1))) index.set(id.g(1), datei);
        }
      }
      this.#index = index;
    }
    return this.#index;
  }
  /** The definition block text for an event id, or null (_get_event_block). */
  eventBlock(id: string): string | null {
    if (this.eventBlocks !== null) return this.eventBlocks.get(id) ?? null;
    const datei = this.#eventIndex().get(id);
    if (datei === undefined) return null;
    let bloecke = this.#bloecke.get(datei);
    if (bloecke === undefined) {
      bloecke = new Map<string, string>();
      for (const kandidat of iterEventDefinitions(lies(datei) ?? '')) {
        const m = RE_EVENT_ID.search(kandidat);
        if (m && !bloecke.has(m.g(1))) bloecke.set(m.g(1), kandidat);
      }
      this.#bloecke.set(datei, bloecke);
    }
    return bloecke.get(id) ?? null;
  }
}

/** (focus ids, decision ids, nation flags) reached by script anywhere under common/, events/, history/ (_scan_global_refs). */
export function scanGlobalRefs(mod: string): {
  fokusse: Set<string>;
  entscheidungen: Set<string>;
  nationFlaggen: Set<string>;
} {
  const fokusse = new Set<string>();
  const entscheidungen = new Set<string>();
  const nationFlaggen = new Set<string>();
  for (const ordner of ['common', 'events', 'history'])
    for (const datei of listeDateien(join(mod, ordner))) {
      const text = lies(datei);
      if (text === null) continue;
      if (text.includes('complete_national_focus')) for (const f of RE_COMPLETE_FOCUS.alle(text)) fokusse.add(f);
      if (text.includes('unlock_national_focus')) for (const f of RE_UNLOCK_FOCUS.alle(text)) fokusse.add(f);
      if (text.includes('activate_decision')) for (const d of RE_ACTIVATE_DECISION.alle(text)) entscheidungen.add(d);
      if (text.includes('_nation_flag')) for (const n of RE_SET_NATION_FLAG.alle(text)) nationFlaggen.add(n);
    }
  return { fokusse, entscheidungen, nationFlaggen };
}
