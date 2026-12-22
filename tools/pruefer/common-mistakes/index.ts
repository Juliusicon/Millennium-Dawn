import { dirname, resolve } from 'node:path';
import type { Befund, Pruefer, Schwere } from '../befund.ts';
import { konfigEintraege } from '../konfig.ts';
import { floatRepr, pyRound, re, sortiert, strip } from '../py.ts';
import { liesText, relativ, sammle, zeilenVon } from '../quellen.ts';
import {
  checkBareStatementToken,
  checkIdeaLogNotNeeded,
  checkLeaderRotation,
  checkRetiredIdeologyFlags,
  checkShadowedBranches,
} from './baum.ts';
import {
  checkCountryExistsScopeContradiction,
  checkDecisionAllowedDynamic,
  checkDecisionAvailableAlwaysNo,
  checkFocusAvailableAlwaysNo,
  checkFocusMissingWarHint,
  checkHasIdeaMutexInNotBlock,
  checkMutuallyExclusiveContradictions,
} from './bloecke.ts';
import { findRedundantAndBlocks, findSingleConditionOrBlocks, type Fund } from './cleanup-or.ts';
import { Kontext, scanGlobalRefs } from './kontext.ts';
import {
  checkDecisionLogId,
  checkEventAiHistoricalBankruptcyFallback,
  checkEventLogId,
  checkFocusLogId,
  checkIdeaLogId,
} from './logs.ts';
import { linesWith, Quelle } from './quelle.ts';
import * as z from './zeilen.ts';
import { at } from '../da.ts';

const RE_THREAT = re(String.raw`(?<!\w)threat\s*([><]=?)\s*(\d+\.?\d*)`);
const RE_WAR_SUPPORT = re(String.raw`(?<!\w)has_war_support\s*([><]=?)\s*(\d+\.?\d*)`);
const RE_STABILITY = re(String.raw`(?<!\w)has_stability\s*([><]=?)\s*(\d+\.?\d*)`);
const RE_ALLOWED_ALWAYS_NO = re(String.raw`allowed\s*=\s*\{\s*always\s*=\s*no\s*\}`);
const RE_ALLOWED_OPEN = re(String.raw`allowed\s*=\s*\{`);
const RE_ALLOWED_TAG = re(String.raw`allowed\s*=\s*\{\s*tag\s*=\s*\w+\s*\}`);
const RE_ALLOWED_CIVIL_WAR = re(String.raw`allowed_civil_war\s*=\s*\{\s*always\s*=\s*no\s*\}`);
const RE_CANCEL = re(String.raw`cancel\s*=\s*\{\s*always\s*=\s*no\s*\}`);
const RE_AI_WILL_DO = re(String.raw`ai_will_do\s*=\s*\{[^{]*?\bfactor\b\s*=`);
const RE_DIVISION = re(String.raw`/\s*(100|1000|10|50|200|500)\b`);
const RE_IDEAS_BLOCK = re(String.raw`^ideas\s*=\s*\{`);
const RE_CATEGORY = re(String.raw`^(\w+)\s*=\s*\{`);
const RE_IS_IN_FACTION_TAG = re(String.raw`\bis_in_faction\s*=\s*(?!yes\b|no\b)(\w+)`);
const RE_TRADE_AGREEMENT_WITH = re(String.raw`\bhas_trade_agreement_with\s*=`);

/** Which per-directory checks apply to a path (classify_file_path). */
export function dateiArt(datei: string): {
  ideen: boolean;
  fokus: boolean;
  entscheidung: boolean;
  ki: boolean;
  commonOderEvents: boolean;
  event: boolean;
  politischeFuehrer: boolean;
} {
  const n = datei.replaceAll('\\', '/');
  const fokus = n.includes('common/national_focus');
  const entscheidung = n.includes('common/decisions');
  return {
    ideen: n.includes('common/ideas'),
    fokus,
    entscheidung,
    ki: fokus || entscheidung || n.includes('common/military_industrial_organization'),
    commonOderEvents: n.includes('common/') || n.includes('events/'),
    event: n.includes('events/'),
    politischeFuehrer: n.endsWith('_political_leaders.txt'),
  };
}

