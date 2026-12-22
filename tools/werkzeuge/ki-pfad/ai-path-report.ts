import { relative } from 'node:path';
import { parseArgs } from 'node:util';
import { PARTY_SLOT_NAMES } from '../../pruefer/common-mistakes/baum.ts';
import { konfigEintraege } from '../../pruefer/konfig.ts';
import { floatRepr, pyFloat, pyInt, re, rstrip, sortiert, vergleiche, type Re } from '../../pruefer/py.ts';
import { ohneKommentare } from '../../pruefer/quellen.ts';
import {
  aussagen,
  dateiname,
  dateienIn,
  finde,
  findeRueckwaerts,
  fokusBloecke,
  fokusDatei,
  istDatei,
  KeinFokus,
  liesRoh,
  liesSkript,
  ohneTexte,
  passendeKlammer,
  pfad,
  zeileVon,
} from './skript.ts';

const RANDOM_PATH_EXEMPT_TAGS = konfigEintraege('ai_path_report', 'random_path_exempt_tags');

const SECTIONS = ['rule', 'wiring', 'owners', 'matrix', 'graph', 'plans', 'rewards', 'mechanics', 'government'];
const DANGER_EFFECTS = [
  'delete_unit',
  'change_tag',
  'change_tag_from',
  'start_civil_war',
  'annex_country',
  'puppet',
  'set_politics',
  'drop_cosmetic_tag',
];
const GUARD_TOKENS = ['can_staff_an_', 'bankruptcy_incoming_collapse', 'ai_is_threatened'];
type Datum = readonly [number, number, number];
const BOOKMARK_DATES: Datum[] = [
  [2016, 1, 2],
  [2017, 1, 1],
];
const START_YEAR = 2000;
const TIMELINE_MIN_DATES = 3;
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const TOP_BLOCK = re(String.raw`^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{`, { multiline: true });
const ID_LINE = re(String.raw`^[ \t]*id\s*=\s*(\S+)`, { multiline: true });
const LOC_KEY = re(String.raw`^\s*([A-Za-z_][A-Za-z0-9_]*):\s*\d*\s*"(.*)"\s*$`);
const YEAR = re(String.raw`\b(19|20)\d{2}\b`);
const HIGHLIGHT = re('§.*?§!');
const LOC_SCOPE = re(String.raw`\[[^\]]*\]`);
const SENTENCE_END = re(String.raw`[.!?](?=\s|$)`);
const STATE_BLOCK = re(String.raw`^[ \t]*\d+\s*=\s*\{`, { multiline: true });
const IDENTIFIER = re('[A-Za-z_][A-Za-z0-9_]*');
const REMOVE_IDEA = re(String.raw`remove_ideas?\s*=\s*(\{[^{}]*\}|[A-Za-z_][A-Za-z0-9_]*)`);
const REMOVE_DYNAMIC = re(String.raw`remove_dynamic_modifier\s*=\s*\{[^{}]*?modifier\s*=\s*([A-Za-z_][A-Za-z0-9_]*)`);
const ADD_TO_VARIABLE = re(String.raw`add_to_variable\s*=\s*\{\s*(?:var\s*=\s*)?([A-Za-z_][A-Za-z0-9_.:^]*)`);
const MODIFIER_NAME = re(String.raw`modifier\s*=\s*([A-Za-z_][A-Za-z0-9_]*)`);
const AI_BLOCKED = re(String.raw`is_ai\s*=\s*no\b`);
const PARTY_GATE = re(String.raw`[a-z_]+_in_power(?:_or_coalition)?\Z`);
const IDEA_KEYWORDS = new Set(['idea', 'ideas']);
const DANGER_RE = new Map(DANGER_EFFECTS.map(e => [e, re(String.raw`\b${e}\s*=`)]));
const DATE = re(String.raw`(\d{4})\.(\d{1,2})\.(\d{1,2})`);
const ROSTER_DATE = re(String.raw`date\s*<\s*(\d{4}\.\d{1,2}\.\d{1,2})`);
const WALKER_DATE = re(String.raw`date\s*>\s*(\d{4}\.\d{1,2}\.\d{1,2})`);
const COUNTRY_EVENT = re(String.raw`country_event\s*=\s*\{`);

type Wahr = boolean | null;
type Expr =
  | { art: 'and' | 'or'; kinder: Expr[] }
  | { art: 'not'; kind: Expr }
  | { art: 'flag' | 'call'; name: string }
  | { art: 'hist'; an: boolean }
  | { art: 'unknown' };
type Trigger = Map<string, Expr>;
const UNBEKANNT: Expr = { art: 'unknown' };

const istPfadFlag = (name: string, tag: string): boolean => name.startsWith(`${tag}_`) && name.endsWith('_FOCUS_PATH');
const pfadTriggerMuster = new Map<string, Re>();
function istPfadTrigger(name: string, tag: string): boolean {
  let muster = pfadTriggerMuster.get(tag);
  if (muster === undefined) {
    muster = re(String.raw`${tag}_ai_[a-z0-9_]+\Z`);
    pfadTriggerMuster.set(tag, muster);
  }
  return muster.match(name) !== null;
}

function parseExpr(body: string, tag: string): { art: 'and'; kinder: Expr[] } {
  return { art: 'and', kinder: [...aussagen(body)].map(([k, w, b]) => parseStatement(k, w, b, tag)) };
}

function parseStatement(key: string, scalar: string | null, block: string | null, tag: string): Expr {
  if (block !== null) {
    if (key === 'OR') return { art: 'or', kinder: parseExpr(block, tag).kinder };
    if (key === 'AND' || key === 'hidden_trigger' || key === 'custom_trigger_tooltip') return parseExpr(block, tag);
    if (key === 'NOT') return { art: 'not', kind: parseExpr(block, tag) };
    return UNBEKANNT;
  }
  if (scalar === null) return UNBEKANNT;
  if (key === 'has_global_flag') return istPfadFlag(scalar, tag) ? { art: 'flag', name: scalar } : UNBEKANNT;
  if (key === 'is_historical_focus_on') return { art: 'hist', an: scalar === 'yes' };
  if (istPfadTrigger(key, tag)) {
    const knoten: Expr = { art: 'call', name: key };
    return scalar === 'yes' ? knoten : { art: 'not', kind: knoten };
  }
  return UNBEKANNT;
}

function evaluate(
  expr: Expr,
  flag: string | null,
  historical: boolean,
  triggers: Trigger,
  seen: ReadonlySet<string> = new Set(),
): Wahr {
  switch (expr.art) {
    case 'flag':
      return flag === expr.name;
    case 'hist':
      return historical === expr.an;
    case 'unknown':
      return null;
    case 'call': {
      const ziel = triggers.get(expr.name);
      if (seen.has(expr.name) || ziel === undefined) return null;
      return evaluate(ziel, flag, historical, triggers, new Set([...seen, expr.name]));
    }
    case 'not': {
      const innen = evaluate(expr.kind, flag, historical, triggers, seen);
      return innen === null ? null : !innen;
    }
    case 'and':
    case 'or': {
      const werte = expr.kinder.map(k => evaluate(k, flag, historical, triggers, seen));
      if (expr.art === 'or') {
        if (werte.includes(true)) return true;
        return werte.includes(null) ? null : false;
      }
      if (werte.includes(false)) return false;
      return werte.includes(null) ? null : true;
    }
  }
}

function expandTrigger(name: string, triggers: Trigger, seen: ReadonlySet<string> = new Set()): Set<string> {
  const ziel = triggers.get(name);
  const tokens = new Set<string>();
  if (ziel === undefined || seen.has(name)) return tokens;
  for (const token of exprTokens(ziel)) {
    tokens.add(token);
    for (const t of expandTrigger(token, triggers, new Set([...seen, name]))) tokens.add(t);
  }
  return tokens;
}

function* exprTokens(expr: Expr): Generator<string> {
  if (expr.art === 'flag' || expr.art === 'call') yield expr.name;
  else if (expr.art === 'not') yield* exprTokens(expr.kind);
  else if (expr.art === 'and' || expr.art === 'or') for (const k of expr.kinder) yield* exprTokens(k);
}

function loadPathTriggers(root: string, tag: string): Trigger {
  const triggers: Trigger = new Map();
  for (const datei of dateienIn(pfad(root, 'common', 'scripted_triggers'))) {
    const text = liesSkript(datei);
    for (const m of TOP_BLOCK.finditer(text)) {
      if (!istPfadTrigger(m.g(1), tag)) continue;
      const zu = passendeKlammer(text, m.end() - 1);
      if (zu === -1) continue;
      triggers.set(m.g(1), parseExpr(text.slice(m.end(), zu), tag));
    }
  }
  return triggers;
}

interface Modifier {
  op: string;
  value: number;
  expr: Expr;
  tokens: string[];
  guard: boolean;
}

