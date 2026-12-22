import { pyFloat, re, vergleiche } from '../py.ts';
import type { Fund } from './cleanup-or.ts';
import { NODE_OPERATORS, type Knoten, type Quelle } from './quelle.ts';
import { RE_BARE_INT, RE_BARE_NUMBER } from './zeilen.ts';
import { at, da, wert } from '../da.ts';

const STATEMENT_BLOCK_KEYS = new Set([
  'NOT',
  'OR',
  'AND',
  'limit',
  'trigger',
  'available',
  'allowed',
  'visible',
  'potential',
  'if',
  'else_if',
  'else',
  'hidden_trigger',
  'hidden_effect',
  'immediate',
  'option',
  'effect',
  'completion_reward',
]);
const LIST_PARENT_KEYS = new Set(['mission_type_stats']);
const RE_BARE_IDENTIFIER = re(String.raw`^[A-Za-z_][A-Za-z0-9_]*$`);
const TIER_KEYWORDS = new Set(['if', 'else_if']);
const LEADER_EFFECT_PREFIX = 'set_leader_';
const LEADER_COUNTER_SUFFIX = '_leader';
const SET_IDEOLOGY_PREFIX = 'set_';
const DO_NOT_RETIRE_FLAG = 'do_not_retire';
export const PARTY_SLOT_NAMES = [
  'Western_Autocracy',
  'conservatism',
  'liberalism',
  'socialism',
  'communist_state',
  'anarchist_communism',
  'reactionary',
  'Autocracy',
  'moderate_shiite',
  'hardline_shiite',
  'Kingdom',
  'Caliphate',
  'Neutral_Muslim_Brotherhood',
  'Neutral_Autocracy',
  'Neutral_conservatism',
  'oligarchism',
  'Neutral_Libertarian',
  'Neutral_green',
  'neutral_Social',
  'Neutral_Communism',
  'Nat_Populism',
  'Nat_Fascism',
  'Nat_Autocracy',
  'Monarchist',
];
const LOG_NOT_NEEDED_KEYS = new Set(['log', 'custom_effect_tooltip', 'effect_tooltip']);

const sortiereFunde = (funde: Fund[]): Fund[] => funde.sort((a, b) => a[0] - b[0] || vergleiche(a[1], b[1]));

/** Flag a lone word inside a trigger/effect block (NOT = { my_trigger }). */
export function checkBareStatementToken(src: Quelle): Fund[] {
  const tokens = src.tokens;
  const funde: Fund[] = [];
  const stapel: (string | null)[] = [];
  const n = tokens.length;
  let i = 0;
  while (i < n) {
    const [tok, zeile] = at(tokens, i);
    if (tok === '{') {
      const vonSchluessel = i >= 2 && NODE_OPERATORS.has(at(tokens, i - 1)[0]);
      stapel.push(vonSchluessel ? at(tokens, i - 2)[0] : null);
      i++;
      continue;
    }
    if (tok === '}') {
      stapel.pop();
      i++;
      continue;
    }
    if (i + 1 < n && NODE_OPERATORS.has(at(tokens, i + 1)[0])) {
      i += i + 2 < n && at(tokens, i + 2)[0] === '{' ? 2 : 3;
      continue;
    }
    const oben = stapel[stapel.length - 1];
    if (
      oben !== undefined &&
      oben !== null &&
      STATEMENT_BLOCK_KEYS.has(oben) &&
      !(stapel.length > 1 && LIST_PARENT_KEYS.has(stapel[stapel.length - 2] ?? '')) &&
      RE_BARE_IDENTIFIER.match(tok)
    )
      funde.push([zeile, `bare "${tok}" inside ${oben} = { }: add "= yes" to call the scripted trigger/effect`]);
    i++;
  }
  return funde;
}

const firstChild = (knoten: Knoten, key: string): Knoten | null => knoten.children.find(c => c.key === key) ?? null;

function isBGuard(knoten: Knoten): boolean {
  if (knoten.key !== 'NOT' || knoten.children.length !== 1) return false;
  const check = at(knoten.children, 0);
  return check.key === 'check_variable' && check.children.length === 1 && at(check.children, 0).key === 'b';
}

function leaderTierCheck(limit: Knoten): [string, number] | null {
  for (const kind of limit.children) {
    if (kind.key !== 'check_variable' || kind.children.length !== 1) continue;
    const v = at(kind.children, 0);
    if (v.key.endsWith(LEADER_COUNTER_SUFFIX) && v.op === '=' && v.value && RE_BARE_INT.match(v.value))
      return [v.key, Number(v.value)];
  }
  return null;
}

