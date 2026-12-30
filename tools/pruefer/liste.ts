import type { Pruefer } from './befund.ts';
import { airWings } from './air-wings/index.ts';
import { commonMistakes } from './common-mistakes/index.ts';

/** Every validator ported to TypeScript, by the name `node tools/pruefer/pruefe.ts <name>` takes. */
export const PRUEFER: ReadonlyMap<string, Pruefer> = new Map([
  ['air-wings', airWings],
  ['common-mistakes', commonMistakes],
]);