const pfadBezogen = (m: Modifier): boolean => m.tokens.length > 0 && !m.guard;

interface Focus {
  id: string;
  prereqGroups: string[][];
  mutex: string[];
  gates: string[];
  partyGates: string[];
  alwaysOff: boolean;
  base: number;
  hasAiWillDo: boolean;
  modifiers: Modifier[];
  dangers: string[];
  cures: string[];
}

function ownerTokens(focus: Focus): string[] {
  for (const m of focus.modifiers) if (pfadBezogen(m) && m.value > 1) return m.tokens;
  return [];
}

function buildFocus(id: string, body: string, tag: string): Focus {
  const focus: Focus = {
    id,
    prereqGroups: [],
    mutex: [],
    gates: [],
    partyGates: [],
    alwaysOff: false,
    base: 1,
    hasAiWillDo: false,
    modifiers: [],
    dangers: [],
    cures: [],
  };
  const fokusWerte = (block: string): string[] =>
    [...aussagen(block)].flatMap(([k, w]) => (k === 'focus' && w !== null ? [w] : []));
  for (const [key, , block] of aussagen(body)) {
    if (block === null) continue;
    if (key === 'prerequisite') {
      const gruppe = fokusWerte(block);
      if (gruppe.length > 0) focus.prereqGroups.push(gruppe);
    } else if (key === 'mutually_exclusive') focus.mutex.push(...fokusWerte(block));
    else if (key === 'available' || key === 'allow_branch') readGates(block, focus);
    else if (key === 'ai_will_do') {
      focus.hasAiWillDo = true;
      readAiWillDo(block, focus, tag);
    } else if (key.startsWith('completion_reward')) {
      focus.dangers.push(...scanDangers(block));
      focus.cures.push(...scanCures(block));
    } else if (key === 'select_effect') focus.dangers.push(...scanDangers(block));
  }
  return focus;
}

function readGates(block: string, focus: Focus): void {
  for (const [key, scalar] of aussagen(block)) {
    if (key === 'has_completed_focus' && scalar) focus.gates.push(scalar);
    else if (key === 'always' && scalar === 'no') focus.alwaysOff = true;
  }
  focus.partyGates.push(...collectPartyGates(block));
}

function collectPartyGates(block: string): string[] {
  const found: string[] = [];
  for (const [key, scalar, nested] of aussagen(block)) {
    if (nested !== null) {
      if (['OR', 'AND', 'hidden_trigger', 'custom_trigger_tooltip'].includes(key))
        found.push(...collectPartyGates(nested));
    } else if (scalar === 'yes' && PARTY_GATE.match(key) !== null) found.push(key);
  }
  return found;
}

function readAiWillDo(block: string, focus: Focus, tag: string): void {
  for (const [key, scalar, nested] of aussagen(block)) {
    if ((key === 'base' || key === 'factor') && nested === null && scalar) focus.base = zahl(scalar, focus.base);
    else if (key === 'modifier' && nested !== null) focus.modifiers.push(readModifier(nested, tag));
  }
}

function readModifier(block: string, tag: string): Modifier {
  let op = 'factor';
  let value = 1;
  const teile: Expr[] = [];
  for (const [key, scalar, nested] of aussagen(block)) {
    if ((key === 'factor' || key === 'add') && nested === null && scalar) {
      op = key;
      value = zahl(scalar, 1);
    } else teile.push(parseStatement(key, scalar, nested, tag));
  }
  const expr: Expr = { art: 'and', kinder: teile };
  return {
    op,
    value,
    expr,
    tokens: sortiert(new Set(exprTokens(expr))),
    guard: GUARD_TOKENS.some(t => block.includes(t)),
  };
}

const scanDangers = (block: string): string[] => DANGER_EFFECTS.filter(e => DANGER_RE.get(e)?.search(block) != null);

function scanCures(block: string): string[] {
  const found: string[] = [];
  for (const m of REMOVE_IDEA.finditer(block)) {
    const roh = m.g(1);
    if (roh.startsWith('{')) found.push(...ideaTokens(roh));
    else found.push(roh);
  }
  for (const m of REMOVE_DYNAMIC.finditer(block)) found.push(m.g(1));
  for (const m of ADD_TO_VARIABLE.finditer(block)) found.push(m.g(1));
  return found;
}

const ideaTokens = (block: string): string[] => IDENTIFIER.alle(block).filter(n => !IDEA_KEYWORDS.has(n));

const zahl = (roh: string, ersatz: number): number => pyFloat(roh) ?? ersatz;

interface RuleOption {
  name: string;
  textKey: string;
  descKey: string;
  isDefault: boolean;
}

interface Rule {
  headerKey: string;
  options: RuleOption[];
}

function parseRule(root: string, tag: string): Rule | null {
  const datei = pfad(root, 'common', 'game_rules', '00_game_rules.txt');
  if (!istDatei(datei)) return null;
  const text = liesSkript(datei, true);
  const m = re(String.raw`^${tag}_ai_behavior\s*=\s*\{`, { multiline: true }).search(text);
  if (m === null) return null;
  const auf = text.indexOf('{', m.start());
  const zu = passendeKlammer(text, auf);
  if (zu === -1) return null;
  const rule: Rule = { headerKey: '', options: [] };
  for (const [key, scalar, block] of aussagen(text.slice(auf + 1, zu))) {
    if (key === 'name' && scalar) rule.headerKey = scalar;
    else if ((key === 'default' || key === 'option') && block !== null) {
      const felder = new Map<string, string>();
      for (const [inner, value] of aussagen(block)) if (value !== null) felder.set(inner, value);
      rule.options.push({
        name: felder.get('name') ?? '?',
        textKey: felder.get('text') ?? '',
        descKey: felder.get('desc') ?? '',
        isDefault: key === 'default',
      });
    }
  }
  return rule;
}

function parseWiring(root: string, tag: string): [Map<string, string[]>, Map<string, number>] {
  const datei = pfad(root, 'common', 'on_actions', '999_game_rules_on_actions.txt');
  const perOption = new Map<string, string[]>();
  const buckets = new Map<string, number>();
  if (!istDatei(datei)) return [perOption, buckets];
  const text = liesSkript(datei);
  const ruleRef = re(String.raw`has_game_rule\s*=\s*\{\s*rule\s*=\s*${tag}_ai_behavior\s+option\s*=\s*(\w+)`);
  const setztFlag = re(String.raw`set_global_flag\s*=\s*(${tag}_\w+_FOCUS_PATH)`);
  const eimer = re(String.raw`([0-9.]+)\s*=\s*\{\s*set_global_flag\s*=\s*(${tag}_\w+_FOCUS_PATH)`);
  for (const m of ruleRef.finditer(text)) {
    const option = m.g(1);
    const limitOpen = findeRueckwaerts(text, 'limit', m.start());
    const blockStart = finde(text, '{', limitOpen > 0 ? findeRueckwaerts(text, 'if', limitOpen) : 0);
    const zu = blockStart !== -1 ? passendeKlammer(text, blockStart) : -1;
    const scope = zu !== -1 ? text.slice(m.end(), zu) : text.slice(m.end(), m.end() + 2000);
    const liste = perOption.get(option) ?? [];
    perOption.set(option, liste);
    liste.push(...setztFlag.alle(scope));
    if (option === 'RANDOM_PATH') for (const t of eimer.finditer(scope)) buckets.set(t.g(2), zahl(t.g(1), 0));
  }
  return [perOption, buckets];
}

function loadLocalisation(root: string): Map<string, string> {
  const eintraege = new Map<string, string>();
  for (const ordner of [pfad('english'), pfad('english', 'replace')])
    for (const datei of dateienIn(pfad(root, 'localisation', ordner), '_l_english.yml'))
      for (const zeile of liesRoh(datei).split(/(?<=\n)/)) {
        const m = LOC_KEY.match(zeile);
        if (m !== null) eintraege.set(m.g(1), m.g(2));
      }
  return eintraege;
}

const countSentences = (text: string): number => SENTENCE_END.alle(LOC_SCOPE.sub('', HIGHLIGHT.sub('X', text))).length;

type Plan = [name: string, factors: Map<string, number>, readsRule: boolean];

function parsePlans(root: string, tag: string): Plan[] {
  const datei = pfad(root, 'common', 'ai_strategy_plans', `${tag}_strategy_plans.txt`);
  if (!istDatei(datei)) return [];
  const text = liesSkript(datei);
  const plans: Plan[] = [];
  for (const m of TOP_BLOCK.finditer(text)) {
    const zu = passendeKlammer(text, m.end() - 1);
    if (zu === -1) continue;
    const body = text.slice(m.end(), zu);
    const factors = new Map<string, number>();
    for (const [key, , block] of aussagen(body))
      if (key === 'focus_factors' && block !== null)
        for (const [id, value] of aussagen(block)) if (value !== null) factors.set(id, zahl(value, 1));
    plans.push([m.g(1), factors, body.includes('has_game_rule')]);
  }
  return plans;
}

