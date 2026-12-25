import { pyFloat, re, strip } from '../py.ts';
import { ohneKommentar } from '../quellen.ts';
import { ideaLifecycleNodes } from './baum.ts';
import { iterDecisionSubblocks, RE_FOCUS_ID_IN_BLOCK } from './bloecke.ts';
import type { Fund } from './cleanup-or.ts';
import {
  bisectLeft,
  bisectRight,
  codeForDepth,
  findBraceClose,
  getBlock,
  linesWith,
  outerBlocks,
  type Quelle,
} from './quelle.ts';
import { at, da, wert } from '../da.ts';

const RE_FOCUS_ANY_BLOCK_OPEN = re(String.raw`^\s*(?:focus|shared_focus|joint_focus)\s*=\s*\{`);
const RE_COMPLETE_FOCUS = re(String.raw`\bcomplete_national_focus\s*=\s*([\w-]+)`);
const RE_UNLOCK_FOCUS = re(String.raw`\bunlock_national_focus\s*=\s*([\w-]+)`);
const RE_LOG_FOCUS_TOKEN = re(String.raw`log\s*=\s*"[^"]*\bFocus\s+([\w-]+)`, { ignorecase: true });
const RE_LOG_FOCUS_NAME = re(String.raw`log\s*=\s*"\[GetDateText\]:\s*\[\w+\.(GetName)\]:\s*Focus\b`, {
  ignorecase: true,
});
const STOCK_IDEA_LOG_RE = re(
  String.raw`(?P<prefix>\blog\s*=\s*"\[GetDateText\]: \[[\w.]+\]: )(?:Idea (?P<standard>[\w.-]+) (?:added|removed)|(?:add|remove)(?: idea)? (?P<legacy>[\w.-]+)|(?P<trailing>[\w.-]+) idea added)"`,
);
const DECISION_LOG_FILLER_WORDS = [
  'remove',
  'complete',
  'completed',
  'timeout',
  'cancel',
  'add',
  'effect',
  'complete_effect',
  'remove_effect',
  'timeout_effect',
  'cancel_effect',
];
const FILLER = new Set(DECISION_LOG_FILLER_WORDS);
const RE_LOG_DECISION_MARKER = re(String.raw`log\s*=\s*"[^"]*\b(?:Decision|Mission)\b`, { ignorecase: true });
const RE_NEXT_WORD = re(String.raw`\s+([\w-]+)`);
const FILLER_ALT = [...DECISION_LOG_FILLER_WORDS].sort().join('|');
const RE_LOG_BARE_ID = re(
  String.raw`log\s*=\s*"\[GetDateText\]:\s*\[\w+\.GetName\]:` +
    `(?:\\s+(?:${FILLER_ALT})\\b)*\\s+(?!(?:${FILLER_ALT})\\b)([\\w-]+)\\s*\\"`,
  { ignorecase: true },
);
const RE_BLOCK_ID = re(String.raw`\s*([\w-]+)\s*=\s*\{`);
const RE_EVENT_DEF_OPEN = re(
  String.raw`^(?:country_event|news_event|operative_leader_event|unit_leader_event)\s*=\s*\{`,
);
const RE_EVENT_ID_IN_BLOCK = re(String.raw`^\s*id\s*=\s*([\w.]+)`);
const RE_OPTION_NAME_IN_BLOCK = re(String.raw`^\s*name\s*=\s*([\w.]+)`);
const RE_OPTION_BLOCK_OPEN = re(String.raw`\boption\s*=\s*\{`);
const RE_LOG_EVENT_TOKEN = re(String.raw`log\s*=\s*"[^"]*\bEvent\s+([\w.]+)`, { ignorecase: true });
const RE_LOG_EVENT_OPTION_SUFFIX = re(String.raw`\s+Option\s+([a-zA-Z])\b`, { ignorecase: true });
const RE_LOG_EVENT_EXECUTED_TOKEN = re(String.raw`log\s*=\s*"[^"]*\]:\s*([\w.]+)\s+(?:option\s+)?executed`, {
  ignorecase: true,
});
const RE_LOG_EVENT_BARE_TOKEN = re(
  String.raw`log\s*=\s*"[^"]*\]:\s*((?![vV]\d+\.\d+(?:\.[A-Za-z]\w*)?\")[A-Za-z_]\w*\.\d+(?:\.[A-Za-z]\w*)?)"`,
);
const RE_AI_CHANCE_OPEN = re(String.raw`\bai_chance\s*=\s*\{`);
const RE_AI_MODIFIER_OPEN = re(String.raw`\bmodifier\s*=\s*\{`);
const RE_TRIGGER_BLOCK_OPEN = re(String.raw`\btrigger\s*=\s*\{`);
const RE_AI_ASSIGNMENT = re(String.raw`\b([A-Za-z_]+)\s*=\s*([-A-Za-z0-9_.]+)`);
const RE_NOT_ASSIGN = re(String.raw`\bNOT\s*=`);
const RE_NOT_BLOCK_OPEN = re(String.raw`\bNOT\s*=\s*\{`);

