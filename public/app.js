// Ivoire Quiz — client navigateur.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const ECRANS = ['accueil', 'rejoindre', 'salon', 'decompte', 'question', 'resultat', 'fin'];
  const LETTRES = ['A', 'B', 'C', 'D'];
  const COULEURS = ['#0E4D3A', '#F57C00', '#8B4A1F', '#1F6B52', '#C2456A', '#3B2A5A', '#B8860B', '#2A6F97'];

  const E = (window.__iq = {
    ws: null, code: null, id: null, jeton: null, salon: null, ecran: 'accueil',
    q: null, fin: 0, maReponse: null, rtt: 120, essais: 0, rangsPrec: {}, journal: [],
  });

  // ---------- utilitaires ----------
  const echapper = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
  const nombre = (n) => n.toLocaleString('fr-FR');
  function afficher(nom) {
    if (E.ecran !== nom) {
      const t = $('tissage');
      if (['question', 'resultat', 'fin', 'salon'].includes(nom)) { t.classList.remove('passe'); void t.offsetWidth; t.classList.add('passe'); }
    }
    E.ecran = nom;
    for (const e of ECRANS) $(e).classList.toggle('cache', e !== nom);
    document.body.classList.remove('urgence');
    document.body.classList.toggle('en-jeu', nom === 'question' || nom === 'resultat');
    window.scrollTo(0, 0);
  }
  let toastMinuteur = 0;
  function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.remove('cache'); clearTimeout(toastMinuteur); toastMinuteur = setTimeout(() => t.classList.add('cache'), ms); }
  function bandeau(msg) { const b = $('bandeau'); if (msg) { b.textContent = msg; b.classList.remove('cache'); } else b.classList.add('cache'); }
  const memoriser = (code, jeton) => { try { sessionStorage.setItem('iq_jeton_' + code, jeton); localStorage.setItem('iq_jeton_' + code, jeton); } catch (e) {} };
  const jetonSession = (code) => { try { return sessionStorage.getItem('iq_jeton_' + code); } catch (e) { return null; } };
  const jetonLocal = (code) => { try { return localStorage.getItem('iq_jeton_' + code); } catch (e) { return null; } };
  const oublier = (code) => { try { sessionStorage.removeItem('iq_jeton_' + code); localStorage.removeItem('iq_jeton_' + code); } catch (e) {} };
  const pseudoMemo = () => { try { return localStorage.getItem('iq_pseudo') || ''; } catch (e) { return ''; } };
  const memoPseudo = (p) => { try { localStorage.setItem('iq_pseudo', p); } catch (e) {} };

  // ---------- connexion ----------
  function urlWs() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }
  function envoyer(m) { if (E.ws && E.ws.readyState === 1) { E.ws.send(JSON.stringify(m)); return true; } return false; }

  function connecter(auDemarrage) {
    const ws = new WebSocket(urlWs());
    E.ws = ws;
    ws.onopen = () => {
      E.essais = 0;
      if (E.perdu) { E.perdu = false; bandeau(null); toast('Reconnecté !'); }
      if (auDemarrage) auDemarrage();
      else if (E.code) {
        const js = jetonSession(E.code);
        envoyer({ t: 'rejoindre', code: E.code, jeton: js || jetonLocal(E.code), forcer: !!js });
      }
    };
    ws.onmessage = (ev) => recevoir(JSON.parse(ev.data));
    ws.onclose = (ev) => {
      if (E.ws !== ws) return;
      if (ev.code === 4001) { bandeau('Ce salon est maintenant ouvert dans un autre onglet.'); return; }
      if (!E.code || !E.id) return;
      E.perdu = true;
      bandeau('Connexion perdue — reconnexion en cours…');
      setTimeout(() => connecter(), Math.min(5000, 500 * 2 ** E.essais++));
    };
  }
  setInterval(() => envoyer({ t: 'ping', c: performance.now() }), 4000);

  // ---------- messages du serveur ----------
  function recevoir(m) {
    switch (m.t) {
      case 'pong': { const r = performance.now() - m.c; E.rtt = E.rtt * 0.7 + r * 0.3; break; }
      case 'bienvenue':
        E.code = m.code; E.id = m.id; E.jeton = m.jeton;
        memoriser(m.code, m.jeton);
        if (new URLSearchParams(location.search).get('salon') !== m.code) history.replaceState(null, '', location.pathname + '?salon=' + m.code);
        break;
      case 'pseudo-requis':
        afficher('rejoindre'); $('codeRejoindre').textContent = m.code; $('formRejoindre').classList.remove('cache');
        $('nbRejoindre').textContent = m.nb ? pluriel(m.nb, 'joueur') + ' déjà dans le salon' : 'salon vide';
        $('pseudoRejoindre').value = $('pseudoRejoindre').value || pseudoMemo();
        break;
      case 'salon': majSalon(m); break;
      case 'decompte': lancerDecompte(m); break;
      case 'question': afficherQuestion(m); break;
      case 'reponse': confirmation(m); break;
      case 'progression':
        if (E.q && m.index === E.q.index) $('progression').textContent = `${m.repondu} ${m.repondu > 1 ? 'joueurs' : 'joueur'} sur ${m.attendus} ${m.repondu > 1 ? 'ont' : 'a'} répondu`;
        break;
      case 'resultat': afficherResultat(m); break;
      case 'fin': afficherFin(m); break;
      case 'info': toast(m.message); break;
      case 'erreur': gererErreur(m); break;
    }
  }

  function gererErreur(m) {
    if (m.code === 'introuvable') {
      oublier(E.code); E.code = null; E.id = null;
      history.replaceState(null, '', location.pathname);
      afficher('accueil'); $('erreurAccueil').textContent = m.message;
      return;
    }
    if (m.code === 'deja-ouvert') {
      afficher('rejoindre'); $('codeRejoindre').textContent = E.code; $('formRejoindre').classList.remove('cache');
      $('erreurRejoindre').textContent = `${m.message} Pour jouer aussi depuis cet onglet, choisis un autre pseudo.`;
      E.ignorerJetonLocal = true;
      return;
    }
    if (E.ecran === 'rejoindre') $('erreurRejoindre').textContent = m.message;
    else if (E.ecran === 'accueil') $('erreurAccueil').textContent = m.message;
    else toast(m.message, 3500);
  }

  // ---------- salon ----------
  function majSalon(s) {
    E.salon = s;
    const hote = s.hote === E.id;
    $('codeSalon').textContent = s.code;
    $('nbJoueurs').textContent = `${s.joueurs.length}/8 joueurs`;
    const lien = location.origin + location.pathname + '?salon=' + s.code;
    $('lienInvitation').value = lien;
    $('btnWhatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(`Viens jouer à Ivoire Quiz avec moi ! Rejoins mon salon ${s.code} : ${lien}`);
    $('listeJoueurs').innerHTML = s.joueurs.map((j, i) => `<li class="${j.id === E.id ? 'moi' : ''} ${j.connecte ? '' : 'absent'}">
      <span class="avatar" style="background:${COULEURS[i % COULEURS.length]}">${echapper(j.pseudo[0].toUpperCase())}</span>
      <span class="nom">${echapper(j.pseudo)}</span><span class="role">${j.id === s.hote ? '👑 Organisateur' : j.connecte ? (j.id === E.id ? 'Toi' : '') : 'Reconnexion…'}</span></li>`).join('');
    // réglages
    $('reglagesHote').classList.toggle('cache', !hote);
    $('attenteInvite').classList.toggle('cache', hote);
    document.querySelectorAll('.segment button').forEach((b) => b.classList.toggle('sel', Number(b.dataset.n) === s.reglages.nombre));
    const sel = $('choixTheme');
    const options = [['melange', 'Mélange de thèmes']].concat(Object.entries(s.themes));
    sel.innerHTML = options.map(([k, lib]) => {
      const n = s.dispo[k] || 0, trop = n < s.reglages.nombre;
      return `<option value="${k}" ${k === s.reglages.theme ? 'selected' : ''} ${trop ? 'disabled' : ''}>${echapper(lib)} (${nombre(n)} question${n > 1 ? 's' : ''})${trop ? ' — pas assez' : ''}</option>`;
    }).join('');
    const co = s.joueurs.filter((j) => j.connecte).length;
    $('btnLancer').disabled = co < 2;
    $('aideLancer').textContent = co < 2 ? 'Il faut au moins 2 joueurs connectés. Partage le lien !' : `${co} joueurs prêts. La partie démarre après un décompte de 3 secondes.`;
    const lib = s.reglages.theme === 'melange' ? 'mélange de thèmes' : s.themes[s.reglages.theme];
    $('resumeReglages').textContent = `${s.reglages.nombre} questions · ${lib} · 10 secondes par question`;
    if (s.etat === 'attente') { afficher('salon'); E.q = null; }
    if (s.etat === 'fin') { $('btnRejouer').classList.toggle('cache', !hote); $('attenteRejouer').classList.toggle('cache', hote); }
  }

  // ---------- décompte ----------
  let minuteurDecompte = 0;
  function lancerDecompte(m) {
    afficher('decompte');
    E.rangsPrec = {};
    $('infoDecompte').textContent = `${m.total} questions · 10 secondes chacune`;
    const finD = performance.now() + m.restant - E.rtt / 2;
    clearInterval(minuteurDecompte);
    const maj = () => { const r = finD - performance.now(); $('chiffreDecompte').textContent = r > 0 ? Math.ceil(r / 1000) : 'Go !'; if (r <= -400) clearInterval(minuteurDecompte); };
    maj(); minuteurDecompte = setInterval(maj, 100);
  }

  // ---------- question ----------
  const boutons = [...document.querySelectorAll('.rep')];
  function afficherQuestion(m) {
    clearInterval(minuteurDecompte);
    E.q = m; E.maReponse = m.dejaRepondu;
    E.fin = performance.now() + m.restant - E.rtt / 2;
    afficher('question');
    $('numQuestion').textContent = `${m.index + 1}/${m.total}`;
    $('themeQuestion').textContent = m.theme;
    $('texteQuestion').textContent = m.question;
    $('contexteQuestion').textContent = m.contexte || '';
    boutons.forEach((b, i) => { b.querySelector('span').textContent = m.choix[i]; b.classList.remove('choisi'); b.disabled = false; });
    $('reponses').classList.remove('verrouille');
    $('statutReponse').textContent = ''; $('statutReponse').classList.remove('tard');
    $('progression').textContent = `0 joueur sur ${m.attendus} a répondu`;
    if (m.repondu) $('progression').textContent = `${m.repondu} ${m.repondu > 1 ? 'joueurs' : 'joueur'} sur ${m.attendus} ${m.repondu > 1 ? 'ont' : 'a'} répondu`;
    E.vibre = false;
    if (m.dejaRepondu !== null && m.dejaRepondu !== undefined) verrouiller(m.dejaRepondu, 'Réponse enregistrée');
  }
  function verrouiller(i, texte) {
    $('reponses').classList.add('verrouille');
    boutons.forEach((b, k) => { b.disabled = true; b.classList.toggle('choisi', k === i); });
    $('statutReponse').textContent = '✓ ' + texte;
  }
  boutons.forEach((b) => b.addEventListener('click', () => {
    if (!E.q || E.maReponse !== null && E.maReponse !== undefined || E.ecran !== 'question') return; // un seul appui compte
    const i = Number(b.dataset.i);
    E.maReponse = i;
    verrouiller(i, 'Réponse enregistrée');
    E.journal.push({ index: E.q.index, choix: i, t: performance.now() });
    envoyer({ t: 'repondre', index: E.q.index, choix: i });
    try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
  }));
  function confirmation(m) {
    if (!E.q || m.index !== E.q.index) return;
    if (m.statut === 'tardive') { $('statutReponse').textContent = '⏱ ' + m.message; $('statutReponse').classList.add('tard'); }
  }

  function boucle() {
    if (E.ecran === 'question' && E.q) {
      const reste = Math.max(0, E.fin - performance.now());
      const frac = reste / E.q.duree;
      $('secChrono').textContent = Math.ceil(reste / 1000);
      $('arcChrono').style.strokeDashoffset = String(119.4 * (1 - frac));
      $('jauge').style.transform = `scaleX(${frac})`;
      const urgence = reste > 0 && reste <= 3000;
      document.body.classList.toggle('urgence', urgence);
      if (urgence && !E.vibre && (E.maReponse === null || E.maReponse === undefined)) { E.vibre = true; try { navigator.vibrate && navigator.vibrate([40, 60, 40]); } catch (e) {} }
      if (reste <= 0 && (E.maReponse === null || E.maReponse === undefined)) {
        $('reponses').classList.add('verrouille'); boutons.forEach((b) => (b.disabled = true));
        $('statutReponse').textContent = '⏱ Temps écoulé'; $('statutReponse').classList.add('tard');
      }
    }
    if (E.ecran === 'resultat' && E.finResultat) {
      const r = Math.max(0, Math.ceil((E.finResultat - performance.now()) / 1000));
      $('suivant').textContent = E.derniere ? `Podium dans ${r} s` : `Question suivante dans ${r} s`;
    }
    requestAnimationFrame(boucle);
  }
  requestAnimationFrame(boucle);

  // ---------- résultat ----------
  function afficherResultat(m) {
    afficher('resultat');
    E.finResultat = performance.now() + m.suivant; E.derniere = m.derniere;
    const moi = m.details.find((d) => d.id === E.id);
    const v = $('verdict');
    const bonneTxt = `${LETTRES[m.bonne]} : ${m.choix[m.bonne]}`;
    if (!moi) { v.className = 'verdict neutre'; v.innerHTML = `<span class="icone">👀</span><div>Tu joues dès la prochaine question<small>Bonne réponse : ${echapper(bonneTxt)}</small></div>`; }
    else if (moi.statut === 'juste') { v.className = 'verdict juste'; v.innerHTML = `<span class="icone">✓</span><div>Bonne réponse ! +${nombre(moi.points)} points<small>Répondu en ${(moi.tempsMs / 1000).toFixed(1).replace('.', ',')} s</small></div>`; }
    else if (moi.statut === 'fausse') { v.className = 'verdict faux'; v.innerHTML = `<span class="icone">✗</span><div>Mauvaise réponse — 0 point<small>La bonne réponse était ${echapper(bonneTxt)}</small></div>`; }
    else if (moi.statut === 'tardive') { v.className = 'verdict neutre'; v.innerHTML = `<span class="icone">⏱</span><div>Trop tard — 0 point<small>La bonne réponse était ${echapper(bonneTxt)}</small></div>`; }
    else { v.className = 'verdict neutre'; v.innerHTML = `<span class="icone">⏱</span><div>Temps écoulé, pas de réponse — 0 point<small>La bonne réponse était ${echapper(bonneTxt)}</small></div>`; }
    $('recapQuestion').textContent = m.question;
    $('recapChoix').innerHTML = m.choix.map((c, i) => {
      const bonne = i === m.bonne, mienne = moi && moi.choix === i;
      return `<li class="${bonne ? 'bonne' : mienne ? 'mauvaise' : ''}"><b>${LETTRES[i]}</b>${echapper(c)}<em>${bonne ? '✓ Bonne réponse' : mienne ? '✗ Ton choix' : ''}</em></li>`;
    }).join('');
    $('explication').textContent = m.explication;
    $('lienSource').textContent = m.source; $('lienSource').href = /^https?:/.test(m.source) ? m.source : '#';
    const gains = Object.fromEntries(m.details.map((d) => [d.id, d.points]));
    $('classementProvisoire').innerHTML = m.classement.map((j) => {
      const g = gains[j.id] || 0, avant = E.rangsPrec[j.id];
      const fleche = avant ? (avant > j.rang ? ' ▲' : avant < j.rang ? ' ▼' : '') : '';
      return `<li class="${j.id === E.id ? 'moi' : ''}"><span class="rang">${j.rang}</span><span>${echapper(j.pseudo)}${fleche}</span><span class="gain ${g ? '' : 'zero'}">+${nombre(g)}</span><span class="pts">${nombre(j.score)}</span></li>`;
    }).join('');
    E.rangsPrec = Object.fromEntries(m.classement.map((j) => [j.id, j.rang]));
  }

  // ---------- fin ----------
  function afficherFin(m) {
    afficher('fin');
    const c = m.classement;
    const marche = (j, p) => j ? `<div class="marche p${p}"><div class="medaille">${['🥇', '🥈', '🥉'][p - 1]}</div><div class="nom">${echapper(j.pseudo)}</div><div class="score">${nombre(j.score)} pts</div><div class="socle">${j.rang}</div></div>` : '<div></div>';
    $('podium').innerHTML = marche(c[1], 2) + marche(c[0], 1) + marche(c[2], 3);
    $('tableauFinal').innerHTML = c.map((j) => `<tr class="${j.id === E.id ? 'moi' : ''}"><td>${j.rang}</td><td>${echapper(j.pseudo)}</td><td>${nombre(j.score)}</td><td>${j.bonnes}/${m.total}</td></tr>`).join('');
    const hote = E.salon && E.salon.hote === E.id;
    $('btnRejouer').classList.toggle('cache', !hote);
    $('attenteRejouer').classList.toggle('cache', hote);
  }

  // ---------- actions ----------
  $('formCreer').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = $('pseudoCreer').value.trim();
    if (p.length < 2) { $('erreurAccueil').textContent = 'Choisis un pseudo de 2 à 16 caractères.'; return; }
    memoPseudo(p); $('erreurAccueil').textContent = '';
    const go = () => envoyer({ t: 'creer', pseudo: p });
    if (E.ws && E.ws.readyState === 1) go(); else connecter(go);
  });
  $('formRejoindre').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = $('pseudoRejoindre').value.trim();
    if (p.length < 2) { $('erreurRejoindre').textContent = 'Choisis un pseudo de 2 à 16 caractères.'; return; }
    memoPseudo(p); $('erreurRejoindre').textContent = '';
    envoyer({ t: 'rejoindre', code: E.code, pseudo: p });
  });
  document.querySelectorAll('.segment button').forEach((b) => b.addEventListener('click', () => envoyer({ t: 'reglages', nombre: Number(b.dataset.n) })));
  $('choixTheme').addEventListener('change', () => envoyer({ t: 'reglages', theme: $('choixTheme').value }));
  $('btnLancer').addEventListener('click', () => envoyer({ t: 'lancer' }));
  $('btnRejouer').addEventListener('click', () => envoyer({ t: 'rejouer' }));
  const quitter = () => { envoyer({ t: 'quitter' }); oublier(E.code); E.code = null; E.id = null; history.replaceState(null, '', location.pathname); afficher('accueil'); };
  $('btnQuitterSalon').addEventListener('click', quitter);
  $('btnQuitterFin').addEventListener('click', quitter);
  $('btnCopier').addEventListener('click', async () => {
    const v = $('lienInvitation').value;
    try { await navigator.clipboard.writeText(v); } catch (e) { $('lienInvitation').select(); document.execCommand('copy'); }
    $('btnCopier').textContent = 'Copié !'; setTimeout(() => ($('btnCopier').textContent = 'Copier'), 1600);
  });
  if (navigator.share) {
    $('btnPartager').classList.remove('cache');
    $('btnPartager').addEventListener('click', () => navigator.share({ title: 'Ivoire Quiz', text: 'Viens jouer à Ivoire Quiz avec moi !', url: $('lienInvitation').value }).catch(() => {}));
  }

  // ---------- démarrage ----------
  fetch('/api/banque').then((r) => r.json()).then((b) => { $('infoBanque').textContent = `${nombre(b.jouables)} questions sur la Côte d'Ivoire dans la banque.`; }).catch(() => {});
  $('pseudoCreer').value = pseudoMemo();
  const salonUrl = (new URLSearchParams(location.search).get('salon') || '').toUpperCase();
  if (salonUrl) {
    E.code = salonUrl;
    $('codeRejoindre').textContent = salonUrl;
    const js = jetonSession(salonUrl), jl = jetonLocal(salonUrl);
    connecter(() => envoyer({ t: 'rejoindre', code: salonUrl, jeton: js || jl, forcer: !!js }));
    afficher('rejoindre'); $('formRejoindre').classList.add('cache');
    $('nbRejoindre').textContent = 'connexion…';
  } else afficher('accueil');
})();
