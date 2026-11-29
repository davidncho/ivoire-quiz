// Ivoire Quiz — serveur de jeu en temps réel (HTTP + WebSocket) et administration.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const B = require('./lib/banque');
const { verifierSources } = require('./lib/sources');

const PORT = process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const ADMIN_MDP = process.env.ADMIN_MOT_DE_PASSE || '';
const TEST = process.env.IVOIRE_TEST === '1';

const REGLES = {
  DUREE_QUESTION: 10000, DECOMPTE: 3000, DUREE_RESULTAT: Number(process.env.DUREE_RESULTAT || 8000),
  MIN_JOUEURS: 2, MAX_JOUEURS: 8, NB_QUESTIONS: [10, 20, 30], GRACE_HOTE: 10000,
};
const points = (restantMs) => 500 + Math.round((500 * restantMs) / REGLES.DUREE_QUESTION);

// ---------- banque ----------
let BANQUE = [], RAPPORT = null;
function rechargerBanque() {
  const lots = B.chargerLots(path.join(DATA, 'lots'));
  const r = B.valider(lots, B.chargerSourcesKO(path.join(DATA, 'sources-rapport.json')));
  BANQUE = r.jouables; RAPPORT = r.rapport;
  console.log(`Banque : ${RAPPORT.jouables} questions jouables (${RAPPORT.rejetees} rejetées) sur ${RAPPORT.importees} importées.`);
}
rechargerBanque();
function disponibilites() {
  const d = { melange: BANQUE.length };
  for (const k of Object.keys(B.THEMES)) d[k] = BANQUE.filter((q) => q.theme === k).length;
  return d;
}

// ---------- salons ----------
const salons = new Map();
const LETTRES = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function nouveauCode() { let c; do c = Array.from({ length: 5 }, () => LETTRES[crypto.randomInt(LETTRES.length)]).join(''); while (salons.has(c)); return c; }
const maintenant = () => Date.now();