interface State {
  option: string;
  flag: string | null;
  historical: boolean;
}

function buildStates(rule: Rule | null, flags: readonly string[]): State[] {
  const options: [string, string | null][] = [];
  if (rule !== null) {
    for (const o of rule.options) {
      if (o.name === 'RANDOM_PATH') continue;
      options.push([o.name, flags.find(f => f.endsWith(`${o.name}_FOCUS_PATH`)) ?? null]);
    }
  } else {
    for (const f of flags) options.push([f, f]);
    options.push(['NO_PATH', null]);
  }
  return options.flatMap(([option, flag]) => [true, false].map(historical => ({ option, flag, historical })));
}

function focusWeight(focus: Focus, state: State, triggers: Trigger): [number, number] {
  let weight = focus.base;
  let unknown = 0;
  for (const m of focus.modifiers) {
    if (m.guard) continue;
    const urteil = evaluate(m.expr, state.flag, state.historical, triggers);
    if (urteil === null) {
      unknown++;
      continue;
    }
    if (!urteil) continue;
    if (m.op === 'factor') weight *= m.value;
    else weight += m.value;
  }
  return [weight, unknown];
}

function unreachableFocuses(alive: ReadonlyMap<string, boolean>, focuses: ReadonlyMap<string, Focus>): Set<string> {
  const reachable = new Set<string>();
  for (const [id, lebt] of alive) if (lebt && focuses.get(id)?.prereqGroups.length === 0) reachable.add(id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, focus] of focuses) {
      if (reachable.has(id) || !alive.get(id)) continue;
      if (focus.prereqGroups.every(g => g.some(m => reachable.has(m)))) {
        reachable.add(id);
        changed = true;
      }
    }
  }
  return new Set([...alive].filter(([id, lebt]) => lebt && !reachable.has(id)).map(([id]) => id));
}

/** A Python float in the JSON report, printed with its `repr`. */
class Gleitkomma {
  readonly wert: number;
  constructor(wert: number) {
    this.wert = wert;
  }
}

const gekuerzt = <T>(liste: T[], limit: number): T[] => (limit ? liste.slice(0, limit) : liste);
const anAus = (an: boolean): string => (an ? 'on' : 'off');

interface Bericht {
  tag: string;
  focus_file: string;
  focus_count: number;
  path_flags: string[];
  triggers: string[];
  rule: RuleFindings;
  owners: OwnerFindings;
  matrix: MatrixRow[];
  graph: GraphFindings;
  plans: PlanFindings;
  rewards: string[];
  mechanics: MechanicsFindings;
  government: GovernmentFindings;
}

function buildReport(root: string, tag: string, limit: number): Bericht {
  const focusPath = fokusDatei(root, tag);
  const text = liesSkript(focusPath);
  const focuses = [...fokusBloecke(text)].map(b => buildFocus(b.id, b.body, tag));
  const byId = new Map(focuses.map(f => [f.id, f]));
  const triggers = loadPathTriggers(root, tag);
  const rule = parseRule(root, tag);
  const [wiring, buckets] = parseWiring(root, tag);
  const loc = loadLocalisation(root);
  const plans = parsePlans(root, tag);

  let flags = sortiert(new Set([...wiring.values()].flat()));
  if (flags.length === 0)
    flags = sortiert(
      new Set(focuses.flatMap(f => f.modifiers.flatMap(m => m.tokens.filter(t => istPfadFlag(t, tag))))),
    );

  const states = buildStates(rule, flags);
  const weights = new Map(focuses.map(f => [f.id, states.map(s => focusWeight(f, s, triggers)[0])]));
  return {
    tag,
    focus_file: relative(root, focusPath).replaceAll('\\', '/'),
    focus_count: focuses.length,
    path_flags: flags,
    triggers: sortiert(triggers.keys()),
    rule: ruleFindings(rule, loc, wiring, buckets, flags, tag),
    owners: ownerFindings(focuses, flags, triggers),
    matrix: matrix(focuses, byId, states, triggers, limit),
    graph: graphFindings(focuses, byId, weights, states, triggers, limit),
    plans: planFindings(plans, byId, limit),
    rewards: gekuerzt(
      focuses.filter(f => f.dangers.length > 0).map(f => `${f.id}: ${sortiert(new Set(f.dangers)).join(', ')}`),
      limit,
    ),
    mechanics: mechanicsFindings(root, tag, focuses, byId, states, triggers, limit),
    government: governmentFindings(root, tag),
  };
}

const pyListe = (werte: readonly string[]): string =>
  `[${werte.map(w => `'${w.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`).join(', ')}]`;

interface RuleFindings {
  issues: string[];
  options: string[];
  buckets?: Map<string, number>;
}

function ruleFindings(
  rule: Rule | null,
  loc: ReadonlyMap<string, string>,
  wiring: ReadonlyMap<string, string[]>,
  buckets: Map<string, number>,
  flags: readonly string[],
  tag: string,
): RuleFindings {
  if (rule === null) return { issues: [`no ${tag}_ai_behavior rule in 00_game_rules.txt`], options: [] };
  const issues: string[] = [];
  const options = rule.options.map(o => o.name);
  const defaults = rule.options.filter(o => o.isDefault).map(o => o.name);
  if (defaults.length !== 1 || defaults[0] !== 'NO_PATH')
    issues.push(`default block is ${defaults.length ? pyListe(defaults) : 'missing'}, expected NO_PATH`);
  if (options.includes('DEFAULT')) issues.push('DEFAULT option still present');
  for (const required of ['HISTORICAL', 'RANDOM_PATH', 'NO_PATH']) {
    if (required === 'RANDOM_PATH' && RANDOM_PATH_EXEMPT_TAGS.has(tag)) continue;
    if (!options.includes(required)) issues.push(`missing ${required} option`);
  }
  const header = loc.get(rule.headerKey);
  if (rule.headerKey && header === undefined) issues.push(`header key ${rule.headerKey} has no localisation`);
  else if (rule.headerKey && !header?.startsWith(`@${tag} `))
    issues.push(`header key should read '@${tag} <short name>', found '${header ?? ''}'`);
  for (const o of rule.options) {
    if (o.name === 'RANDOM_PATH' && o.textKey !== 'RULE_OPTION_MD_RANDOM_PATH')
      issues.push('RANDOM_PATH must reuse RULE_OPTION_MD_RANDOM_PATH');
    if (o.name === 'NO_PATH' && o.textKey !== 'RULE_OPTION_MD_NO_PATH')
      issues.push('NO_PATH must reuse RULE_OPTION_MD_NO_PATH');
    if (o.textKey && !loc.has(o.textKey)) issues.push(`missing loc key ${o.textKey}`);
    const text = loc.get(o.textKey);
    if (o.name === 'HISTORICAL' && text !== undefined && text !== 'Historical')
      issues.push(`historical option text is '${text}', must be 'Historical'`);
    if (o.name.includes('RANDOM') && o.name !== 'RANDOM_PATH') issues.push(`option name ${o.name} contains 'random'`);
    if (o.name.startsWith(`${tag}_`)) issues.push(`option name ${o.name} is tag-prefixed`);
    const desc = loc.get(o.descKey);
    if (o.descKey && desc === undefined) issues.push(`missing loc key ${o.descKey}`);
    else if (desc && !o.descKey.startsWith('RULE_OPTION_MD_')) {
      const saetze = countSentences(desc);
      if (saetze !== 2) issues.push(`${o.descKey} has ${saetze} sentences, must be 2`);
      if (YEAR.search(desc)) issues.push(`${o.descKey} contains a hard date`);
    }
  }
  for (const name of options) {
    if (name === 'RANDOM_PATH' || name === 'NO_PATH') continue;
    if (!wiring.get(name)?.length) issues.push(`option ${name} sets no global flag in 999_game_rules_on_actions`);
  }
  if (wiring.get('NO_PATH')?.length) issues.push('NO_PATH sets a flag; it must set none');
  if (options.includes('RANDOM_PATH')) {
    if (buckets.size === 0) issues.push('RANDOM_PATH has no random_list buckets');
    else {
      const missing = flags.filter(f => !buckets.has(f));
      if (missing.length) issues.push(`RANDOM_PATH omits ${missing.join(', ')}`);
      const empty = [...buckets].filter(([, w]) => w <= 0).map(([f]) => f);
      if (empty.length) issues.push(`RANDOM_PATH has empty buckets: ${empty.join(', ')}`);
    }
  }
  return { issues, options, buckets };
}

interface OwnerFindings {
  owned: number;
  unowned: number;
  groups: Map<string, number>;
  group_parties: Map<string, string[]>;
  additive: string[];
  unused_flags: string[];
  multi_root: Map<string, string[]>;
}

