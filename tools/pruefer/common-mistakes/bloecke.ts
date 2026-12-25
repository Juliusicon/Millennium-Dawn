import { re, strip, sortiert, type Treffer } from '../py.ts';
import type { Fund } from './cleanup-or.ts';
import type { Kontext } from './kontext.ts';
import { bisectLeft, bisectRight, linesWith, outerBlocks, RE_QUOTED_STRING, type Quelle } from './quelle.ts';
import { at, da } from '../da.ts';

const RE_WHITESPACE_COLLAPSE = re(String.raw`\s+`);
const RE_AVAILABLE_OPEN = re(String.raw`\bavailable\s*=\s*\{`);
const RE_AVAILABLE_ALWAYS_NO = re(String.raw`\bavailable\s*=\s*\{\s*always\s*=\s*no\s*\}`);
const RE_VISIBLE_ALWAYS_NO = re(String.raw`\bvisible\s*=\s*\{\s*always\s*=\s*no\s*\}`);
const RE_BYPASS_OPEN = re(String.raw`\bbypass\s*=\s*\{`);
const RE_DECISION_MARKER = re(
  String.raw`\bcomplete_effect\s*=\s*\{|\bfire_only_once\s*=|\bactivation\s*=\s*\{|\bdays_mission_timeout\s*=`,
);
const RE_DAYS_MISSION_TIMEOUT = re(String.raw`\bdays_mission_timeout\s*=`);
export const RE_FOCUS_ID_IN_BLOCK = re(String.raw`\bid\s*=\s*([\w-]+)`);
const RE_FOCUS_BLOCK_OPEN = re(String.raw`^\s*focus\s*=\s*\{`);
const RE_WILL_LEAD_TO_WAR = re(String.raw`\bwill_lead_to_war_with\b`);
const RE_SCRIPT_TOKEN = re(String.raw`[{}=]|[A-Za-z_][\w:.@]*`);
const RE_EVENT_SEND = re(String.raw`\b(?:country_event|news_event)\s*=\s*(?:\{[^}]*?id\s*=\s*([\w.]+)|([\w.]+))`, {
  dotall: true,
});
const RE_IF_LIMIT_TAG = re(String.raw`\s*limit\s*=\s*\{\s*(?:original_tag|tag)\s*=\s*([A-Z]{2,3})\s*\}`);
const RE_TAG_SCOPE = re(String.raw`^[A-Z]{2,3}$`);
const RE_BLOCK_ID = re(String.raw`\s*([\w-]+)\s*=\s*\{`);
const RE_TOPLEVEL_WORD = re(String.raw`^\w`);
const RE_INDENTED_WORD = re(String.raw`^\s+\w`);
const RE_ALLOWED_OPEN_WB = re(String.raw`\ballowed\s*=\s*\{`);
const RE_DECISION_ALLOWED_DYNAMIC = re(
  String.raw`\b(?:num_of_factories|has_opinion|strength_ratio|has_army_size|has_navy_size|has_political_power|date)\b`,
);
const RE_NOT_EQ = re(String.raw`\bNOT\s*=\s*$`);
const RE_OR_EQ = re(String.raw`\bOR\s*=\s*$`);
const RE_MUTEX_TOKEN = re(String.raw`\{|\}|has_idea\s*=\s*(\w+)`);
const MUTUALLY_EXCLUSIVE_TRIGGERS = ['has_government', 'tag', 'original_tag', 'has_country_leader_ideology'];
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RE_MUTEX_TRIGGER_TOKEN = re(
  String.raw`\{|\}|\b(` +
    [...MUTUALLY_EXCLUSIVE_TRIGGERS]
      .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
      .map(escapeRe)
      .join('|') +
    String.raw`)\s*=\s*([\w.]+)`,
);
const IDEA_TO_MUTEX_GROUP = new Map<string, string>(
  [
    'intervention_isolation',
    'intervention_local_security',
    'intervention_limited_interventionism',
    'intervention_regional_interventionism',
    'intervention_global_interventionism',
  ].map(idee => [idee, 'intervention_doctrine']),
);
const RE_CE_TOKEN = re(String.raw`\{|\}|country_exists\s*=\s*([A-Z]{3})`);
const RE_CE_SCOPE_TAG = re(String.raw`\b([A-Z]{3})\s*=\s*$`);
const CE_LOGIC_TAGS = new Set(['AND', 'OR', 'NOT', 'FOR', 'ALL']);
const RE_CE_STMT = re(String.raw`[=<>]+`);
const RE_CE_TRIGGER_KEY = re(String.raw`\b([a-z][a-zA-Z0-9_@.:]*)\s*[=<>]`);
const RE_CE_BRACE_BLOCK = re(String.raw`\{[^{}]*\}`);
const RE_CE_VAR_BLOCK = re(
  String.raw`\b(?:check_variable|has_variable|is_variable_equals|has_country_flag|has_global_flag)\s*=\s*\{[^{}]*\}`,
);
const CE_DEAD_TAG_SAFE = new Set([
  'has_country_flag',
  'has_global_flag',
  'has_variable',
  'check_variable',
  'is_variable_equals',
]);