/** (line index, focus id or GetTag, bad token) for each focus log naming another focus or its country by name. */
export function findFocusLogMismatches(src: Quelle): [number, string, string][] {
  const ergebnis: [number, string, string][] = [];
  for (const [start, end] of outerBlocks(src, linesWith(src, 'focus'), i =>
    RE_FOCUS_ANY_BLOCK_OPEN.match(src.zeile(i)),
  )) {
    const code = src.code.slice(start, end);
    const text = code.join('');
    const id = RE_FOCUS_ID_IN_BLOCK.search(text);
    if (!id) continue;
    const fokus = id.g(1);
    const unterdrueckt = new Set([...RE_COMPLETE_FOCUS.alle(text), ...RE_UNLOCK_FOCUS.alle(text)]);
    code.forEach((c, k) => {
      const m = RE_LOG_FOCUS_TOKEN.search(c);
      if (m && m.g(1) !== fokus && !unterdrueckt.has(m.g(1))) ergebnis.push([start + k, fokus, m.g(1)]);
      const name = RE_LOG_FOCUS_NAME.search(c);
      if (name) ergebnis.push([start + k, 'GetTag', name.g(1)]);
    });
  }
  return ergebnis;
}

export function checkFocusLogId(src: Quelle): Fund[] {
  return findFocusLogMismatches(src).map(([zeile, fokus, token]) =>
    fokus === 'GetTag'
      ? [zeile + 1, `focus log names its country with ${token} -- use GetTag so run reports can tell countries apart`]
      : [
          zeile + 1,
          `log references Focus ${token}, but the enclosing focus is ${fokus} -- likely copy-paste; fix the log id`,
        ],
  );
}

/** (line index, idea id, bad token) for each stock on_add/on_remove log naming another idea. */
export function findIdeaLogMismatches(src: Quelle): [number, string, string][] {
  const ergebnis: [number, string, string][] = [];
  if (!src.raw.includes('log')) return ergebnis;
  const besitzer = new Map<number, string>();
  for (const [idee, k] of ideaLifecycleNodes(src)) besitzer.set(k.line - 1, idee);
  const kandidaten = [...besitzer.keys()].sort((a, b) => a - b);
  for (const [start, end] of outerBlocks(src, kandidaten, () => true))
    for (let row = start; row < end; row++) {
      const m = STOCK_IDEA_LOG_RE.search(at(src.code, row));
      if (m === null) continue;
      const token = m.group('standard') ?? m.group('legacy') ?? m.group('trailing');
      if (token !== null && token !== besitzer.get(start)) ergebnis.push([row, wert(besitzer, start), token]);
    }
  return ergebnis;
}

export function checkIdeaLogId(src: Quelle): Fund[] {
  return findIdeaLogMismatches(src).map(([zeile, idee, token]) => [
    zeile + 1,
    `log references idea ${token}, but the enclosing idea is ${idee} -- likely copy-paste; fix the log id`,
  ]);
}

function decisionLogToken(zeile: string): string | null {
  const marker = RE_LOG_DECISION_MARKER.search(zeile);
  if (!marker) return RE_LOG_BARE_ID.search(zeile)?.g(1) ?? null;
  let pos = marker.end();
  for (;;) {
    const m = RE_NEXT_WORD.match(zeile, pos);
    if (!m) return null;
    const token = m.g(1);
    if (FILLER.has(token.toLowerCase())) {
      pos = m.end();
      continue;
    }
    if (zeile.startsWith('[', m.end(1))) return null;
    return token;
  }
}