function ownerFindings(focuses: readonly Focus[], flags: readonly string[], triggers: Trigger): OwnerFindings {
  const owned = focuses.filter(f => f.modifiers.some(pfadBezogen));
  const additive = focuses.flatMap(f => f.modifiers.filter(m => pfadBezogen(m) && m.op === 'add').map(() => f.id));
  const referenced = new Set<string>();
  for (const f of focuses)
    for (const m of f.modifiers)
      for (const t of m.tokens) {
        referenced.add(t);
        for (const x of expandTrigger(t, triggers)) referenced.add(x);
      }
  const groups = new Map<string, number>();
  const parties = new Map<string, Set<string>>();
  for (const f of owned) {
    const key = ownerTokens(f).join(' + ') || '(kill only)';
    groups.set(key, (groups.get(key) ?? 0) + 1);
    const menge = parties.get(key) ?? new Set();
    parties.set(key, menge);
    for (const p of f.partyGates) menge.add(p);
  }
  const roots = new Map<string, string[]>();
  for (const f of owned) {
    if (f.prereqGroups.length) continue;
    for (const t of ownerTokens(f)) roots.set(t, [...(roots.get(t) ?? []), f.id]);
  }
  return {
    owned: owned.length,
    unowned: focuses.length - owned.length,
    groups,
    group_parties: new Map([...parties].map(([k, v]) => [k, sortiert(v)])),
    additive: sortiert(new Set(additive)),
    unused_flags: flags.filter(f => !referenced.has(f)),
    multi_root: new Map([...roots].filter(([, ids]) => ids.length > 1).sort(([a], [b]) => vergleiche(a, b))),
  };
}

interface MatrixRow {
  option: string;
  historical: boolean;
  live: number;
  zeroed: number;
  orphans: string[];
  orphan_count: number;
  stranded: string[];
  stranded_count: number;
  unevaluable: number;
}

function matrix(
  focuses: readonly Focus[],
  byId: ReadonlyMap<string, Focus>,
  states: readonly State[],
  triggers: Trigger,
  limit: number,
): MatrixRow[] {
  return states.map(state => {
    const alive = new Map<string, boolean>();
    let unknowns = 0;
    for (const f of focuses) {
      const [weight, unknown] = focusWeight(f, state, triggers);
      alive.set(f.id, weight > 0);
      unknowns += unknown;
    }
    const orphans = sortiert(unreachableFocuses(alive, byId));
    const verwaist = new Set(orphans);
    const stranded = sortiert(
      focuses
        .filter(
          f => alive.get(f.id) && !verwaist.has(f.id) && f.gates.some(g => byId.has(g) && !(alive.get(g) ?? true)),
        )
        .map(f => f.id),
    );
    const werte = [...alive.values()];
    return {
      option: state.option,
      historical: state.historical,
      live: werte.filter(Boolean).length,
      zeroed: werte.filter(w => !w).length,
      orphans: gekuerzt(orphans, limit),
      orphan_count: orphans.length,
      stranded: gekuerzt(stranded, limit),
      stranded_count: stranded.length,
      unevaluable: unknowns,
    };
  });
}

const ownerLive = (focus: Focus, state: State, triggers: Trigger): boolean =>
  focus.modifiers.some(
    m => pfadBezogen(m) && m.value > 1 && evaluate(m.expr, state.flag, state.historical, triggers) === true,
  );

const gleicheZahlen = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);