const LOGIC_SCOPE_TOKENS = new Set(['AND', 'OR', 'NOT']);
const OWNER_RESET_SCOPE_TOKENS = new Set(['ROOT', 'THIS']);
const FOREIGN_COUNTRY_SCOPE_TOKENS = new Set([
  'FROM',
  'OWNER',
  'create_dynamic_country',
  'owner',
  'random_country',
  'random_other_country',
  'every_country',
  'every_other_country',
  'every_neighbor_country',
  'random_neighbor_country',
  'every_enemy_country',
  'random_enemy_country',
  'every_subject_country',
  'random_subject_country',
]);
const TOOLTIP_SCOPE_OPENERS = new Set(['effect_tooltip', 'custom_effect_tooltip']);
const EVENT_CHAIN_MAX_DEPTH = 3;

const normiert = (zeilen: readonly string[]): string => RE_WHITESPACE_COLLAPSE.sub(' ', zeilen.join(''));

/** Flag available = { always = no } on a focus with no bypass and no script that completes or unlocks it. */
export function checkFocusAvailableAlwaysNo(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of outerBlocks(src, linesWith(src, 'focus'), i => RE_FOCUS_BLOCK_OPEN.match(src.zeile(i)))) {
    const block = src.zeilen.slice(start, end);
    const norm = normiert(block);
    if (!RE_AVAILABLE_ALWAYS_NO.search(norm)) continue;
    const id = RE_FOCUS_ID_IN_BLOCK.search(norm)?.g(1) ?? null;
    if (RE_BYPASS_OPEN.search(norm) || (id && k.fokusse.has(id))) continue;
    const p = block.findIndex(z => RE_AVAILABLE_OPEN.search(z));
    if (p >= 0)
      funde.push([
        start + p + 1,
        'available = { always = no } with no bypass, complete_national_focus, or unlock_national_focus -- focus is permanently unreachable; add a bypass block or reach it via complete/unlock_national_focus',
      ]);
  }
  return funde;
}

export type Rahmen = 'neutral' | 'reset' | 'foreign' | 'tooltip' | 'inapplicable';

/** How a `<opener> = { ... }` block changes the country scope (_scope_frame_kind). */
export function scopeFrameKind(opener: string | null, ownerTag: string | null = null): Rahmen {
  if (opener === null || LOGIC_SCOPE_TOKENS.has(opener)) return 'neutral';
  if (OWNER_RESET_SCOPE_TOKENS.has(opener) || (ownerTag && opener === ownerTag)) return 'reset';
  if (FOREIGN_COUNTRY_SCOPE_TOKENS.has(opener)) return 'foreign';
  if (opener.startsWith('var:') || opener.startsWith('event_target:')) return 'foreign';
  if (RE_TAG_SCOPE.match(opener)) return 'foreign';
  return 'neutral';
}

function focusOwnerTag(code: readonly string[]): string | null {
  const m = RE_FOCUS_ID_IN_BLOCK.search(code.join(''));
  if (m) {
    const praefix = at(m.g(1).split('_', 1), 0);
    if (RE_TAG_SCOPE.match(praefix)) return praefix;
  }
  return null;
}