function tierDiscriminates(limit: Knoten, counter: string): boolean {
  for (const kind of limit.children) {
    if (kind.key === 'check_variable' && kind.children.length === 1 && at(kind.children, 0).key === counter) continue;
    if (isBGuard(kind)) continue;
    return true;
  }
  return false;
}

function branchGateToken(kind: Knoten): string | null {
  if (kind.key === 'western_autocrats_are_in_power' && kind.value === 'yes') return 'set_Western_Autocracy';
  if (kind.key !== 'check_variable' || kind.children.length !== 1) return null;
  const innen = at(kind.children, 0);
  if (innen.key !== 'ruling_party' || !innen.value || !RE_BARE_INT.match(innen.value)) return null;
  const name = PARTY_SLOT_NAMES[Number(innen.value)];
  return name === undefined ? null : SET_IDEOLOGY_PREFIX + name;
}

function branchFlag(knoten: Knoten): string | null {
  const limit = firstChild(knoten, 'limit');
  if (limit === null) return null;
  for (const kind of limit.children) {
    const gefunden = branchGateToken(kind);
    if (gefunden) return gefunden;
  }
  return null;
}

const branchDiscriminates = (knoten: Knoten, flag: string): boolean => {
  const limit = firstChild(knoten, 'limit');
  return limit !== null && limit.children.some(kind => branchGateToken(kind) !== flag);
};

type Tier = [knoten: Knoten, counter: string, nummer: number, unterschieden: boolean];

function collectLeaderTiers(knoten: Knoten | null, geschuetzt: boolean, tiers: Tier[]): void {
  if (knoten === null) return;
  for (const kind of knoten.children) {
    if (!TIER_KEYWORDS.has(kind.key) || branchFlag(kind)) continue;
    const limit = firstChild(kind, 'limit');
    if (limit === null) continue;
    const tier = leaderTierCheck(limit);
    if (tier) tiers.push([kind, tier[0], tier[1], geschuetzt || tierDiscriminates(limit, tier[0])]);
    else collectLeaderTiers(kind, true, tiers);
  }
}

function counterDelta(knoten: Knoten, effekt: string): Knoten | null {
  for (const kind of knoten.children) {
    if (kind.key !== effekt || kind.children.length !== 1) continue;
    const v = at(kind.children, 0);
    if (v.value && RE_BARE_INT.match(v.value)) return v;
  }
  return null;
}

function doNotRetireSubtract(tier: Knoten): Knoten | null {
  for (const kind of tier.children) {
    if (!TIER_KEYWORDS.has(kind.key)) continue;
    const limit = firstChild(kind, 'limit');
    if (limit === null) continue;
    const flagge = firstChild(limit, 'has_country_flag');
    if (flagge === null || flagge.value !== DO_NOT_RETIRE_FLAG) continue;
    return counterDelta(kind, 'subtract_from_variable');
  }
  return null;
}

function checkLeaderTier(tier: Knoten, counter: string, nummer: number, funde: Fund[]): void {
  const add = counterDelta(tier, 'add_to_variable');
  let schritt: number | null = null;
  if (add && add.key === counter) {
    schritt = Number(add.value);
    if (schritt !== 1)
      funde.push([
        add.line,
        `tier ${counter} = ${nummer} advances the counter by ${schritt} -- every tier must advance it by exactly 1 (the tier index is not the step); ${schritt} leaves later leaders unreachable`,
      ]);
  }
  const sub = doNotRetireSubtract(tier);
  if (sub === null) return;
  if (sub.key !== counter)
    funde.push([
      sub.line,
      `do_not_retire subtracts from ${sub.key}, but this tier advances ${counter} -- the leader retires anyway and ${sub.key} is driven below its own tier 0`,
    ]);
  else if (schritt !== null && Number(sub.value) !== schritt)
    funde.push([
      sub.line,
      `do_not_retire subtracts ${String(sub.value)} from ${counter} but the tier added ${schritt} -- they must cancel out or do_not_retire does not keep the leader`,
    ]);
}