function envoyer(ws, m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function diffuser(s, m) { for (const j of s.joueurs.values()) envoyer(j.ws, m); }

function joueursConnectes(s) { return [...s.joueurs.values()].filter((j) => j.connecte); }
function participants(s) { return joueursConnectes(s).filter((j) => j.participe); }

function classement(s) {
  const l = [...s.joueurs.values()].map((j) => ({ id: j.id, pseudo: j.pseudo, score: j.score, bonnes: j.bonnes, connecte: j.connecte }));
  l.sort((a, b) => b.score - a.score || b.bonnes - a.bonnes || a.pseudo.localeCompare(b.pseudo));
  let rang = 0, prec = null;
  l.forEach((x, i) => { if (!prec || x.score !== prec.score || x.bonnes !== prec.bonnes) rang = i + 1; x.rang = rang; prec = x; });
  return l;
}

function etatSalon(s, pourId) {
  return {
    t: 'salon', code: s.code, vous: pourId, hote: s.hote, etat: s.etat, reglages: s.reglages,
    joueurs: [...s.joueurs.values()].map((j) => ({ id: j.id, pseudo: j.pseudo, connecte: j.connecte, score: j.score, bonnes: j.bonnes })),
    dispo: disponibilites(), themes: B.THEMES, partie: s.partie ? { index: s.partie.index, total: s.partie.questions.length } : null,
  };
}
function publierSalon(s) { for (const j of s.joueurs.values()) envoyer(j.ws, etatSalon(s, j.id)); }

// Ce qu'un joueur qui (re)arrive doit voir pour reprendre la partie là où elle en est.
function etatPartie(s, j) {
  const p = s.partie; if (!p) return null;
  if (s.etat === 'decompte') return { t: 'decompte', restant: Math.max(0, p.debutDecompte + REGLES.DECOMPTE - maintenant()), total: p.questions.length };
  if (s.etat === 'question') {
    const q = p.questions[p.index];
    const r = p.reponses.get(j.id);
    return { t: 'question', index: p.index, total: p.questions.length, theme: B.THEMES[q.theme], difficulte: q.difficulte, question: q.question, choix: q.choix,
      contexte: q.contexte || null, restant: Math.max(0, p.fin - maintenant()), duree: REGLES.DUREE_QUESTION,
      dejaRepondu: r ? r.choix : null, repondu: p.reponses.size, attendus: participants(s).length };
  }
  if (s.etat === 'resultat') return p.dernierResultat;
  if (s.etat === 'fin') return p.final;
  return null;
}

function creerSalon() {
  const s = { code: nouveauCode(), joueurs: new Map(), hote: null, etat: 'attente', reglages: { nombre: 10, theme: 'melange' },
    dejaVues: new Set(), partie: null, minuteur: null, videDepuis: 0, hotePartiA: 0 };
  salons.set(s.code, s);
  return s;
}

function nouveauJoueur(s, pseudo) {
  const j = { id: crypto.randomBytes(6).toString('hex'), jeton: crypto.randomBytes(16).toString('hex'), pseudo,
    ws: null, connecte: false, score: 0, bonnes: 0, participe: s.etat === 'attente', partiA: 0, arrivee: maintenant() };
  s.joueurs.set(j.id, j);
  if (!s.hote) s.hote = j.id;
  return j;
}

function validerPseudo(s, pseudo, sauf) {
  const p = String(pseudo || '').replace(/\s+/g, ' ').trim();
  if (p.length < 2 || p.length > 16) return { erreur: 'Choisis un pseudo de 2 à 16 caractères.' };
  for (const j of s.joueurs.values()) if (j.id !== sauf && j.pseudo.toLowerCase() === p.toLowerCase()) return { erreur: 'Ce pseudo est déjà pris dans ce salon. Choisis-en un autre.' };
  return { pseudo: p };
}

function rattacher(s, j, ws) {
  if (j.ws && j.ws !== ws) { try { j.ws.close(4001, 'remplace'); } catch (e) {} }
  j.ws = ws; j.connecte = true; j.partiA = 0;
  ws.salon = s; ws.joueur = j;
  if (s.hote === j.id) s.hotePartiA = 0;
  envoyer(ws, { t: 'bienvenue', code: s.code, id: j.id, jeton: j.jeton, pseudo: j.pseudo, regles: { duree: REGLES.DUREE_QUESTION } });
  publierSalon(s);
  const ep = etatPartie(s, j);
  if (ep) envoyer(ws, ep);
}

// ---------- déroulement d'une partie ----------
function lancer(s) {
  const qs = B.tirer(BANQUE, s.reglages.nombre, s.reglages.theme, s.dejaVues);
  if (!qs) return 'Pas assez de questions disponibles pour ce thème.';
  for (const j of s.joueurs.values()) { j.score = 0; j.bonnes = 0; j.participe = true; }
  s.partie = { questions: qs, index: -1, reponses: new Map(), debutDecompte: maintenant(), historique: [] };
  s.etat = 'decompte';
  publierSalon(s);
  diffuser(s, { t: 'decompte', restant: REGLES.DECOMPTE, total: qs.length });
  planifier(s, REGLES.DECOMPTE, () => questionSuivante(s));
  return null;
}

function planifier(s, ms, fn) { clearTimeout(s.minuteur); s.minuteur = setTimeout(fn, ms); }

function questionSuivante(s) {
  const p = s.partie;
  p.index++;
  if (p.index >= p.questions.length) return terminer(s);
  const q = p.questions[p.index];
  s.dejaVues.add(q.id);
  p.reponses = new Map();
  p.debut = maintenant();
  p.fin = p.debut + REGLES.DUREE_QUESTION;
  s.etat = 'question';
  for (const j of joueursConnectes(s)) j.participe = true; // un joueur arrivé en cours de route joue dès la question suivante
  for (const j of s.joueurs.values()) envoyer(j.ws, etatPartie(s, j));
  planifier(s, REGLES.DUREE_QUESTION + 30, () => cloreQuestion(s));
}

function repondre(s, j, m) {
  const p = s.partie;
  const recu = maintenant();
  if (!p || typeof m.index !== 'number' || m.index !== p.index) {
    // réponse à une question déjà close (ou d'une autre manche)
    return envoyer(j.ws, { t: 'reponse', statut: 'tardive', index: m.index, message: 'Réponse reçue après la clôture : 0 point.' });
  }
  if (p.reponses.has(j.id)) return envoyer(j.ws, { t: 'reponse', statut: 'deja', index: p.index, choix: p.reponses.get(j.id).choix, message: 'Réponse déjà enregistrée.' });
  const c = Number(m.choix);
  if (!(c >= 0 && c <= 3)) return;
  const restant = p.fin - recu;
  if (s.etat !== 'question' || restant <= 0) {
    p.reponses.set(j.id, { choix: c, tempsMs: recu - p.debut, tardive: true, juste: false, points: 0 });
    return envoyer(j.ws, { t: 'reponse', statut: 'tardive', index: p.index, choix: c, message: 'Temps écoulé : réponse non comptée, 0 point.' });
  }
  const q = p.questions[p.index];
  const juste = c === q.bonne;
  p.reponses.set(j.id, { choix: c, tempsMs: recu - p.debut, restantMs: restant, tardive: false, juste, points: juste ? points(restant) : 0 });
  envoyer(j.ws, { t: 'reponse', statut: 'enregistree', index: p.index, choix: c, message: 'Réponse enregistrée' });
  const attendus = participants(s);
  const repondu = attendus.filter((x) => p.reponses.has(x.id)).length;
  diffuser(s, { t: 'progression', index: p.index, repondu, attendus: attendus.length });
  if (repondu >= attendus.length) planifier(s, 250, () => cloreQuestion(s));
}

function cloreQuestion(s) {
  if (s.etat !== 'question') return;
  const p = s.partie, q = p.questions[p.index];
  const details = [];
  for (const j of s.joueurs.values()) {
    if (!j.participe) continue;
    const r = p.reponses.get(j.id);
    const gain = r && r.juste && !r.tardive ? r.points : 0;
    j.score += gain; if (gain) j.bonnes++;
    details.push({ id: j.id, pseudo: j.pseudo, choix: r ? r.choix : null, juste: !!(r && r.juste && !r.tardive), points: gain,
      tempsMs: r ? r.tempsMs : null, statut: !r ? 'absente' : r.tardive ? 'tardive' : r.juste ? 'juste' : 'fausse' });
  }
  p.historique.push({ id: q.id, details });
  s.etat = 'resultat';
  const derniere = p.index === p.questions.length - 1;
  p.dernierResultat = { t: 'resultat', index: p.index, total: p.questions.length, bonne: q.bonne, choix: q.choix, question: q.question,
    explication: q.explication, source: q.source, details, classement: classement(s), suivant: REGLES.DUREE_RESULTAT, derniere };
  diffuser(s, p.dernierResultat);
  planifier(s, REGLES.DUREE_RESULTAT, () => questionSuivante(s));
}

function terminer(s) {
  s.etat = 'fin';
  const c = classement(s);
  s.partie.final = { t: 'fin', classement: c, total: s.partie.questions.length };
  diffuser(s, s.partie.final);
  publierSalon(s);
}

// ---------- entretien : hôte absent, joueurs partis, salons vides ----------
setInterval(() => {
  const t = maintenant();
  for (const s of salons.values()) {
    const co = joueursConnectes(s);
    if (!co.length) { if (!s.videDepuis) s.videDepuis = t; if (t - s.videDepuis > 15 * 60000) { clearTimeout(s.minuteur); salons.delete(s.code); } continue; }
    s.videDepuis = 0;
    const hote = s.joueurs.get(s.hote);
    if ((!hote || !hote.connecte) && s.hotePartiA && t - s.hotePartiA > REGLES.GRACE_HOTE) {
      s.hote = co.sort((a, b) => a.arrivee - b.arrivee)[0].id; s.hotePartiA = 0;
      diffuser(s, { t: 'info', message: `${s.joueurs.get(s.hote).pseudo} devient l'organisateur du salon.` });
      publierSalon(s);
    }
    if (s.etat === 'attente') {
      for (const j of s.joueurs.values()) if (!j.connecte && j.partiA && t - j.partiA > 60000) { s.joueurs.delete(j.id); publierSalon(s); }
    }
  }
}, 1000);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.webmanifest': 'application/manifest+json' };
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); }
function adminOK(req) {
  if (!ADMIN_MDP) return 'lecture';
  const fourni = req.headers['x-admin'] || '';
  const a = Buffer.from(String(fourni)), b = Buffer.from(ADMIN_MDP);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? 'complet' : null;
}
function lireCorps(req, max) {
  return new Promise((ok, ko) => { let n = 0; const morceaux = [];
    req.on('data', (c) => { n += c.length; if (n > max) { ko(new Error('trop gros')); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => ok(Buffer.concat(morceaux).toString('utf8'))); req.on('error', ko); });
}
let verifEnCours = null;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (p === '/sante') return json(res, 200, { ok: true, questions: BANQUE.length });
  if (p === '/api/banque') return json(res, 200, { jouables: RAPPORT.jouables, objectif: RAPPORT.objectif });

  if (p.startsWith('/api/admin/')) {
    const droit = adminOK(req);
    if (!droit) return json(res, 401, { erreur: 'Mot de passe administrateur incorrect.' });
    if (p === '/api/admin/rapport') return json(res, 200, { droit, motDePasseConfigure: !!ADMIN_MDP, themes: B.THEMES, rapport: RAPPORT, verification: verifEnCours ? verifEnCours.etat : null,
      sources: (() => { try { const r = JSON.parse(fs.readFileSync(path.join(DATA, 'sources-rapport.json'), 'utf8')); return { verifie: r.verifie, total: r.total, ok: r.ok, ko: r.ko, incertains: r.incertains }; } catch (e) { return null; } })() });
    if (droit !== 'complet') return json(res, 403, { erreur: "Définissez la variable ADMIN_MOT_DE_PASSE sur le serveur pour activer l'import." });
    if (p === '/api/admin/importer' && req.method === 'POST') {
      try {
        const corps = JSON.parse(await lireCorps(req, 40e6));
        const nomFichier = String(corps.nomFichier || 'lot.json');
        const candidat = B.lireLot(String(corps.contenu || ''), nomFichier).questions || [];
        if (!candidat.length) return json(res, 400, { erreur: 'Aucune question trouvée dans ce fichier.' });
        const lots = B.chargerLots(path.join(DATA, 'lots'));
        let nom = String(corps.nom || '').replace(/[^a-z0-9-]/gi, '') || 'lot-' + String(lots.length + 1).padStart(3, '0');
        while (lots.some((l) => l.nom === nom)) nom += '-b';
        const { rapport } = B.valider([...lots, { nom, questions: candidat }], B.chargerSourcesKO(path.join(DATA, 'sources-rapport.json')));
        const rejets = rapport.listeRejetees.filter((x) => x.lot === nom);
        const ids = new Set(rejets.map((x) => x.id));
        const gardees = candidat.filter((q) => !ids.has(q.id));
        if (gardees.length && !corps.simulation) {
          fs.mkdirSync(path.join(DATA, 'lots'), { recursive: true });
          fs.writeFileSync(path.join(DATA, 'lots', nom + '.json'), JSON.stringify({ lot: nom, importe: new Date().toISOString(), questions: gardees }, null, 1));
          rechargerBanque();
        }
        return json(res, 200, { nom, simulation: !!corps.simulation, acceptees: gardees.length, rejetees: rejets, jouables: corps.simulation ? rapport.jouables : RAPPORT.jouables });
      } catch (e) { return json(res, 400, { erreur: 'Fichier illisible : ' + e.message }); }
    }
    if (p === '/api/admin/verifier-sources' && req.method === 'POST') {
      if (!verifEnCours || verifEnCours.etat.fini) {
        verifEnCours = { etat: { fini: false, fait: 0, total: 0 } };
        verifierSources(DATA, (n, t) => { verifEnCours.etat.fait = n; verifEnCours.etat.total = t; })
          .then(() => { verifEnCours.etat.fini = true; rechargerBanque(); })
          .catch((e) => { verifEnCours.etat = { fini: true, erreur: e.message }; });
      }
      return json(res, 200, verifEnCours.etat);
    }
    if (p === '/api/admin/recharger' && req.method === 'POST') { rechargerBanque(); return json(res, 200, { jouables: RAPPORT.jouables }); }
    return json(res, 404, { erreur: 'Inconnu' });
  }

  if (TEST && p.startsWith('/api/test/')) { // uniquement avec IVOIRE_TEST=1 : permet aux tests de connaître la bonne réponse
    const s = salons.get(url.searchParams.get('code'));
    if (!s || !s.partie) return json(res, 404, {});
    const q = s.partie.questions[s.partie.index];
    return json(res, 200, { etat: s.etat, index: s.partie.index, id: q && q.id, bonne: q && q.bonne, debut: s.partie.debut, fin: s.partie.fin, maintenant: maintenant(),
      reponses: [...s.partie.reponses.entries()].map(([id, r]) => ({ id, ...r })), historique: s.partie.historique });
  }

  const f = p === '/' ? '/index.html' : p === '/admin' ? '/admin.html' : p;
  let fichier;
  try { fichier = p === '/modele-lot.csv' ? path.join(__dirname, 'outils', 'modele-lot.csv') : path.normalize(path.join(PUBLIC, decodeURIComponent(f))); }
  catch (e) { res.writeHead(400); return res.end(); }
  if (p !== '/modele-lot.csv' && !fichier.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(fichier, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Page introuvable'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(fichier)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });
wss.on('connection', (ws) => {
  ws.vivant = true;
  ws.on('pong', () => (ws.vivant = true));
  ws.on('message', (brut) => {
    let m; try { m = JSON.parse(brut); } catch (e) { return; }
    if (m.t === 'ping') return envoyer(ws, { t: 'pong', c: m.c });
    const s = ws.salon, j = ws.joueur;
    if (m.t === 'creer') {
      if (s) return;
      const nouveau = creerSalon();
      const v = validerPseudo(nouveau, m.pseudo);
      if (v.erreur) { salons.delete(nouveau.code); return envoyer(ws, { t: 'erreur', code: 'pseudo', message: v.erreur }); }
      return rattacher(nouveau, nouveauJoueur(nouveau, v.pseudo), ws);
    }
    if (m.t === 'rejoindre') {
      if (s) return;
      const cible = salons.get(String(m.code || '').toUpperCase().trim());
      if (!cible) return envoyer(ws, { t: 'erreur', code: 'introuvable', message: "Ce salon n'existe pas ou a expiré. Demande un nouveau lien à l'organisateur." });
      if (m.jeton) {
        const connu = [...cible.joueurs.values()].find((x) => x.jeton === m.jeton);
        if (connu && !connu.connecte) return rattacher(cible, connu, ws);
        if (connu && connu.connecte && m.forcer) return rattacher(cible, connu, ws);
        if (connu && connu.connecte) return envoyer(ws, { t: 'erreur', code: 'deja-ouvert', message: 'Tu es déjà connecté à ce salon dans un autre onglet.', pseudo: connu.pseudo });
      }
      if (!m.pseudo) return envoyer(ws, { t: 'pseudo-requis', code: cible.code, nb: cible.joueurs.size });
      if (cible.joueurs.size >= REGLES.MAX_JOUEURS) return envoyer(ws, { t: 'erreur', code: 'complet', message: 'Ce salon est complet (8 joueurs au maximum).' });
      const v = validerPseudo(cible, m.pseudo);
      if (v.erreur) return envoyer(ws, { t: 'erreur', code: 'pseudo', message: v.erreur });
      const nj = nouveauJoueur(cible, v.pseudo);
      rattacher(cible, nj, ws);
      return diffuser(cible, { t: 'info', message: `${nj.pseudo} a rejoint le salon.` });
    }
    if (!s || !j) return;
    switch (m.t) {
      case 'reglages':
        if (s.hote !== j.id || s.etat === 'question' || s.etat === 'resultat' || s.etat === 'decompte') return;
        if (REGLES.NB_QUESTIONS.includes(Number(m.nombre))) s.reglages.nombre = Number(m.nombre);
        if (m.theme === 'melange' || B.THEMES[m.theme]) s.reglages.theme = m.theme;
        return publierSalon(s);
      case 'lancer': {
        if (s.hote !== j.id || (s.etat !== 'attente' && s.etat !== 'fin')) return;
        if (joueursConnectes(s).length < REGLES.MIN_JOUEURS) return envoyer(ws, { t: 'erreur', code: 'joueurs', message: 'Il faut au moins 2 joueurs connectés pour lancer la partie.' });
        const err = lancer(s);
        if (err) envoyer(ws, { t: 'erreur', code: 'banque', message: err });
        return;
      }
      case 'repondre': return repondre(s, j, m);
      case 'rejouer':
        if (s.hote !== j.id || s.etat !== 'fin') return;
        s.etat = 'attente'; s.partie = null;
        for (const x of s.joueurs.values()) { x.score = 0; x.bonnes = 0; x.participe = true; }
        diffuser(s, { t: 'info', message: "Nouvelle partie : l'organisateur choisit les réglages." });
        return publierSalon(s);
      case 'quitter':
        s.joueurs.delete(j.id);
        if (s.hote === j.id) { const co = joueursConnectes(s); s.hote = co.length ? co[0].id : null; }
        ws.salon = null; ws.joueur = null;
        return publierSalon(s);
    }
  });
  ws.on('close', () => {
    const s = ws.salon, j = ws.joueur;
    if (!s || !j || j.ws !== ws) return;
    j.connecte = false; j.ws = null; j.partiA = maintenant();
    if (s.hote === j.id) s.hotePartiA = maintenant();
    publierSalon(s);
    if (s.etat === 'question') { // un joueur parti ne bloque pas la fin anticipée de la manche
      const att = participants(s), p = s.partie;
      const rep = att.filter((x) => p.reponses.has(x.id)).length;
      diffuser(s, { t: 'progression', index: p.index, repondu: rep, attendus: att.length });
      if (att.length && rep >= att.length) planifier(s, 250, () => cloreQuestion(s));
    }
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.vivant) { ws.terminate(); continue; } ws.vivant = false; ws.ping(); } }, 10000);

server.listen(PORT, () => console.log(`Ivoire Quiz sur http://localhost:${PORT}`));
module.exports = { points };
