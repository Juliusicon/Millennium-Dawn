import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { waehle } from './auswahl.ts';
import type { Lauf } from './befund.ts';
import { berichtText, schreibe } from './bericht.ts';
import { MANUELL, PRUEFER } from './liste.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    path: { type: 'string', default: '.' },
    output: { type: 'string', short: 'o' },
    strict: { type: 'boolean', default: false },
    'no-color': { type: 'boolean', default: false },
    staged: { type: 'boolean', default: false },
    index: { type: 'boolean', default: false },
    liste: { type: 'boolean', default: false },
    fix: { type: 'boolean', default: false },
    'fix-tags': { type: 'string', default: '' },
    'hoi4-path': { type: 'string' },
    'texture-paths-from': { type: 'string' },
  },
});

if (values.liste) {
  console.log([...PRUEFER.keys()].join('\n'));
  process.exit(0);
}
const name = positionals[0];
const pruefer = name === undefined ? undefined : (PRUEFER.get(name) ?? MANUELL.get(name));
if (pruefer === undefined) {
  console.error(
    `usage: node tools/pruefer/pruefe.ts <${[...PRUEFER.keys(), ...MANUELL.keys()].join('|')}> [--path <mod>] [--output <datei>] [--strict] [--staged] [--index] [--fix --fix-tags <TAG,…>]`,
  );
  process.exit(2);
}
const mod = resolve(values.path);
if (values.index) {
  pruefer.index?.(mod);
  process.exit(0);
}
const optionen: Record<string, string> = {};
if (values['hoi4-path'] !== undefined) optionen['hoi4-path'] = values['hoi4-path'];
if (values['texture-paths-from'] !== undefined) optionen['texture-paths-from'] = values['texture-paths-from'];
const auswahl = waehle(mod, values.staged);
const lauf: Lauf = {
  fix: values.fix,
  fixTags: values['fix-tags'].split(',').filter(t => t !== ''),
  log: [],
  optionen,
  ...(auswahl === undefined ? {} : { auswahl }),
};
const befunde = pruefer.pruefe(mod, lauf);
const modus =
  auswahl === undefined
    ? undefined
    : auswahl.art === 'staged'
      ? 'Git staged files only'
      : `files changed since ${process.env['PRUEF_BASIS'] ?? ''}`;
const text = berichtText(pruefer.titel, mod, values.output, lauf.log, befunde, modus);
console.log(text);
if (values.output !== undefined) schreibe(values.output, text, befunde);
process.exit(values.strict && befunde.some(b => b.severity === 'error') ? 1 : 0);