function checkLeaderBranch(
  flag: string,
  tiers: readonly Tier[],
  counterOwners: Map<string, Set<string>>,
  funde: Fund[],
): void {
  const gruppen = new Map<string, [Knoten, number, boolean][]>();
  for (const [tier, counter, nummer, unterschieden] of tiers)
    gruppen.set(counter, [...(gruppen.get(counter) ?? []), [tier, nummer, unterschieden]]);
  const eigener = flag.slice(SET_IDEOLOGY_PREFIX.length) + LEADER_COUNTER_SUFFIX;
  for (const [counter, eintraege] of gruppen) {
    const geliehen = counter !== eigener && (gruppen.has(eigener) || wert(counterOwners, counter).size > 1);
    if (geliehen)
      funde.push([
        at(eintraege, 0)[0].line,
        `tiers under ${flag} count with ${counter}, not ${eigener} -- the two ideologies share one counter, so each election skips leaders in the other's rotation`,
      ]);
    let erhoeht = false;
    const plain = new Map<number, number>();
    for (const [tier, nummer, unterschieden] of eintraege) {
      const add = counterDelta(tier, 'add_to_variable');
      erhoeht = erhoeht || (add !== null && add.key === counter);
      checkLeaderTier(tier, counter, nummer, funde);
      if (unterschieden) continue;
      const vorher = plain.get(nummer);
      if (vorher !== undefined)
        funde.push([
          tier.line,
          `duplicate tier ${counter} = ${nummer} (already handled at line ${vorher}) with no further condition to tell the two apart -- one of the leaders is unreachable`,
        ]);
      else plain.set(nummer, tier.line);
    }
    if (!erhoeht || geliehen) continue;
    const nummern = [...new Set(eintraege.map(([, n]) => n))].sort((a, b) => a - b);
    const hoechste = at(nummern, nummern.length - 1);
    let luecke: number | null = null;
    for (let n = 0; n < hoechste; n++)
      if (!nummern.includes(n)) {
        luecke = n;
        break;
      }
    if (luecke !== null) {
      const gap = luecke;
      const gestrandet = da(eintraege.find(([, n]) => n > gap))[0];
      funde.push([
        gestrandet.line,
        `no tier for ${counter} = ${gap} under ${flag} -- the counter never reaches ${gap + 1}, so this leader and every later one can never fire`,
      ]);
    }
  }
}

function collectLeaderBranches(container: Knoten, branches: [Knoten, string][], funde: Fund[]): void {
  let plain = new Map<string, number>();
  for (const kind of container.children) {
    if (kind.children.length === 0) continue;
    if (kind.key === 'if') plain = new Map();
    const flag = TIER_KEYWORDS.has(kind.key) ? branchFlag(kind) : null;
    if (flag === null) {
      collectLeaderBranches(kind, branches, funde);
      continue;
    }
    const vorher = plain.get(flag);
    if (vorher !== undefined)
      funde.push([
        kind.line,
        `duplicate ${flag} branch (already handled at line ${vorher}) -- if/else_if stops at the first match, so this branch never runs`,
      ]);
    else if (!branchDiscriminates(kind, flag)) plain.set(flag, kind.line);
    branches.push([kind, flag]);
  }
}

function checkImpossibleBGuards(knoten: Knoten, funde: Fund[]): void {
  for (const kind of knoten.children) {
    if (isBGuard(kind) && at(at(kind.children, 0).children, 0).value === '0')
      funde.push([
        kind.line,
        'NOT = { check_variable = { b = 0 } } is always false -- b reads 0 when unset, so this tier can never fire (the guard counts from 1)',
      ]);
    checkImpossibleBGuards(kind, funde);
  }
}

/** Flag retired set_<ideology> country flags in runtime scripts. */
export function checkRetiredIdeologyFlags(src: Quelle): Fund[] {
  const retired = new Set(PARTY_SLOT_NAMES.map(n => `set_${n}`));
  const operationen = new Set(['has_country_flag', 'set_country_flag', 'clr_country_flag']);
  const funde: Fund[] = [];
  if (!src.raw.includes('_country_flag') || ![...retired].some(f => src.raw.includes(f))) return funde;
  const lauf = (knoten: readonly Knoten[]): void => {
    for (const k of knoten) {
      let wert = k.value;
      let zeile = k.line;
      if (operationen.has(k.key) && wert === null) {
        const flagge = firstChild(k, 'flag');
        if (flagge !== null) {
          wert = flagge.value;
          zeile = flagge.line;
        }
      }
      if (operationen.has(k.key) && wert !== null && retired.has(wert))
        funde.push([
          zeile,
          `retired ideology flag ${wert} -- gate on ruling_party (slot 0: western_autocrats_are_in_power)`,
        ]);
      lauf(k.children);
    }
  };
  lauf(src.tree);
  return sortiereFunde(funde);
}

/** Flag malformed leader rotations in common/scripted_effects/*_political_leaders.txt. */
export function checkLeaderRotation(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const wurzel of src.tree) {
    if (!wurzel.key.startsWith(LEADER_EFFECT_PREFIX)) continue;
    const branches: [Knoten, string][] = [];
    collectLeaderBranches(wurzel, branches, funde);
    const branchTiers: [string, Tier[]][] = [];
    const counterOwners = new Map<string, Set<string>>();
    for (const [branch, flag] of branches) {
      const tiers: Tier[] = [];
      collectLeaderTiers(branch, false, tiers);
      branchTiers.push([flag, tiers]);
      for (const [, counter] of tiers) {
        const besitzer = counterOwners.get(counter) ?? new Set<string>();
        besitzer.add(flag);
        counterOwners.set(counter, besitzer);
      }
    }
    for (const [flag, tiers] of branchTiers) checkLeaderBranch(flag, tiers, counterOwners, funde);
    checkImpossibleBGuards(wurzel, funde);
  }
  return sortiereFunde(funde);
}

