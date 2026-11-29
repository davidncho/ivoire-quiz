#!/usr/bin/env node
// Importe un lot (JSON ou CSV) : node outils/importer.js chemin/lot.csv [--nom lot-002]
// Les questions valides sont écrites dans data/lots/<nom>.json ; les rejets sont listés.
const fs = require('fs'), path = require('path');
const B = require('../lib/banque');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const fichier = process.argv[2];
if (!fichier) { console.error('Usage : node outils/importer.js fichier.(json|csv) [--nom lot-00X]'); process.exit(1); }
const i = process.argv.indexOf('--nom');
const existants = B.chargerLots(path.join(DATA, 'lots'));
const nom = i > 0 ? process.argv[i + 1] : 'lot-' + String(existants.length + 1).padStart(3, '0');
if (existants.some((l) => l.nom === nom)) { console.error(`Le lot ${nom} existe déjà.`); process.exit(1); }
const candidat = B.lireLot(fs.readFileSync(fichier, 'utf8'), fichier).questions || [];
const { rapport } = B.valider([...existants, { nom, questions: candidat }], B.chargerSourcesKO(path.join(DATA, 'sources-rapport.json')));
const rejetIds = new Set(rapport.listeRejetees.filter((x) => x.lot === nom).map((x) => x.id));
const gardees = candidat.filter((q) => !rejetIds.has(q.id));
fs.mkdirSync(path.join(DATA, 'lots'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'lots', nom + '.json'), JSON.stringify({ lot: nom, importe: new Date().toISOString(), questions: gardees }, null, 1));
console.log(`${gardees.length} question(s) importée(s) dans ${nom}, ${rejetIds.size} rejetée(s).`);
for (const x of rapport.listeRejetees.filter((x) => x.lot === nom)) console.log(`  ✗ ${x.id} — ${x.raisons.join(' ; ')}`);
console.log(`Banque : ${rapport.jouables} questions jouables — reste ${rapport.restant} pour atteindre ${rapport.objectif}.`);
