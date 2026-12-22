import { join } from 'node:path';
import { pyInt, re } from '../../pruefer/py.ts';
import { listeDateien, ohneKommentare, relativ } from '../../pruefer/quellen.ts';
import { block, liesText, WURZEL, zeileVon } from './skript.ts';

/** The three recurring cadences HOI4 fires on its own. */
export const CADENCES = ['daily', 'weekly', 'monthly'] as const;
export type Cadence = (typeof CADENCES)[number];

/** Effect verbs that fire an event, as `verb = id` or `verb = { id = id ... }`. */
export const EVENT_FIRE_VERBS = [
  'country_event',
  'news_event',
  'state_event',
  'unit_leader_event',
  'operative_leader_event',
] as const;

/** A Paradox script identifier: dotted event ids, `@`-scoped variables, digits. */
export const IDENT = '[A-Za-z_][A-Za-z0-9_.@]*';

const MAX_DEPTH = 40;
const HOOK_RE = re(String.raw`\bon_(daily|weekly|monthly)(?:_([A-Z0-9]{2,4}))?\b\s*=\s*\{`);
const STMT_RE = re(String.raw`${IDENT}\s*=`);
const NAME_RE = re(String.raw`(${IDENT})\s*=\s*\{`);
const ASSIGN_RE = re(String.raw`(${IDENT})\s*=\s*(-?[A-Za-z0-9_.@]+)`);
const ID_RE = re(String.raw`\bid\s*=\s*(${IDENT})`);
const CALL_RE = re(String.raw`(${IDENT})\s*=\s*(?:yes\b|\{)`);
const DAYS_RE = re(String.raw`\bdays\s*=\s*(\d+)`);
const FIRE_BLOCK_RE = EVENT_FIRE_VERBS.map(v => re(String.raw`${v}\s*=\s*\{`));
const FIRE_BARE_RE = EVENT_FIRE_VERBS.map(v => re(String.raw`${v}\s*=\s*(${IDENT})`));
const RANDOM_RE = re(String.raw`random_events\s*=\s*\{`);
const RANDOM_ID_RE = re(String.raw`\d+\s*=\s*(${IDENT})`);
const EVENTS_RE = re(String.raw`\bevents\s*=\s*\{`);
const EVENTS_ID_RE = re(String.raw`\b(${IDENT}\.[A-Za-z0-9_]+)\b`);

/** Rough count of `key = ...` operations (effects and checks) in `body`. */
export const countStatements = (body: string): number => STMT_RE.alle(body).length;

/** `int(value)`, or null where Python raises. */
export function alsInt(value: string | undefined): number | null {
  if (value === undefined) return null;
  try {
    return pyInt(value);
  } catch {
    return null;
  }
}

/** The cadence bucket of a raw day count. */
export function bucketForDays(days: number | null): string {
  if (days === null) return 'other';
  if (days <= 1) return 'daily';
  if (days <= 10) return 'weekly';
  if (days >= 20 && days <= 40) return 'monthly';
  return 'other';
}

/** A path below the mod as the reports print it. */
export const rel = (pfad: string): string => relativ(WURZEL, pfad);

/** `[path, text]` for every readable `.txt` below `<mod>/<subdir>`, sorted by path. */
export function* iterTxt(subdir: string): Generator<[string, string]> {
  for (const pfad of listeDateien(join(WURZEL, subdir))) {
    let text: string;
    try {
      text = liesText(pfad);
    } catch {
      continue;
    }
    yield [pfad, text];
  }
}

/** `[name, body, start]` for each `name = { ... }` that follows the previous block; comments stripped unless `preStripped`. */
export function* topLevelBlocks(text: string, preStripped = false): Generator<[string, string, number]> {
  const clean = preStripped ? text : ohneKommentare(text);
  let pos = 0;
  for (;;) {
    const m = NAME_RE.search(clean, pos);
    if (m === null) return;
    const [body, end] = block(clean, m.end() - 1);
    if (end === -1) return;
    yield [m.g(1), body, m.start()];
    pos = end;
  }
}

/** The scalar `key = value` pairs at brace depth 0 of `body`; the first assignment of a key wins. */
export function depth0Assignments(body: string): Map<string, string> {
  const result = new Map<string, string>();
  let depth = 0;
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if (c === '{') {
      depth++;
      i++;
    } else if (c === '}') {
      depth--;
      i++;
    } else if (depth === 0) {
      const m = ASSIGN_RE.match(body, i);
      if (m === null) i++;
      else {
        if (!result.has(m.g(1))) result.set(m.g(1), m.g(2));
        i = m.end();
      }
    } else i++;
  }
  return result;
}

/** One recurring on_action hook block. */
export interface HookBlock {
  path: string;
  clean: string;
  start: number;
  cadence: Cadence;
  tag: string | null;
  body: string;
}

const istCadence = (s: string): s is Cadence => CADENCES.some(c => c === s);

/** Every recurring `on_<cadence>[_<TAG>] = { ... }` block in common/on_actions. */
export function* iterHookBlocks(): Generator<HookBlock> {
  for (const [path, text] of iterTxt('common/on_actions')) {
    const clean = ohneKommentare(text);
    for (const m of HOOK_RE.finditer(clean)) {
      const cadence = m.g(1);
      const [body, end] = block(clean, m.end() - 1);
      if (end === -1 || !istCadence(cadence)) continue;
      yield { path, clean, start: m.start(), cadence, tag: m.group(2), body };
    }
  }
}

/** Name → body of every scripted_effect; the first definition wins. */
export function indexScriptedEffects(): Map<string, string> {
  const effects = new Map<string, string>();
  for (const [, text] of iterTxt('common/scripted_effects'))
    for (const [name, body] of topLevelBlocks(text)) if (!effects.has(name)) effects.set(name, body);
  return effects;
}

