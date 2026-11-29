// Banque de questions : chargement des lots, validation, détection des doublons, tirage.
'use strict';
const fs = require('fs');
const path = require('path');

const THEMES = {
  histoire: 'Histoire', geographie: 'Géographie', villes: 'Villes et villages', langues: 'Langues et nouchi',
  traditions: 'Traditions', cuisine: 'Cuisine', musique: 'Musique', cinema: 'Cinéma', litterature: 'Littérature',
  sport: 'Sport', economie: 'Économie', nature: 'Nature', quotidien: 'Vie quotidienne',
};
const DIFFICULTES = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };
const OBJECTIF = 10000;
const LIMITES = { question: 140, choix: 48, explication: 240 };

// ---------- normalisation ----------
const VIDES = new Set('le la les l un une des de du d à a au aux en et est sont quel quelle quels quelles qui que quoi dans sur pour par avec ce cette ces se sa son ses leur leurs il elle on ou où y ne pas plus souvent comment combien'.split(' '));
function normaliser(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ').replace(/[^a-z0-9+ ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function motsCles(t) { return new Set(normaliser(t).split(' ').filter((m) => m && !VIDES.has(m))); }
function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const uni = a.size + b.size - inter;
  return uni ? inter / uni : 0;
}

// ---------- lecture des formats ----------
function lireCSV(texte) {
  // CSV séparé par ';' ou ',' avec guillemets doubles ; première ligne = en-têtes.
  const lignes = [];
  let champ = '', ligne = [], guill = false;
  const sep = (texte.split('\n')[0].match(/;/g) || []).length >= (texte.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guill) {
      if (c === '"' && texte[i + 1] === '"') { champ += '"'; i++; }
      else if (c === '"') guill = false;
      else champ += c;
    } else if (c === '"') guill = true;
    else if (c === sep) { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texte[i + 1] === '\n') i++;
      ligne.push(champ); champ = '';
      if (ligne.some((x) => x.trim() !== '')) lignes.push(ligne);
      ligne = [];
    } else champ += c;
  }
  ligne.push(champ);
  if (ligne.some((x) => x.trim() !== '')) lignes.push(ligne);
  const tetes = lignes.shift().map((h) => normaliser(h).replace(/ /g, '_'));
  return lignes.map((l) => {
    const o = {}; tetes.forEach((h, i) => (o[h] = (l[i] || '').trim()));
    const choix = [o.choix_a, o.choix_b, o.choix_c, o.choix_d];
    let bonne = o.bonne || o.bonne_reponse || '';
    if (/^[abcd]$/i.test(bonne)) bonne = choix['abcd'.indexOf(bonne.toLowerCase())];
    const q = { id: o.id, theme: o.theme, difficulte: Number(o.difficulte), question: o.question, choix, bonne, explication: o.explication, source: o.source };
    if (o.annee) q.annee = o.annee;
    if (o.contexte) q.contexte = o.contexte;
    return q;
  });
}