export function checkDecisionLogId(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of iterDecisionSubblocks(src)) {
    const id = RE_BLOCK_ID.match(src.zeile(start))?.g(1);
    if (!id) continue;
    for (let row = start; row < end; row++) {
      const token = decisionLogToken(at(src.code, row));
      if (token !== null && token !== id)
        funde.push([
          row + 1,
          `log references Decision ${token}, but the enclosing decision is ${id} -- likely copy-paste; fix the log id`,
        ]);
    }
  }
  return funde;
}

/** Option logs citing another option or event id, or the wrong option letter (_iter_event_log_mismatches). */
export function* iterEventLogMismatches(src: Quelle): Generator<[number, string, string, 'id' | 'letter']> {
  const optionen = linesWith(src, 'option');
  for (const [start, end] of outerBlocks(src, linesWith(src, '_event'), i => RE_EVENT_DEF_OPEN.match(src.zeile(i)))) {
    let eventId: string | null = null;
    for (const c of src.code.slice(start, end)) {
      const m = RE_EVENT_ID_IN_BLOCK.match(c);
      if (m) {
        eventId = m.g(1);
        break;
      }
    }
    if (!eventId) continue;
    const innen = optionen.slice(bisectRight(optionen, start), bisectLeft(optionen, end - 1));
    for (const [oStart, oEnd] of outerBlocks(src, innen, j => RE_OPTION_BLOCK_OPEN.search(at(src.code, j)))) {
      let name: string | null = null;
      let tiefe = 0;
      for (let row = oStart; row < oEnd; row++) {
        if (tiefe === 1) {
          const nm = RE_OPTION_NAME_IN_BLOCK.match(at(src.code, row));
          if (nm) {
            name = nm.g(1);
            break;
          }
        }
        tiefe += at(src.delta, row);
      }
      const suffix = name && name.startsWith(`${eventId}.`) ? name.slice(eventId.length + 1) : null;
      for (let row = oStart; row < oEnd; row++) {
        const code = at(src.code, row);
        let eventWort = true;
        let m = RE_LOG_EVENT_TOKEN.search(code);
        if (m === null) {
          eventWort = false;
          m = RE_LOG_EVENT_EXECUTED_TOKEN.search(code) ?? RE_LOG_EVENT_BARE_TOKEN.search(code);
        }
        if (m === null) continue;
        const token = m.g(1);
        if (name && token === name) continue;
        if (token === eventId) {
          if (eventWort) {
            const om = RE_LOG_EVENT_OPTION_SUFFIX.match(code, m.end());
            if (om && suffix && om.g(1).toLowerCase() !== suffix.toLowerCase())
              yield [row, om.g(1), da(name), 'letter'];
          }
          continue;
        }
        if (token.startsWith(`${eventId}.`) && !(name && name.startsWith(`${eventId}.`))) continue;
        if (name) yield [row, token, name, 'id'];
      }
    }
  }
}

export function checkEventLogId(src: Quelle): Fund[] {
  return [...iterEventLogMismatches(src)].map(([row, token, name, art]) =>
    art === 'letter'
      ? [row + 1, `log says Option ${token} but this option's own name is ${name} -- fix the option letter`]
      : [
          row + 1,
          `log references Event ${token}, but this option's own name is ${name} -- likely copy-paste; fix the log id`,
        ],
  );
}

/** Splits one line into pseudo-lines at every brace (_explode_braces). */
export function explodeBraces(zeile: string): string[] {
  const aus: string[] = [];
  let puffer = '';
  for (const c of zeile) {
    puffer += c;
    if (c === '{' || c === '}') {
      aus.push(puffer);
      puffer = '';
    }
  }
  if (strip(puffer)) aus.push(puffer);
  return aus;
}

function* directChildBlocks(zeilen: readonly string[], opener: typeof RE_AI_CHANCE_OPEN): Generator<string[]> {
  const liste = zeilen.length === 1 ? explodeBraces(at(zeilen, 0)) : zeilen;
  let i = 1;
  while (i < liste.length - 1) {
    if (opener.search(ohneKommentar(at(liste, i)))) {
      const [block, weiter] = getBlock(liste, i);
      yield block;
      i = weiter;
    } else if (codeForDepth(at(liste, i)).includes('{')) i = getBlock(liste, i)[1];
    else i++;
  }
}