/** Python's `"{:g}".format(x)`. */
function formatG(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const [mantisse = '', exp = '0'] = x.toExponential(5).split('e');
  const e = Number(exp);
  const ohneNullen = (s: string): string => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
  if (e < -4 || e >= 6) return `${ohneNullen(mantisse)}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
  return ohneNullen(x.toFixed(5 - e));
}

interface GraphFindings {
  roots: number;
  mutex_ties: string[];
  mutex_tie_count: number;
  neutral_ties: number;
  mutex_both_owned: string[];
  mutex_both_owned_count: number;
  historical_overrides: string[];
  historical_override_count: number;
  no_ai_will_do: number;
}

function graphFindings(
  focuses: readonly Focus[],
  byId: ReadonlyMap<string, Focus>,
  weights: ReadonlyMap<string, number[]>,
  states: readonly State[],
  triggers: Trigger,
  limit: number,
): GraphFindings {
  const partner = (focus: Focus): Focus[] =>
    focus.mutex.flatMap(id => {
      const other = byId.get(id);
      return other === undefined || other.alwaysOff || vergleiche(other.id, focus.id) < 0 ? [] : [other];
    });
  const routingTies: string[] = [];
  let neutralTies = 0;
  for (const focus of focuses) {
    if (focus.alwaysOff) continue;
    for (const other of partner(focus)) {
      if (!gleicheZahlen(weights.get(focus.id), weights.get(other.id))) continue;
      if (ownerTokens(focus).length || ownerTokens(other).length) routingTies.push(`${focus.id} / ${other.id}`);
      else neutralTies++;
    }
  }

  const bothOwned: string[] = [];
  for (const state of states)
    for (const focus of focuses) {
      if (focus.alwaysOff || !ownerLive(focus, state, triggers)) continue;
      for (const other of partner(focus)) {
        const eigene = new Set(ownerTokens(focus));
        const fremde = new Set(ownerTokens(other));
        if (eigene.size === fremde.size && [...eigene].every(t => fremde.has(t))) continue;
        if (ownerLive(other, state, triggers))
          bothOwned.push(
            `${focus.id} / ${other.id} boosted by rival paths under ${state.option} / historical ${anAus(state.historical)}`,
          );
      }
    }

  const overrides: string[] = [];
  const index = new Map(states.map((s, pos) => [`${s.option}\0${String(s.historical)}`, pos]));
  for (const state of states) {
    if (!state.historical || state.flag === null || state.option === 'HISTORICAL') continue;
    const off = index.get(`${state.option}\0false`);
    const on = index.get(`${state.option}\0true`);
    if (off === undefined || on === undefined) continue;
    for (const focus of focuses) {
      if (focus.alwaysOff) continue;
      const row = weights.get(focus.id);
      if (!row?.length || row[off] !== 0 || (row[on] ?? 0) <= 0) continue;
      overrides.push(`${focus.id} under ${state.option}: 0 with historical off, ${formatG(row[on] ?? 0)} with it on`);
    }
  }

  return {
    roots: focuses.filter(f => f.prereqGroups.length === 0).length,
    mutex_ties: gekuerzt(routingTies, limit),
    mutex_tie_count: routingTies.length,
    neutral_ties: neutralTies,
    mutex_both_owned: gekuerzt(bothOwned, limit),
    mutex_both_owned_count: bothOwned.length,
    historical_overrides: gekuerzt(overrides, limit),
    historical_override_count: overrides.length,
    no_ai_will_do: focuses.filter(f => !f.hasAiWillDo).length,
  };
}

interface PlanFindings {
  plans: number;
  no_focus_factors: string[];
  reads_game_rule: string[];
  zeroed_by_every_plan: string[];
  zeroed_by_every_plan_count: number;
  conflicts: string[];
  conflict_count: number;
}

function planFindings(plans: readonly Plan[], byId: ReadonlyMap<string, Focus>, limit: number): PlanFindings {
  const conflicts = plans.flatMap(([name, factors]) =>
    [...factors.keys()].filter(id => !byId.has(id)).map(id => `${name}: ${id} (no such focus)`),
  );
  const withFactors = plans.map(([, f]) => f).filter(f => f.size > 0);
  const orphaned = sortiert(
    new Set(
      withFactors.flatMap(f =>
        [...f.keys()].filter(id => byId.has(id) && withFactors.every(other => (other.get(id) ?? 1) === 0)),
      ),
    ),
  );
  return {
    plans: plans.length,
    no_focus_factors: plans.filter(([, f]) => f.size === 0).map(([n]) => n),
    reads_game_rule: plans.filter(([, , r]) => r).map(([n]) => n),
    zeroed_by_every_plan: gekuerzt(orphaned, limit),
    zeroed_by_every_plan_count: orphaned.length,
    conflicts: gekuerzt(conflicts, limit),
    conflict_count: conflicts.length,
  };
}

interface Burden {
  name: string;
  kind: string;
}

interface Decision {
  id: string;
  base: number;
  aiBlocked: boolean;
  cures: string[];
  visible: string;
}

function countryScope(text: string): string {
  let out = text;
  for (const m of STATE_BLOCK.finditer(text)) {
    const zu = passendeKlammer(text, m.end() - 1);
    if (zu === -1) continue;
    out = out.slice(0, m.start()) + ' '.repeat(zu + 1 - m.start()) + out.slice(zu + 1);
  }
  return out;
}

const landesDatei = (root: string, tag: string): string | undefined =>
  dateienIn(pfad(root, 'history', 'countries')).find(d => dateiname(d).startsWith(`${tag} `));

function parseBurdens(root: string, tag: string): Burden[] {
  const burdens: Burden[] = [];
  const seen = new Set<string>();
  const record = (name: string | null, kind: string): void => {
    if (name && !seen.has(name)) {
      seen.add(name);
      burdens.push({ name, kind });
    }
  };
  const datei = landesDatei(root, tag);
  if (datei === undefined) return burdens;
  for (const [key, scalar, block] of aussagen(countryScope(liesSkript(datei)))) {
    if (key === 'add_ideas' || key === 'add_timed_idea') {
      for (const name of block !== null ? ideaTokens(block) : [scalar])
        if (name && (name.startsWith(`${tag}_`) || name.endsWith(`_${tag}`))) record(name, 'idea');
    } else if (key === 'add_dynamic_modifier' && block !== null) {
      const m = MODIFIER_NAME.search(block);
      if (m !== null) record(m.g(1), 'dynamic modifier');
    } else if (key === 'set_variable' && block !== null) {
      const [name, value] = variableSeed(block);
      if (value !== null && value < 0) record(name, 'negative variable');
    }
  }
  return burdens;
}

function variableSeed(block: string): [string, number | null] {
  let name = '';
  let roh: string | null = null;
  for (const [key, scalar, nested] of aussagen(block)) {
    if (nested !== null || scalar === null) continue;
    if (key === 'var') name = scalar;
    else if (key === 'value') roh = scalar;
    else if (!name) [name, roh] = [key, scalar];
  }
  return [name, roh === null ? null : pyFloat(roh)];
}

interface Category {
  gui: string;
  gates: string;
  visible: string;
}

function parseDecisionCategories(root: string, tag: string): Map<string, Category> {
  const categories = new Map<string, Category>();
  const owner = re(String.raw`(original_tag|tag)\s*=\s*${tag}\b`);
  for (const datei of dateienIn(pfad(root, 'common', 'decisions', 'categories'))) {
    const roh = liesRoh(datei);
    if (!roh.includes(tag)) continue;
    const text = ohneTexte(ohneKommentare(roh));
    for (const m of TOP_BLOCK.finditer(text)) {
      const zu = passendeKlammer(text, m.end() - 1);
      if (zu === -1) continue;
      let allowed = '';
      let gui = '';
      let visible = '';
      const gates: string[] = [];
      for (const [key, scalar, block] of aussagen(text.slice(m.end(), zu))) {
        if (key === 'allowed' && block !== null) allowed = block;
        else if (key === 'scripted_gui' && scalar) gui = scalar;
        else if ((key === 'visible' || key === 'available') && block !== null) {
          gates.push(block);
          if (key === 'visible') visible = block;
        }
      }
      if (owner.search(allowed)) categories.set(m.g(1), { gui, gates: gates.join(' '), visible });
    }
  }
  return categories;
}

function parseDecisions(root: string, categories: readonly string[]): Decision[] {
  const decisions: Decision[] = [];
  const wanted = new Set(categories);
  if (wanted.size === 0) return decisions;
  for (const datei of dateienIn(pfad(root, 'common', 'decisions'))) {
    const roh = liesRoh(datei);
    if (![...wanted].some(n => roh.includes(n))) continue;
    const text = ohneTexte(ohneKommentare(roh));
    for (const m of TOP_BLOCK.finditer(text)) {
      if (!wanted.has(m.g(1))) continue;
      const zu = passendeKlammer(text, m.end() - 1);
      if (zu === -1) continue;
      for (const [key, , block] of aussagen(text.slice(m.end(), zu)))
        if (block !== null) decisions.push(buildDecision(key, block));
    }
  }
  return decisions;
}

function buildDecision(id: string, block: string): Decision {
  let base = 1;
  let aiBlocked = false;
  let visible = '';
  for (const [key, , nested] of aussagen(block)) {
    if (nested === null) continue;
    if (key === 'ai_will_do') base = aiWillDoBase(nested);
    else if (key === 'available' || key === 'visible' || key === 'allowed') {
      aiBlocked = aiBlocked || AI_BLOCKED.search(nested) !== null;
      if (key === 'visible') visible = nested;
    }
  }
  return { id, base, aiBlocked, cures: scanCures(block), visible };
}

function aiWillDoBase(block: string): number {
  let base = 1;
  for (const [key, scalar, nested] of aussagen(block))
    if ((key === 'base' || key === 'factor') && nested === null && scalar) base = zahl(scalar, base);
  return base;
}

function parseGuis(root: string, tag: string): [string, string, string][] {
  const results: [string, string, string][] = [];
  for (const datei of dateienIn(pfad(root, 'common', 'scripted_guis'))) {
    const named = dateiname(datei).includes(tag);
    const roh = liesRoh(datei);
    if (!named && !roh.includes(`${tag}_`)) continue;
    for (const [key, , block] of aussagen(ohneTexte(ohneKommentare(roh)))) {
      if (key !== 'scripted_gui' || block === null) continue;
      for (const [guiId, , body] of aussagen(block)) {
        if (body === null || !(named || guiId.startsWith(`${tag}_`))) continue;
        let context = '';
        for (const [inner, scalar] of aussagen(body))
          if (inner === 'context_type' && scalar) {
            context = scalar;
            break;
          }
        results.push([guiId, context, body]);
      }
    }
  }
  return results;
}

function liveFocuses(
  focuses: readonly Focus[],
  byId: ReadonlyMap<string, Focus>,
  state: State,
  triggers: Trigger,
): Set<string> {
  const alive = new Map(focuses.map(f => [f.id, focusWeight(f, state, triggers)[0] > 0]));
  const orphans = unreachableFocuses(alive, byId);
  return new Set([...alive].filter(([id, lebt]) => lebt && !orphans.has(id)).map(([id]) => id));
}

const hasPriorityBoost = (focus: Focus): boolean =>
  focus.base > 1 ||
  focus.modifiers.some(m => !pfadBezogen(m) && ((m.op === 'factor' && m.value > 1) || (m.op === 'add' && m.value > 0)));

function pathGateIssues(
  tag: string,
  categories: ReadonlyMap<string, Category>,
  decisions: readonly Decision[],
  states: readonly State[],
  triggers: Trigger,
): string[] {
  const historicalFlag = `${tag}_HISTORICAL_FOCUS_PATH`;
  const issues: string[] = [];
  const gates: [string, string][] = [...categories]
    .sort(([a], [b]) => vergleiche(a, b))
    .map(([name, entry]) => [name, entry.visible]);
  gates.push(...decisions.map((d): [string, string] => [d.id, d.visible]));
  for (const [name, block] of gates) {
    if (!block) continue;
    const tokens = new Set(IDENTIFIER.alle(block));
    if (![...tokens].some(t => istPfadFlag(t, tag) || istPfadTrigger(t, tag))) continue;
    if (tokens.has(historicalFlag)) {
      issues.push(
        `${name}: gates on ${historicalFlag}; NO_PATH with historical AI sets no flag, read ${tag}_ai_historical_path instead`,
      );
      continue;
    }
    const expr = parseExpr(block, tag);
    for (const state of states) {
      if (!state.historical || state.flag === null || state.flag === historicalFlag) continue;
      if (evaluate(expr, state.flag, true, triggers) !== true) continue;
      if (evaluate(expr, state.flag, false, triggers) === false) {
        issues.push(
          `${name}: visible under ${state.option} only because historical AI is on; guard the historical arm against the alt flags`,
        );
        break;
      }
    }
  }
  return issues;
}

interface BurdenRow {
  name: string;
  kind: string;
  focus_cures: string[];
  decision_cures: string[];
  categories: string[];
}

interface GuiRow {
  id: string;
  context: string;
  backing: string;
  touches: string[];
}

interface MechanicsFindings {
  burdens: BurdenRow[];
  burden_count: number;
  decisions: number;
  categories: string[];
  guis: GuiRow[];
  gui_count: number;
  unrelieved: string[];
  unrelieved_count: number;
  issues: string[];
  issue_count: number;
}

function mechanicsFindings(
  root: string,
  tag: string,
  focuses: readonly Focus[],
  byId: ReadonlyMap<string, Focus>,
  states: readonly State[],
  triggers: Trigger,
  limit: number,
): MechanicsFindings {
  const burdens = parseBurdens(root, tag);
  const categories = parseDecisionCategories(root, tag);
  const decisions = parseDecisions(root, sortiert(categories.keys()));
  const guis = parseGuis(root, tag);
  const backed = new Set([...categories.values()].map(e => e.gui).filter(Boolean));
  const names = new Set(burdens.map(b => b.name));

  const focusCures = new Map<string, string[]>();
  for (const f of focuses)
    for (const c of f.cures) if (names.has(c)) focusCures.set(c, [...(focusCures.get(c) ?? []), f.id]);
  const decisionCures = new Map<string, Decision[]>();
  for (const d of decisions)
    for (const c of d.cures) if (names.has(c)) decisionCures.set(c, [...(decisionCures.get(c) ?? []), d]);
  const categoryCover = new Map<string, string[]>();
  for (const [category, entry] of categories)
    for (const name of names)
      if (entry.gates.includes(name)) categoryCover.set(name, [...(categoryCover.get(name) ?? []), category]);

  const issues = pathGateIssues(tag, categories, decisions, states, triggers);
  const rows: BurdenRow[] = [];
  const unrelieved: string[] = [];
  const reachable = new Map(
    states.map(s => [`${s.option}${String(s.historical)}`, liveFocuses(focuses, byId, s, triggers)]),
  );
  for (const burden of burdens) {
    const cures = focusCures.get(burden.name) ?? [];
    const cureDecisions = decisionCures.get(burden.name) ?? [];
    const cover = sortiert(categoryCover.get(burden.name) ?? []);
    rows.push({
      name: burden.name,
      kind: burden.kind,
      focus_cures: cures,
      decision_cures: cureDecisions.map(d => d.id),
      categories: cover,
    });
    if (!cures.length && !cureDecisions.length) {
      if (!cover.length) unrelieved.push(burden.name);
      continue;
    }
    if (cureDecisions.length) continue;
    for (const state of states) {
      const live = reachable.get(`${state.option}${String(state.historical)}`);
      if (!cures.some(id => live?.has(id)))
        issues.push(`${burden.name}: every cure is dead under ${state.option} / historical ${anAus(state.historical)}`);
    }
  }

  for (const f of focuses) {
    const cured = sortiert(new Set(f.cures.filter(c => names.has(c))));
    if (cured.length && !hasPriorityBoost(f)) issues.push(`${f.id} cures ${cured.join(', ')} at flat base`);
  }
  for (const [cure, ds] of [...decisionCures].sort(([a], [b]) => vergleiche(a, b)))
    for (const d of ds)
      if (d.base <= 0 || d.aiBlocked) issues.push(`${d.id} cures ${cure} but the AI can never take it`);

  const guiRows: GuiRow[] = [];
  for (const [guiId, context, body] of guis) {
    const touched = sortiert([...names].filter(n => body.includes(n)));
    const backing = backed.has(guiId) || context === 'decision_category' ? 'decision-backed' : 'player-only';
    guiRows.push({ id: guiId, context: context || '-', backing, touches: touched });
    if (backing === 'player-only' && touched.length) {
      const uncovered = touched.filter(n => !categoryCover.has(n) && !decisions.some(d => d.cures.includes(n)));
      if (uncovered.length) issues.push(`${guiId} is player-only and no decision relieves ${uncovered.join(', ')}`);
    }
  }

  return {
    burdens: gekuerzt(rows, limit),
    burden_count: rows.length,
    decisions: decisions.length,
    categories: sortiert(categories.keys()),
    guis: gekuerzt(guiRows, limit),
    gui_count: guiRows.length,
    unrelieved: gekuerzt(unrelieved, limit),
    unrelieved_count: unrelieved.length,
    issues: gekuerzt(issues, limit),
    issue_count: issues.length,
  };
}

interface Leader {
  name: string;
  index: number;
  until: Datum | null;
}

interface Branch {
  kind: string;
  after: Datum | null;
  party: number | null;
  pointer: [string, number] | null;
  changesParty: boolean;
}

interface Walker {
  eventId: string;
  path: string;
  line: number;
  chain: Branch[];
  pinsLeader: boolean;
}

function parseDate(roh: string): Datum | null {
  const m = DATE.search(roh);
  return m === null ? null : [pyInt(m.g(1)), pyInt(m.g(2)), pyInt(m.g(3))];
}

const formatDate = (d: Datum | null): string => (d === null ? '-' : d.join('.'));

function vergleicheDatum(a: Datum, b: Datum): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

const gleichesDatum = (a: Datum, b: Datum): boolean => vergleicheDatum(a, b) === 0;

function dayOffsetToDate(year: number, days: number): Datum {
  let month = 1;
  let remaining = days;
  for (const length of DAYS_PER_MONTH) {
    if (remaining < length) break;
    remaining -= length;
    month++;
  }
  return month > 12 ? [year + 1, 1, 1] : [year, month, remaining + 1];
}

function blockOf(body: string, key: string): string | null {
  for (const [name, , block] of aussagen(body)) if (name === key && block !== null) return block;
  return null;
}

function parseLeaderRoster(text: string, tag: string): Map<string, Leader[]> {
  const branches = new Map<string, Leader[]>();
  const m = re(String.raw`^\s*set_leader_${tag}\s*=\s*\{`, { multiline: true }).search(text);
  if (m === null) return branches;
  const start = text.indexOf('{', m.start());
  const zu = passendeKlammer(text, start);
  if (zu === -1) return branches;
  for (const [key, , block] of aussagen(text.slice(start + 1, zu))) {
    if ((key !== 'if' && key !== 'else_if') || block === null) continue;
    const limit = blockOf(block, 'limit') ?? '';
    let name: string | undefined;
    if (re(String.raw`western_autocrats_are_in_power\s*=\s*yes`).search(limit)) name = 'Western_Autocracy';
    else {
      const slot = re(String.raw`ruling_party\s*=\s*(\d+)`).search(limit);
      if (slot !== null) name = PARTY_SLOT_NAMES[pyInt(slot.g(1))];
    }
    if (name) branches.set(name, parseRosterBranch(block, name));
  }
  return branches;
}

function parseRosterBranch(block: string, subideology: string): Leader[] {
  const declared = re(String.raw`${subideology.replace(/[^\w]/g, '\\$&')}_leader\s*=\s*(\d+)`);
  const leaders: Leader[] = [];
  const walk = (scope: string): void => {
    for (const [key, , entry] of aussagen(scope)) {
      if ((key !== 'if' && key !== 'else_if') || entry === null) continue;
      const create = blockOf(entry, 'create_country_leader');
      if (create === null) {
        walk(entry);
        continue;
      }
      const name = re(String.raw`name\s*=\s*"([^"]*)"`).search(create);
      const index = declared.search(blockOf(entry, 'limit') ?? '');
      const until = ROSTER_DATE.search(entry);
      leaders.push({
        name: name !== null ? name.g(1) : '?',
        index: index !== null ? pyInt(index.g(1)) : leaders.length,
        until: until !== null ? parseDate(until.g(1)) : null,
      });
    }
  };
  walk(block);
  return leaders;
}

