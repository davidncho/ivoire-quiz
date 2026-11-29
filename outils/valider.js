#!/usr/bin/env node
// Valide toute la banque (data/lots) et, en option, un lot candidat : node outils/valider.js [fichier]
const fs = require('fs'), path = require('path');
const B = require('../lib/banque');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const lots = B.chargerLots(path.join(DATA, 'lots'));
const extra = process.argv[2];
if (extra) lots.push({ nom: '(candidat) ' + path.basename(extra), questions: B.lireLot(fs.readFileSync(extra, 'utf8'), extra).questions || [] });
const { rapport: r } = B.valider(lots, B.chargerSourcesKO(path.join(DATA, 'sources-rapport.json')));
console.log(`Questions importées : ${r.importees}`);
console.log(`Questions validées et jouables : ${r.jouables}`);
console.log(`Questions rejetées : ${r.rejetees}`);
console.log(`Objectif : ${r.objectif} — reste à produire : ${r.restant}`);
console.log('\nPar thème (facile / moyen / difficile / total) :');
for (const [k, v] of Object.entries(r.parTheme)) console.log(`  ${B.THEMES[k].padEnd(20)} ${String(v[1]).padStart(4)} ${String(v[2]).padStart(4)} ${String(v[3]).padStart(4)} ${String(v.total).padStart(5)}`);
if (r.listeRejetees.length) { console.log('\nRejets :'); for (const x of r.listeRejetees.slice(0, 50)) console.log(`  [${x.lot}] ${x.id} — ${x.raisons.join(' ; ')}`); }
if (r.avertissements.length) { console.log(`\nAvertissements (${r.avertissements.length}) :`); for (const x of r.avertissements.slice(0, 30)) console.log(`  ${x.id} — ${x.remarques.join(' ; ')}`); }
if (process.argv.includes('--json')) fs.writeFileSync(path.join(DATA, 'rapport-validation.json'), JSON.stringify(r, null, 1));
