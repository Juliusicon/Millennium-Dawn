import { pyFloat, re, sortiert, strip, type Treffer } from '../py.ts';
import type { Fund } from './cleanup-or.ts';
import type { Kontext } from './kontext.ts';
import {
  bisectLeft,
  blockBody,
  blockEnd,
  directChildMatches,
  findBraceClose,
  linesWith,
  outerBlocks,
  parseScriptNodes,
  RE_QUOTED_STRING,
  zeileBei,
  type Quelle,
} from './quelle.ts';
import { at, da, wert } from '../da.ts';

const RE_COUNTRY_SCOPE_OPEN = re(String.raw`^(\s*)([A-Z]{3}|FROM|ROOT|PREV|OWNER|CAPITAL)\s*=\s*\{`);
const LOGIC_KEYWORDS = new Set(['NOT', 'OR', 'AND', 'IF', 'GFX', 'GUI', 'ROW']);
const RE_LOGIC_SCOPE = re(String.raw`^\s*(NOT|OR|AND)\s*=\s*\{`);
const RE_CLOSE_BRACE_LINE = re(String.raw`^(\s*)\}\s*$`);
const RE_LEADING_INDENT = re(String.raw`^(\s*)`);
const RE_DLC_TOKEN = re(String.raw`\{|\}|has_dlc\s*=\s*"By Blood Alone"|\b(?:send_embargo|break_embargo)\b`);
const RE_IF_BEFORE_BRACE = re(String.raw`\b(?:if|else_if)\s*=\s*$`);
const RE_GATE_BEFORE_BRACE = re(String.raw`\b(?:trigger|available|visible|allowed)\s*=\s*$`);
const RE_ADD_TO_VAR = re(String.raw`^\s*(add_to_variable|add_to_temp_variable)\s*=\s*\{.*\}\s*$`);
const RE_DIVIDE_VAR = re(String.raw`\bdivide_variable\s*=\s*\{\s*(\S+)\s*=\s*(\S+)\s*\}`);
const NONZERO_GLOBAL_DIVISORS = new Set(['global.UN_general_assembly^num']);
const RE_IF_OPEN = re(String.raw`\bif\s*=\s*\{`);
const RE_ELSE_OPEN_PLAIN = re(String.raw`\belse\s*=\s*\{`);
const RE_CLAMP_GUARD = re(String.raw`clamp(?:_temp)?_variable\s*=\s*\{[^}]*var\s*=\s*(\S+)[^}]*min\s*=\s*([\d.]+)`);
const RE_CHECK_VAR_GT = re(String.raw`check_variable\s*=\s*\{\s*(\S+)\s*>\s*[\d.]+\s*\}`);
const RE_CHECK_VAR_LE = re(String.raw`check_variable\s*=\s*\{\s*(\S+)\s*[<=]\s*[\d.]+\s*\}`);
const RE_SET_VAR_NONZERO = re(String.raw`set_variable\s*=\s*\{\s*(\S+)\s*=\s*(-?[\d.]+)\s*\}`);
const RE_EVERY_COUNTRY_OPEN = re(String.raw`^\s*(every_other_country|every_country)\s*=\s*\{`);
const RE_ANY_COUNTRY_OPEN = re(String.raw`^\s*(any_other_country|any_country)\s*=\s*\{`);
const RE_LIMIT_OPEN = re(String.raw`\blimit\s*=\s*\{`);
const RE_IF_ELSE_OPEN = re(String.raw`\b(if|else_if|else)\s*=\s*\{`);
const RE_HAS_IDEA = re(String.raw`has_idea\s*=\s*(\w+)`);
const RE_OR_CONTENT = re(String.raw`OR\s*=\s*\{([^}]*)\}`);
const RE_LOG_ONLY_EFFECT = re(String.raw`log\s*=\s*\"[^\"]*\"\s*$`);
const RE_LOGGED_EFFECT_BLOCK_OPEN = re(
  String.raw`\b(option|complete_effect|remove_effect|timeout_effect|cancel_effect|on_add|on_remove|completion_reward|select_effect|immediate)\s*=\s*\{`,
);
const OPTION_NON_EFFECT_KEYS = new Set(['name', 'log', 'trigger', 'ai_chance']);
const RE_ALLOWED_OPEN_WB = re(String.raw`\ballowed\s*=\s*\{`);
const RE_POSSIBLE_OPEN_WB = re(String.raw`\bpossible\s*=\s*\{`);
export const RE_IS_X_NATION = re(String.raw`\bis_([a-z][a-z_]*_)?nation\s*=\s*yes\b`);
const RE_ON_HOOK_OPEN = re(String.raw`\bon_(add|remove)\s*=\s*\{`);
const RE_ADD_TO_GLOBAL_ARRAY = re(String.raw`add_to_array\s*=\s*\{\s*(?:array\s*=\s*)?(global\.\w+)`);
const RE_REMOVE_FROM_GLOBAL_ARRAY = re(String.raw`remove_from_array\s*=\s*\{\s*(?:array\s*=\s*)?(global\.\w+)`);
const RE_BRACE = re(String.raw`[{}]`);
const RE_PERCENT_CHANGE_SETTER = re(String.raw`\bpercent_change\b`);
const RE_CHANGE_INFLUENCE_CALL = re(String.raw`\bchange_[a-z_]*influence[a-z_]*percentage\s*=\s*yes\b`);
const RE_INFLUENCE_LOOP_OPEN = re(String.raw`^\s*(?:every|random)_[a-z_]*country[a-z_]*\s*=\s*\{`);
const RE_CHECK_VAR_GE_LE = re(String.raw`check_variable\s*=\s*\{[^}]*?(>=|<=)`);
const RE_CHECK_EXPR_OPEN = re(String.raw`\bcheck_expr\s*=\s*\{`);
const RE_CHECK_EXPR_BAD_OPERAND = re(
  String.raw`\b(greater_than_or_equals|less_than_or_equals|greater_than|less_than|not_equals|equals)\s*([><])\s*\S`,
);
const RE_EVERY_OWNED_CONTROLLED_STATE = re(String.raw`\bevery_owned_controlled_state\b`);
const WRONG_STAT_TRIGGERS = new Map([
  ['stability', 'has_stability'],
  ['war_support', 'has_war_support'],
  ['political_power', 'has_political_power'],
  ['manpower', 'has_manpower'],
  ['army_experience', 'has_army_experience'],
  ['navy_experience', 'has_navy_experience'],
  ['air_experience', 'has_air_experience'],
  ['legitimacy', 'has_legitimacy'],
  ['fuel', 'has_fuel'],
  ['has_command_power', 'command_power'],
  ['has_threat', 'threat'],
  ['has_surrender_progress', 'surrender_progress'],
]);
const RE_WRONG_STAT_TRIGGER = re(
  String.raw`(?<![\w.:@])(` + [...WRONG_STAT_TRIGGERS.keys()].join('|') + String.raw`)\s*([<>])`,
);
const RE_VARIABLE_BLOCK_OPEN = re(String.raw`\b(?:\w*_variable|check_expr)\s*=\s*\{`);
const RE_NOR = re(String.raw`\bNOR\s*=\s*\{`);
const RE_ON_DAILY_TAG = re(String.raw`^\s*(on_daily_[A-Z]{3}[A-Z_]*)\s*=\s*\{`);
const RE_SET_COUNTRY_FLAG = re(String.raw`\bset_country_flag\s*=\s*(\S+)`);
const RE_CLR_COUNTRY_FLAG = re(String.raw`\bclr_country_flag\s*=\s*(\S+)`);
const RE_STATEMENT_HEAD = re(String.raw`^([A-Za-z_][A-Za-z0-9_.]*)\s*=`);
const AI_DAILY_CACHE_STRUCTURAL = new Set([
  'effect',
  'if',
  'else',
  'else_if',
  'hidden_effect',
  'set_country_flag',
  'clr_country_flag',
]);
const RE_ENEMIES_STRENGTH_RATIO = re(String.raw`\benemies_strength_ratio\s*>\s*([\d.]+)`);
const RE_AI_STRATEGY_TYPE = re(String.raw`\bai_strategy\s*=\s*\{[^}]*?\btype\s*=\s*(\w+)`);
const RE_AI_STRATEGY_BLOCK = re(String.raw`^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{`);
const MOD_WIDE_WAR_BRAKE_RATIO = 0.75;
const RE_IS_AT_WAR = re(String.raw`\bis_at_war\s*=\s*(?:yes|no)\b`);
const TRADE_MODIFIER_HOME = 'common/scripted_effects/00_economic_effects.txt';
const RE_TRADE_MODIFIER = re(
  String.raw`\b(has_opinion_modifier|modifier)\s*=\s*(mutual_trade_agreement|mutual_trade_opinion|mutual_investment_treaty_opinion|mutual_investment_treaty_trade_opinion)\b`,
);
const RE_HAS_OPINION_MODIFIER_BLOCK = re(String.raw`\bhas_opinion_modifier\s*=\s*\{`);
const RE_WHILE_LOOP_OPEN = re(String.raw`\bwhile_loop_effect\s*=\s*\{`);
const RE_MAX_ITERATIONS = re(String.raw`\bmax_iterations\s*=`);
const RE_DAILY_MASTERY_OPEN = re(String.raw`\badd_daily_mastery\s*=\s*\{`);
const RE_MASTERY_INDEX = re(String.raw`\bindex\s*=`);
const RE_VAR_INDEX_SHORTHAND = re(String.raw`\bvar:([A-Za-z])\^`);
const RE_ELSE_OPEN = re(String.raw`(?<!_)\belse\s*=\s*\{`);
const RE_LOG_MULTI_QUOTE = re(String.raw`\blog\s*=\s*"[^"]*"[^"]*"`);
const RE_EQUIPMENT_BONUS_OPEN = re(String.raw`\badd_equipment_bonus\s*=\s*\{`);
const RE_BONUS_OPEN = re(String.raw`\bbonus\s*=\s*\{`);
const RE_BLOCK_ENTRY = re(String.raw`(\w+)\s*=\s*\{`);
const RE_EQUIPMENT_BONUS_NAME = re(String.raw`\b(?:name|project)\s*=`);
const RE_EQUIPMENT_EFFECT_OPEN = re(
  String.raw`\b(add_equipment_to_stockpile|send_equipment|add_equipment_production|add_equipment_subsidy)\s*=\s*\{`,
);
const RE_BUILDING_TYPE = re(String.raw`\btype\s*=\s*(\w+)`);
const RE_ACTIVE_DECISION = re(
  String.raw`\b(has_active_mission|has_active_decision|has_active_timed_decision)\s*=\s*([A-Za-z_]\w*)`,
);
const RE_RELATION_MODIFIER = re(
  String.raw`\badd_(relation|opinion)_modifier\s*=\s*\{[^{}]*?\bmodifier\s*=\s*([A-Za-z_]\w*)`,
);
const RE_ADD_TO_FACTION = re(String.raw`\badd_to_faction\s*=\s*([A-Za-z0-9_:.@\[\]]+)`);
const RE_CREATE_FACTION_DEPRECATED = re(String.raw`\bcreate_faction\s*=`);
const ADD_TO_FACTION_SCOPE_KEYWORDS = new Set(['ROOT', 'FROM', 'PREV', 'THIS', 'OWNER', 'CONTROLLER', 'CAPITAL']);
const RE_TAG_SCOPE = re(String.raw`^[A-Z]{2,3}$`);
const RE_RANDOM_SELECT_AMOUNT = re(String.raw`\brandom_select_amount\s*=\s*([^\s}]+)`);
export const RE_BARE_INT = re(String.raw`^-?\d+$`);
export const RE_BARE_NUMBER = re(String.raw`^-?\d+(?:\.\d+)?$`);
const RE_STAT_EFFECT_VALUE = re(String.raw`\b(add_stability|add_war_support)\s*=\s*(\S+)`);
const RE_STAT_EFFECT_MATH = re(String.raw`\s*[-+*/]`);
const RE_TAUTOLOGICAL_OR = re(String.raw`\bOR\s*=\s*\{\s*(\w+)\s*=\s*(yes|no)\s+(\w+)\s*=\s*(yes|no)\s*\}`);
const RE_CUSTOM_TRIGGER_TOOLTIP_OPEN = re(String.raw`\bcustom_trigger_tooltip\s*=\s*\{`);
const RE_HIDDEN_TRIGGER_OPEN = re(String.raw`\bhidden_trigger\s*=\s*\{`);
const MEMBER_IDEA_TO_ARRAY = new Map([
  ['EU_member', 'global.EU_member'],
  ['NATO_member', 'global.nato_members'],
  ['CSTO_member', 'global.CSTO_member'],
  ['AU_member', 'global.AU_member'],
  ['LoAS_member', 'global.arab_league_members'],
  ['LoAS_member_upd', 'global.arab_league_members'],
  ['OAU_member', 'global.OAU_member'],
  ['ecowas_member_state', 'global.ECOWAS_member'],
  ['idea_gcc_member_state', 'global.gcc_member_state'],
  ['faction_warsaw_pact_idea', 'global.WARSAW_PACT_member'],
  ['RAJ_BRICS_associate', 'global.BRICS_associates'],
  ['RAJ_BRICS_observer', 'global.BRICS_observers'],
]);
const MEMBER_IDEA_PATTERNS = new Map(
  [...MEMBER_IDEA_TO_ARRAY.keys()].map(idee => [
    idee,
    [
      re(String.raw`has_idea\s*=\s*` + idee),
      re(String.raw`NOT\s*=\s*\{[^}]*has_idea\s*=\s*` + idee),
      re(String.raw`(OVERLORD|FACTION_LEADER)\s*=\s*\{[^}]*has_idea\s*=\s*` + idee),
    ] as const,
  ]),
);

