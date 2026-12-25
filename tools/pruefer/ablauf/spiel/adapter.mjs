import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import hoi4 from '../../../../node_modules/@juliusicon/pruefen/spiel/adapter/hoi4.mjs';

const ORIGINAL = 'Millennium Dawn: Developer Version';
const BEOBACHTER = 'Millennium Dawn (Beobachter)';

/**
 * hoi4 adapter of the building block `pruefen` with one change: the engine ignores a mod whose name an installed mod
 * (`mod/md_fork.mod` of the player) already has, so the descriptor the runner writes gets its own name.
 */
export default {
  ...hoi4,
  plan(o) {
    const plan = hoi4.plan(o);
    const vorbereiten = plan.vorbereiten;
    const auswerten = plan.auswerten;
    return {
      ...plan,
      vorbereiten() {
        vorbereiten();
        const mods = path.join(o.nutzer, 'mod');
        for (const d of readdirSync(mods).filter(n => /^spiellauf_\d+\.mod$/.test(n))) {
          const datei = path.join(mods, d);
          writeFileSync(datei, readFileSync(datei, 'utf8').replace(`name="${ORIGINAL}"`, `name="${BEOBACHTER}"`));
        }
      },
      auswerten(logs) {
        const urteil = auswerten(logs);
        const system = path.join(logs.logs, 'system.log');
        const aktiv = readFileSync(system, 'utf8');
        const fehlt = aktiv.includes(`Active Mod: ${BEOBACHTER}`)
          ? []
          : [`Mod „${BEOBACHTER}“ nicht aktiv (system.log)`];
        return { ...urteil, gruende: [...urteil.gruende.filter(g => !g.includes(`„${ORIGINAL}“`)), ...fehlt] };
      },
    };
  },
};
