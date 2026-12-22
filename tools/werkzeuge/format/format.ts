import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { istDatei } from './datei.ts';
import { wurzelVon } from './git.ts';
import { HAKEN, hatTyp } from './haken.ts';

const AUSGENOMMEN = /^resources\//;
const NUTZUNG = 'usage: node tools/werkzeuge/format/format.ts <files…>';

const argumente = process.argv.slice(2);
if (argumente.length === 0 || argumente.some(a => a === '-h' || a === '--help')) {
  console.error(NUTZUNG);
  process.exit(argumente.length === 0 ? 2 : 0);
}

const vorhanden = argumente.filter(istDatei);
if (vorhanden[0] === undefined) process.exit(0);
const wurzel = wurzelVon(vorhanden[0]);
const dateien = [...new Set(vorhanden.map(a => relative(wurzel, resolve(a)).split(sep).join('/')))].filter(
  d => !AUSGENOMMEN.test(d),
);
process.chdir(wurzel);

let ergebnis = 0;
for (const haken of HAKEN) {
  const passend = dateien.filter(
    d =>
      (haken.dateien === undefined || haken.dateien.test(d)) &&
      (haken.ohne === undefined || !haken.ohne.test(d)) &&
      (haken.typ === undefined || hatTyp(d, haken.typ)),
  );
  if (passend.length === 0) continue;
  const vorher = new Map(passend.map(d => [d, readFileSync(d)]));
  const status = await haken.lauf(passend);
  const geaendert = passend.filter(d => !readFileSync(d).equals(vorher.get(d) ?? Buffer.alloc(0)));
  if (status === 0 && geaendert.length === 0) continue;
  ergebnis = 1;
  const grund = [status === 0 ? '' : `exit code ${status}`, geaendert.length === 0 ? '' : 'files were modified']
    .filter(t => t !== '')
    .join(', ');
  console.log(`${haken.id}: Failed (${grund})`);
}
process.exit(ergebnis);
