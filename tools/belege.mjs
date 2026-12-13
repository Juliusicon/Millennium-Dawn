// Belege am Entwurfs-PR (Workflow „Belege“, fork-only): Ausgabe einer Messung oder eines Validators vorher und nachher,
// damit das Review an Zahlen urteilt und kein Bau-Agent selbst misst. Der PR-Text nennt, was gebraucht wird:
//   Leistung: py -3.14 tools/analysis/tick_audit.py --cadence monthly
//   Leistung: py -3.14 tools/validation/validate_decisions.py --path . --strict --no-color
// Bilder gibt es nicht: Das Spiel (HOI4) wird für Belege nie gestartet. Eine Zeile „Bild-Zustände:“ wird im Kommentar
// beantwortet, nicht fotografiert.
// Vorher-Ausgaben entstehen einmal je main-Stand und Befehl unter D:/loop-wt/vorher/Millennium-Dawn/<sha>/.
// Ergebnis: Ausgaben als Dateien auf dem Zweig bilder/pr-<n>, ein PR-Kommentar, der mit „Belege“ beginnt.
//   node tools/belege.mjs --pr=<n> --repo=<owner/name> --basis=<sha> --kopf=<sha>
// Läuft in einer eigenen Arbeitskopie, die es zwischen Basis und Kopf umschaltet: nur Bordmittel, kein Import aus dem Repo.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const A = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')));
const WT = process.cwd();
const VORHER = path.join('D:/loop-wt/vorher/Millennium-Dawn', A.basis);
const SPERRE = 'D:/Tools/actions-runner/pruefe-allein.ps1';
const ZWEIG = `bilder/pr-${A.pr}`;
const ORDNER = `belege/${A.kopf.slice(0, 8)}`;
// Nur Lesewerkzeuge: statische Tick-Kosten, Ereignislast und einzelne Validatoren.
const MESSUNG = /^py -3\.14 tools\/(analysis\/(tick_audit|event_load)|validation\/validate_[a-z_]+)\.py( [\w=.,/-]+)*$/;
const ZEILEN = 40;

