import { readFileSync } from 'node:fs';

const DATEI = new URL('../../validation_config.json', import.meta.url);
const VERSION = 1;

const istObjekt = (w: unknown): w is Record<string, unknown> =>
  typeof w === 'object' && w !== null && !Array.isArray(w);

let geladen: Record<string, unknown> | undefined;

/** One section entry of validation_config.json in the tool checkout, as validation_config() of shared_utils.py reads it. */
export function konfig(pruefer: string, schluessel: string): unknown {
  if (geladen === undefined) {
    const daten: unknown = JSON.parse(readFileSync(DATEI, 'utf8'));
    if (!istObjekt(daten) || daten['version'] !== VERSION)
      throw new Error(`validation_config.json: expected version ${VERSION}`);
    geladen = daten;
  }
  const abschnitt = geladen[pruefer];
  const wert = istObjekt(abschnitt) ? abschnitt[schluessel] : undefined;
  if (wert === undefined) throw new Error(`validation_config.json: missing ${pruefer}.${schluessel}`);
  return wert;
}

/** The entries of a list-shaped section (entry -> reason). */
export function konfigEintraege(pruefer: string, schluessel: string): Set<string> {
  const wert = konfig(pruefer, schluessel);
  if (!istObjekt(wert)) throw new Error(`validation_config.json: ${pruefer}.${schluessel} is not an object`);
  return new Set(Object.keys(wert));
}