function scopeIsOwner(stapel: readonly Rahmen[]): boolean {
  if (stapel.includes('tooltip') || stapel.includes('inapplicable')) return false;
  for (let i = stapel.length - 1; i >= 0; i--) {
    if (stapel[i] === 'foreign') return false;
    if (stapel[i] === 'reset') return true;
  }
  return true;
}

/** True if create_wargoal/declare_war_on fires at the owner's scope (_war_at_scope). */
function warAtScope(text: string, ownerTag: string | null): boolean {
  const stapel: Rahmen[] = [];
  const opener: [string | null, boolean][] = [];
  const vorherOwnerIf = new Map<number, boolean>();
  let letztes: string | null = null;
  let offen: string | null = null;
  for (const m of RE_SCRIPT_TOKEN.finditer(text)) {
    const tok = m.g();
    if (tok === '=') offen = letztes;
    else if (tok === '{') {
      const o = offen;
      let limit: Treffer | null = null;
      if (o === 'if' || o === 'else_if') limit = RE_IF_LIMIT_TAG.match(text.slice(m.end()));
      const blockiert = (o === 'else' || o === 'else_if') && Boolean(vorherOwnerIf.get(stapel.length));
      const ownerIf = Boolean(limit && ownerTag === limit.g(1)) || blockiert;
      const unmoeglich = Boolean(limit && ownerTag !== limit.g(1)) || blockiert;
      stapel.push(unmoeglich ? 'inapplicable' : scopeFrameKind(o, ownerTag));
      opener.push([o, ownerIf]);
      vorherOwnerIf.delete(stapel.length - 1);
      offen = null;
      letztes = null;
    } else if (tok === '}') {
      if (stapel.length > 0) {
        stapel.pop();
        const [o, ownerIf] = da(opener.pop());
        vorherOwnerIf.set(stapel.length, o === 'if' || o === 'else_if' ? ownerIf : false);
      }
      offen = null;
      letztes = null;
    } else {
      if ((tok === 'create_wargoal' || tok === 'declare_war_on') && scopeIsOwner(stapel)) return true;
      letztes = tok;
      offen = null;
    }
  }
  return false;
}

/** Event ids a block sends while scoped to the focus owner's country (_owner_scope_event_sends). */
function ownerScopeEventSends(text: string, ownerTag: string | null): string[] {
  const blank = RE_QUOTED_STRING.sub('""', text);
  const offen = [...RE_EVENT_SEND.finditer(blank)]
    .map(m => [m.group(1) ?? m.group(2) ?? '', m.start()] as const)
    .sort((a, b) => a[1] - b[1]);
  const gefunden: string[] = [];
  if (offen.length === 0) return gefunden;
  const stapel: Rahmen[] = [];
  let letztes: string | null = null;
  let oeffner: string | null = null;
  let idx = 0;
  for (const t of RE_SCRIPT_TOKEN.finditer(blank)) {
    while (idx < offen.length && at(offen, idx)[1] < t.start()) {
      if (scopeIsOwner(stapel)) gefunden.push(at(offen, idx)[0]);
      idx++;
    }
    const tok = t.g();
    if (tok === '=') oeffner = letztes;
    else if (tok === '{') {
      stapel.push(
        oeffner !== null && TOOLTIP_SCOPE_OPENERS.has(oeffner) ? 'tooltip' : scopeFrameKind(oeffner, ownerTag),
      );
      oeffner = null;
      letztes = null;
    } else if (tok === '}') {
      stapel.pop();
      oeffner = null;
      letztes = null;
    } else {
      letztes = tok;
      oeffner = null;
    }
  }
  while (idx < offen.length) {
    if (scopeIsOwner(stapel)) gefunden.push(at(offen, idx)[0]);
    idx++;
  }
  return [...new Set(gefunden)];
}

