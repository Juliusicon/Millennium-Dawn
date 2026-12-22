import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { airWings } from '../air-wings/index.ts';
import type { Befund, Lauf } from '../befund.ts';

const mods: string[] = [];
afterEach(() => {
  for (const mod of mods.splice(0)) rmSync(mod, { recursive: true, force: true });
});

function wing({
  kind = 'small_plane_airframe_2',
  amount = 20,
  owner = 'SOV',
  variant = 'Su-27',
  xp = 0.4,
}: { kind?: string; amount?: number; owner?: string; variant?: string; xp?: number | null } = {}): string[] {
  const zeilen = [
    `\t\t${kind} = { owner = "${owner}" amount = ${amount} version_name = "${variant}" }`,
    `\t\tname = "wing ${amount}"`,
  ];
  if (xp !== null) zeilen.push(`\t\tstart_experience_factor = ${xp}`);
  return zeilen;
}

function text(...provinzen: [string, string[][]][]): string {
  const body = provinzen.flatMap(([provinz, wings]) => [`\t${provinz} = { #base`, ...wings.flat(), '\t}']);
  return ['air_wings = {', ...body, '}', ''].join('\n');
}

function mod(dateien: Record<string, string>): string {
  const wurzel = mkdtempSync(join(tmpdir(), 'md-air-wings-'));
  mods.push(wurzel);
  mkdirSync(join(wurzel, 'history/units'), { recursive: true });
  for (const [name, inhalt] of Object.entries(dateien)) writeFileSync(join(wurzel, 'history/units', name), inhalt);
  return wurzel;
}

function fix(wurzel: string, tags: string[] = ['AAA']): Befund[] {
  return airWings.pruefe(wurzel, { fix: true, fixTags: tags, log: [] });
}

const lies = (wurzel: string, name = 'AAA_2000_bba.txt'): string =>
  readFileSync(join(wurzel, 'history/units', name), 'utf8');
const mengen = (inhalt: string): number[] => [...inhalt.matchAll(/\bamount = (\d+)/g)].map(m => Number(m[1]));

function gemerged(inhalt: string): string {
  const wurzel = mod({ 'AAA_2000_bba.txt': inhalt });
  expect(fix(wurzel)).toEqual([]);
  return lies(wurzel);
}

test('two equal wings become one', () => {
  const aus = gemerged(text(['1', [wing({ amount: 10 }), wing({ amount: 14 })]]));
  expect(mengen(aus)).toEqual([24]);
  expect(aus).toContain('name = "wing 10"');
  expect(aus).not.toContain('name = "wing 14"');
});

test('different experience, variant, owner, province and type stay apart', () => {
  const aus = gemerged(
    text(
      ['1', [wing({ xp: 0.4 }), wing({ xp: 0.5 }), wing({ variant: 'Su-30' }), wing({ owner: 'UKR' })]],
      ['2', [wing()]],
      ['3', [wing({ kind: 'small_plane_cas_airframe_2' }), wing()]],
    ),
  );
  expect(mengen(aus)).toHaveLength(7);
});

test('carrier wings are never merged', () => {
  expect(
    mengen(gemerged(text(['1', [wing({ kind: 'cv_fighter', amount: 12 }), wing({ kind: 'cv_fighter', amount: 12 })]]))),
  ).toEqual([12, 12]);
});

test('a wing holds at most 100 aircraft', () => {
  expect(mengen(gemerged(text(['1', [wing({ amount: 70 }), wing({ amount: 80 }), wing({ amount: 70 })]])))).toEqual([
    100, 100, 20,
  ]);
});

test('a missing experience is its own key', () => {
  const aus = gemerged(text(['1', [wing({ xp: null }), wing({ xp: 0.4 }), wing({ xp: null })]]));
  expect(mengen(aus).sort((a, b) => a - b)).toEqual([20, 40]);
  expect(aus.split('start_experience_factor')).toHaveLength(2);
});

test('the report counts wings before and after merging', () => {
  const lauf: Lauf = { fix: false, fixTags: [], log: [] };
  airWings.pruefe(mod({ 'AAA_2000_bba.txt': text(['1', [30, 90, 45, 7].map(amount => wing({ amount }))]) }), lauf);
  expect(lauf.log).toEqual([
    '  1 files | 4 wings | 172 aircraft | 0 carrier wings',
    '  1 mergeable groups | 4 -> 2 wings after merging all',
    '  AAA_2000_bba.txt: 4 -> 2 wings',
    '  land_air_wing_size: ',
  ]);
});

test('an oversize wing is an error and its group is not merged', () => {
  const vorher = text(['1', [wing({ amount: 121 }), wing({ amount: 5 })]]);
  const wurzel = mod({ 'AAA_2000_bba.txt': vorher });
  expect(fix(wurzel).map(b => [b.category, b.file, b.line])).toEqual([
    ['wing-too-large', 'history/units/AAA_2000_bba.txt', 3],
  ]);
  expect(lies(wurzel)).toBe(vorher);
});

test('--fix rewrites only the files of the chosen tags', () => {
  const vorher = text(['1', [wing({ amount: 10 }), wing({ amount: 14 })]]);
  const wurzel = mod({ 'AAA_2000_bba.txt': vorher, 'BBB_2000_bba.txt': vorher });
  expect(fix(wurzel)).toEqual([]);
  expect(lies(wurzel, 'BBB_2000_bba.txt')).toBe(vorher);
  expect(mengen(lies(wurzel))).toEqual([24]);
});

test('--fix without tags is an error', () => {
  expect(fix(mod({}), []).map(b => b.category)).toEqual(['fix']);
});
