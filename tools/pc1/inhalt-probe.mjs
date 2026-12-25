import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mitArbeitskopie } from '@juliusicon/pruefen/gegenprobe';

const PR_KOPF = '22903c9541';

const wurzel = path.resolve(import.meta.dirname, '../..');
const git = (ordner, args, env = process.env) =>
  execFileSync('git', ['-C', ordner, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const sekunden = await mitArbeitskopie(wurzel, async ({ ordner }) => {
  const basis = git(ordner, ['merge-base', 'HEAD', PR_KOPF]);
  const neu = git(ordner, ['diff', '--name-only', '--diff-filter=A', '--no-renames', basis, PR_KOPF])
    .split('\n')
    .filter(Boolean);
  if (neu.length === 0) throw new Error(`inhalt-probe: ${PR_KOPF} adds no files against ${basis}`);
  git(ordner, ['checkout', PR_KOPF, '--', ...neu]);

  const lauf = randomUUID();
  for (const datei of neu) {
    const voll = path.join(ordner, datei);
    const ende = readFileSync(voll, 'utf8').endsWith('\n') ? '' : '\n';
    appendFileSync(voll, `${ende}# inhalt-probe ${lauf}\n`);
  }
  git(ordner, ['add', '--', ...neu]);
  const name = { GIT_AUTHOR_NAME: 'inhalt-probe', GIT_AUTHOR_EMAIL: 'inhalt-probe@localhost' };
  const env = {
    ...process.env,
    ...name,
    GIT_COMMITTER_NAME: name.GIT_AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: name.GIT_AUTHOR_EMAIL,
  };
  const baum = git(ordner, ['write-tree']);
  git(ordner, [
    'update-ref',
    'HEAD',
    git(ordner, ['commit-tree', baum, '-p', 'HEAD', '-m', `inhalt-probe ${lauf}`], env),
  ]);

  const start = performance.now();
  const r = spawnSync(process.execPath, ['tools/pc1/validatoren.mjs', '--stichprobe', '0'], {
    cwd: ordner,
    env: { ...process.env, PRUEF_BASIS: 'HEAD^' },
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  });
  const dauer = (performance.now() - start) / 1000;
  if (r.error) throw r.error;
  if (r.status !== 0) {
    process.stderr.write(r.stdout + r.stderr);
    throw new Error(`inhalt-probe: validatoren.mjs ended with exit ${r.status}`);
  }
  return dauer;
});

console.log(`KENNZAHL inhalt_pr_s ${sekunden.toFixed(1)} s kleiner`);
