import type { Pruefer } from './befund.ts';
import { commonMistakes } from './common-mistakes/index.ts';

/** Every validator ported to TypeScript, by the name tools/pc1/validator_einzeln.mjs runs it under. */
export const PRUEFER: ReadonlyMap<string, Pruefer> = new Map([['common-mistakes', commonMistakes]]);