const ALWAYS_NO_DEFAULT = (kategorie: string | null): string =>
  `allowed = { always = no } is the default for ideas in '${kategorie ?? 'None'}' -- remove it (checked once at load; add_ideas bypasses it)`;

function zeilenPruefungen(src: Quelle, k: Kontext, art: ReturnType<typeof dateiArt>): Fund[] {
  const funde: Fund[] = [];
  const kategorien = art.ideen ? k.ideaCategories() : new Set<string>();
  let kategorie: string | null = null;
  let tiefe = 0;
  let ideenTiefe: number | null = null;
  let imAllowed = false;
  let allowedStart = 0;
  let allowedTiefe = 0;
  let allowedZeilen: string[] = [];
  const reihen = art.ideen
    ? src.zeilen.map((_, i) => i)
    : linesWith(
        src,
        'threat',
        'has_war_support',
        'has_stability',
        'ai_will_do',
        'is_in_faction',
        'has_trade_agreement_with',
        '/',
      );
  for (const row of reihen) {
    const nr = row + 1;
    const gestrippt = strip(src.zeile(row));
    if (art.ideen) {
      tiefe += at(src.delta, row);
      if (RE_IDEAS_BLOCK.match(gestrippt)) ideenTiefe = tiefe - 1;
      if (ideenTiefe !== null && tiefe === ideenTiefe + 2) {
        const m = RE_CATEGORY.match(gestrippt);
        if (m) kategorie = m.g(1);
      } else if (ideenTiefe !== null && tiefe <= ideenTiefe + 1) kategorie = null;
    }
    if (gestrippt.startsWith('#')) continue;
    const code = at(src.code, row);

    const threat = RE_THREAT.search(code);
    if (threat && !code.includes('add_threat') && !code.includes('named_threat')) {
      const wert = Number.parseFloat(threat.g(2));
      if (wert >= 1)
        funde.push([
          nr,
          `threat ${threat.g(1)} ${floatRepr(wert)} looks like a percentage -- threat is 0.0-1.0 (use ${floatRepr(pyRound(wert / 100, 4))}?)`,
        ]);
    }
    for (const [name, muster] of [
      ['has_war_support', RE_WAR_SUPPORT],
      ['has_stability', RE_STABILITY],
    ] as const) {
      const m = muster.search(code);
      if (!m) continue;
      const wert = Number.parseFloat(m.g(2));
      if (wert >= 1)
        funde.push([
          nr,
          `${name} ${m.g(1)} ${m.g(2)} looks like a percentage -- ${name} is 0.0-1.0 (use ${floatRepr(pyRound(wert / 100, 4))}?)`,
        ]);
    }

    if (art.ideen && kategorie !== null && kategorien.has(kategorie)) {
      if (RE_ALLOWED_ALWAYS_NO.search(code)) funde.push([nr, ALWAYS_NO_DEFAULT(kategorie)]);
      else if (RE_ALLOWED_OPEN.search(code) && !code.includes('}')) {
        imAllowed = true;
        allowedStart = nr;
        allowedTiefe = tiefe;
        allowedZeilen = [];
      }
      if (RE_ALLOWED_TAG.search(code))
        funde.push([nr, 'allowed = { tag = TAG } breaks for civil war split-offs -- use original_tag = TAG instead']);
    }

    if (imAllowed) {
      if (tiefe < allowedTiefe) {
        const inhalt = allowedZeilen.filter(l => l !== '' && l !== '{' && l !== '}');
        if (inhalt.length === 1 && inhalt[0] === 'always = no')
          funde.push([allowedStart, ALWAYS_NO_DEFAULT(kategorie)]);
        imAllowed = false;
        allowedZeilen = [];
      } else if (gestrippt && !RE_ALLOWED_OPEN.match(gestrippt)) allowedZeilen.push(gestrippt);
    }

    if (art.ideen) {
      if (RE_ALLOWED_CIVIL_WAR.search(code))
        funde.push([nr, 'allowed_civil_war = { always = no } has no effect -- remove it']);
      if (RE_CANCEL.search(code))
        funde.push([nr, 'cancel = { always = no } is checked hourly and never true -- remove it (redundant default)']);
    }

    if (art.ki && RE_AI_WILL_DO.search(code))
      funde.push([
        nr,
        "ai_will_do root-level 'factor =' should be 'base =' -- factor is only valid inside modifier = { } children",
      ]);

    const fraktion = RE_IS_IN_FACTION_TAG.search(code);
    if (fraktion) {
      const tag = fraktion.g(1);
      funde.push([
        nr,
        `is_in_faction = ${tag} is invalid -- is_in_faction takes yes/no; use is_in_faction_with = ${tag}`,
      ]);
    }
    if (RE_TRADE_AGREEMENT_WITH.search(code))
      funde.push([
        nr,
        'has_trade_agreement_with is not a valid trigger -- use is_in_array = { trade_agreement_partners = TAG }',
      ]);

    const teilung = RE_DIVISION.search(at(src.depthCode, row));
    if (teilung) {
      const teiler = Number.parseInt(teilung.g(1), 10);
      funde.push([nr, `use multiplication instead of division (/ ${teiler} -> * ${String(1 / teiler)})`]);
    }
  }
  return funde;
}