const istKommentar = (zeile: string): boolean => strip(zeile).startsWith('#');
const zaehleZeichen = (s: string, c: string): number => s.split(c).length - 1;
const vereinigt = (a: readonly number[], b: readonly number[]): number[] =>
  [...new Set([...a, ...b])].sort((x, y) => x - y);

/** Flag consecutive same-tag scope blocks that could be merged (_check_consecutive_scope_blocks). */
export function checkConsecutiveScopeBlocks(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  const stapel: [string | null, number, number][] = [];
  let tiefe = 0;
  let prevTag: string | null = null;
  let prevIndent: string | null = null;
  let prevOpen: number | null = null;
  let prevClose: number | null = null;
  let prevCloseDepth: number | null = null;
  let minDepth = 999999;
  const logikTiefen = new Set<number>();
  for (let i = 0; i < src.length; i++) {
    const opens = at(src.opens, i);
    const closes = at(src.closes, i);
    if (prevTag === null && !opens && !closes) continue;
    const zeile = src.zeile(i);
    const lineno = i + 1;
    const code = at(src.code, i);
    const stripped = strip(code);
    if (RE_LOGIC_SCOPE.match(code)) logikTiefen.add(tiefe + 1);
    const tagOpen = opens ? RE_COUNTRY_SCOPE_OPEN.match(zeile) : null;
    const tagName = tagOpen && !LOGIC_KEYWORDS.has(tagOpen.g(2)) ? tagOpen.g(2) : null;
    for (let k = 0; k < opens; k++) stapel.push([k === 0 ? tagName : null, tiefe + k + 1, lineno]);
    if (tagOpen && tagName !== null) {
      const indent = tagOpen.g(1);
      const inLogik = [...logikTiefen].some(d => d <= tiefe);
      const gleicheEltern = prevCloseDepth !== null && minDepth >= tiefe;
      if (
        !inLogik &&
        gleicheEltern &&
        prevTag === tagName &&
        prevIndent === indent &&
        prevClose !== null &&
        lineno - prevClose <= 4 &&
        src.zeilen.slice(prevClose, i).every(z => strip(z) === '')
      )
        funde.push([
          lineno,
          `consecutive ${tagName} = { } blocks (first at line ${String(prevOpen)}) -- merge into a single scope block to reduce tooltip nesting`,
        ]);
    }
    for (let k = 0; k < closes; k++) {
      const geschlossen = stapel.pop();
      if (geschlossen?.[0]) {
        prevTag = geschlossen[0];
        prevIndent = RE_LEADING_INDENT.match(src.zeile(geschlossen[2] - 1))?.g(1) ?? '';
        prevOpen = geschlossen[2];
        prevClose = lineno;
        prevCloseDepth = tiefe + opens - (k + 1);
        minDepth = prevCloseDepth;
      }
    }
    const neu = tiefe + opens - closes;
    if (prevClose !== null) minDepth = Math.min(minDepth, neu);
    for (const d of [...logikTiefen]) if (d > neu) logikTiefen.delete(d);
    if (prevTag !== null && stripped && !tagOpen && !RE_CLOSE_BRACE_LINE.match(zeile)) {
      if ((RE_LEADING_INDENT.match(zeile)?.g(1) ?? '') === prevIndent) prevTag = null;
    }
    tiefe = neu;
  }
  return funde;
}

