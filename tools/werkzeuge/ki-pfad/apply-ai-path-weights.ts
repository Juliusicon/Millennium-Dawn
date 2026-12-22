import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { at } from '../../pruefer/da.ts';
import { floatRepr, pyFloat, re, sortiert, splitlines, strip } from '../../pruefer/py.ts';
import { zeilenVon } from '../../pruefer/quellen.ts';
import { codeDerZeile, dateiname, einzeilig, fokusDatei, KeinFokus, liesRoh } from './skript.ts';

const GUARD_TOKENS = ['can_staff_an_', 'bankruptcy_incoming_collapse', 'ai_is_threatened'];
const SHARED_MARKERS = ['_shared.txt', 'shared_focus'];

const TRIGGER_NAME = re(String.raw`[A-Za-z_][A-Za-z0-9_]*\Z`);
const FOCUS_OPEN = re(String.raw`^([ \t]*)(focus|shared_focus|joint_focus)\s*=\s*\{`);
const ID_LINE = re(String.raw`^[ \t]*id\s*=\s*(\S+)`);
const AI_WILL_DO = re(String.raw`^([ \t]*)ai_will_do\s*=\s*\{`);
const MODIFIER_OPEN = re(String.raw`^[ \t]*modifier\s*=\s*\{`);
const BASE_LINE = re(String.raw`^[ \t]*(base|factor)\s*=\s*`);
const HISTORICAL_KILL = re(String.raw`\bfactor\s*=\s*0\b`);
const LEERLAUF = re(String.raw`\s+`);

/** A mapping or focus file the tool refuses to work with; the message is printed and the tool exits with 1. */
class MappingError extends Error {}

interface Group {
  owner: string;
  kill: string;
}

interface Mapping {
  groups: Map<string, Group>;
  assignments: Map<string, [group: string | null, boost: number]>;
}

const woerter = (s: string): string[] => (strip(s) === '' ? [] : LEERLAUF.sub(' ', strip(s)).split(' '));

function zahl(roh: string, zeile: number): number {
  const wert = pyFloat(roh);
  if (wert === null) throw new MappingError(`line ${zeile}: '${roh}' is not a number`);
  return wert;
}

function parseMapping(text: string): Mapping {
  const groups = new Map<string, Group>();
  const assignments = new Map<string, [string | null, number]>();
  let defaultBoost = 25;
  for (const [i, roh] of splitlines(text).entries()) {
    const zeile = i + 1;
    const teile = woerter(roh.split('#', 1)[0] ?? '');
    if (!teile.length) continue;
    const [erstes, zweites] = [at(teile, 0), at(teile, 1)];
    if (erstes === 'group') groups.set(zweites, parseGroup(teile, zeile));
    else if (erstes === 'boost') defaultBoost = zahl(zweites, zeile);
    else if (zweites === '-') assignments.set(erstes, [null, 0]);
    else assignments.set(erstes, [zweites, teile.length > 2 ? zahl(at(teile, 2), zeile) : defaultBoost]);
  }
  for (const [id, [group]] of assignments)
    if (group !== null && !groups.has(group)) throw new MappingError(`${id} names undeclared group ${group}`);
  return { groups, assignments };
}

function parseGroup(teile: readonly string[], zeile: number): Group {
  const felder = new Map(
    teile
      .slice(2)
      .filter(t => t.includes('='))
      .map((t): [string, string] => [t.slice(0, t.indexOf('=')), t.slice(t.indexOf('=') + 1)]),
  );
  const owner = felder.get('owner');
  const ownerFlag = felder.get('owner_flag');
  const kill = felder.get('not');
  if (!kill || !(owner || ownerFlag)) throw new MappingError(`line ${zeile}: group needs owner/owner_flag and not`);
  for (const wert of [owner, ownerFlag, kill])
    if (wert && TRIGGER_NAME.match(wert) === null)
      throw new MappingError(`line ${zeile}: '${wert}' is not a trigger name`);
  return { owner: ownerFlag ? `has_global_flag = ${ownerFlag}` : `${owner ?? ''} = yes`, kill: `${kill} = yes` };
}

function isPathModifier(block: string, tag: string): boolean {
  if (GUARD_TOKENS.some(t => block.includes(t))) return false;
  if (re(String.raw`\b${tag}_\w+_FOCUS_PATH\b`).search(block)) return true;
  if (re(String.raw`\b${tag}_ai_[a-z0-9_]*path\b`).search(block)) return true;
  return block.includes('is_historical_focus_on') && HISTORICAL_KILL.search(block) !== null;
}