/** Findings of one file: errors, shadowed else_if branches and warnings (check_file). */
export function pruefeDatei(datei: string, k: Kontext): { fehler: Fund[]; verdeckt: Fund[]; warnungen: Fund[] } {
  let src: Quelle;
  try {
    src = new Quelle(zeilenVon(liesText(datei)));
  } catch {
    return { fehler: [], verdeckt: [], warnungen: [] };
  }
  const art = dateiArt(datei);
  const funde = zeilenPruefungen(src, k, art);
  funde.push(
    ...findSingleConditionOrBlocks(src.zeilen),
    ...findRedundantAndBlocks(src.zeilen),
    ...checkMutuallyExclusiveContradictions(src),
    ...checkHasIdeaMutexInNotBlock(src),
    ...checkCountryExistsScopeContradiction(src),
    ...checkRetiredIdeologyFlags(src),
  );
  if (art.fokus)
    funde.push(...checkFocusAvailableAlwaysNo(src, k), ...checkFocusMissingWarHint(src, k), ...checkFocusLogId(src));
  if (art.entscheidung)
    funde.push(
      ...checkDecisionAvailableAlwaysNo(src, k),
      ...checkDecisionAllowedDynamic(src),
      ...checkDecisionLogId(src),
    );
  if (art.event) funde.push(...checkEventAiHistoricalBankruptcyFallback(src), ...checkEventLogId(src));
  if (art.ideen) funde.push(...checkIdeaLogId(src));
  if (art.politischeFuehrer) funde.push(...checkLeaderRotation(src));
  funde.push(
    ...z.checkHiddenTriggerInCtt(src),
    ...z.checkConsecutiveScopeBlocks(src),
    ...z.checkEmbargoDlcGuard(src),
    ...z.checkDivideVariableZeroGuard(src),
    ...z.checkDuplicateAddToVariable(src),
    ...z.checkEveryCountryMemberArray(src),
    ...z.checkAnyCountryMemberArray(src),
    ...z.checkOnAddArraySymmetry(src),
    ...z.checkEmptyLogOnlyBlocks(src),
    ...z.checkIsXNationRuntime(src, k, datei),
    ...z.checkAiDailyFlagCache(src, k, datei),
    ...z.checkRedundantAvoidStartingWars(src, datei),
    ...z.checkInfluenceSetterScope(src),
    ...z.checkCheckVarGeLe(src),
    ...z.checkAddToFactionCountry(src),
    ...z.checkCreateFactionDeprecated(src),
    ...z.checkTautologicalOr(src),
    ...z.checkCheckExprBadOperand(src),
    ...z.checkRandomSelectAmountLiteral(src),
    ...z.checkNorBlock(src),
    ...z.checkWrongStatTrigger(src),
    ...z.checkStatEffectMagnitude(src),
    ...z.checkInvalidIsAtWar(src),
    ...z.checkHasOpinionModifierBlock(src),
    ...z.checkTradeModifierOutsideSharedEffects(src, datei),
    ...z.checkWhileLoopMaxIterations(src),
    ...z.checkDailyMasteryIndex(src),
    ...z.checkVarIndexShorthand(src),
    ...z.checkElseWithLimit(src),
    ...z.checkLogNestedQuote(src),
    ...z.checkEquipmentBonus(src, k),
    ...z.checkEquipmentTypeDefined(src, k),
    ...z.checkActiveDecisionDefined(src, k),
    ...z.checkModifierRefDefined(src, k),
  );
  if (art.commonOderEvents) funde.push(...z.checkEveryOwnedControlledState(src), ...checkBareStatementToken(src));
  return {
    fehler: funde,
    verdeckt: art.politischeFuehrer ? [] : checkShadowedBranches(src),
    warnungen: art.ideen ? checkIdeaLogNotNeeded(src) : [],
  };
}

