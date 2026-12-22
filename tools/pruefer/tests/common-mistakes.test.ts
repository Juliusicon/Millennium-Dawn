import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { stillerLauf } from '../befund.ts';
import { commonMistakes } from '../common-mistakes/index.ts';

const pruefe = (wurzel: string) => commonMistakes.pruefe(wurzel, stillerLauf());
import { at } from '../da.ts';

const FACTION_MISTAKE = 'some_trigger = {\n\tis_in_faction = GER\n}\n';
const NATION_TRIGGER = 'TST_effect = {\n\tif = { limit = { is_arab_nation = yes } }\n}\n';
const NATION_FLAG = 'TST_flags = {\n\tset_country_flag = arab_nation_flag\n}\n';

const mods: string[] = [];
afterEach(() => {
  for (const mod of mods.splice(0)) rmSync(mod, { recursive: true, force: true });
});

function mod(dateien: Record<string, string>): string {
  const wurzel = mkdtempSync(join(tmpdir(), 'md-common-mistakes-'));
  mods.push(wurzel);
  for (const [pfad, text] of Object.entries(dateien)) {
    mkdirSync(dirname(join(wurzel, pfad)), { recursive: true });
    writeFileSync(join(wurzel, pfad), text);
  }
  return wurzel;
}

const orte = (wurzel: string): string[][] => pruefe(wurzel).map(b => [b.severity, b.category, b.file, String(b.line)]);

test('a mistake is reported with its mod-relative path and line', () => {
  const befunde = pruefe(mod({ 'common/scripted_triggers/faction.txt': FACTION_MISTAKE }));
  expect(befunde.map(b => [b.severity, b.category, b.file, b.line])).toEqual([
    ['error', 'common-mistakes', 'common/scripted_triggers/faction.txt', 2],
  ]);
  expect(at(befunde, 0).message).toContain('is_in_faction_with = GER');
});

test('a shadowed else_if branch is an error of its own category', () => {
  const wurzel = mod({
    'common/scripted_effects/shadow.txt':
      'shadow_effect = {\n\tif = { limit = { has_idea = a } add_stability = 0.1 }\n' +
      '\telse_if = { limit = { has_idea = a } add_stability = 0.2 }\n}\n',
  });
  expect(orte(wurzel)).toEqual([['error', 'shadowed-branch', 'common/scripted_effects/shadow.txt', '3']]);
});

test('an idea log beside tooltips only is a warning', () => {
  const wurzel = mod({
    'common/ideas/tst.txt':
      'ideas = {\n\tcountry = {\n\t\tTST_idea = {\n\t\t\ton_add = { log = "x" custom_effect_tooltip = TST_tt }\n\t\t}\n\t}\n}\n',
  });
  expect(orte(wurzel)).toEqual([['warning', 'unneeded-idea-log', 'common/ideas/tst.txt', '4']]);
});

test('a nation flag set in another file makes the is_X_nation trigger a finding', () => {
  expect(orte(mod({ 'common/scripted_effects/nation.txt': NATION_TRIGGER }))).toEqual([]);
  const wurzel = mod({
    'common/scripted_effects/nation.txt': NATION_TRIGGER,
    'common/scripted_effects/flags.txt': NATION_FLAG,
  });
  expect(orte(wurzel)).toEqual([['error', 'common-mistakes', 'common/scripted_effects/nation.txt', '2']]);
});

test('the events, history and music trees are scanned', () => {
  const wurzel = mod({
    'events/MD_test.txt': FACTION_MISTAKE,
    'history/countries/GER - Germany.txt': FACTION_MISTAKE,
    'music/MD_test_songs.txt': FACTION_MISTAKE,
  });
  expect(
    orte(wurzel)
      .map(o => o[2])
      .sort(),
  ).toEqual(['events/MD_test.txt', 'history/countries/GER - Germany.txt', 'music/MD_test_songs.txt']);
});

test('the equipment enum must name every definition and clone', () => {
  const definitionen =
    'equipments = { frame = {} frame_1 = { upgrades = {} } }\n' +
    'duplicate_archetypes = { copy = { archetype = frame } }\n' +
    'search_filters = { values = { frame } }\n';
  const meldungen = (enumText: string): string[] =>
    pruefe(mod({ 'common/units/equipment/models.txt': definitionen, 'common/script_enums.txt': enumText })).map(
      b => `${b.file}:${b.line} ${b.message}`,
    );
  expect(
    meldungen('script_enum_equipment_bonus_type = { frame copy # frame_1 copy_1\n}\nother_enum = { frame_1 copy_1 }\n'),
  ).toEqual([
    "common/script_enums.txt:1 Equipment 'copy_1' is missing from script_enum_equipment_bonus_type",
    "common/script_enums.txt:1 Equipment 'frame_1' is missing from script_enum_equipment_bonus_type",
  ]);
  expect(meldungen('other_enum = { frame }\n')).toEqual([
    'common/script_enums.txt:1 Missing script_enum_equipment_bonus_type',
  ]);
  expect(meldungen('script_enum_equipment_bonus_type = { frame copy frame_1 copy_1 }\n')).toEqual([]);
});

test('clean script reports nothing', () => {
  expect(
    orte(mod({ 'common/scripted_triggers/faction.txt': 'some_trigger = {\n\tis_in_faction_with = GER\n}\n' })),
  ).toEqual([]);
});

test.each(['common/descriptions/blurbs.txt', 'common/Changelog.txt', 'common/AUTHORS.txt'])(
  'the exempt path %s is never scanned',
  pfad => {
    expect(orte(mod({ [pfad]: FACTION_MISTAKE }))).toEqual([]);
  },
);

const cli = (...args: string[]): number | null =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../pruefe.ts'), 'common-mistakes', ...args], {
    encoding: 'utf8',
  }).status;

test('the command line fails on findings only under --strict', () => {
  const wurzel = mod({ 'common/scripted_triggers/faction.txt': FACTION_MISTAKE });
  expect(cli('--path', wurzel, '--no-color', '--strict')).toBe(1);
  expect(cli('--path', wurzel, '--no-color')).toBe(0);
});