type Bedingung = string;

function conditionKey(knoten: Knoten): Bedingung | null {
  if (knoten.value !== null)
    return knoten.value === '""' ? null : JSON.stringify([knoten.key, knoten.op, knoten.value]);
  const kinder = knoten.children.map(conditionKey);
  return kinder.includes(null) ? null : JSON.stringify([knoten.key, knoten.op, kinder]);
}

function strictBound(knoten: Knoten): [string, string, number] | null {
  let subjekt = JSON.stringify([knoten.key]);
  let k = knoten;
  if (k.key === 'check_variable' && k.children.length === 1) {
    k = at(k.children, 0);
    subjekt = JSON.stringify(['check_variable', k.key]);
  }
  if ((k.op === '<' || k.op === '>') && k.value && RE_BARE_NUMBER.match(k.value))
    return [subjekt, k.op, pyFloat(k.value) ?? 0];
  return null;
}

type Bed = [Bedingung | null, [string, string, number] | null];

function covers(spaeter: Bed, frueher: Bed): boolean {
  if (spaeter[0] !== null && spaeter[0] === frueher[0]) return true;
  if (spaeter[1] === null || frueher[1] === null) return false;
  const [subjekt, op, zahl] = spaeter[1];
  const [fSubjekt, fOp, fZahl] = frueher[1];
  if (subjekt !== fSubjekt || op !== fOp) return false;
  return op === '>' ? zahl >= fZahl : zahl <= fZahl;
}

function nestedBranches(branch: Knoten): Knoten[] {
  const gefunden: Knoten[] = [];
  for (const kind of branch.children) {
    if (kind.key === 'if') break;
    if ((kind.key === 'else_if' || kind.key === 'else') && kind.value === null)
      gefunden.push(kind, ...nestedBranches(kind));
  }
  return gefunden;
}

function* branchChains(knoten: readonly Knoten[]): Generator<Knoten[]> {
  for (const [index, k] of knoten.entries()) {
    if (k.key !== 'if' || k.value !== null) continue;
    const kette = [k, ...nestedBranches(k)];
    for (const folger of knoten.slice(index + 1)) {
      if (folger.key !== 'else_if' && folger.key !== 'else') break;
      kette.push(folger);
    }
    yield kette;
  }
}

/** Flag an else_if that an earlier branch of its chain always takes first. */
export function checkShadowedBranches(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('else_if')) return funde;
  const lauf = (knoten: readonly Knoten[]): void => {
    for (const kette of branchChains(knoten)) {
      const frueher: [number, Bed[]][] = [];
      for (const branch of kette) {
        const limit = firstChild(branch, 'limit');
        if (limit === null) continue;
        const bedingungen: Bed[] = limit.children.map(k => [conditionKey(k), strictBound(k)]);
        if (branch.key === 'else_if')
          for (const [zeile, vorher] of frueher)
            if (vorher.every(b => bedingungen.some(c => covers(c, b)))) {
              funde.push([
                branch.line,
                `else_if never runs -- the branch at line ${zeile} already matches whenever this limit holds, and if/else_if stops at the first match`,
              ]);
              break;
            }
        frueher.push([branch.line, bedingungen]);
      }
    }
    for (const k of knoten) lauf(k.children);
  };
  lauf(src.tree);
  return funde;
}

/** (idea id, node) for each on_add/on_remove directly in an idea of the ideas > category > idea layout. */
export function* ideaLifecycleNodes(src: Quelle): Generator<[string, Knoten]> {
  for (const wurzel of src.tree) {
    if (wurzel.key !== 'ideas') continue;
    for (const kategorie of wurzel.children)
      for (const idee of kategorie.children)
        for (const k of idee.children) if (k.key === 'on_add' || k.key === 'on_remove') yield [idee.key, k];
  }
}

/** Warn on an idea on_add/on_remove log beside nothing but tooltips. */
export function checkIdeaLogNotNeeded(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('log')) return funde;
  for (const [idee, k] of ideaLifecycleNodes(src)) {
    const keys = new Set(k.children.map(c => c.key));
    if (keys.has('log') && keys.size > 1 && [...keys].every(key => LOG_NOT_NEEDED_KEYS.has(key)))
      funde.push([
        k.line,
        `${k.key} of ${idee} only shows tooltips, so its log records no state change -- drop the log`,
      ]);
  }
  return funde;
}
