import { readFileSync } from 'node:fs';
import { parse, type Knoten } from '@gameslop/paradox';
import type { Fund, Kennungsart, Lesung } from '../kennungen.ts';
import { block, ohneKommentare, ohneTexte, schliessende, zeileVon } from '../text.ts';
import { fund, kindWert, kinder, vergleich, wandere, type Stelle } from './skript.ts';

const manifestCache = new Map<string, string[]>();

/** Lines of a manifest in `tools/validation` without empty lines and `#` comments. */
function manifest(name: string): string[] {
  let zeilen = manifestCache.get(name);
  if (zeilen === undefined) {
    zeilen = readFileSync(new URL(`../../../validation/${name}`, import.meta.url), 'utf8')
      .split(/\r\n|\n|\r/)
      .filter(z => z.trim() !== '' && !z.startsWith('#'));
    manifestCache.set(name, zeilen);
  }
  return zeilen;
}

const felder = (zeile: string): string[] => zeile.trim().split(/\s+/);

/** `.gfx` and `.gui` text without block and `#` comments, as the old validator read it. */
const ohneGfxKommentare = (text: string): string => text.replace(/\/\*.*?\*\//gs, '').replace(/#.*/g, '');

const dateiname = (datei: string): string => datei.slice(datei.lastIndexOf('/') + 1);
const nurOrdner = (datei: string, ordner: string): boolean =>
  datei.startsWith(`${ordner}/`) && !datei.slice(ordner.length + 1).includes('/');

// ---------------------------------------------------------------- sprites

interface SpriteDef {
  name: string;
  datei: string;
  textur: string;
}

const SPRITE_TYPEN =
  /\b(?:spriteType|frameAnimatedSpriteType|corneredTileSpriteType|maskedShieldType|progressbartype|textSpriteType|pieChartType|lineChartType|circularProgressBarType)\s*=\s*\{/gi;
const GFX_NAME = /\bname\s*=\s*(?:"(GFX_[A-Za-z0-9_.@-]+)"|(GFX_[A-Za-z0-9_.@-]+))/;
const GFX_TEXTUR = /\btexture[fF]ile\s*=\s*(?:"([^"]*)"|([^\s#{}]+))/i;

function definitionen(datei: string, roh: string): SpriteDef[] {
  const text = ohneGfxKommentare(roh);
  const leer = ohneTexte(text);
  const defs: SpriteDef[] = [];
  for (const m of text.matchAll(SPRITE_TYPEN)) {
    const auf = m.index + m[0].length - 1;
    const zu = schliessende(leer, auf);
    const zeilenEnde = text.indexOf('\n', m.index);
    const ausschnitt =
      zu >= 0 ? text.slice(auf + 1, zu) : text.slice(auf + 1, zeilenEnde >= 0 ? zeilenEnde : auf + 201);
    const name = GFX_NAME.exec(ausschnitt);
    if (name === null) continue;
    const textur = GFX_TEXTUR.exec(ausschnitt);
    defs.push({ name: name[1] ?? name[2] ?? '', datei, textur: textur === null ? '' : (textur[1] ?? textur[2] ?? '') });
  }
  return defs;
}

interface Sprites {
  defs: SpriteDef[];
  mod: ReadonlySet<string>;
  /** Mod and vanilla sprites; vanilla names that only an overridden vanilla file defined are left out. */
  definiert: ReadonlySet<string>;
  /** Vanilla sprites an MD file at the same path no longer defines. */
  verloren: ReadonlySet<string>;
}

const spriteCache = new WeakMap<Lesung, Sprites>();

function vanillaPfade(): Map<string, string[][]> {
  const pfade = new Map<string, string[][]>();
  let eintraege: string[][] = [];
  for (const roh of readFileSync(new URL('../../../validation/vanilla_ui_paths.txt', import.meta.url), 'utf8').split(
    /\r\n|\n|\r/,
  )) {
    if (roh.startsWith('\t')) eintraege.push(felder(roh));
    else if (roh.trim() !== '' && !roh.startsWith('#')) {
      eintraege = [];
      pfade.set(roh.trim(), eintraege);
    }
  }
  return pfade;
}

function sprites(lesung: Lesung): Sprites {
  const vorhanden = spriteCache.get(lesung);
  if (vorhanden !== undefined) return vorhanden;
  const defs: SpriteDef[] = [];
  const modPfade = new Set<string>();
  for (const [datei, roh] of [...lesung.oberflaeche].sort((a, b) => vergleich(a[0], b[0]))) {
    if (!datei.startsWith('interface/')) continue;
    if (datei.endsWith('.gfx') || datei.endsWith('.gui')) modPfade.add(datei);
    if (datei.endsWith('.gfx')) defs.push(...definitionen(datei, roh));
  }
  const mod = new Set(defs.map(d => d.name));
  const vanilla = new Set(manifest('vanilla_sprites.txt').map(z => felder(z)[0] ?? ''));
  const geladen = new Set(mod);
  const pfade = vanillaPfade();
  for (const [pfad, eintraege] of pfade)
    if (pfad.endsWith('.gfx') && !modPfade.has(pfad)) for (const e of eintraege) geladen.add(e[0] ?? '');
  const verloren = new Set<string>();
  for (const [pfad, eintraege] of pfade)
    if (pfad.endsWith('.gfx') && modPfade.has(pfad))
      for (const e of eintraege) {
        const name = e[0] ?? '';
        if (!geladen.has(name)) {
          geladen.add(name);
          verloren.add(name);
        }
      }
  const definiert = new Set([...mod, ...[...vanilla].filter(n => !verloren.has(n))]);
  const ergebnis = { defs, mod, definiert, verloren };
  spriteCache.set(lesung, ergebnis);
  return ergebnis;
}

const WERT = '(?:"(GFX_[^"\\[]+)"|(GFX_[A-Za-z0-9_.@-]+))';
const ci = (wort: string): string =>
  Array.from(wort)
    .map(b => `[${b.toLowerCase()}${b.toUpperCase()}]`)
    .join('');
const GUI_BEZUG = new RegExp(
  `\\b(?:${['spriteType', 'quadTextureSprite', 'background'].map(ci).join('|')})\\s*=\\s*${WERT}`,
  'g',
);
const BILD_BEZUG = new RegExp(`\\bimage\\s*=\\s*${WERT}`, 'g');
const SCHLUESSEL_BEZUG = new RegExp(`\\blocalization_key\\s*=\\s*${WERT}`, 'g');
const FLAGGEN_SPRITE = /^GFX_(?:flag_|.*_flag$|.*_coat_of_arms$|.*_shield$)/i;
const LOK_SPRITE = /£([A-Za-z0-9_.-]+)(?:\|[^£\s]*)?£?/g;

interface Bezug {
  sprite: string;
  datei: string;
  zeile: number;
}

function bezuege(text: string, datei: string, muster: RegExp): Bezug[] {
  const liste: Bezug[] = [];
  for (const m of text.matchAll(muster)) {
    const sprite = m[1] ?? m[2] ?? '';
    if (sprite.includes('[') || sprite.includes(']')) continue;
    liste.push({ sprite, datei, zeile: zeileVon(text, m.index) });
  }
  return liste;
}

const vanillaGui = (): ReadonlySet<string> => new Set(manifest('vanilla_gui_files.txt').map(z => z.trim()));

/** The vanilla `.gui` a nation variant `<stem>_<tag>.gui` copies, if there is one. */
function elterGui(datei: string, vanillaNamen: ReadonlySet<string>): string | undefined {
  const name = dateiname(datei);
  const punkt = name.lastIndexOf('.');
  const stamm = punkt < 0 ? name : name.slice(0, punkt);
  const endung = punkt < 0 ? '' : name.slice(punkt);
  if (!stamm.includes('_')) return undefined;
  const eltern = `${stamm.slice(0, stamm.lastIndexOf('_'))}${endung}`;
  return vanillaNamen.has(eltern) ? eltern : undefined;
}

interface Bezuege {
  /** References whose sprite must exist: MD-authored `.gui`, scripted GUIs, scripted localisation, English `£` references. */
  muss: Bezug[];
}

const bezugCache = new WeakMap<Lesung, Bezuege>();

function alleBezuege(lesung: Lesung): Bezuege {
  const vorhanden = bezugCache.get(lesung);
  if (vorhanden !== undefined) return vorhanden;
  const vanillaNamen = vanillaGui();
  const guiBezuege: Bezug[] = [];
  for (const [datei, roh] of lesung.oberflaeche)
    if (datei.startsWith('interface/') && datei.endsWith('.gui'))
      guiBezuege.push(...bezuege(ohneGfxKommentare(roh), datei, GUI_BEZUG));
  const ueberschrieben = new Map<string, Set<string>>();
  for (const b of guiBezuege)
    if (vanillaNamen.has(dateiname(b.datei))) {
      const menge = ueberschrieben.get(dateiname(b.datei)) ?? new Set<string>();
      menge.add(b.sprite);
      ueberschrieben.set(dateiname(b.datei), menge);
    }
  const muss: Bezug[] = [];
  for (const b of guiBezuege) {
    if (vanillaNamen.has(dateiname(b.datei))) continue;
    const eltern = elterGui(b.datei, vanillaNamen);
    if (eltern !== undefined && ueberschrieben.get(eltern)?.has(b.sprite)) continue;
    muss.push(b);
  }
  for (const datei of lesung.texte.keys()) {
    if (nurOrdner(datei, 'common/scripted_guis') && datei.endsWith('.txt'))
      muss.push(...bezuege(lesung.bereinigt(datei), datei, BILD_BEZUG));
    if (nurOrdner(datei, 'common/scripted_localisation') && datei.endsWith('.txt'))
      muss.push(...bezuege(lesung.bereinigt(datei), datei, SCHLUESSEL_BEZUG));
  }
  for (const [datei, roh] of lesung.oberflaeche) {
    if (!datei.endsWith('.yml')) continue;
    const text = roh
      .split('\n')
      .map(z => (z.includes('#') ? ohneKommentare(z) : z))
      .join('\n');
    const gesehen = new Set<string>();
    for (const m of text.matchAll(LOK_SPRITE)) {
      const name = (m[1] ?? '').replace(/[.-]+$/, '');
      if (name === '' || text[m.index + 1 + (m[1] ?? '').length] === '$') continue;
      const sprite = name.startsWith('GFX_') ? name : `GFX_${name}`;
      if (gesehen.has(sprite) || /^\d/.test(sprite.slice(4))) continue;
      gesehen.add(sprite);
      muss.push({ sprite, datei, zeile: zeileVon(text, m.index) });
    }
  }
  const ergebnis = { muss };
  bezugCache.set(lesung, ergebnis);
  return ergebnis;
}

const GFX_NAME_GEZITTERT = /name\s*=\s*"(GFX_\w+)"/g;

/** Sprite names with quoted `name = "GFX_x"`, as the agency checks read the mod's `.gfx`. */
function gfxNamen(lesung: Lesung): Set<string> {
  const namen = new Set<string>();
  for (const [datei, roh] of lesung.oberflaeche)
    if (datei.startsWith('interface/') && datei.endsWith('.gfx'))
      for (const m of roh.matchAll(GFX_NAME_GEZITTERT)) namen.add(m[1] ?? '');
  return namen;
}

const AGENTUR_ORDNER = 'common/intelligence_agency_upgrades';
const UPGRADE = /^\t(upgrade_\w+)\s*=\s*\{/gm;
const UPGRADE_BILD = /^\t\tpicture\s*=\s*(GFX_\w+)/m;
const AGENTUR_ANLEGEN = /create_intelligence_agency\s*=\s*\{([^{}]*?)\}/gs;
const AGENTUR_SYMBOL = /icon\s*=\s*"?(GFX_\w+)"?/;
const UPGRADE_AUFRUF = /upgrade_intelligence_agency\s*=\s*(upgrade_\w+)/g;

interface Upgrade {
  name: string;
  datei: string;
  zeile: number;
  bild: string | undefined;
}

function upgrades(lesung: Lesung): Upgrade[] {
  const liste: Upgrade[] = [];
  for (const datei of [...lesung.texte.keys()]
    .filter(d => nurOrdner(d, AGENTUR_ORDNER) && d.endsWith('.txt'))
    .sort(vergleich)) {
    const text = lesung.bereinigt(datei);
    const treffer = [...text.matchAll(UPGRADE)];
    treffer.forEach((m, i) => {
      const ende = treffer[i + 1]?.index ?? text.length;
      const bild = UPGRADE_BILD.exec(text.slice(m.index + m[0].length, ende));
      liste.push({ name: m[1] ?? '', datei, zeile: zeileVon(text, m.index), bild: bild?.[1] });
    });
  }
  return liste;
}

const spriteArt: Kennungsart = {
  art: 'sprite',
  pruefe(lesung) {
    const { defs, mod, definiert, verloren } = sprites(lesung);
    const funde: Fund[] = [];
    const zeigt = (stelle: Stelle, sprite: string, was: string): void => {
      funde.push(fund(this.art, 'fehlt', sprite, stelle, was));
    };
    const gemeldet = new Set<string>();
    const pruefeBezug = (b: Bezug, menge: ReadonlySet<string>, wo: string): void => {
      if (menge.has(b.sprite) || FLAGGEN_SPRITE.test(b.sprite)) return;
      zeigt(
        b,
        b.sprite,
        `${wo}: undefined sprite ${b.sprite}${verloren.has(b.sprite) ? ' (an override drops it)' : ''}`,
      );
    };
    for (const b of alleBezuege(lesung).muss) {
      const nurEnglisch = b.datei.endsWith('.yml');
      if (nurEnglisch && gemeldet.has(b.sprite)) continue;
      if (nurEnglisch) gemeldet.add(b.sprite);
      pruefeBezug(b, definiert, b.datei);
    }

    const nachName = new Map<string, SpriteDef[]>();
    for (const d of defs) nachName.set(d.name, [...(nachName.get(d.name) ?? []), d]);
    for (const [name, stellen] of nachName)
      if (stellen.length > 1)
        funde.push(
          fund(
            this.art,
            'doppelt',
            name,
            { datei: stellen[0]?.datei ?? '', zeile: 0 },
            `${name} defined ${stellen.length} times`,
          ),
        );
    const nachKlein = new Map<string, string[]>();
    for (const name of nachName.keys())
      nachKlein.set(name.toLowerCase(), [...(nachKlein.get(name.toLowerCase()) ?? []), name]);
    for (const namen of nachKlein.values())
      if (namen.length > 1)
        funde.push(
          fund(
            this.art,
            'doppelt',
            namen.sort(vergleich).join(' / '),
            { datei: nachName.get(namen[0] ?? '')?.[0]?.datei ?? '', zeile: 0 },
            'names differ only in case',
          ),
        );

    const eintragMio = (token: string, stelle: Stelle, was: string): void => {
      if (!mod.has(token) && !definiert.has(token)) zeigt(stelle, token, was);
    };
    const gruppen = new Set<string>();
    for (const [datei, baum] of lesung.skripte)
      if (nurOrdner(datei, 'common/equipment_groups') && datei.endsWith('.txt'))
        for (const k of baum)
          if (typeof k.wert !== 'string' && k.schluessel !== '') {
            gruppen.add(k.schluessel);
            eintragMio(`GFX_${k.schluessel}`, { datei, zeile: k.zeile }, `MIO group ${k.schluessel} has no sprite`);
          }
    for (const [datei, baum] of lesung.skripte)
      if (nurOrdner(datei, 'common/military_industrial_organization/organizations') && datei.endsWith('.txt'))
        for (const org of baum) {
          if (typeof org.wert === 'string' || org.schluessel === '') continue;
          let liste: Knoten | undefined;
          wandere(kinder(org), k => {
            if (liste === undefined && k.schluessel === 'equipment_type' && k.op === '=' && typeof k.wert !== 'string')
              liste = k;
          });
          if (liste === undefined) continue;
          for (const t of kinder(liste))
            if (
              t.schluessel === '' &&
              typeof t.wert === 'string' &&
              /^[A-Za-z0-9_]+$/.test(t.wert) &&
              !gruppen.has(t.wert)
            )
              eintragMio(
                `GFX_military_industrial_organization_${t.wert}`,
                { datei, zeile: t.zeile },
                `MIO equipment_type ${t.wert} has no sprite`,
              );
        }

    for (const [datei, baum] of lesung.skripte)
      if (nurOrdner(datei, 'common/scientist_traits') && datei.endsWith('.txt'))
        for (const trait of baum) {
          if (typeof trait.wert === 'string' || trait.schluessel === '') continue;
          const bild = kindWert(trait, 'icon') ?? `GFX_${trait.schluessel}`;
          if (!definiert.has(bild))
            zeigt({ datei, zeile: trait.zeile }, bild, `scientist trait ${trait.schluessel} has no medal sprite`);
        }

    const agenturSprites = gfxNamen(lesung);
    for (const u of upgrades(lesung)) {
      const stelle = { datei: u.datei, zeile: u.zeile };
      if (u.bild === undefined)
        funde.push(fund(this.art, 'fehlt', `${u.name} picture`, stelle, `upgrade ${u.name} has no picture`));
      else if (!agenturSprites.has(u.bild)) zeigt(stelle, u.bild, `upgrade ${u.name} picture ${u.bild}`);
    }
    for (const datei of [...lesung.texte.keys()]
      .filter(d => /^(common|events|history)\/.*\.txt$/.test(d))
      .sort(vergleich)) {
      const text = lesung.bereinigt(datei);
      if (!text.includes('create_intelligence_agency')) continue;
      for (const m of text.matchAll(AGENTUR_ANLEGEN)) {
        const symbol = AGENTUR_SYMBOL.exec(m[1] ?? '');
        if (symbol?.[1] !== undefined && !agenturSprites.has(symbol[1]))
          zeigt({ datei, zeile: zeileVon(text, m.index) }, symbol[1], `create_intelligence_agency icon ${symbol[1]}`);
      }
    }
    return funde;
  },
};

// ------------------------------------------------------------------ fonts

const SCHRIFT_DEF = /\bbitmapfont\s*=\s*\{/g;
const SCHRIFT_NAME = /\bname\s*=\s*"([^"]+)"/;
const SCHRIFT_BEZUG = /\bfont\s*=\s*"([^"[]+)"/g;