/** Flag send_embargo/break_embargo without a has_dlc = "By Blood Alone" guard. */
export function checkEmbargoDlcGuard(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('_embargo')) return funde;
  const stapel: [boolean, boolean, boolean][] = [];
  for (const i of vereinigt(src.braceLines, linesWith(src, 'has_dlc', '_embargo'))) {
    const code = RE_QUOTED_STRING.sub(m => (m.g() === '"By Blood Alone"' ? m.g() : '""'), at(src.code, i));
    let letztesEnde = 0;
    for (const m of RE_DLC_TOKEN.finditer(code)) {
      const tok = m.g();
      if (tok === '{') {
        const vorher = code.slice(letztesEnde, m.start());
        stapel.push([RE_IF_BEFORE_BRACE.search(vorher) !== null, false, RE_GATE_BEFORE_BRACE.search(vorher) !== null]);
      } else if (tok === '}') stapel.pop();
      else if (tok.startsWith('has_dlc')) {
        const ziel = [...stapel].reverse().find(f => f[0]);
        if (ziel !== undefined) ziel[1] = true;
        else {
          let tor = -1;
          for (let idx = stapel.length - 1; idx >= 0; idx--)
            if (at(stapel, idx)[2]) {
              tor = idx;
              break;
            }
          if (tor >= 0) at(stapel, tor > 0 ? tor - 1 : 0)[1] = true;
          else if (stapel.length > 0) at(stapel, stapel.length - 1)[1] = true;
        }
      } else if (!stapel.some(f => f[1]))
        funde.push([
          i + 1,
          `${tok} without has_dlc = "By Blood Alone" guard -- wrap in if = { limit = { has_dlc = "By Blood Alone" } }`,
        ]);
      letztesEnde = m.end();
    }
  }
  return funde;
}