function lireLot(texte, nomFichier) {
  if (/\.csv$/i.test(nomFichier || '') || !/^\s*[[{]/.test(texte)) return { questions: lireCSV(texte) };
  const j = JSON.parse(texte);
  return Array.isArray(j) ? { questions: j } : j;
}

// ---------- validation d'une question isolée ----------
function verifierQuestion(q) {
  const erreurs = [], avert = [];
  const req = ['id', 'theme', 'difficulte', 'question', 'choix', 'bonne', 'explication', 'source'];
  for (const k of req) if (q[k] === undefined || q[k] === null || q[k] === '') erreurs.push(`Champ manquant : ${k}`);
  if (q.theme && !THEMES[q.theme]) erreurs.push(`Thème inconnu : ${q.theme}`);
  if (q.difficulte !== undefined && ![1, 2, 3].includes(Number(q.difficulte))) erreurs.push('Difficulté invalide (1, 2 ou 3)');
  if (!Array.isArray(q.choix) || q.choix.length !== 4) erreurs.push('Il faut exactement quatre propositions');
  else {
    if (q.choix.some((c) => !String(c || '').trim())) erreurs.push('Proposition vide');
    const n = q.choix.map(normaliser);
    if (new Set(n).size !== 4) erreurs.push('Propositions identiques');
    const nb = q.bonne ? n.filter((c) => c === normaliser(q.bonne)).length : 0;
    if (q.bonne && nb !== 1) erreurs.push('La bonne réponse doit figurer exactement une fois parmi les propositions');
    if (q.choix.some((c) => String(c).length > LIMITES.choix)) erreurs.push(`Proposition trop longue (> ${LIMITES.choix} caractères)`);
    if (n.some((c) => /^(toutes? (les|ces) reponses?|aucune (des|de ces) reponses?|[abcd] et [abcd])$/.test(c))) erreurs.push('Proposition de type « toutes / aucune » : réponse ambiguë');
    if (q.bonne && normaliser(q.bonne).length >= 5 && normaliser(q.question).includes(normaliser(q.bonne))) avert.push('La bonne réponse apparaît dans la question');
  }
  if (q.question && String(q.question).length > LIMITES.question) erreurs.push(`Question trop longue pour 10 secondes (> ${LIMITES.question} caractères)`);
  if (q.explication && String(q.explication).length > LIMITES.explication) avert.push('Explication longue');
  if (q.source && !/^https?:\/\/\S+\.\S+/.test(q.source) && String(q.source).trim().length < 12) erreurs.push('Référence de source insuffisante');
  if (q.question && /\b(CAN|coupe du monde|jeux olympiques|championnat|ballon d'or|élection|président actuel|actuellement|aujourd'hui)\b/i.test(q.question)
      && !/\b(1[89]\d\d|20\d\d)\b/.test(q.question + ' ' + (q.annee || '')) && !/histoire|depuis|premier|première/i.test(q.question))
    avert.push("Question liée à une édition ou une période : préciser l'année");
  return { erreurs, avert };
}

// ---------- validation d'un ensemble ----------
// lots : [{ nom, questions }]. Renvoie la banque jouable et un rapport complet.
function valider(lots, sourcesKO) {
  const jouables = [], rejetees = [], avertissements = [];
  const ids = new Map(), textes = new Map(), parReponse = new Map();
  const parLot = {};
  for (const lot of lots) {
    parLot[lot.nom] = { total: lot.questions.length, jouables: 0, rejetees: 0 };
    for (const brute of lot.questions) {
      const q = { ...brute, difficulte: Number(brute.difficulte), lot: lot.nom };
      const { erreurs, avert } = verifierQuestion(q);
      if (q.id && ids.has(q.id)) erreurs.push(`Identifiant déjà utilisé (lot ${ids.get(q.id)})`);
      if (sourcesKO && q.source && sourcesKO.has(q.source)) erreurs.push('Source introuvable (lien en erreur)');
      if (!erreurs.length) {
        const nt = normaliser(q.question) + ' | ' + normaliser(q.bonne);
        if (textes.has(nt)) erreurs.push(`Doublon de ${textes.get(nt)}`);
        else {
          const kw = motsCles(q.question);
          const cle = normaliser(q.bonne);
          for (const autre of parReponse.get(cle) || []) {
            const s = jaccard(kw, autre.kw);
            if (s >= 0.6) { erreurs.push(`Reformulation probable de ${autre.id} (similarité ${Math.round(s * 100)} %)`); break; }
          }
          if (!erreurs.length) {
            textes.set(nt, q.id);
            if (!parReponse.has(cle)) parReponse.set(cle, []);
            parReponse.get(cle).push({ id: q.id, kw });
          }
        }
      }
      if (q.id && !ids.has(q.id)) ids.set(q.id, lot.nom);
      if (erreurs.length) { rejetees.push({ id: q.id || '(sans id)', lot: lot.nom, question: q.question, raisons: erreurs }); parLot[lot.nom].rejetees++; }
      else {
        jouables.push(q); parLot[lot.nom].jouables++;
        if (avert.length) avertissements.push({ id: q.id, lot: lot.nom, question: q.question, remarques: avert });
      }
    }
  }
  const parTheme = {}, parDifficulte = { 1: 0, 2: 0, 3: 0 };
  for (const k of Object.keys(THEMES)) parTheme[k] = { 1: 0, 2: 0, 3: 0, total: 0 };
  for (const q of jouables) { parTheme[q.theme][q.difficulte]++; parTheme[q.theme].total++; parDifficulte[q.difficulte]++; }
  const total = lots.reduce((s, l) => s + l.questions.length, 0);
  return {
    jouables,
    rapport: {
      genere: new Date().toISOString(), objectif: OBJECTIF, importees: total, jouables: jouables.length,
      rejetees: rejetees.length, restant: Math.max(0, OBJECTIF - jouables.length),
      parTheme, parDifficulte, parLot, listeRejetees: rejetees, avertissements,
    },
  };
}

function chargerLots(dossier) {
  if (!fs.existsSync(dossier)) return [];
  return fs.readdirSync(dossier).filter((f) => /\.(json|csv)$/i.test(f)).sort().map((f) => {
    const contenu = lireLot(fs.readFileSync(path.join(dossier, f), 'utf8'), f);
    return { nom: f.replace(/\.(json|csv)$/i, ''), questions: contenu.questions || [] };
  });
}

function chargerSourcesKO(fichier) {
  try {
    const r = JSON.parse(fs.readFileSync(fichier, 'utf8'));
    return new Set(r.resultats.filter((x) => !x.ok && x.definitif).map((x) => x.url));
  } catch (e) { return null; }
}

// ---------- tirage d'une partie ----------
function melanger(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function tirer(banque, n, theme, dejaVues) {
  let pool = banque.filter((q) => theme === 'melange' || q.theme === theme);
  const neuves = pool.filter((q) => !dejaVues.has(q.id));
  if (neuves.length >= n) pool = neuves; // évite de revoir les questions des parties précédentes du salon
  if (pool.length < n) return null;
  // regroupe par thème et alterne les thèmes ; mélange les difficultés
  const groupes = new Map();
  for (const q of melanger(pool.slice())) { if (!groupes.has(q.theme)) groupes.set(q.theme, []); groupes.get(q.theme).push(q); }
  const choisies = [];
  let dernier = null;
  while (choisies.length < n) {
    const themes = melanger([...groupes.keys()].filter((t) => groupes.get(t).length));
    if (!themes.length) break;
    for (const t of themes) {
      if (choisies.length >= n) break;
      if (t === dernier && themes.length > 1) continue;
      choisies.push(groupes.get(t).pop()); dernier = t;
    }
  }
  // positions de la bonne réponse équilibrées (blocs mélangés de A, B, C, D), jamais trois fois de suite
  const positions = [];
  while (positions.length < n) {
    const bloc = melanger([0, 1, 2, 3]);
    if (positions.length >= 2 && positions[positions.length - 1] === bloc[0] && positions[positions.length - 2] === bloc[0]) bloc.push(bloc.shift());
    positions.push(...bloc);
  }
  return choisies.map((q, i) => {
    const fausses = melanger(q.choix.filter((c) => normaliser(c) !== normaliser(q.bonne)));
    const choix = fausses.slice();
    choix.splice(positions[i], 0, q.bonne);
    return { id: q.id, theme: q.theme, difficulte: q.difficulte, question: q.question, choix, bonne: positions[i], explication: q.explication, source: q.source, contexte: q.contexte, annee: q.annee };
  });
}

module.exports = { THEMES, DIFFICULTES, OBJECTIF, valider, verifierQuestion, chargerLots, chargerSourcesKO, lireLot, tirer, normaliser };
