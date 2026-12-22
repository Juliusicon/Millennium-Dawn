import type { Pruefer } from './befund.ts';
import { airWings } from './air-wings/index.ts';
import { assetData } from './asset-data/index.ts';
import { commonMistakes } from './common-mistakes/index.ts';
import { filePaths } from './file-paths/index.ts';
import { meshTextures } from './mesh-textures/index.ts';
import { modDescriptors } from './mod-descriptors/index.ts';
import { unusedTextures } from './unused-textures/index.ts';

/** Every validator ported to TypeScript, by the name tools/pc1/validator_einzeln.mjs runs it under. */
export const PRUEFER: ReadonlyMap<string, Pruefer> = new Map([
  ['air-wings', airWings],
  ['asset-data', assetData],
  ['common-mistakes', commonMistakes],
  ['file-paths', filePaths],
  ['mesh-textures', meshTextures],
  ['mod-descriptors', modDescriptors],
]);

/** Validators only run by hand (`node tools/pruefer/pruefe.ts <name>`), never by the CI. */
export const MANUELL: ReadonlyMap<string, Pruefer> = new Map([['unused-textures', unusedTextures]]);