/** Follows a sent event and its chained sends for owner-scope war; the chain down to the war, or null. */
export function eventChainLeadsToWar(
  id: string,
  ownerTag: string | null,
  k: Kontext,
  gesehen: ReadonlySet<string> = new Set(),
  tiefe = 0,
): string[] | null {
  if (tiefe > EVENT_CHAIN_MAX_DEPTH || gesehen.has(id)) return null;
  const weiter = new Set([...gesehen, id]);
  const block = k.eventBlock(id);
  if (!block) return null;
  if (warAtScope(block, ownerTag)) return [id];
  for (const gesendet of ownerScopeEventSends(block, ownerTag)) {
    const kette = eventChainLeadsToWar(gesendet, ownerTag, k, weiter, tiefe + 1);
    if (kette) return [id, ...kette];
  }
  return null;
}

/** Flag focus blocks that lead to war (directly or through sent events) without will_lead_to_war_with. */
export function checkFocusMissingWarHint(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of outerBlocks(src, linesWith(src, 'focus'), i => RE_FOCUS_BLOCK_OPEN.match(src.zeile(i)))) {
    const code = src.code.slice(start, end);
    if (code.some(c => RE_WILL_LEAD_TO_WAR.search(c))) continue;
    const focusId = RE_FOCUS_ID_IN_BLOCK.search(code.join(''))?.g(1) ?? '<unknown>';
    const text = code.join('\n');
    if (
      (text.includes('create_wargoal') || text.includes('declare_war_on')) &&
      warAtScope(RE_QUOTED_STRING.sub('""', text), focusOwnerTag(code))
    ) {
      funde.push([
        start + 1,
        `Focus ${focusId} has create_wargoal but no will_lead_to_war_with -- add will_lead_to_war_with = TAG so the AI prepares for war`,
      ]);
      continue;
    }
    const ownerTag = focusOwnerTag(code);
    for (const gesendet of ownerScopeEventSends(text, ownerTag)) {
      const kette = eventChainLeadsToWar(gesendet, ownerTag, k);
      if (kette) {
        funde.push([
          start + 1,
          `Focus ${focusId} sends event ${kette.join(' -> ')} leading to war but has no will_lead_to_war_with -- add will_lead_to_war_with = TAG so the AI prepares for war`,
        ]);
        break;
      }
    }
  }
  return funde;
}

function* iterMutexConflicts(
  codes: readonly string[],
  zeilen: readonly number[],
  muster: { finditer(text: string): Iterable<Treffer> },
  eintrag: (m: Treffer) => readonly [string, string] | null,
): Generator<[number, string, Set<string>, boolean]> {
  const stapel: [string, Map<string, [number, string][]>][] = [['', new Map<string, [number, string][]>()]];
  for (const row of zeilen) {
    const code = at(codes, row);
    if (!strip(code)) continue;
    let letztesEnde = 0;
    for (const m of muster.finditer(code)) {
      const tok = m.g();
      if (tok === '{') stapel.push([code.slice(letztesEnde, m.start()), new Map<string, [number, string][]>()]);
      else if (tok === '}' && stapel.length > 1) {
        const [vorher, gruppen] = da(stapel.pop());
        if (gruppen.size > 0 && !RE_OR_EQ.search(vorher)) {
          const istNot = RE_NOT_EQ.search(vorher) !== null;
          for (const [gruppe, eintraege] of gruppen) {
            const werte = new Set(eintraege.map(([, w]) => w));
            if (werte.size > 1) yield [at(eintraege, 0)[0], gruppe, werte, istNot];
          }
        }
      } else if (tok !== '}') {
        const e = eintrag(m);
        if (e !== null) {
          const gruppen = at(stapel, stapel.length - 1)[1];
          gruppen.set(e[0], [...(gruppen.get(e[0]) ?? []), [row + 1, e[1]]]);
        }
      }
      letztesEnde = m.end();
    }
  }
}

const vereinigt = (a: readonly number[], b: readonly number[]): number[] =>
  [...new Set([...a, ...b])].sort((x, y) => x - y);

