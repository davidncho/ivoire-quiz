#!/usr/bin/env node
// Vérifie que chaque lien de source répond (à lancer sur une machine connectée à Internet).
// Écrit data/sources-rapport.json ; les questions dont la source renvoie 404/410 deviennent non jouables.
const path = require('path');
const { verifierSources } = require('../lib/sources');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
verifierSources(DATA, (n, t) => process.stdout.write(`\r${n}/${t} liens vérifiés`)).then((r) => {
  console.log(`\n${r.ok} lien(s) valide(s), ${r.ko} en erreur définitive, ${r.incertains} incertain(s).`);
  for (const x of r.resultats.filter((x) => !x.ok)) console.log(`  ${x.definitif ? '✗' : '?'} ${x.statut} ${x.url}`);
});