const schrift: Kennungsart = {
  art: 'schrift',
  pruefe(lesung) {
    const definiert = new Set(manifest('vanilla_fonts.txt').map(z => z.trim()));
    for (const [datei, roh] of lesung.oberflaeche) {
      if (!datei.startsWith('interface/') || !datei.endsWith('.gfx')) continue;
      const text = ohneGfxKommentare(roh);
      for (const m of text.matchAll(SCHRIFT_DEF)) {
        const koerper = block(text, m.index);
        const name = koerper === undefined ? null : SCHRIFT_NAME.exec(koerper.koerper);
        if (name?.[1] !== undefined) definiert.add(name[1]);
      }
    }
    const funde: Fund[] = [];
    for (const [datei, roh] of lesung.oberflaeche) {
      if (!datei.startsWith('interface/') || !datei.endsWith('.gui')) continue;
      const text = ohneGfxKommentare(roh);
      for (const m of text.matchAll(SCHRIFT_BEZUG)) {
        const name = m[1] ?? '';
        if (!definiert.has(name))
          funde.push(fund(this.art, 'fehlt', name, { datei, zeile: zeileVon(text, m.index) }, `font = "${name}"`));
      }
    }
    return funde;
  },
};

// --------------------------------------------------------------- entities

const entity: Kennungsart = {
  art: 'entity',
  pruefe(lesung) {
    const namen = new Set(manifest('vanilla_entities.txt').map(z => z.trim().toLowerCase()));
    const bezuege: { name: string; art: string; ziel: string; stelle: Stelle }[] = [];
    for (const [datei, roh] of [...lesung.oberflaeche].sort((a, b) => vergleich(a[0], b[0]))) {
      if (!/^gfx\/(entities|models)\//.test(datei) || !(datei.endsWith('.asset') || datei.endsWith('.gfx'))) continue;
      wandere(parse(roh).knoten, e => {
        if (e.schluessel !== 'entity' || e.op !== '=' || typeof e.wert === 'string') return;
        const name = kindWert(e, 'name');
        if (name === undefined || name === '') return;
        namen.add(name.toLowerCase());
        for (const f of kinder(e)) {
          if (f.op !== '=') continue;
          if (f.schluessel === 'clone' && typeof f.wert === 'string' && f.wert !== '')
            bezuege.push({ name, art: 'clone', ziel: f.wert, stelle: { datei, zeile: f.zeile } });
          if (f.schluessel === 'attach' && typeof f.wert !== 'string')
            for (const ziel of kinder(f))
              if (ziel.schluessel !== 'name' && ziel.op === '=' && typeof ziel.wert === 'string' && ziel.wert !== '')
                bezuege.push({ name, art: 'attach', ziel: ziel.wert, stelle: { datei, zeile: ziel.zeile } });
        }
      });
    }
    return bezuege
      .filter(b => !namen.has(b.ziel.toLowerCase()))
      .map(b => fund(this.art, 'fehlt', b.ziel, b.stelle, `entity ${b.name} ${b.art} target ${b.ziel}`));
  },
};

// ----------------------------------------------------------- agency upgrades

const agenturUpgrade: Kennungsart = {
  art: 'agentur-upgrade',
  pruefe(lesung) {
    const liste = upgrades(lesung);
    const bekannt = new Set<string>();
    const funde: Fund[] = [];
    for (const u of liste) {
      if (bekannt.has(u.name))
        funde.push(
          fund(this.art, 'doppelt', u.name, { datei: u.datei, zeile: u.zeile }, `upgrade ${u.name} defined twice`),
        );
      bekannt.add(u.name);
    }
    for (const datei of [...lesung.texte.keys()]
      .filter(d => /^(common|events|history)\/.*\.txt$/.test(d))
      .sort(vergleich)) {
      const text = lesung.bereinigt(datei);
      if (!text.includes('upgrade_intelligence_agency')) continue;
      for (const m of text.matchAll(UPGRADE_AUFRUF)) {
        const name = m[1] ?? '';
        if (!bekannt.has(name))
          funde.push(
            fund(
              this.art,
              'fehlt',
              name,
              { datei, zeile: zeileVon(text, m.index) },
              `upgrade_intelligence_agency ${name}`,
            ),
          );
      }
    }
    return funde;
  },
};

// ------------------------------------------------------------ GUI elements

const GUI_TYPEN = new Set(
  [
    'containerWindowType',
    'buttonType',
    'iconType',
    'instantTextBoxType',
    'editBoxType',
    'smallTextBoxType',
    'gridBoxType',
    'listboxType',
    'positionType',
    'scrollbarType',
    'checkboxType',
    'comboBoxType',
    'barType',
    'OverlappingElementsBoxType',
    'HtmlType',
    'textBoxType',
    'instantTextboxType',
  ].map(t => t.toLowerCase()),
);
const HANDLER = /^([A-Za-z_][A-Za-z0-9_-]*?)_((?:alt_|control_|shift_|right_)*click(?:_enabled)?|visible|hover)$/;
const KONTEXT_TYPEN = new Set([
  'player_context',
  'selected_country_context',
  'selected_state_context',
  'decision_category',
  'diplomatic_action',
  'national_focus_context',
  'country_mapicon',
  'state_mapicon',
]);
const VANILLA_FENSTER = new Set([
  'templatedeploymentwindow',
  'countryinternationalmarketview',
  'armylist',
  'production_tabs',
  'construction_tabs',
  'trade_tabs',
  'research_tabs',
  'logistics_tabs',
  'navy_logistics',
  'diplomacy_tabs',
  'decision_tab',
  'politics_tab',
  'top_bar',
  'characters_tab',
  'usa_congress_decision_ui_window',
]);
const VORLAGEN_MARKEN = ['_TAG_', '_PLACEHOLDER_', '_TEMPLATE_'];
const istVorlage = (name: string): boolean =>
  name.endsWith('_') || name.includes('[?') || VORLAGEN_MARKEN.some(m => name.includes(m));
const TRIGGER_BEZUG = /\[!([A-Za-z_][A-Za-z0-9_]*)\]/g;
const VARIABLEN_SCHREIBEN =
  /\b(?:set_global_variable|set_variable|add_to_variable|subtract_from_variable|multiply_variable|divide_variable|clamp_variable|round_variable)\s*=\s*\{\s*(?:var\s*=\s*)?((?:global\.|ROOT\.|PREV\.|THIS\.|FROM\.|OWNER\.|CONTROLLER\.|[A-Z]{2,4}\.)?[A-Za-z_][A-Za-z0-9_]*)/g;
const GLOBAL_BEZUG = /\bglobal\.([A-Za-z_][A-Za-z0-9_]*)/g;
const DIRTY_GLOBAL = /\bdirty\s*=\s*global\.[A-Za-z_][A-Za-z0-9_]*/g;
const TIMER_GLOBALS = new Set(['global.date', 'global.num_days']);

interface SguiBlock {
  name: string;
  datei: string;
  zeile: number;
  windowName: string | undefined;
  parentWindowName: string | undefined;
  contextType: string | undefined;
  dirty: string | undefined;
  handlers: Map<string, { elem: string; zeile: number }>;
  eintraege: { feld: string; wert: string; zeile: number }[];
}

function sguiBloecke(lesung: Lesung): SguiBlock[] {
  const bloecke: SguiBlock[] = [];
  for (const [datei, baum] of [...lesung.skripte].sort((a, b) => vergleich(a[0], b[0])))
    if (nurOrdner(datei, 'common/scripted_guis') && datei.endsWith('.txt'))
      for (const huelle of baum) {
        if (huelle.schluessel !== 'scripted_gui' || typeof huelle.wert === 'string') continue;
        for (const def of huelle.wert) {
          if (typeof def.wert === 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(def.schluessel)) continue;
          const eintrag: SguiBlock = {
            name: def.schluessel,
            datei,
            zeile: def.zeile,
            windowName: kindWert(def, 'window_name'),
            parentWindowName: kindWert(def, 'parent_window_name'),
            contextType: kindWert(def, 'context_type'),
            dirty: kindWert(def, 'dirty'),
            handlers: new Map(),
            eintraege: [],
          };
          for (const feld of def.wert) {
            if (typeof feld.wert === 'string') continue;
            if (feld.schluessel === 'triggers' || feld.schluessel === 'effects')
              for (const kind of feld.wert) {
                const treffer = typeof kind.wert === 'string' ? null : HANDLER.exec(kind.schluessel);
                if (treffer !== null && !eintrag.handlers.has(kind.schluessel))
                  eintrag.handlers.set(kind.schluessel, { elem: treffer[1] ?? '', zeile: kind.zeile });
              }
            if (feld.schluessel === 'dynamic_lists')
              for (const liste of feld.wert)
                if (typeof liste.wert !== 'string' && liste.schluessel !== '')
                  for (const k of liste.wert)
                    if (
                      (k.schluessel === 'entry_container' || k.schluessel === 'country_scope_entry_container') &&
                      typeof k.wert === 'string'
                    )
                      eintrag.eintraege.push({ feld: k.schluessel, wert: k.wert, zeile: k.zeile });
          }
          bloecke.push(eintrag);
        }
      }
  return bloecke;
}

const guiElement: Kennungsart = {
  art: 'gui-element',
  pruefe(lesung) {
    const elemente = new Set<string>();
    const behaelter = new Set<string>();
    const fenster = new Set<string>();
    for (const [datei, roh] of lesung.oberflaeche) {
      if (!datei.startsWith('interface/') || !datei.endsWith('.gui')) continue;
      const besuche = (knoten: readonly Knoten[], innen: boolean): void => {
        for (const k of knoten) {
          if (typeof k.wert === 'string') continue;
          const typ = k.schluessel.toLowerCase();
          if (GUI_TYPEN.has(typ)) {
            const name = kindWert(k, 'name');
            if (name !== undefined && name !== '') {
              elemente.add(name);
              if (typ === 'containerwindowtype') {
                behaelter.add(name);
                if (!innen) fenster.add(name);
              }
            }
          }
          besuche(k.wert, innen || GUI_TYPEN.has(typ));
        }
      };
      besuche(parse(roh).knoten, false);
    }
    const bloecke = sguiBloecke(lesung);
    const funde: Fund[] = [];
    const melde = (kennung: string, stelle: Stelle, was: string): void => {
      funde.push(fund(this.art, 'fehlt', kennung, stelle, was));
    };
    const triggerNamen = new Set<string>();
    for (const b of bloecke) {
      for (const [schluessel, h] of b.handlers) {
        triggerNamen.add(schluessel);
        if (!elemente.has(h.elem) && !h.elem.includes('[') && !h.elem.includes(']'))
          melde(
            `${b.name} ${schluessel}`,
            { datei: b.datei, zeile: h.zeile },
            `scripted GUI ${b.name}: no element ${h.elem} for ${schluessel}`,
          );
      }
      if (b.windowName !== undefined && !fenster.has(b.windowName) && !VANILLA_FENSTER.has(b.windowName.toLowerCase()))
        melde(
          `${b.name} window ${b.windowName}`,
          { datei: b.datei, zeile: b.zeile },
          `scripted GUI ${b.name}: window_name ${b.windowName}`,
        );
      for (const e of b.eintraege)
        if (!behaelter.has(e.wert) && !istVorlage(e.wert))
          melde(
            `${b.name} ${e.feld} ${e.wert}`,
            { datei: b.datei, zeile: e.zeile },
            `scripted GUI ${b.name}: ${e.feld} ${e.wert}`,
          );
      if (b.contextType !== undefined && !KONTEXT_TYPEN.has(b.contextType))
        melde(
          `${b.name} context ${b.contextType}`,
          { datei: b.datei, zeile: b.zeile },
          `scripted GUI ${b.name}: context_type ${b.contextType}`,
        );
    }
    for (const [datei, roh] of lesung.oberflaeche)
      if (datei.endsWith('.yml'))
        for (const m of roh.matchAll(TRIGGER_BEZUG)) {
          const name = m[1] ?? '';
          if (!triggerNamen.has(name))
            melde(`[!${name}]`, { datei, zeile: zeileVon(roh, m.index) }, `[!${name}] has no scripted GUI trigger`);
        }

    const mitDirty = bloecke.filter(
      b =>
        b.dirty !== undefined &&
        b.dirty !== 'yes' &&
        b.dirty !== 'no' &&
        !b.dirty.includes('[') &&
        !b.dirty.includes(']'),
    );
    if (mitDirty.length > 0) {
      const geschrieben = new Set<string>();
      const global = new Set<string>();
      for (const [datei, text] of lesung.texte) {
        if (!datei.endsWith('.txt') || !(datei.startsWith('common/') || datei.startsWith('events/'))) continue;
        for (const m of text.matchAll(VARIABLEN_SCHREIBEN))
          geschrieben.add((m[1] ?? '').slice((m[1] ?? '').lastIndexOf('.') + 1));
        for (const m of text.replace(DIRTY_GLOBAL, '').matchAll(GLOBAL_BEZUG)) global.add(m[1] ?? '');
      }
      for (const b of mitDirty) {
        const d = b.dirty ?? '';
        if (TIMER_GLOBALS.has(d)) continue;
        const basis = d.slice(d.lastIndexOf('.') + 1);
        const tot = d.startsWith('global.')
          ? !geschrieben.has(basis) && !global.has(basis)
          : !global.has(basis) && !geschrieben.has(basis);
        if (tot)
          melde(
            `${b.name} dirty ${d}`,
            { datei: b.datei, zeile: b.zeile },
            `scripted GUI ${b.name}: dirty ${d} is never written`,
          );
      }
    }
    return funde;
  },
};

export const OBERFLAECHEN_ARTEN: readonly Kennungsart[] = [spriteArt, schrift, entity, guiElement, agenturUpgrade];