function los(befehl, args, opt = {}) {
  const r = spawnSync(befehl, args, { cwd: WT, encoding: 'utf8', maxBuffer: 64 << 20, ...opt });
  if (r.error) throw r.error;
  return r;
}
function muss(befehl, args, opt) {
  const r = los(befehl, args, opt);
  if (r.status) throw new Error(`${befehl} ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}
const gh = (...args) => muss('gh', args);

// -x: Der Validator-Cache (.validation_cache/) erkennt Dateien an mtime und Größe; nach dem Umschalten wäre er falsch.
function stand(sha) {
  muss('git', ['checkout', '-q', '--detach', '--force', sha]);
  muss('git', ['clean', '-fdqx']);
}

// Rückgabe: Exitcode und die letzten Zeilen der Ausgabe, ohne Farbcodes und ohne die Meldungen der Sperre
// („Warte: CPU …“, „Platz 2 von 3 …“, „Fertig nach …“), die nicht zum Werkzeug gehören.
function miss(befehl) {
  const r = los('pwsh', ['-NoProfile', '-File', SPERRE, ...befehl.split(' ')], {
    env: { ...process.env, PRUEF_NAME: 'belege', PYTHONIOENCODING: 'utf-8' },
  });
  const zeilen = (r.stdout + r.stderr)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .filter(z => !/^(Warte: |Platz \d+ von |Fertig nach |Abbruch: |Laufzeiten nicht lesbar)/.test(z));
  return `Exit ${r.status}\n${zeilen.join('\n').trim().split('\n').slice(-ZEILEN).join('\n')}`;
}

function lade(datei, ziel) {
  const api = `repos/${A.repo}/contents/${ziel}`;
  const alt = los('gh', ['api', `${api}?ref=${ZWEIG}`, '--jq', '.sha']);
  const koerper = path.join(os.tmpdir(), `belege-${A.pr}-${path.basename(ziel)}.json`);
  const inhalt = { message: `Belege #${A.pr}`, branch: ZWEIG, content: fs.readFileSync(datei).toString('base64') };
  if (!alt.status) inhalt.sha = alt.stdout.trim();
  fs.writeFileSync(koerper, JSON.stringify(inhalt));
  gh('api', '-X', 'PUT', api, '--input', koerper, '--jq', '.content.path');
  fs.rmSync(koerper);
  return `https://github.com/${A.repo}/blob/${ZWEIG}/${ziel}`;
}

function kommentiere(teile) {
  const datei = path.join(os.tmpdir(), `belege-${A.pr}.md`);
  fs.writeFileSync(datei, teile.join('\n\n'));
  gh('pr', 'comment', A.pr, '--repo', A.repo, '--body-file', datei);
  fs.rmSync(datei);
}

const text = gh('pr', 'view', A.pr, '--repo', A.repo, '--json', 'body', '--jq', '.body');
const zustaende = (/^Bild-Zustände:\s*(.+)$/m.exec(text)?.[1] ?? '').trim();
const messung = /^Leistung:\s*(.+?)\s*$/m.exec(text)?.[1] ?? '';
const kopf = `Belege für ${A.kopf.slice(0, 8)} (vorher: main ${A.basis.slice(0, 8)})`;
const ohneBilder = zustaende
  ? `Keine Bilder für „${zustaende}“: Das Spiel (HOI4) wird für Belege nicht gestartet; Beleg ist die Ausgabe von „Leistung:“.`
  : '';
if (messung && !MESSUNG.test(messung)) {
  kommentiere([
    kopf,
    `Leistung: nur „py -3.14 tools/analysis/<tick_audit|event_load>.py …“ oder „py -3.14 tools/validation/validate_<name>.py …“, nicht „${messung}“.`,
  ]);
  process.exit(1);
}
if (!messung) {
  kommentiere([kopf, ohneBilder || 'Keine angefordert (keine Zeile „Leistung:“ im PR-Text).'].filter(Boolean));
  process.exit(0);
}

fs.mkdirSync(VORHER, { recursive: true });
const vorherDatei = path.join(VORHER, `leistung-${createHash('sha1').update(messung).digest('hex').slice(0, 8)}.txt`);
const werkzeug = messung.split(' ')[2];
if (!fs.existsSync(vorherDatei)) {
  stand(A.basis);
  if (fs.existsSync(path.join(WT, werkzeug))) fs.writeFileSync(vorherDatei, miss(messung));
}
stand(A.kopf);
const nachherDatei = path.join(os.tmpdir(), `belege-${A.pr}-nachher.txt`);
fs.writeFileSync(nachherDatei, miss(messung));

const ast = gh('api', `repos/${A.repo}/git/ref/heads/main`, '--jq', '.object.sha');
if (los('gh', ['api', `repos/${A.repo}/git/ref/heads/${ZWEIG}`]).status)
  gh('api', '-X', 'POST', `repos/${A.repo}/git/refs`, '-f', `ref=refs/heads/${ZWEIG}`, '-f', `sha=${ast}`);
const vorher = fs.existsSync(vorherDatei) ? fs.readFileSync(vorherDatei, 'utf8') : 'kein Vorher (Werkzeug neu)';
const nachher = fs.readFileSync(nachherDatei, 'utf8');
const links = [
  fs.existsSync(vorherDatei) ? `[vorher](${lade(vorherDatei, `${ORDNER}/vorher-leistung.txt`)})` : '',
  `[nachher](${lade(nachherDatei, `${ORDNER}/nachher-leistung.txt`)})`,
].filter(Boolean);
fs.rmSync(nachherDatei);
kommentiere(
  [
    kopf,
    ohneBilder,
    `Leistung (\`${messung}\`, letzte ${ZEILEN} Zeilen; ${links.join(', ')})\n\nvorher:\n\`\`\`\n${vorher}\n\`\`\`\nnachher:\n\`\`\`\n${nachher}\n\`\`\``,
  ].filter(Boolean),
);