const MUSTER = ['common/**/*.txt', 'events/**/*.txt', 'history/**/*.txt', 'music/**/*.txt'];
const AUSGENOMMEN = ['Changelog.txt', 'AUTHORS.txt', '/descriptions'];
const ENUM_PFAD = 'common/script_enums.txt';

function fehlendeEnumEintraege(mod: string, dateien: readonly string[], k: Kontext): Befund[] {
  const enumDatei = resolve(mod, ENUM_PFAD);
  const ausruestung = resolve(mod, 'common/units/equipment');
  if (!dateien.some(d => d === enumDatei || dirname(d) === ausruestung)) return [];
  const namen = k.equipmentNames();
  if (!namen || namen.size === 0) return [];
  const registriert = k.equipmentBonusEnum();
  const befund = (message: string): Befund => ({
    severity: 'error',
    category: 'common-mistakes',
    message,
    file: ENUM_PFAD,
    line: 1,
  });
  if (registriert === null) return [befund('Missing script_enum_equipment_bonus_type')];
  return sortiert([...namen].filter(n => !registriert.has(n))).map(n =>
    befund(`Equipment '${n}' is missing from script_enum_equipment_bonus_type`),
  );
}

const alsBefunde = (
  mod: string,
  datei: string,
  funde: readonly Fund[],
  severity: Schwere,
  category: string,
): Befund[] => funde.map(([line, message]) => ({ severity, category, message, file: relativ(mod, datei), line }));

/** The common-mistakes validator over a whole mod (validate_common_mistakes.py). */
export const commonMistakes: Pruefer = {
  titel: 'COMMON SCRIPTING MISTAKE VALIDATION',
  pruefe(mod: string): Befund[] {
    const dateien = sammle(mod, MUSTER).filter(d => !AUSGENOMMEN.some(a => d.replaceAll('\\', '/').includes(a)));
    if (dateien.length === 0) return [];
    const k = new Kontext(
      mod,
      scanGlobalRefs(mod),
      konfigEintraege('check_common_mistakes', 'ai_daily_cache_allowlist'),
    );
    const fehler = fehlendeEnumEintraege(mod, dateien, k);
    const verdeckt: Befund[] = [];
    const warnungen: Befund[] = [];
    for (const datei of dateien) {
      const f = pruefeDatei(datei, k);
      fehler.push(...alsBefunde(mod, datei, f.fehler, 'error', 'common-mistakes'));
      verdeckt.push(...alsBefunde(mod, datei, f.verdeckt, 'error', 'shadowed-branch'));
      warnungen.push(...alsBefunde(mod, datei, f.warnungen, 'warning', 'unneeded-idea-log'));
    }
    return [...fehler, ...verdeckt, ...warnungen];
  },
};
