import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Lauf } from './befund.ts';
import { berichtText, schreibe } from './bericht.ts';
import { PRUEFER } from './liste.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    path: { type: 'string', default: '.' },
    output: { type: 'string' },
    strict: { type: 'boolean', default: false },
    'no-color': { type: 'boolean', default: false },
    liste: { type: 'boolean', default: false },
    fix: { type: 'boolean', default: false },
    'fix-tags': { type: 'string', default: '' },
  },
});

if (values.liste) {
  console.log([...PRUEFER.keys()].join('\n'));
  process.exit(0);
}
const name = positionals[0];
const pruefer = name === undefined ? undefined : PRUEFER.get(name);
if (pruefer === undefined) {
  console.error(
    `usage: node tools/pruefer/pruefe.ts <${[...PRUEFER.keys()].join('|')}> [--path <mod>] [--output <datei>] [--strict] [--fix --fix-tags <TAG,…>]`,
  );
  process.exit(2);
}
const mod = resolve(values.path);
const lauf: Lauf = { fix: values.fix, fixTags: values['fix-tags'].split(',').filter(t => t !== ''), log: [] };
const befunde = pruefer.pruefe(mod, lauf);
const text = berichtText(pruefer.titel, mod, values.output, lauf.log, befunde);
console.log(text);
if (values.output !== undefined) schreibe(values.output, text, befunde);
process.exit(values.strict && befunde.some(b => b.severity === 'error') ? 1 : 0);
