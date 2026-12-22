import type { Pruefer } from './befund.ts';
import { airWings } from './air-wings/index.ts';
import { commonMistakes } from './common-mistakes/index.ts';
import { equipmentVariants } from './equipment-variants/index.ts';

/** Every validator ported to TypeScript, by the name tools/pc1/validator_einzeln.mjs runs it under. */
export const PRUEFER: ReadonlyMap<string, Pruefer> = new Map([
  ['air-wings', airWings],
  ['common-mistakes', commonMistakes],
  ['equipment-variants', equipmentVariants],
]);