/** Flag blocks with multiple values of a single-valued trigger at the same AND depth. */
export function checkMutuallyExclusiveContradictions(src: Quelle): Fund[] {
  if (MUTUALLY_EXCLUSIVE_TRIGGERS.every(t => src.raw.split(t).length - 1 < 2)) return [];
  const funde: Fund[] = [];
  const zeilen = vereinigt(src.braceLines, linesWith(src, ...MUTUALLY_EXCLUSIVE_TRIGGERS));
  for (const [zeile, trigger, werte, istNot] of iterMutexConflicts(src.depthCode, zeilen, RE_MUTEX_TRIGGER_TOKEN, m => [
    m.g(1),
    m.g(2),
  ])) {
    const text = sortiert(werte).join(', ');
    funde.push([
      zeile,
      istNot
        ? `NOT = { } contains multiple '${trigger}' values (${text}) -- always true since a country has only one ${trigger}; use separate NOT blocks or NOT = { OR = { ... } }`
        : `multiple '${trigger}' values in same AND block (${text}) -- always false since a country has only one ${trigger}; wrap in OR = { } to match any`,
    ]);
  }
  return funde;
}

/** Flag NOT/AND blocks holding two has_idea checks from one mutually exclusive idea group. */
export function checkHasIdeaMutexInNotBlock(src: Quelle): Fund[] {
  if (![...IDEA_TO_MUTEX_GROUP.keys()].some(idee => src.raw.includes(idee))) return [];
  const funde: Fund[] = [];
  const zeilen = vereinigt(src.braceLines, linesWith(src, 'has_idea'));
  for (const [zeile, gruppe, ideen, istNot] of iterMutexConflicts(src.code, zeilen, RE_MUTEX_TOKEN, m => {
    const idee = m.g(1);
    const g = IDEA_TO_MUTEX_GROUP.get(idee);
    return g === undefined ? null : [g, idee];
  })) {
    const text = sortiert(ideen).join(', ');
    funde.push([
      zeile,
      istNot
        ? `NOT = { } contains multiple ${gruppe} ideas (${text}) -- always true since they're mutually exclusive; use NOT = { OR = { ... } } or separate NOT blocks per idea`
        : `AND block contains multiple ${gruppe} ideas (${text}) -- always false since they're mutually exclusive; wrap in OR = { } to match any`,
    ]);
  }
  return funde;
}

function ceBlankNested(text: string, muster: { sub(e: string, t: string): string }): string {
  for (;;) {
    const neu = muster.sub(' ', text);
    if (neu === text) return text;
    text = neu;
  }
}

interface CeRahmen {
  istOr: boolean;
  istNot: boolean;
  tag: string;
  zeile: number;
  kinder: [number, string, string][];
  texte: string[];
}

/** Flag an AND block with both NOT = { country_exists = TAG } and a TAG = { ... } scope switch. */
export function checkCountryExistsScopeContradiction(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('country_exists')) return funde;
  const stapel: CeRahmen[] = [{ istOr: false, istNot: false, tag: '', zeile: 0, kinder: [], texte: [] }];
  const oben = (): CeRahmen => at(stapel, stapel.length - 1);
  src.depthCode.forEach((code, i) => {
    if (!strip(code)) return;
    if (!code.includes('{') && !code.includes('}') && !code.includes('country_exists')) {
      oben().texte.push(code);
      return;
    }
    let letztesEnde = 0;
    for (const m of RE_CE_TOKEN.finditer(code)) {
      const tok = m.g();
      const vorher = code.slice(letztesEnde, m.start());
      oben().texte.push(vorher);
      if (tok === '{') {
        const istNot = vorher.includes('NOT') && RE_NOT_EQ.search(vorher) !== null;
        const istOr = vorher.includes('OR') && RE_OR_EQ.search(vorher) !== null;
        let tag = '';
        if (!istNot && !istOr) {
          const sm = RE_CE_SCOPE_TAG.search(vorher);
          if (sm && !CE_LOGIC_TAGS.has(sm.g(1))) tag = sm.g(1);
        }
        stapel.push({ istOr, istNot, tag, zeile: i + 1, kinder: [], texte: [] });
      } else if (tok === '}') {
        const r = stapel.length > 1 ? da(stapel.pop()) : null;
        if (r !== null) {
          const blockText = r.texte.join(' ');
          oben().texte.push(`{ ${blockText} }`);
          const eltern = oben().kinder;
          if (r.istNot && !r.istOr) {
            const ce = r.kinder.filter(([, art]) => art === 'country_exists');
            const direkt = ceBlankNested(blockText, RE_CE_BRACE_BLOCK);
            if (RE_CE_STMT.alle(direkt).length + ce.length <= 1)
              for (const [z, , t] of ce) eltern.push([z, 'not_country_exists', t]);
          } else if (r.tag && !r.istOr) {
            const schluessel = RE_CE_TRIGGER_KEY.alle(ceBlankNested(blockText, RE_CE_VAR_BLOCK));
            if (schluessel.length > 0 && !schluessel.every(s => CE_DEAD_TAG_SAFE.has(s)))
              eltern.push([r.zeile, 'scope_switch', r.tag]);
          } else if (!r.istOr) {
            const scopes = new Set(r.kinder.filter(([, art]) => art === 'scope_switch').map(([, , t]) => t));
            for (const [z, art, t] of r.kinder)
              if (art === 'not_country_exists' && scopes.has(t))
                funde.push([
                  z,
                  `AND block has NOT = { country_exists = ${t} } alongside a ${t} = { ... } scope switch -- always false (the scope fails when ${t} is absent, the NOT is only true then); use OR = { ... } to match either condition`,
                ]);
          }
        }
      } else oben().kinder.push([i + 1, 'country_exists', m.g(1)]);
      letztesEnde = m.end();
    }
    oben().texte.push(code.slice(letztesEnde));
  });
  return funde;
}