/** How one ai_chance modifier applies under historical focus plus bankruptcy (_ai_zero_modifier_conditions). */
export function aiZeroModifierConditions(block: readonly string[]): ['zero' | 'add' | 'none', boolean] {
  const code = block.map(ohneKommentar).join(' ');
  if (RE_NOT_ASSIGN.search(code)) return ['none', false];
  const start = code.indexOf('{');
  const ende = code.lastIndexOf('}');
  if (start < 0 || ende <= start) return ['none', false];
  const body = code.slice(start + 1, ende);
  const zuweisungen: [string, string][] = [];
  let cursor = 0;
  for (const m of RE_AI_ASSIGNMENT.finditer(body)) {
    if (strip(body.slice(cursor, m.start()))) return ['none', false];
    zuweisungen.push([m.g(1), m.g(2)]);
    cursor = m.end();
  }
  if (strip(body.slice(cursor))) return ['none', false];
  let faktorNull = false;
  let positivAdd = false;
  let ziel = false;
  let pleite = false;
  for (const [key, wert] of zuweisungen) {
    if (key === 'factor' && ['0', '0.0', '0.00'].includes(wert)) faktorNull = true;
    else if (key === 'add') {
      const zahl = pyFloat(wert);
      if (zahl === null) return ['none', false];
      positivAdd = zahl > 0;
      if (!positivAdd) return ['none', false];
    } else if (key === 'is_historical_focus_on' && wert === 'yes') ziel = true;
    else if (key === 'has_active_mission' && wert === 'bankruptcy_incoming_collapse') {
      ziel = true;
      pleite = true;
    } else return ['none', false];
  }
  if (faktorNull && ziel) return ['zero', pleite];
  if (positivAdd && (ziel || zuweisungen.length === 1)) return ['add', pleite];
  return ['none', false];
}

function optionZeroes(option: readonly string[]): [boolean, boolean] {
  for (const ai of directChildBlocks(option, RE_AI_CHANCE_OPEN)) {
    let null_ = false;
    let pleite = false;
    for (const modifier of directChildBlocks(ai, RE_AI_MODIFIER_OPEN)) {
      const [art, istPleite] = aiZeroModifierConditions(modifier);
      if (art === 'zero') {
        null_ = true;
        pleite = pleite || istPleite;
      } else if (art === 'add') {
        null_ = false;
        pleite = false;
      }
    }
    return [null_, pleite];
  }
  return [false, false];
}

/** Whether the bankruptcy mission sits inside a NOT block in code (_negates_bankruptcy_mission). */
export function negatesBankruptcyMission(code: string): boolean {
  let cursor = 0;
  for (;;) {
    const m = RE_NOT_BLOCK_OPEN.search(code, cursor);
    if (!m) return false;
    const offen = code.indexOf('{', m.start());
    if (code.slice(offen, findBraceClose(code, offen)).includes('has_active_mission = bankruptcy_incoming_collapse'))
      return true;
    cursor = m.end();
  }
}

const optionUnavailable = (option: readonly string[]): boolean =>
  [...directChildBlocks(option, RE_TRIGGER_BLOCK_OPEN)].some(t =>
    negatesBankruptcyMission(t.map(ohneKommentar).join(' ')),
  );

/** Require an eligible AI fallback when bankruptcy disables event spending. */
export function checkEventAiHistoricalBankruptcyFallback(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('bankruptcy_incoming_collapse')) return funde;
  for (const [start, end] of outerBlocks(src, linesWith(src, '_event'), i => RE_EVENT_DEF_OPEN.match(src.zeile(i)))) {
    const block = src.zeilen.slice(start, end);
    let eventId: string | null = null;
    for (const c of src.code.slice(start, end)) {
      const m = RE_EVENT_ID_IN_BLOCK.match(c);
      if (m) {
        eventId = m.g(1);
        break;
      }
    }
    const zustaende: [boolean, boolean][] = [];
    for (const option of directChildBlocks(block, RE_OPTION_BLOCK_OPEN)) {
      const [null_, pleite] = optionZeroes(option);
      zustaende.push([null_ || optionUnavailable(option), pleite]);
    }
    if (eventId && zustaende.length > 0 && zustaende.every(([n]) => n) && zustaende.some(([, p]) => p))
      funde.push([
        start + 1,
        `event ${eventId} gives every AI option factor 0 under historical focus plus bankruptcy -- keep at least one sub-$5 or non-spending fallback eligible`,
      ]);
  }
  return funde;
}