/** Flag divide_variable by a variable with no zero guard. */
export function checkDivideVariableZeroGuard(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('divide_variable')) return funde;
  const geschuetzt = new Set<string>();
  let tiefe = 0;
  const tiefenStapel: [number, string][] = [];
  let letzteIfVar: string | null = null;
  src.code.forEach((code, i) => {
    const opens = at(src.opens, i);
    const closes = at(src.closes, i);
    if (RE_IF_OPEN.search(code)) letzteIfVar = RE_CHECK_VAR_LE.search(code)?.g(1) ?? null;
    if (RE_ELSE_OPEN_PLAIN.search(code) && letzteIfVar) {
      geschuetzt.add(letzteIfVar);
      tiefenStapel.push([tiefe + opens, letzteIfVar]);
      letzteIfVar = null;
    }
    const clamp = RE_CLAMP_GUARD.search(code);
    if (clamp) {
      const wert = pyFloat(clamp.g(2));
      if (wert !== null && wert > 0) geschuetzt.add(clamp.g(1));
    }
    const pruefung = RE_CHECK_VAR_GT.search(code);
    if (pruefung) geschuetzt.add(pruefung.g(1));
    const setzen = RE_SET_VAR_NONZERO.search(code);
    if (setzen) {
      const wert = pyFloat(setzen.g(2));
      if (wert !== null && wert !== 0) geschuetzt.add(setzen.g(1));
    }
    const m = RE_DIVIDE_VAR.search(code);
    if (m) {
      const teiler = m.g(2);
      if (pyFloat(teiler) === null && !geschuetzt.has(teiler) && !NONZERO_GLOBAL_DIVISORS.has(teiler))
        funde.push([
          i + 1,
          `divide_variable by '${teiler}' without a zero guard -- add check_variable = { ${teiler} > 0 } before dividing`,
        ]);
    }
    const neu = tiefe + opens - closes;
    while (tiefenStapel.length > 0 && at(tiefenStapel, tiefenStapel.length - 1)[0] > neu)
      geschuetzt.delete(da(tiefenStapel.pop())[1]);
    tiefe = neu;
  });
  return funde;
}

/** Flag exact-duplicate consecutive add_to_variable / add_to_temp_variable lines. */
export function checkDuplicateAddToVariable(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'add_to_'))
    if (i && RE_ADD_TO_VAR.match(src.zeile(i)) && strip(src.zeile(i - 1)) === strip(src.zeile(i)))
      funde.push([
        i + 1,
        `duplicate consecutive add_to_variable line (same as line ${i}) -- likely copy-paste error; use the combined value in a single line`,
      ]);
  return funde;
}

function optionHasNoEffects(src: Quelle, start: number, end: number): boolean {
  const tokens = src.tokens;
  const zeilen = src.tokenZeilen;
  const option = parseScriptNodes(tokens.slice(bisectLeft(zeilen, start + 1), bisectLeft(zeilen, end + 1)), 0)[0].find(
    n => n.key === 'option',
  );
  if (option === undefined) return false;
  const keys = new Set(option.children.map(c => c.key));
  return keys.has('log') && [...keys].every(key => OPTION_NON_EFFECT_KEYS.has(key));
}

/** Flag effect blocks whose only content is a log. */
export function checkEmptyLogOnlyBlocks(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('log')) return funde;
  const oeffner = linesWith(src, 'option', '_effect', 'on_add', 'on_remove', 'completion_reward', 'immediate');
  for (const [start, end, m] of outerBlocks(src, oeffner, i => RE_LOGGED_EFFECT_BLOCK_OPEN.search(at(src.code, i)))) {
    let nurLog: boolean;
    if (m.g(1) === 'option') nurLog = optionHasNoEffects(src, start, end);
    else {
      let inhalt: string[];
      if (end - start === 1) {
        const code = at(src.code, start);
        const zu = code.lastIndexOf('}');
        const innen = strip(code.slice(m.end(), zu < 0 ? undefined : zu));
        if (zu < 0) throw new Error(`substring not found in ${code}`);
        inhalt = innen ? [innen] : [];
      } else
        inhalt = src.code
          .slice(start + 1, end - 1)
          .map(strip)
          .filter(c => c !== '');
      nurLog = inhalt.length > 0 && inhalt.every(z => RE_LOG_ONLY_EFFECT.match(z));
    }
    if (nurLog)
      funde.push([
        start + 1,
        `log = "..." is the only effect in this ${m.g(1)} block -- delete the block (a log records an effect that never runs)`,
      ]);
  }
  return funde;
}

/** Flag is_X_nation triggers in runtime contexts when a has_country_flag fast path exists. */
export function checkIsXNationRuntime(src: Quelle, k: Kontext, datei: string): Fund[] {
  if (datei.replaceAll('\\', '/').includes('common/scripted_triggers')) return [];
  if (!src.raw.includes('_nation')) return [];
  const funde: Fund[] = [];
  let imAllowed = false;
  let allowedTiefe = 0;
  let tiefe = 0;
  for (const row of vereinigt(src.braceLines, linesWith(src, '_nation'))) {
    const i = row + 1;
    const code = at(src.code, row);
    const opens = at(src.opens, row);
    const closes = at(src.closes, row);
    if ((RE_ALLOWED_OPEN_WB.search(code) && !code.includes('allowed_civil_war')) || RE_POSSIBLE_OPEN_WB.search(code)) {
      imAllowed = true;
      allowedTiefe = tiefe + opens - closes;
    }
    tiefe += opens - closes;
    if (imAllowed && tiefe <= allowedTiefe - 1) {
      imAllowed = false;
      allowedTiefe = 0;
    }
    if (imAllowed) continue;
    const m = RE_IS_X_NATION.search(code);
    if (!m) continue;
    const art = m.group(1) ?? '';
    const flagge = art ? `${art}nation_flag` : 'nation_flag';
    if (!k.nationFlaggen.has(flagge)) continue;
    const fenster = src.zeilen.slice(i - 1, i + 2).join(' ');
    if (re(String.raw`set_country_flag\s*=\s*(?:\{\s*flag\s*=\s*)?` + flagge + String.raw`\b`).search(fenster))
      continue;
    funde.push([
      i,
      `is_X_nation in runtime context -- use has_country_flag = ${flagge} for O(1) lookup (allowed = { } is OK for game-start checks)`,
    ]);
  }
  return funde;
}

function matchMemberIdeas(text: string): [string, string][] {
  const treffer: [string, string][] = [];
  for (const [idee, array] of MEMBER_IDEA_TO_ARRAY) {
    const [hat, nicht, scope] = wert(MEMBER_IDEA_PATTERNS, idee);
    if (!hat.search(text) || nicht.search(text) || scope.search(text)) continue;
    treffer.push([idee, array]);
  }
  if (treffer.length > 0) {
    const oder = RE_OR_CONTENT.search(text);
    if (oder && RE_HAS_IDEA.alle(oder.g(1)).some(x => !MEMBER_IDEA_TO_ARRAY.has(x))) return [];
  }
  return treffer;
}

