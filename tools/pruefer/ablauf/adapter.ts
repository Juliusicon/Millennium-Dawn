import { createInterface } from 'node:readline';
import { ARTEN, eintrag, lese, unaufgeloest } from './kennungen.ts';

/**
 * Adapter of the building block `ablauf` (game-slop tools/pruefen/README.md "Ablauf-Prüfung"): `node adapter.ts <mod folder>`. It reads the mod once and
 * answers each recorded run with one mark per kind of identifier; the state is the sorted list of identifiers that do not resolve.
 * The log (stderr) names each of them with file and line.
 */
const wurzel = process.argv[2];
if (wurzel === undefined) {
  console.error('usage: node tools/pruefer/ablauf/adapter.ts <mod folder>');
  process.exit(2);
}

for await (const zeile of createInterface({ input: process.stdin })) {
  if (zeile.trim() === '') continue;
  const nachricht: unknown = JSON.parse(zeile);
  if (typeof nachricht !== 'object' || nachricht === null || !('ende' in nachricht)) continue;
  const funde = unaufgeloest(lese(wurzel));
  for (const f of funde) console.error(`unaufgelöst (${f.art}): ${f.datei}:${f.zeile} ${f.was}`);
  for (const { art } of ARTEN) {
    const zustand = [...new Set(funde.filter(f => f.art === art).map(eintrag))];
    console.log(JSON.stringify({ marke: art, zustand }));
  }
  console.log(JSON.stringify({ fertig: nachricht.ende }));
}
