import { writeFileSync } from 'node:fs';
import { extname, sep } from 'node:path';
import type { Befund, Schwere } from './befund.ts';
import { vergleiche } from './py.ts';
import { wert } from './da.ts';

const STRICH = '#'.repeat(80);
const JE_KATEGORIE = 50;

const mitPfadEnde = (mod: string): string => (mod.endsWith(sep) ? mod : mod + sep);

function befundZeilen(befunde: readonly Befund[]): string[] {
  const zeilen: string[] = [];
  for (const [schwere, wort] of [
    ['error', 'error'],
    ['warning', 'warning'],
  ] as const satisfies readonly (readonly [Schwere, string])[]) {
    const gruppen = new Map<string, Befund[]>();
    for (const b of befunde) {
      if (b.severity !== schwere) continue;
      const kategorie = b.category || 'OTHER';
      gruppen.set(kategorie, [...(gruppen.get(kategorie) ?? []), b]);
    }
    const reihe = [...gruppen.keys()].sort(
      (a, b) => wert(gruppen, b).length - wert(gruppen, a).length || vergleiche(a, b),
    );
    for (const kategorie of reihe) {
      const eintraege = [...wert(gruppen, kategorie)].sort((a, b) => vergleiche(a.file, b.file) || a.line - b.line);
      const n = eintraege.length;
      zeilen.push(`\n${kategorie}  (${n} ${wort}${n !== 1 ? 's' : ''})`);
      for (const b of eintraege.slice(0, JE_KATEGORIE)) {
        if (b.file && b.line > 0) zeilen.push(`  ${b.file}:${b.line} - ${b.message}`);
        else if (b.file) zeilen.push(`  ${b.file} - ${b.message}`);
        else zeilen.push(`  ${b.message}`);
      }
      if (n > JE_KATEGORIE) zeilen.push(`  ... and ${n - JE_KATEGORIE} more (full list in the JSON sidecar)`);
    }
  }
  return zeilen;
}

/** The report text run_all_validations() of validator_common.py writes, without colours. */
export function berichtText(
  titel: string,
  mod: string,
  ausgabe: string | undefined,
  log: readonly string[],
  befunde: readonly Befund[],
): string {
  const fehler = befunde.filter(b => b.severity === 'error').length;
  const warnungen = befunde.length - fehler;
  const zeilen = [
    `\n${STRICH}`,
    `MILLENNIUM DAWN ${titel}`,
    STRICH,
    `Mod path: ${mitPfadEnde(mod)}`,
    'Worker processes: 1',
  ];
  if (ausgabe !== undefined) zeilen.push(`Output file: ${ausgabe}`);
  zeilen.push(...log, ...befundZeilen(befunde), `\n${STRICH}`);
  if (befunde.length === 0) zeilen.push('✓ VALIDATION COMPLETE - NO ISSUES FOUND');
  else {
    let text = '✗ VALIDATION COMPLETE';
    if (fehler > 0) text += ` - ${fehler} ERROR(S)`;
    if (warnungen > 0) text += ` - ${warnungen} WARNING(S)`;
    const dateien = new Set(befunde.map(b => b.file).filter(f => f !== '')).size;
    if (dateien > 0) text += ` in ${dateien} file${dateien !== 1 ? 's' : ''}`;
    zeilen.push(text);
  }
  zeilen.push(`${STRICH}\n`);
  return zeilen.join('\n');
}

/** The JSON sidecar as Python's `json.dumps(..., indent=2)` writes it (non-ASCII escaped). */
export function sidecar(befunde: readonly Befund[]): string {
  const liste = befunde.map(({ severity, category, message, file, line }) => ({
    severity,
    category,
    message,
    file,
    line,
  }));
  return JSON.stringify(liste, null, 2).replace(
    /[\u0080-\uffff]/g,
    c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Writes `<ausgabe>` and the sidecar next to it (`.json` for its extension). */
export function schreibe(ausgabe: string, text: string, befunde: readonly Befund[]): void {
  writeFileSync(ausgabe, text, 'utf8');
  writeFileSync(`${ausgabe.slice(0, ausgabe.length - extname(ausgabe).length)}.json`, sidecar(befunde), 'utf8');
}

/** Exit code of the command line: findings of severity error count only under --strict. */
export const exitCode = (befunde: readonly Befund[], strict: boolean): number =>
  strict && befunde.some(b => b.severity === 'error') ? 1 : 0;