/** Flag on_add blocks adding to a global array the sibling on_remove never removes from. */
export function checkOnAddArraySymmetry(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('on_add') || !src.raw.includes('add_to_array')) return funde;
  const stapel: number[] = [];
  const gruppen = new Map<number, { adds: [string, number][]; removes: Set<string> }>();
  for (const i of src.braceLines) {
    const code = at(src.code, i);
    const m = RE_ON_HOOK_OPEN.search(code);
    if (m) {
      const eltern = stapel.length > 0 ? at(stapel, stapel.length - 1) : -1;
      const text = src.code.slice(i, blockEnd(src, i)).join(' ');
      let eintrag = gruppen.get(eltern);
      if (eintrag === undefined) {
        eintrag = { adds: [], removes: new Set() };
        gruppen.set(eltern, eintrag);
      }
      if (m.g(1) === 'add') for (const a of RE_ADD_TO_GLOBAL_ARRAY.alle(text)) eintrag.adds.push([a, i + 1]);
      else for (const r of RE_REMOVE_FROM_GLOBAL_ARRAY.alle(text)) eintrag.removes.add(r);
    }
    for (const c of RE_BRACE.alle(code)) {
      if (c === '{') stapel.push(i);
      else stapel.pop();
    }
  }
  for (const eintrag of gruppen.values())
    for (const [array, zeile] of eintrag.adds)
      if (!eintrag.removes.has(array))
        funde.push([
          zeile,
          `on_add adds to ${array} but the sibling on_remove never removes from it -- removing the idea leaves a stale array entry`,
        ]);
  return funde;
}

/** Flag every_country/every_other_country over a membership idea when a pre-built array exists. */
export function checkEveryCountryMemberArray(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('has_idea')) return funde;
  for (const [offen, end, m] of outerBlocks(src, linesWith(src, 'every_'), i =>
    RE_EVERY_COUNTRY_OPEN.match(src.zeile(i)),
  )) {
    const block = src.code.slice(offen, end);
    if (block.some(c => c.includes('display_individual_scopes'))) continue;
    let limitText = '';
    let tiefe = 0;
    let imLimit = false;
    let limitStart = 0;
    for (const bc of block.slice(0, 30)) {
      if (RE_LIMIT_OPEN.search(bc) && tiefe === 1 && !imLimit && !RE_IF_ELSE_OPEN.search(bc)) {
        imLimit = true;
        limitStart = tiefe;
      }
      if (imLimit) {
        limitText += ` ${strip(bc)}`;
        tiefe += zaehleZeichen(bc, '{') - zaehleZeichen(bc, '}');
        if (tiefe <= limitStart) break;
      } else tiefe += zaehleZeichen(bc, '{') - zaehleZeichen(bc, '}');
    }
    const treffer = matchMemberIdeas(limitText);
    if (treffer.length === 0) continue;
    const ideen = treffer.map(([idee]) => idee).join(', ');
    const arrays = sortiert(new Set(treffer.map(([, a]) => a)));
    const token = m.g(1);
    const schutz =
      token === 'every_other_country'
        ? ' and keep the self-exclusion as if = { limit = { NOT = { tag = ROOT } } }'
        : '';
    const rat =
      arrays.length === 1
        ? `use for_each_scope_loop = { array = ${at(arrays, 0)} } instead (narrower iteration, better performance)${schutz}`
        : `split into one for_each_scope_loop per array (${arrays.join(', ')}) with mutual-exclusion guards (see simplification-patterns.md)${schutz}`;
    funde.push([offen + 1, `${token} with has_idea = ${ideen} -- ${rat}`]);
  }
  return funde;
}

/** Flag any_country/any_other_country testing a membership idea when a pre-built array exists. */
export function checkAnyCountryMemberArray(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('has_idea')) return funde;
  for (const [offen, end, m] of outerBlocks(src, linesWith(src, 'any_'), i =>
    RE_ANY_COUNTRY_OPEN.match(src.zeile(i)),
  )) {
    const body = src.code.slice(offen, end).slice(0, 30).map(strip).join(' ');
    const treffer = matchMemberIdeas(body);
    if (treffer.length === 0) continue;
    const ideen = treffer.map(([idee]) => idee).join(', ');
    const arrays = sortiert(new Set(treffer.map(([, a]) => a)));
    const rat =
      arrays.length === 1
        ? `use any_of_scopes = { array = ${at(arrays, 0)} } instead`
        : `use one any_of_scopes per array (${arrays.join(', ')}) inside an OR instead`;
    funde.push([
      offen + 1,
      `${m.g(1)} with has_idea = ${ideen} -- ${rat} (checks only members; when negating or using all_of_scopes, add OR = { ... exists = no } -- stale array entries do not auto-skip in triggers)`,
    ]);
  }
  return funde;
}

/** Flag percent_change setters that never reach change_influence_percentage. */
export function checkInfluenceSetterScope(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  const setzer = linesWith(src, 'percent_change').filter(i => RE_PERCENT_CHANGE_SETTER.search(at(src.code, i)));
  if (setzer.length === 0) return funde;
  if (!linesWith(src, 'percentage').some(i => RE_CHANGE_INFLUENCE_CALL.search(at(src.code, i)))) {
    for (const i of setzer)
      funde.push([
        i + 1,
        'percent_change is set but change_influence_percentage = yes is never called in this file -- the setter is a silent no-op',
      ]);
    return funde;
  }
  for (const [start, end] of outerBlocks(src, linesWith(src, 'country'), i =>
    RE_INFLUENCE_LOOP_OPEN.match(at(src.code, i)),
  )) {
    const block = src.code.slice(start, end);
    if (block.some(c => RE_PERCENT_CHANGE_SETTER.search(c)) && !block.some(c => RE_CHANGE_INFLUENCE_CALL.search(c)))
      funde.push([
        start + 1,
        'percent_change set inside a country-iteration loop with no change_influence_percentage = yes in the same loop -- the call must live inside the loop or it runs on stale/default values',
      ]);
  }
  return funde;
}