function blockEnde(lines: readonly string[], start: number, auf: number): number | null {
  let tiefe = 0;
  for (let i = start; i < lines.length; i++) {
    const code = codeDerZeile(at(lines, i));
    for (let spalte = i === start ? auf : 0; spalte < code.length; spalte++) {
      if (code[spalte] === '{') tiefe++;
      else if (code[spalte] === '}' && --tiefe === 0) return i;
    }
  }
  return null;
}

function findFocusSpans(lines: readonly string[]): Map<string, [number, number]> {
  const spans = new Map<string, [number, number]>();
  const duplicates = new Set<string>();
  let i = 0;
  while (i < lines.length) {
    const code = codeDerZeile(at(lines, i));
    if (FOCUS_OPEN.match(code) === null) {
      i++;
      continue;
    }
    const ende = blockEnde(lines, i, code.indexOf('{'));
    if (ende === null) throw new MappingError(`unbalanced braces at line ${i + 1}`);
    let id: string | null = null;
    for (let cursor = i + 1; cursor < ende && id === null; cursor++)
      id = ID_LINE.match(codeDerZeile(at(lines, cursor)))?.g(1) ?? null;
    if (id !== null) {
      if (spans.has(id)) duplicates.add(id);
      spans.set(id, [i, ende]);
    }
    i = ende + 1;
  }
  if (duplicates.size) throw new MappingError(`duplicate focus ids: ${sortiert(duplicates).join(', ')}`);
  return spans;
}

const fmt = (wert: number): string => (Number.isInteger(wert) ? BigInt(wert).toString() : floatRepr(wert));
const ohneZeilenende = (zeile: string): string => zeile.replace(/[\r\n]+$/, '');

function pathModifiers(indent: string, group: Group | null, boost: number): string[] {
  return group === null
    ? []
    : [
        `${indent}modifier = { factor = ${fmt(boost)} ${group.owner} }`,
        `${indent}modifier = { factor = 0 ${group.kill} }`,
      ];
}

function rebuildBlock(
  lines: readonly string[],
  start: number,
  end: number,
  group: Group | null,
  boost: number,
  tag: string,
): [string[], string[]] {
  const indent = AI_WILL_DO.match(codeDerZeile(at(lines, start)))?.g(1) ?? '';
  const inner = `${indent}\t`;
  const kept: string[] = [];
  const removed: string[] = [];
  let baseLine = `${inner}base = 1`;
  if (start === end) {
    const code = codeDerZeile(at(lines, start));
    const body = strip(code.slice(code.indexOf('{') + 1, code.lastIndexOf('}')));
    if (body.includes('{')) throw new MappingError(`inline ai_will_do with a nested block at line ${start + 1}`);
    if (body) {
      if (BASE_LINE.match(body) !== null) baseLine = inner + body.replace('factor = ', 'base = ');
      else kept.push(inner + body);
    }
  }
  let cursor = start + 1;
  while (cursor < end) {
    const code = codeDerZeile(at(lines, cursor));
    if (BASE_LINE.match(code) !== null) {
      baseLine = inner + strip(code).replace('factor = ', 'base = ');
      cursor++;
      continue;
    }
    if (MODIFIER_OPEN.match(code) !== null) {
      const ende = blockEnde(lines, cursor, code.indexOf('{'));
      if (ende === null) throw new MappingError(`unbalanced modifier at line ${cursor + 1}`);
      const blockLines = lines.slice(cursor, ende + 1);
      const block = blockLines.map(codeDerZeile).join('');
      if (isPathModifier(block, tag)) removed.push(einzeilig(block));
      else kept.push(...blockLines.map(ohneZeilenende));
      cursor = ende + 1;
      continue;
    }
    if (strip(code)) kept.push(ohneZeilenende(at(lines, cursor)));
    cursor++;
  }
  return [[`${indent}ai_will_do = {`, baseLine, ...kept, ...pathModifiers(inner, group, boost), `${indent}}`], removed];
}

function findAiWillDo(lines: readonly string[], start: number, end: number): [number, number] | null {
  for (let cursor = start + 1; cursor < end; cursor++) {
    const code = codeDerZeile(at(lines, cursor));
    if (AI_WILL_DO.match(code) === null) continue;
    const ende = blockEnde(lines, cursor, code.indexOf('{'));
    if (ende === null) throw new MappingError(`unbalanced ai_will_do at line ${cursor + 1}`);
    return [cursor, ende];
  }
  return null;
}