/** (start, end) for each decision sub-block: one level inside each column-0 category block. */
export function* iterDecisionSubblocks(src: Quelle): Generator<[number, number]> {
  const klammern = src.braceLines;
  for (const [katStart, katEnde] of outerBlocks(
    src,
    klammern,
    i => RE_TOPLEVEL_WORD.match(src.zeile(i)) !== null && at(src.code, i).includes('{'),
  )) {
    const innen = klammern.slice(bisectRight(klammern, katStart), bisectLeft(klammern, katEnde - 1));
    for (const [start, end] of outerBlocks(
      src,
      innen,
      j => RE_INDENTED_WORD.match(src.zeile(j)) !== null && at(src.code, j).includes('{'),
    ))
      yield [start, end];
  }
}

/** Flag available = { always = no } in decisions with no completion mechanism. */
export function checkDecisionAvailableAlwaysNo(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of iterDecisionSubblocks(src)) {
    const block = src.zeilen.slice(start, end);
    const norm = normiert(block);
    const id = RE_BLOCK_ID.match(src.zeile(start))?.g(1) ?? null;
    if (
      RE_DECISION_MARKER.search(norm) &&
      RE_AVAILABLE_ALWAYS_NO.search(norm) &&
      !RE_VISIBLE_ALWAYS_NO.search(norm) &&
      !RE_DAYS_MISSION_TIMEOUT.search(norm) &&
      (id === null || !k.entscheidungen.has(id))
    ) {
      const p = block.findIndex(z => RE_AVAILABLE_OPEN.search(z));
      if (p >= 0)
        funde.push([
          start + p + 1,
          'available = { always = no } without visible = { always = no } -- add visible = { always = no } for script-triggered decisions, or set a real available condition',
        ]);
    }
  }
  return funde;
}

/** Flag dynamic triggers inside decision allowed blocks (allowed is evaluated once at game start). */
export function checkDecisionAllowedDynamic(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of iterDecisionSubblocks(src)) {
    if (!RE_DECISION_MARKER.search(normiert(src.zeilen.slice(start, end)))) continue;
    let imAllowed = false;
    let tiefe = 0;
    for (let row = start; row < end; row++) {
      const code = at(src.code, row);
      const delta = at(src.opens, row) - at(src.closes, row);
      if (!imAllowed) {
        if (RE_ALLOWED_OPEN_WB.search(code) && !code.includes('allowed_civil_war')) {
          imAllowed = true;
          tiefe = delta;
        }
      } else tiefe += delta;
      if (imAllowed) {
        const t = RE_DECISION_ALLOWED_DYNAMIC.search(code);
        if (t) {
          const trigger = t.g();
          funde.push([
            row + 1,
            `dynamic trigger '${trigger}' in decision allowed block -- allowed is evaluated once at game start; move to available`,
          ]);
        }
        if (tiefe <= 0) imAllowed = false;
      }
    }
  }
  return funde;
}