/** Flag check_variable with an inline >= or <=. */
export function checkCheckVarGeLe(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'check_variable')) {
    if (istKommentar(src.zeile(i))) continue;
    const m = RE_CHECK_VAR_GE_LE.search(at(src.code, i));
    if (m) {
      const op = m.g(1);
      const art = op === '>=' ? 'greater_than_or_equals' : 'less_than_or_equals';
      funde.push([
        i + 1,
        `check_variable does not accept '${op}' inline (silently mis-parsed) -- use compare = ${art} or rewrite as a strict inequality`,
      ]);
    }
  }
  return funde;
}

/** Flag check_expr operands chained with a raw comparator symbol. */
export function checkCheckExprBadOperand(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const [start, end] of outerBlocks(src, linesWith(src, 'check_expr'), i =>
    RE_CHECK_EXPR_OPEN.search(at(src.code, i)),
  ))
    for (let row = start; row < end; row++) {
      const m = RE_CHECK_EXPR_BAD_OPERAND.search(at(src.code, row));
      if (m) {
        const [op, sym] = [m.g(1), m.g(2)];
        funde.push([
          row + 1,
          `check_expr operand '${op}' chained with a raw '${sym}' -- use block form ${op} = { value = X } or a bare scalar (${op} = X), not '${op} ${sym} X'`,
        ]);
      }
    }
  return funde;
}

/** Flag every_owned_controlled_state, which does not exist. */
export function checkEveryOwnedControlledState(src: Quelle): Fund[] {
  return linesWith(src, 'every_owned_controlled_state')
    .filter(i => !istKommentar(src.zeile(i)) && RE_EVERY_OWNED_CONTROLLED_STATE.search(at(src.code, i)))
    .map(i => [i + 1, 'every_owned_controlled_state does not exist -- use every_controlled_state'] as const);
}

/** Flag stat comparisons that use a nonexistent trigger name. */
export function checkWrongStatTrigger(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('<') && !src.raw.includes('>')) return funde;
  let tiefe = 0;
  let variablenTiefe: number | null = null;
  for (const row of vereinigt(src.braceLines, linesWith(src, '<', '>'))) {
    const code = at(src.depthCode, row);
    if (variablenTiefe === null) {
      if (RE_VARIABLE_BLOCK_OPEN.search(code)) variablenTiefe = tiefe;
      else
        for (const m of RE_WRONG_STAT_TRIGGER.finditer(code)) {
          const [falsch, op] = [m.g(1), m.g(2)];
          funde.push([row + 1, `${falsch} ${op} is not a trigger -- use ${wert(WRONG_STAT_TRIGGERS, falsch)} ${op}`]);
        }
    }
    tiefe += at(src.delta, row);
    if (variablenTiefe !== null && tiefe <= variablenTiefe) variablenTiefe = null;
  }
  return funde;
}

/** Flag NOR, which is not a HOI4 trigger keyword. */
export function checkNorBlock(src: Quelle): Fund[] {
  return linesWith(src, 'NOR')
    .filter(i => !istKommentar(src.zeile(i)) && RE_NOR.search(at(src.code, i)))
    .map(
      i => [i + 1, 'NOR is not a HOI4 trigger keyword -- use separate NOT blocks or NOT = { OR = { ... } }'] as const,
    );
}

/** Flag an on_daily_TAG block that only refreshes country flags. */
export function checkAiDailyFlagCache(src: Quelle, k: Kontext, datei: string): Fund[] {
  if (!datei.replaceAll('\\', '/').includes('common/on_actions')) return [];
  const funde: Fund[] = [];
  for (const [i, next, kopf] of outerBlocks(src, linesWith(src, 'on_daily_'), row =>
    RE_ON_DAILY_TAG.match(at(src.depthCode, row)),
  )) {
    const name = kopf.g(1);
    if (k.aiDailyAllowlist.has(name)) continue;
    const gesetzt = new Set<string>();
    const geloescht = new Set<string>();
    let echteArbeit = false;
    let limitTiefe: number | null = null;
    let tiefe = 0;
    for (let offset = 0; offset < next - i; offset++) {
      const code = at(src.depthCode, i + offset);
      const token = RE_STATEMENT_HEAD.match(strip(code))?.g(1) ?? null;
      if (limitTiefe === null) {
        if (token === 'limit') limitTiefe = tiefe;
        else if (offset && token && token !== name) {
          for (const f of RE_SET_COUNTRY_FLAG.alle(code)) gesetzt.add(f);
          for (const f of RE_CLR_COUNTRY_FLAG.alle(code)) geloescht.add(f);
          if (!AI_DAILY_CACHE_STRUCTURAL.has(token)) echteArbeit = true;
        }
      }
      tiefe += at(src.delta, i + offset);
      if (limitTiefe !== null && tiefe <= limitTiefe) limitTiefe = null;
    }
    const erneuert = sortiert([...gesetzt].filter(f => geloescht.has(f)));
    if (erneuert.length > 0 && !echteArbeit)
      funde.push([
        i + 1,
        `${name} only refreshes country flags (${erneuert.join(', ')}) -- ai_strategy enable and focus ai_will_do are already evaluated lazily; write the condition inline instead of caching it daily`,
      ]);
  }
  return funde;
}

/** Flag a per-tag avoid_starting_wars brake already covered by the mod-wide one. */
export function checkRedundantAvoidStartingWars(src: Quelle, datei: string): Fund[] {
  const normal = datei.replaceAll('\\', '/');
  if (!normal.includes('common/ai_strategy/') || normal.endsWith('MD_war_declaration_ai.txt')) return [];
  const funde: Fund[] = [];
  if (!src.raw.includes('enemies_strength_ratio') || !src.raw.includes('avoid_starting_wars')) return funde;
  for (const [i, next, kopf] of outerBlocks(
    src,
    src.braceLines,
    row =>
      !src.zeile(row).startsWith(' ') &&
      !src.zeile(row).startsWith('\t') &&
      RE_AI_STRATEGY_BLOCK.match(at(src.depthCode, row)),
  )) {
    const block = src.depthCode.slice(i, next);
    const text = block.join('\n');
    const k = block.findIndex(c => strip(c).startsWith('enable'));
    if (k < 0) continue;
    const enableIdx = i + k;
    const enableText = src.depthCode.slice(enableIdx, blockEnd(src, enableIdx)).join('\n');
    const ratio = RE_ENEMIES_STRENGTH_RATIO.search(enableText);
    const typen = new Set(RE_AI_STRATEGY_TYPE.alle(text));
    if (
      ratio &&
      (pyFloat(ratio.g(1)) ?? Number.NaN) >= MOD_WIDE_WAR_BRAKE_RATIO &&
      enableText.includes('has_war = yes') &&
      typen.size === 1 &&
      typen.has('avoid_starting_wars')
    )
      funde.push([
        i + 1,
        `${kopf.g(1)} gates avoid_starting_wars on enemies_strength_ratio > ${ratio.g(1)} -- a strict subset of MD_avoid_new_wars_when_outmatched (> 0.75), so it never fires on a tick that block does not already own`,
      ]);
  }
  return funde;
}