type Termin = [year: number, eventId: string, days: number];

function parseYearSchedule(text: string, tag: string): Termin[] {
  const entries: Termin[] = [];
  const scope = re(String.raw`\b${tag}\s*=\s*\{`);
  const fire = re(String.raw`country_event\s*=\s*\{[^{}]*?\bid\s*=\s*([A-Za-z0-9_.]+)[^{}]*?\bdays\s*=\s*(\d+)`);
  const blocks: [number, number][] = [
    ...[...re(String.raw`^trigger_year_(\d{4})_events\s*=\s*\{`, { multiline: true }).finditer(text)].map(
      (m): [number, number] => [pyInt(m.g(1)), m.start()],
    ),
    ...[...re(String.raw`^MD_event_on_startup_events\s*=\s*\{`, { multiline: true }).finditer(text)].map(
      (m): [number, number] => [START_YEAR, m.start()],
    ),
  ];
  for (const [year, anfang] of blocks) {
    const start = text.indexOf('{', anfang);
    const zu = passendeKlammer(text, start);
    if (zu === -1) continue;
    const body = text.slice(start + 1, zu);
    for (const scoped of scope.finditer(body)) {
      const inner = body.indexOf('{', scoped.start());
      const innerZu = passendeKlammer(body, inner);
      if (innerZu === -1) continue;
      for (const event of fire.finditer(body.slice(inner + 1, innerZu)))
        entries.push([year, event.g(1), pyInt(event.g(2))]);
    }
  }
  return entries;
}

function parseWalker(immediate: string): Walker {
  const walker: Walker = {
    eventId: '',
    path: '',
    line: 0,
    chain: [],
    pinsLeader: re(String.raw`change_leader_temp\s*=\s*1`).search(immediate) !== null,
  };
  let chainOpen = true;
  for (const [key, , block] of aussagen(immediate)) {
    if (!['if', 'else_if', 'else'].includes(key) || block === null) continue;
    const bound = WALKER_DATE.search(blockOf(block, 'limit') ?? '');
    const after = bound !== null ? parseDate(bound.g(1)) : null;
    if (!chainOpen || (after === null && !(key === 'else' && walker.chain.length))) {
      chainOpen = false;
      continue;
    }
    const party = re(String.raw`rul_party_temp\s*=\s*(\d+)`).search(block);
    const pointer = re(String.raw`(\w+)_leader\s*=\s*(\d+)`).search(block);
    walker.chain.push({
      kind: key,
      after,
      party: party !== null ? pyInt(party.g(1)) : null,
      pointer: pointer !== null ? [pointer.g(1), pyInt(pointer.g(2))] : null,
      changesParty: block.includes('change_ruling_party_effect'),
    });
    if (key === 'else') chainOpen = false;
  }
  return walker;
}

