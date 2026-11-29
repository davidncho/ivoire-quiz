// Vérification des liens de sources (HEAD puis GET), avec un peu de parallélisme.
const fs = require('fs'), path = require('path');
const B = require('./banque');
async function tester(url) {
  for (const methode of ['HEAD', 'GET']) {
    try {
      const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch(url, { method: methode, redirect: 'follow', signal: ctrl.signal, headers: { 'user-agent': 'IvoireQuiz-verification/1.0' } });
      clearTimeout(to);
      if (r.ok) return { url, ok: true, statut: r.status };
      if (methode === 'GET') return { url, ok: false, statut: r.status, definitif: r.status === 404 || r.status === 410 };
    } catch (e) { if (methode === 'GET') return { url, ok: false, statut: 'réseau', definitif: false }; }
  }
}
async function verifierSources(DATA, progression) {
  const lots = B.chargerLots(path.join(DATA, 'lots'));
  const urls = [...new Set(lots.flatMap((l) => l.questions.map((q) => q.source)).filter((s) => /^https?:/.test(s || '')))];
  const resultats = []; let i = 0;
  async function travailleur() { while (i < urls.length) { const u = urls[i++]; resultats.push(await tester(u)); progression && progression(resultats.length, urls.length); } }
  await Promise.all(Array.from({ length: 6 }, travailleur));
  const r = { verifie: new Date().toISOString(), total: urls.length, ok: resultats.filter((x) => x.ok).length,
    ko: resultats.filter((x) => !x.ok && x.definitif).length, incertains: resultats.filter((x) => !x.ok && !x.definitif).length, resultats };
  fs.writeFileSync(path.join(DATA, 'sources-rapport.json'), JSON.stringify(r, null, 1));
  return r;
}
module.exports = { verifierSources };