function apply(lines: readonly string[], mapping: Mapping, tag: string): [string[], string[]] {
  const spans = findFocusSpans(lines);
  const missing = sortiert([...mapping.assignments.keys()].filter(id => !spans.has(id)));
  if (missing.length) throw new MappingError(`focus ids not in this file: ${missing.join(', ')}`);
  const output = [...lines];
  const notes: string[] = [];
  const reihenfolge = [...mapping.assignments].sort(([a], [b]) => (spans.get(b)?.[0] ?? 0) - (spans.get(a)?.[0] ?? 0));
  for (const [id, [groupName, boost]] of reihenfolge) {
    const group = groupName === null ? null : (mapping.groups.get(groupName) ?? null);
    const [start, end] = spans.get(id) ?? [0, 0];
    const block = findAiWillDo(output, start, end);
    if (block === null) {
      const indent = `${/^[ \t]*/.exec(at(output, start))?.[0] ?? ''}\t`;
      const body = [
        `${indent}ai_will_do = {`,
        `${indent}\tbase = 1`,
        ...pathModifiers(`${indent}\t`, group, boost),
        `${indent}}`,
      ];
      output.splice(end, 0, ...body.map(z => `${z}\n`));
      continue;
    }
    const [body, removed] = rebuildBlock(output, block[0], block[1], group, boost, tag);
    output.splice(block[0], block[1] + 1 - block[0], ...body.map(z => `${z}\n`));
    notes.push(...removed.map(r => `${id}: removed ${r}`));
  }
  return [output, notes];
}

function schreibeAtomar(datei: string, text: string): void {
  const vorher = readFileSync(datei);
  const bom = vorher.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  let aus = text.replace(/^\uFEFF/, '');
  if (vorher.includes('\r\n') && aus.includes('\n')) aus = aus.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  const temp = join(dirname(datei), `.${dateiname(datei)}.${process.pid}`);
  writeFileSync(temp, (bom ? '\uFEFF' : '') + aus, { mode: statSync(datei).mode });
  try {
    renameSync(temp, datei);
  } catch (fehler) {
    unlinkSync(temp);
    throw fehler;
  }
}

function main(): number {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      map: { type: 'string' },
      file: { type: 'string' },
      path: { type: 'string', default: '.' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  if (values.tag === undefined || values.map === undefined) {
    console.error(
      'usage: node tools/werkzeuge/ki-pfad/apply-ai-path-weights.ts --tag TAG --map FILE|- [--file FOCUS] [--path MOD] [--dry-run]',
    );
    return 2;
  }
  const tag = values.tag.toUpperCase();
  const roh = values.map === '-' ? readFileSync(0, 'utf8').replace(/\r\n?/g, '\n') : liesRoh(values.map);
  let mapping: Mapping;
  try {
    mapping = parseMapping(roh);
  } catch (fehler) {
    if (!(fehler instanceof MappingError)) throw fehler;
    console.error(`mapping error: ${fehler.message}`);
    return 1;
  }
  let target: string;
  try {
    target = values.file ?? fokusDatei(values.path, tag);
  } catch (fehler) {
    if (!(fehler instanceof KeinFokus)) throw fehler;
    console.error(fehler.message);
    return 1;
  }
  if (SHARED_MARKERS.some(m => dateiname(target).includes(m))) {
    console.error(`refusing to gate a shared focus file: ${target}`);
    return 1;
  }
  const lines = zeilenVon(
    new TextDecoder('utf-8', { fatal: true })
      .decode(readFileSync(target))
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n'),
  );
  let output: string[];
  let notes: string[];
  try {
    [output, notes] = apply(lines, mapping, tag);
    const [verify] = apply(output, mapping, tag);
    if (verify.length !== output.length || verify.some((z, i) => z !== output[i])) {
      console.error('error: rewrite is not idempotent, refusing to write');
      return 1;
    }
  } catch (fehler) {
    if (!(fehler instanceof MappingError)) throw fehler;
    console.error(`error: ${fehler.message}`);
    return 1;
  }
  const owned = [...mapping.assignments.values()].filter(([g]) => g !== null).length;
  console.log(
    `${dateiname(target)}: ${owned} focuses re-owned, ${mapping.assignments.size - owned} un-owned, ${notes.length} path modifiers replaced`,
  );
  for (const note of notes) console.log(`  ${note}`);
  if (values['dry-run']) {
    console.log('dry run: nothing written');
    return 0;
  }
  schreibeAtomar(target, output.join(''));
  return 0;
}

process.exitCode = main();