const resolveBranch = (chain: readonly Branch[], date: Datum): Branch | undefined =>
  chain.find(b => b.after === null || vergleicheDatum(date, b.after) > 0);

const eventIndizes = new Map<string, Map<string, string>>();

function eventIndex(root: string): Map<string, string> {
  const vorhanden = eventIndizes.get(root);
  if (vorhanden !== undefined) return vorhanden;
  const index = new Map<string, string>();
  for (const datei of dateienIn(pfad(root, 'events')))
    for (const m of ID_LINE.finditer(liesRoh(datei))) if (!index.has(m.g(1))) index.set(m.g(1), datei);
  eventIndizes.set(root, index);
  return index;
}

function findEvent(root: string, eventId: string): [string, number, string] {
  const datei = eventIndex(root).get(eventId);
  if (datei === undefined) return ['', 0, ''];
  const text = liesSkript(datei);
  for (const m of COUNTRY_EVENT.finditer(text)) {
    const start = m.end() - 1;
    const zu = passendeKlammer(text, start);
    if (zu === -1) continue;
    const body = text.slice(start + 1, zu);
    const found = ID_LINE.search(body);
    if (found !== null && found.g(1) === eventId)
      return [relative(root, datei).replaceAll('\\', '/'), zeileVon(text, m.start()), body];
  }
  return ['', 0, ''];
}

interface HistoryFacts {
  last_election: string;
  frequency: number;
  term_limit: number;
  killswitch: boolean;
}

function historyFacts(root: string, tag: string): HistoryFacts {
  const facts: HistoryFacts = { last_election: '', frequency: 0, term_limit: 0, killswitch: false };
  const datei = landesDatei(root, tag);
  if (datei === undefined) return facts;
  const text = liesSkript(datei, true);
  const election = re(String.raw`last_election\s*=\s*"?([\d.]+)"?`).search(text);
  const frequency = re(String.raw`election_frequency\s*=\s*(\d+)`).search(text);
  const limit = re(String.raw`term_limit\s*=\s*(\d+)`).search(text);
  return {
    last_election: election !== null ? election.g(1) : '',
    frequency: frequency !== null ? pyInt(frequency.g(1)) : 0,
    term_limit: limit !== null ? pyInt(limit.g(1)) : 0,
    killswitch: text.includes('generic_election_killswitch'),
  };
}

interface GovernmentFindings {
  verdict: string;
  roster: Map<string, string>;
  history: HistoryFacts;
  walker: string;
  timetable: string[];
  issues: string[];
}

function governmentFindings(root: string, tag: string): GovernmentFindings {
  const issues: string[] = [];
  const rosterPath = pfad(root, 'common', 'scripted_effects', `${tag}_political_leaders.txt`);
  const roster: Map<string, Leader[]> = istDatei(rosterPath)
    ? parseLeaderRoster(liesSkript(rosterPath, true), tag)
    : new Map<string, Leader[]>();
  const dated = new Map(
    [...roster].map(([sub, leaders]: [string, Leader[]]) => [
      sub,
      leaders.filter(l => l.until !== null && !BOOKMARK_DATES.some(b => gleichesDatum(b, l.until ?? b))).length,
    ]),
  );
  const totalDated = [...dated.values()].reduce((a, b) => a + b, 0);
  const partei = (slot: number): string | undefined => PARTY_SLOT_NAMES[slot];

  const yearly = pfad(root, 'common', 'scripted_effects', '00_yearly_effects.txt');
  const schedule = istDatei(yearly) ? parseYearSchedule(liesSkript(yearly), tag) : [];

  let walker: Walker = { eventId: '', path: '', line: 0, chain: [], pinsLeader: false };
  const timetable: string[] = [];
  const candidates: string[] = [];
  for (const eventId of sortiert(new Set(schedule.map(e => e[1])))) {
    const [datei, line, body] = findEvent(root, eventId);
    if (!body) {
      issues.push(`${eventId} is scheduled but no country_event defines it`);
      continue;
    }
    const immediate = blockOf(body, 'immediate') ?? '';
    if (!re(String.raw`\bset_leader\b|change_ruling_party_effect`).search(immediate)) continue;
    candidates.push(eventId);
    if (!walker.eventId) walker = { ...parseWalker(immediate), eventId, path: datei, line };
  }
  if (candidates.length > 1)
    issues.push(
      `${candidates.length} scheduled events change the government (${candidates.join(', ')}); this reads ${walker.eventId}`,
    );

  const history = historyFacts(root, tag);
  const walkerDates: [Datum, string][] = schedule
    .filter(([, id]) => id === walker.eventId)
    .map(([year, id, days]): [Datum, string] => [dayOffsetToDate(year, days), id])
    .sort((a, b) => vergleicheDatum(a[0], b[0]) || vergleiche(a[1], b[1]));

  if (walker.eventId) {
    if (!walkerDates.length) issues.push(`${walker.eventId} is never scheduled from 00_yearly_effects`);
    if (walker.pinsLeader) issues.push('change_leader_temp = 1 sets do_not_retire and pins the roster pointer');
    if (history.killswitch)
      issues.push(
        'country carries generic_election_killswitch: extend its own election chain instead of stacking a walker',
      );
    if (totalDated < TIMELINE_MIN_DATES)
      issues.push(`walker over an undated roster: ${totalDated} real end-of-tenure dates`);
    const letzte = walker.chain.at(-1);
    if (letzte?.kind === 'else' && letzte.changesParty)
      issues.push(
        "the chain's final else changes the ruling party with no upper date bound, so a late re-fire installs the wrong party",
      );
    const reached = new Set<Branch>();
    for (const [date] of walkerDates) {
      const branch = resolveBranch(walker.chain, date);
      if (branch === undefined) {
        timetable.push(`${formatDate(date)}  no branch matches`);
        continue;
      }
      reached.add(branch);
      const party = branch.party !== null ? `${branch.party} (${partei(branch.party) ?? '?'})` : '-';
      let person = 'unasserted, the pointer blind-advances';
      if (branch.pointer !== null) {
        const [sub, index] = branch.pointer;
        const entry = (roster.get(sub) ?? []).find((l: Leader) => l.index === index);
        person = entry !== undefined ? `${sub}^${index} ${entry.name}` : `${sub}^${index} OUT OF RANGE`;
      }
      timetable.push(
        `${formatDate(date).padEnd(11)} after ${formatDate(branch.after).padEnd(11)} party ${party.padEnd(24)} ${person}`,
      );
    }
    for (const [position, branch] of walker.chain.entries()) {
      const label = `branch ${position} (after ${formatDate(branch.after)})`;
      if (branch.pointer === null) {
        issues.push(`${label} asserts no roster index, so the pointer blind-advances`);
        continue;
      }
      const [sub, index] = branch.pointer;
      const name = branch.party !== null ? partei(branch.party) : undefined;
      if (!(roster.get(sub) ?? []).some((l: Leader) => l.index === index))
        issues.push(`${label} asserts ${sub}^${index}, which the roster does not define`);
      else if (name && name !== sub)
        issues.push(`${label} installs party ${String(branch.party)} (${name}) but seeds the ${sub} pointer`);
      if (!reached.has(branch)) issues.push(`${label} is never reached by a scheduled date`);
    }
  } else if (totalDated >= TIMELINE_MIN_DATES)
    issues.push(
      `dated roster but no historical government walker${
        history.killswitch
          ? '; the country owns its election chain behind generic_election_killswitch, so extend that instead'
          : ''
      }`,
    );

  let verdict = 'no roster file';
  if (roster.size)
    verdict =
      totalDated >= TIMELINE_MIN_DATES
        ? 'dated timeline: a walker can name the historical person'
        : 'undated successor roster: write no walker';
  return {
    verdict,
    roster: new Map(
      [...roster]
        .sort(([a], [b]) => vergleiche(a, b))
        .map(([sub, leaders]: [string, Leader[]]) => [sub, `${leaders.length} entries, ${dated.get(sub) ?? 0} dated`]),
    ),
    history,
    walker: walker.eventId ? `${walker.eventId} (${walker.path}:${walker.line})` : '',
    timetable,
    issues,
  };
}