/** Flag is_at_war, which the engine rejects as an unknown trigger. */
export function checkInvalidIsAtWar(src: Quelle): Fund[] {
  return linesWith(src, 'is_at_war')
    .filter(i => RE_IS_AT_WAR.search(at(src.depthCode, i)))
    .map(i => [i + 1, 'is_at_war is not a HOI4 trigger -- use has_war = yes/no'] as const);
}

/** Flag the trade agreement and treaty opinion modifiers outside their shared effects. */
export function checkTradeModifierOutsideSharedEffects(src: Quelle, datei: string): Fund[] {
  if (datei.replaceAll('\\', '/').endsWith(TRADE_MODIFIER_HOME)) return [];
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'mutual_')) {
    const m = RE_TRADE_MODIFIER.search(at(src.depthCode, i));
    if (!m) continue;
    const [schluessel, modifier] = [m.g(1), m.g(2)];
    const vertrag = modifier.includes('investment');
    const loesung =
      schluessel === 'has_opinion_modifier'
        ? `check is_in_array = { ${vertrag ? 'investment_treaty_partners' : 'trade_agreement_partners'} = TAG }`
        : `call ${vertrag ? 'set_mutual_investment_treaty' : 'set_improved_trade_agreement'}`;
    funde.push([i + 1, `${modifier} belongs to the shared effects in ${TRADE_MODIFIER_HOME} -- ${loesung} instead`]);
  }
  return funde;
}

/** Flag block-form has_opinion_modifier, which only accepts a modifier ID. */
export function checkHasOpinionModifierBlock(src: Quelle): Fund[] {
  return linesWith(src, 'has_opinion_modifier')
    .filter(i => RE_HAS_OPINION_MODIFIER_BLOCK.search(at(src.depthCode, i)))
    .map(i => [i + 1, 'has_opinion_modifier takes a modifier ID, not a block'] as const);
}

function imBlock(
  src: Quelle,
  literal: string,
  oeffner: typeof RE_IF_OPEN,
  schluessel: typeof RE_IF_OPEN,
  meldung: string,
  alle: boolean,
): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes(literal)) return funde;
  const text = src.text;
  for (const m of oeffner.finditer(text)) {
    const body = text.slice(m.end(), findBraceClose(text, m.end() - 1));
    for (const gefunden of alle
      ? schluessel.finditer(body)
      : [schluessel.search(body)].filter((t): t is Treffer => t !== null))
      funde.push([zeileBei(text, m.end() + gefunden.start()), meldung]);
  }
  return funde;
}

/** Flag max_iterations inside while_loop_effect: the engine ignores it. */
export function checkWhileLoopMaxIterations(src: Quelle): Fund[] {
  return imBlock(
    src,
    'while_loop_effect',
    RE_WHILE_LOOP_OPEN,
    RE_MAX_ITERATIONS,
    'max_iterations is not a valid while_loop_effect key -- the engine ignores it; bound the loop with its break variable',
    false,
  );
}

/** Flag index inside add_daily_mastery: the engine rejects it. */
export function checkDailyMasteryIndex(src: Quelle): Fund[] {
  return imBlock(
    src,
    'add_daily_mastery',
    RE_DAILY_MASTERY_OPEN,
    RE_MASTERY_INDEX,
    "index is not a valid add_daily_mastery key -- the engine rejects it (Invalid effect 'index'); filter with track, sub_doctrine, grand_doctrine or folder",
    true,
  );
}

/** Flag var:x^i shorthand: an array read needs the full variable name. */
export function checkVarIndexShorthand(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'var:')) {
    if (istKommentar(src.zeile(i))) continue;
    for (const m of RE_VAR_INDEX_SHORTHAND.finditer(at(src.code, i)))
      funde.push([i + 1, `var:${m.g(1)}^ is the shorthand form -- write the full array name, e.g. var:my_array^i`]);
  }
  return funde;
}

/** Flag a limit as a direct child of an else block. */
export function checkElseWithLimit(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('else') || !src.raw.includes('limit')) return funde;
  const text = src.text;
  for (const m of RE_ELSE_OPEN.finditer(text))
    for (const limit of directChildMatches(blockBody(text, m.end()), RE_LIMIT_OPEN))
      funde.push([
        zeileBei(text, m.end() + limit.start()),
        'limit inside an else block -- else takes no condition, so the engine rejects the block and the branch never runs; use else_if',
      ]);
  return funde;
}

/** Flag a log string carrying a second quoted run. */
export function checkLogNestedQuote(src: Quelle): Fund[] {
  return linesWith(src, 'log')
    .filter(i => !istKommentar(src.zeile(i)) && RE_LOG_MULTI_QUOTE.search(src.zeile(i)))
    .map(
      i =>
        [
          i + 1,
          'log string contains a second quoted run -- it closes the value early and the engine parses the remainder as effects; keep the log to one quoted string',
        ] as const,
    );
}

/** Flag add_equipment_bonus with no name/project, or a bonus type outside the enum. */
export function checkEquipmentBonus(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('add_equipment_bonus')) return funde;
  const text = src.text;
  for (const m of RE_EQUIPMENT_BONUS_OPEN.finditer(text)) {
    const enumWerte = k.equipmentBonusEnum();
    const body = blockBody(text, m.end());
    const zeile = zeileBei(text, m.start());
    if (!RE_EQUIPMENT_BONUS_NAME.search(body))
      funde.push([
        zeile,
        'add_equipment_bonus has no name = <loc key> (or project) -- the engine drops the whole effect',
      ]);
    if (enumWerte === null) continue;
    for (const bonus of directChildMatches(body, RE_BONUS_OPEN))
      for (const eintrag of directChildMatches(blockBody(body, bonus.end()), RE_BLOCK_ENTRY))
        if (!enumWerte.has(eintrag.g(1)))
          funde.push([
            zeile,
            `add_equipment_bonus bonus type '${eintrag.g(1)}' is not in script_enum_equipment_bonus_type -- the engine rejects the bonus`,
          ]);
  }
  return funde;
}