/** Name → `relpath:line` of every scripted_effect definition. */
export function indexEffectLocations(): Map<string, string> {
  const loc = new Map<string, string>();
  for (const [path, text] of iterTxt('common/scripted_effects')) {
    const clean = ohneKommentare(text);
    for (const [name, , start] of topLevelBlocks(clean, true))
      if (!loc.has(name)) loc.set(name, `${rel(path)}:${zeileVon(clean, start).toString()}`);
  }
  return loc;
}

/** One event definition. */
export interface EventInfo {
  type: string;
  file: string;
  line: number;
  body: string;
}

/** Id → definition of every depth-0 `verb = { id = ... }` block in events/; fire stubs never count. */
export function indexEvents(): Map<string, EventInfo> {
  const events = new Map<string, EventInfo>();
  const verbs = new Set<string>(EVENT_FIRE_VERBS);
  for (const [path, text] of iterTxt('events')) {
    const clean = ohneKommentare(text);
    for (const [name, body, start] of topLevelBlocks(clean, true)) {
      if (!verbs.has(name)) continue;
      const idm = ID_RE.search(body);
      if (idm === null || events.has(idm.g(1))) continue;
      events.set(idm.g(1), { type: name, file: rel(path), line: zeileVon(clean, start), body });
    }
  }
  return events;
}

/** The known scripted_effect names `body` calls as `name = yes` or `name = { ... }`, in order of first call. */
export function extractScriptedCalls(body: string, effectNames: ReadonlyMap<string, unknown>): Set<string> {
  const calls = new Set<string>();
  for (const name of CALL_RE.alle(body)) if (effectNames.has(name)) calls.add(name);
  return calls;
}

/** `[event id, days or null]` for every `verb = { id = X ... }` and `verb = X` in `body`. */
export function extractDirectEventFires(body: string): [string, number | null][] {
  const fires: [string, number | null][] = [];
  for (const [i, blockRe] of FIRE_BLOCK_RE.entries()) {
    for (const m of blockRe.finditer(body)) {
      const [inhalt, end] = block(body, m.end() - 1);
      if (end === -1) continue;
      const idm = ID_RE.search(inhalt);
      if (idm === null) continue;
      fires.push([idm.g(1), alsInt(DAYS_RE.search(inhalt)?.g(1))]);
    }
    for (const id of FIRE_BARE_RE[i]?.alle(body) ?? []) fires.push([id, null]);
  }
  return fires;
}

/** Candidate event ids of every `random_events = { weight = id ... }` pool in `body`. */
export function extractRandomEvents(body: string): string[] {
  const candidates: string[] = [];
  for (const m of RANDOM_RE.finditer(body)) {
    const [inhalt, end] = block(body, m.end() - 1);
    if (end !== -1) candidates.push(...RANDOM_ID_RE.alle(inhalt));
  }
  return candidates;
}

/** Event ids of every `events = { id id ... }` list in `body`. */
export function extractPlainEventsBlock(body: string): string[] {
  const ids: string[] = [];
  for (const m of EVENTS_RE.finditer(body)) {
    const [inhalt, end] = block(body, m.end() - 1);
    if (end !== -1) ids.push(...EVENTS_ID_RE.alle(inhalt));
  }
  return ids;
}

interface Expansion {
  reached: Set<string>;
  edges: number;
  height: number | null;
}

/** Caches complete call subtrees across {@link expandEffect} calls. */
export type EffectCache = Map<string, Expansion>;

/** The scripted_effects `name` reaches and the call edges on the way; a callee repeated in one body counts once. */
export function expandEffect(
  name: string,
  effects: ReadonlyMap<string, string>,
  calls: (name: string) => Set<string>,
  cache: EffectCache,
): [Set<string>, number] {
  const stack = new Set<string>();
  const walk = (current: string, remaining: number): Expansion => {
    if (stack.has(current) || remaining < 0 || !effects.has(current))
      return { reached: new Set(), edges: 0, height: null };
    const cached = cache.get(current);
    if (cached !== undefined && (cached.height ?? Infinity) <= remaining) return cached;
    stack.add(current);
    const reached = new Set<string>();
    let edges = 0;
    let height: number | null = 0;
    for (const callee of calls(current)) {
      const child = walk(callee, remaining - 1);
      reached.add(callee);
      for (const r of child.reached) reached.add(r);
      edges += 1 + child.edges;
      if (height !== null) height = child.height === null ? null : Math.max(height, child.height + 1);
    }
    stack.delete(current);
    const result = { reached, edges, height };
    if (height !== null) cache.set(current, result);
    return result;
  };
  const { reached, edges } = walk(name, MAX_DEPTH);
  return [reached, edges];
}

/** Memoised {@link extractScriptedCalls} over the bodies of `effects`. */
export function callsOf(effects: ReadonlyMap<string, string>): (name: string) => Set<string> {
  const memo = new Map<string, Set<string>>();
  return name => {
    let calls = memo.get(name);
    if (calls === undefined) {
      calls = extractScriptedCalls(effects.get(name) ?? '', effects);
      memo.set(name, calls);
    }
    return calls;
  };
}

const IMMEDIATE_RE = re(String.raw`\bimmediate\s*=\s*\{`);

/** The body of the first `immediate = { ... }` inside `body`, or ''. */
export function immediateBlock(body: string): string {
  const m = IMMEDIATE_RE.search(body);
  if (m === null) return '';
  const [inhalt, end] = block(body, m.end() - 1);
  return end === -1 ? '' : inhalt;
}