function render(report: Bericht, sections: readonly string[]): string {
  const out: string[] = [
    `AI path report: ${report.tag} (${report.focus_file})`,
    `${report.focus_count} focuses, ${report.path_flags.length} path flags, ${report.triggers.length} scripted path triggers`,
    '',
  ];
  const einige = (prefix: string, liste: readonly string[]): void => {
    out.push(...liste.map(x => prefix + x));
  };

  if (sections.includes('rule')) {
    const rule = report.rule;
    out.push(`RULE / WIRING  options: ${rule.options.join(', ')}`);
    einige('  ! ', rule.issues);
    if (!rule.issues.length) out.push('  clean');
    out.push('');
  }

  if (sections.includes('owners')) {
    const o = report.owners;
    out.push(`OWNERSHIP  ${o.owned} owned / ${o.unowned} path-neutral`);
    for (const [group, count] of [...o.groups].sort((a, b) => b[1] - a[1])) {
      out.push(`  ${String(count).padEnd(5)} ${group}`);
      const parties = o.group_parties.get(group) ?? [];
      if (parties.length) out.push(`        parties (${parties.length}): ${parties.join(', ')}`);
    }
    if (o.additive.length) out.push(`  ! additive path modifiers: ${o.additive.join(', ')}`);
    if (o.unused_flags.length) out.push(`  ! flags never read in the tree: ${o.unused_flags.join(', ')}`);
    for (const [token, ids] of o.multi_root)
      out.push(`  ! ${token} owns ${ids.length} branch roots: ${ids.join(', ')}`);
    out.push('');
  }

  if (sections.includes('matrix')) {
    out.push('STATE MATRIX  option / historical AI / live / zeroed / orphans / stranded');
    for (const row of report.matrix) {
      out.push(
        `  ${row.option.padEnd(22)} ${anAus(row.historical).padEnd(4)} ${String(row.live).padStart(5)} ${String(row.zeroed).padStart(7)} ${String(row.orphan_count).padStart(8)} ${String(row.stranded_count).padStart(9)}`,
      );
      if (row.orphans.length) out.push(`      orphans: ${row.orphans.join(', ')}`);
      if (row.stranded.length) out.push(`      stranded gates: ${row.stranded.join(', ')}`);
      if (row.unevaluable) out.push(`      unevaluable modifiers: ${row.unevaluable}`);
    }
    out.push('');
  }

  if (sections.includes('graph')) {
    const g = report.graph;
    out.push(
      `GRAPH  ${g.roots} roots, ${g.no_ai_will_do} focuses with no ai_will_do, ${g.mutex_tie_count} path-relevant mutex ties, ${g.neutral_ties} path-neutral ties`,
    );
    einige('  ! tie ', g.mutex_ties);
    if (g.mutex_both_owned_count) {
      out.push(`  ! mutex pairs boosted on both sides: ${g.mutex_both_owned_count}`);
      einige('      ', g.mutex_both_owned);
    }
    if (g.historical_override_count) {
      out.push(`  ! alive only via global history under an explicit rule: ${g.historical_override_count}`);
      einige('      ', g.historical_overrides);
    }
    out.push('');
  }

  if (sections.includes('plans')) {
    const p = report.plans;
    out.push(`STRATEGY PLANS  ${p.plans}`);
    if (p.no_focus_factors.length) out.push(`  no focus_factors: ${p.no_focus_factors.join(', ')}`);
    if (p.reads_game_rule.length) out.push(`  ! reads has_game_rule: ${p.reads_game_rule.join(', ')}`);
    if (p.zeroed_by_every_plan.length)
      out.push(`  ! zeroed by every plan (${p.zeroed_by_every_plan_count}): ${p.zeroed_by_every_plan.join(', ')}`);
    einige('  ! ', p.conflicts);
    out.push('');
  }

  if (sections.includes('rewards')) {
    out.push(`DANGER REWARDS  ${report.rewards.length}`);
    einige('  ', report.rewards);
    out.push('');
  }

  if (sections.includes('mechanics')) {
    const m = report.mechanics;
    out.push(
      `MECHANICS  ${m.burden_count} burdens, ${m.decisions} decisions in ${m.categories.length} categories, ${m.gui_count} GUIs`,
    );
    for (const row of m.burdens)
      out.push(
        rstrip(
          `  ${row.kind.padEnd(19)} ${row.name.padEnd(38)} focus ${String(row.focus_cures.length).padStart(2)} / decision ${String(row.decision_cures.length).padStart(2)} ${row.categories.join(', ')}`,
        ),
      );
    for (const row of m.guis) out.push(`  gui  ${row.id.padEnd(34)} ${row.context.padEnd(20)} ${row.backing}`);
    if (m.unrelieved.length)
      out.push(`  nothing relieves (${m.unrelieved_count}, judge the sign yourself): ${m.unrelieved.join(', ')}`);
    einige('  ! ', m.issues);
    if (!m.issues.length) out.push('  clean');
    out.push('');
  }

  if (sections.includes('government')) {
    const gov = report.government;
    const h = gov.history;
    out.push(`GOVERNMENT  ${gov.verdict}`);
    out.push(
      `  elections  last ${h.last_election || '-'} every ${h.frequency || '-'} months, term_limit ${h.term_limit}${h.killswitch ? ', generic_election_killswitch' : ''}`,
    );
    for (const [sub, summary] of gov.roster) out.push(`  ${sub.padEnd(28)} ${summary}`);
    out.push(`  walker  ${gov.walker || 'none'}`);
    einige('    ', gov.timetable);
    einige('  ! ', gov.issues);
    out.push('');
  }

  return `${rstrip(out.join('\n'))}\n`;
}

function alsJson(report: Bericht): unknown {
  const buckets = report.rule.buckets;
  if (buckets === undefined) return report;
  return {
    ...report,
    rule: { ...report.rule, buckets: new Map([...buckets].map(([k, w]) => [k, new Gleitkomma(w)])) },
  };
}

const JSON_ESCAPE = new Map([
  ['"', '\\"'],
  ['\\', '\\\\'],
  ['\n', '\\n'],
  ['\r', '\\r'],
  ['\t', '\\t'],
  ['\b', '\\b'],
  ['\f', '\\f'],
]);

/** A string as Python's json writes it with ensure_ascii: everything outside space to tilde escaped. */
const jsonText = (s: string): string =>
  `"${s.replace(/[^ -~]|["\\]/g, z => JSON_ESCAPE.get(z) ?? `\\u${z.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;

/** `json.dumps(wert, indent=2, sort_keys=True)` of Python; maps are objects, {@link Gleitkomma} a float. */
function pyJson(wert: unknown, tiefe = 0): string {
  const einzug = '  '.repeat(tiefe + 1);
  const schluss = '  '.repeat(tiefe);
  if (wert === null) return 'null';
  if (typeof wert === 'boolean') return wert ? 'true' : 'false';
  if (typeof wert === 'number') return String(wert);
  if (typeof wert === 'string') return jsonText(wert);
  if (wert instanceof Gleitkomma) return floatRepr(wert.wert);
  if (Array.isArray(wert)) {
    if (!wert.length) return '[]';
    return `[\n${wert.map((v: unknown) => einzug + pyJson(v, tiefe + 1)).join(',\n')}\n${schluss}]`;
  }
  if (typeof wert !== 'object') throw new TypeError(`json: ${typeof wert} is not serialisable`);
  const eintraege = (
    wert instanceof Map
      ? [...wert.entries()].map(([k, v]: [unknown, unknown]) => [String(k), v] as const)
      : Object.entries(wert)
  ).sort(([x], [y]) => vergleiche(x, y));
  if (!eintraege.length) return '{}';
  return `{\n${eintraege.map(([k, v]) => `${einzug}${jsonText(k)}: ${pyJson(v, tiefe + 1)}`).join(',\n')}\n${schluss}}`;
}

function main(): number {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      path: { type: 'string', default: '.' },
      section: { type: 'string', multiple: true },
      limit: { type: 'string', default: '15' },
      format: { type: 'string', default: 'text' },
    },
  });
  const gueltig = [...SECTIONS, 'all'];
  const falsch = (values.section ?? []).find(s => !gueltig.includes(s));
  if (values.tag === undefined || falsch !== undefined || !['text', 'json'].includes(values.format)) {
    console.error(
      `usage: node tools/werkzeuge/ki-pfad/ai-path-report.ts --tag TAG [--path MOD] [--section {${gueltig.join(',')}}]… [--limit N] [--format {text,json}]`,
    );
    return 2;
  }
  const tag = values.tag.toUpperCase();
  let sections = values.section ?? ['all'];
  if (sections.includes('all')) sections = [...SECTIONS];
  if (sections.includes('rule') || sections.includes('wiring')) sections = [...sections, 'rule'];
  let report: Bericht;
  try {
    report = buildReport(values.path, tag, Math.max(pyInt(values.limit), 0));
  } catch (fehler) {
    if (!(fehler instanceof KeinFokus)) throw fehler;
    console.error(fehler.message);
    return 1;
  }
  process.stdout.write(values.format === 'json' ? `${pyJson(alsJson(report))}\n` : render(report, sections));
  return 0;
}

process.exitCode = main();