/** Flag an equipment effect naming equipment nothing defines. */
export function checkEquipmentTypeDefined(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('add_equipment_') && !src.raw.includes('send_equipment')) return funde;
  const text = src.text;
  for (const m of RE_EQUIPMENT_EFFECT_OPEN.finditer(text)) {
    const typ = RE_BUILDING_TYPE.search(blockBody(text, m.end()));
    if (!typ) continue;
    const namen = k.equipmentNames();
    if (namen === null || namen.has(typ.g(1))) continue;
    funde.push([
      zeileBei(text, m.end() + typ.start()),
      `${m.g(1)} type = ${typ.g(1)} is not defined in common/units/equipment/ -- the effect is a silent no-op`,
    ]);
  }
  return funde;
}

/** Flag has_active_mission / has_active_decision naming no decision. */
export function checkActiveDecisionDefined(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'has_active_')) {
    if (istKommentar(src.zeile(i))) continue;
    for (const m of RE_ACTIVE_DECISION.finditer(at(src.depthCode, i))) {
      const ids = k.decisionIds();
      if (ids === null || ids.has(m.g(2))) continue;
      funde.push([
        i + 1,
        `${m.g(1)} = ${m.g(2)} names no decision in common/decisions/ -- the trigger is always false`,
      ]);
    }
  }
  return funde;
}

/** Flag add_opinion_modifier / add_relation_modifier naming nothing. */
export function checkModifierRefDefined(src: Quelle, k: Kontext): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('add_relation_modifier') && !src.raw.includes('add_opinion_modifier')) return funde;
  const text = src.text;
  for (const m of RE_RELATION_MODIFIER.finditer(text)) {
    const art = m.g(1);
    const [ordner, namen] =
      art === 'opinion'
        ? ['common/opinion_modifiers/', k.opinionModifierNames()]
        : ['common/modifiers/', k.staticModifierNames()];
    if (namen === null || namen.has(m.g(2))) continue;
    funde.push([
      zeileBei(text, m.start(2)),
      `add_${art}_modifier modifier = ${m.g(2)} is not defined in ${ordner} -- nothing is applied`,
    ]);
  }
  return funde;
}

const addToFactionOk = (wert: string): boolean =>
  (wert.length === 3 && RE_TAG_SCOPE.match(wert) !== null) ||
  ADD_TO_FACTION_SCOPE_KEYWORDS.has(wert) ||
  wert.startsWith('var:') ||
  wert.startsWith('event_target:') ||
  wert.includes('.') ||
  wert.includes('[');

/** Flag add_to_faction with a non-country argument. */
export function checkAddToFactionCountry(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'add_to_faction')) {
    if (istKommentar(src.zeile(i))) continue;
    for (const m of RE_ADD_TO_FACTION.finditer(at(src.depthCode, i)))
      if (!addToFactionOk(m.g(1)))
        funde.push([
          i + 1,
          `add_to_faction = ${m.g(1)} is not a country -- add_to_faction takes a country tag or scope (ROOT/FROM/PREV/THIS/var:), not a faction name; it adds that country to the current scope's faction`,
        ]);
  }
  return funde;
}

/** Flag create_faction, deprecated in favour of create_faction_from_template. */
export function checkCreateFactionDeprecated(src: Quelle): Fund[] {
  return linesWith(src, 'create_faction')
    .filter(i => !istKommentar(src.zeile(i)) && RE_CREATE_FACTION_DEPRECATED.search(at(src.depthCode, i)))
    .map(
      i =>
        [
          i + 1,
          'create_faction is deprecated -- use create_faction_from_template = TEMPLATE instead for DLC compatibility',
        ] as const,
    );
}

/** Flag random_select_amount set to anything but an integer literal. */
export function checkRandomSelectAmountLiteral(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'random_select_amount')) {
    if (istKommentar(src.zeile(i))) continue;
    const m = RE_RANDOM_SELECT_AMOUNT.search(at(src.code, i));
    if (m && !RE_BARE_INT.match(m.g(1)))
      funde.push([
        i + 1,
        `random_select_amount = ${m.g(1)} is not an integer literal -- random_select_amount requires a literal int`,
      ]);
  }
  return funde;
}

/** Flag add_stability / add_war_support set to a literal of magnitude 1 or more. */
export function checkStatEffectMagnitude(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'add_stability', 'add_war_support')) {
    if (istKommentar(src.zeile(i))) continue;
    const code = at(src.depthCode, i);
    for (const m of RE_STAT_EFFECT_VALUE.finditer(code)) {
      const token = m.g(2).replace(/\}+$/, '');
      if (!RE_BARE_NUMBER.match(token)) continue;
      if (RE_STAT_EFFECT_MATH.match(code.slice(m.end()))) continue;
      if (Math.abs(pyFloat(token) ?? 0) < 1) continue;
      const effekt = m.g(1);
      funde.push([i + 1, `${effekt} = ${token} is at least 100% -- ${effekt} takes a fraction (0.05 is 5%)`]);
    }
  }
  return funde;
}

/** Flag OR = { X = yes X = no }, which is always true. */
export function checkTautologicalOr(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  for (const i of linesWith(src, 'OR')) {
    if (istKommentar(src.zeile(i))) continue;
    const m = RE_TAUTOLOGICAL_OR.search(at(src.code, i));
    if (m && m.g(1) === m.g(3) && new Set([m.g(2), m.g(4)]).size === 2) {
      const token = m.g(1);
      funde.push([
        i + 1,
        `tautological OR = { ${token} = yes ${token} = no } is always true -- remove the OR (fold any intended amount into base = N)`,
      ]);
    }
  }
  return funde;
}

/** Flag hidden_trigger directly inside custom_trigger_tooltip. */
export function checkHiddenTriggerInCtt(src: Quelle): Fund[] {
  const funde: Fund[] = [];
  if (!src.raw.includes('hidden_trigger')) return funde;
  for (const [start, end] of outerBlocks(src, linesWith(src, 'custom_trigger_tooltip'), i =>
    RE_CUSTOM_TRIGGER_TOOLTIP_OPEN.search(at(src.depthCode, i)),
  )) {
    let tiefe = at(src.delta, start);
    for (let j = start + 1; j < end; j++) {
      if (tiefe === 1 && RE_HIDDEN_TRIGGER_OPEN.search(at(src.depthCode, j)))
        funde.push([
          j + 1,
          "hidden_trigger = { } directly inside custom_trigger_tooltip is redundant -- unwrap its children to the tooltip's own depth",
        ]);
      tiefe += at(src.delta, j);
    }
  }
  return funde;
}
