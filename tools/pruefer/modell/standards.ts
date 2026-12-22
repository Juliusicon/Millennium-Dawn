/** The folder rules of tools/assets/model_standards.py the validators read; change both together. */

const TRIANGLE_TARGETS = [
  ['/weapons/', 1000],
  ['/tanks/', 5000],
  ['/vehicles/', 5000],
  ['/ships/', 8000],
  ['/planes/', 6000],
] as const;

export const MAX_TEXTURE_SIZE = 2048;
export const SMALL_PORTRAIT_SIZE = 100;

export type Mipmap = 'needed' | 'none' | 'keep';
const MIPMAP_RULES: readonly (readonly [string, Mipmap])[] = [
  ['/gfx/models/', 'needed'],
  ['/gfx/particles/', 'needed'],
  ['/map/', 'keep'],
  ['/gfx/fonts/', 'keep'],
  ['/gfx/maparrows/', 'keep'],
  ['/gfx/', 'none'],
];

export type Format = 'compressed' | 'dxt5' | 'portrait' | 'raw' | 'icon' | 'keep';
const TEXTURE_FORMATS: readonly (readonly [string, Format])[] = [
  ['/gfx/models/', 'compressed'],
  ['/gfx/particles/', 'keep'],
  ['/map/', 'keep'],
  ['/gfx/fonts/', 'keep'],
  ['/gfx/maparrows/', 'keep'],
  ['/gfx/event_pictures/', 'dxt5'],
  ['/gfx/loadingscreens/', 'compressed'],
  ['/gfx/main_menu/', 'compressed'],
  ['/gfx/leaders/', 'portrait'],
  ['/gfx/interface/technologies/', 'icon'],
  ['/gfx/interface/goals/', 'icon'],
  ['/gfx/interface/ideas/', 'icon'],
  ['/gfx/', 'raw'],
];

function suche<T>(tabelle: readonly (readonly [string, T])[], pfad: string, sonst: T): T {
  const p = `/${pfad.replaceAll('\\', '/').toLowerCase()}`;
  return tabelle.find(([ordner]) => p.includes(ordner))?.[1] ?? sonst;
}

/** Triangle target for a mesh path, or undefined when the standard sets none. */
export const triangleTarget = (pfad: string): number | undefined =>
  suche<number | undefined>(TRIANGLE_TARGETS, pfad, undefined);
/** Whether a texture path should carry mipmaps. */
export const mipmapRule = (pfad: string): Mipmap => suche(MIPMAP_RULES, pfad, 'keep');
/** The format a texture path should be stored in. */
export const textureFormat = (pfad: string): Format => suche(TEXTURE_FORMATS, pfad, 'keep');
