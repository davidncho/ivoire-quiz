"""Test de bout en bout : deux sessions de navigateur indépendantes (ordinateur + téléphone émulé).
Lancer le serveur avec IVOIRE_TEST=1 (et DUREE_RESULTAT=3000 pour aller plus vite), puis :
    python3 tests/e2e.py http://localhost:8090
"""
import sys, time, json, os, urllib.request
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8090'
MDP = os.environ.get('ADMIN_MOT_DE_PASSE', 'test123')
OUT = os.path.join(os.path.dirname(__file__), 'captures'); os.makedirs(OUT, exist_ok=True)
res = []
def ok(nom, cond, detail=''):
    res.append((nom, bool(cond), str(detail))); print(('OK   ' if cond else 'ÉCHEC ') + nom + (f'  [{detail}]' if detail != '' else ''), flush=True); return cond
def api(chemin, corps=None, admin=False):
    req = urllib.request.Request(BASE + chemin, data=json.dumps(corps).encode() if corps is not None else None,
                                 headers={'content-type': 'application/json', **({'x-admin': MDP} if admin else {})})
    with urllib.request.urlopen(req) as r: return json.loads(r.read())
def etat(code): return api('/api/test/etat?code=' + code)
def attendre(f, t=15, pas=0.05):
    t0 = time.time()
    while time.time() - t0 < t:
        v = f()
        if v: return v
        time.sleep(pas)
    return None
def js(page, expr): return page.evaluate(f'() => {{ const E = window.__iq; return {expr}; }}')
def attendre_question(code, index):
    return attendre(lambda: (lambda e: e if e['etat'] == 'question' and e['index'] == index else None)(etat(code)), 20)
def cliquer_a(page, code, ms, choix, tap=False):
    e = etat(code); attente = (e['debut'] + ms - e['maintenant']) / 1000
    if attente > 0: time.sleep(attente)
    sel = f'#reponses .rep[data-i="{choix}"]'
    page.tap(sel) if tap else page.click(sel)
def pts(temps): return 500 + round(500 * (10000 - temps) / 10000)

with sync_playwright() as p:
    exe = '/usr/bin/google-chrome'
    nav_a = p.chromium.launch(executable_path=exe, args=['--no-sandbox'])
    nav_b = p.chromium.launch(executable_path=exe, args=['--no-sandbox'])
    A = nav_a.new_context(viewport={'width': 1280, 'height': 860}, locale='fr-FR').new_page()
    ctx_b = nav_b.new_context(**p.devices['Pixel 7'], locale='fr-FR'); B = ctx_b.new_page()
    erreurs = []
    for pg, n in ((A, 'A'), (B, 'B')): pg.on('pageerror', lambda e, n=n: erreurs.append(f'{n}: {e}'))

    # 1. Création et invitation
    A.goto(BASE); A.fill('#pseudoCreer', 'Awa'); A.click('text=Créer un salon')
    A.wait_for_selector('#salon:not(.cache)')
    A.wait_for_function("document.getElementById('lienInvitation').value.includes('?salon=')")
    lien = A.input_value('#lienInvitation'); code = lien.split('=')[-1]
    ok("« Créer un salon » donne un lien d'invitation", '?salon=' in lien, lien)
    ok('Lien WhatsApp prêt', 'wa.me' in A.get_attribute('#btnWhatsapp', 'href'))
    B.goto(lien); B.wait_for_selector('#formRejoindre:not(.cache)')
    ok("L'invité choisit son pseudo sans compte", B.is_visible('#pseudoRejoindre'))
    B.fill('#pseudoRejoindre', 'awa'); B.tap('text=Rejoindre le salon')
    time.sleep(0.4)
    ok('Pseudo en double refusé (en français)', 'déjà pris' in B.inner_text('#erreurRejoindre'), B.inner_text('#erreurRejoindre'))
    B.fill('#pseudoRejoindre', 'Koffi'); B.tap('text=Rejoindre le salon')
    B.wait_for_selector('#salon:not(.cache)')
    ok("L'organisateur voit 2 joueurs", attendre(lambda: '2/8' in A.inner_text('#nbJoueurs'), 5))
    ok("L'invité attend l'organisateur", B.is_visible('#attenteInvite') and not B.is_visible('#reglagesHote'))
    ok('Réglages par défaut : 10 questions, mélange', '10 questions' in B.inner_text('#resumeReglages') and 'mélange' in B.inner_text('#resumeReglages'))
    time.sleep(0.6); A.screenshot(path=f'{OUT}/01_salon_organisateur.png'); B.screenshot(path=f'{OUT}/02_salon_invite_mobile.png')

    # 2. Lancement : décompte de 3 s commun
    A.click('#btnLancer')
    ok('Décompte affiché chez les deux joueurs', attendre(lambda: A.is_visible('#decompte') and B.is_visible('#decompte'), 3))
    t0 = time.time(); B.screenshot(path=f'{OUT}/03_decompte_mobile.png')
    e = attendre_question(code, 0); duree = time.time() - t0
    ok('Première question après ~3 s', e and 2.4 < duree < 3.6, f'{duree:.2f} s')
    attendre(lambda: A.is_visible('#question') and B.is_visible('#question'), 3)
    qa, qb = js(A, 'E.q'), js(B, 'E.q')
    ok('Même question et mêmes 4 propositions, dans le même ordre', qa['question'] == qb['question'] and qa['choix'] == qb['choix'] and len(qa['choix']) == 4, qa['question'])
    ok("La bonne réponse n'est pas envoyée aux joueurs pendant la manche", 'bonne' not in qa)
    time.sleep(0.6)
    sh = B.evaluate('() => [document.documentElement.scrollHeight, innerHeight, [...document.querySelectorAll(".rep")].every(b => b.getBoundingClientRect().bottom <= innerHeight)]')
    ok('Téléphone (Pixel 7) : 4 choix visibles sans défilement', sh[0] <= sh[1] and sh[2], sh)
    B.screenshot(path=f'{OUT}/04_question_mobile.png')

    # 3. Score selon la vitesse : 2 s et 8 s
    bonne = etat(code)['bonne']
    cliquer_a(A, code, 2000, bonne)
    ok('« Réponse enregistrée » affiché immédiatement', 'Réponse enregistrée' in A.inner_text('#statutReponse'))
    ok('Choix verrouillé après un appui', A.evaluate('() => [...document.querySelectorAll(".rep")].every(b => b.disabled)'))
    ok('« 1 joueur sur 2 a répondu »', attendre(lambda: '1 joueur sur 2 a répondu' in B.inner_text('#progression'), 2), B.inner_text('#progression'))
    ok("Le choix de l'adversaire reste secret", not B.evaluate('() => document.querySelector(".rep.choisi")'))
    A.screenshot(path=f'{OUT}/05_reponse_enregistree.png')
    ok('Trois dernières secondes mises en évidence', attendre(lambda: B.evaluate("() => document.body.classList.contains('urgence')"), 8))
    B.screenshot(path=f'{OUT}/06_trois_dernieres_secondes.png')
    cliquer_a(B, code, 8000, bonne, tap=True)
    attendre(lambda: B.is_visible('#resultat'), 4)
    h = etat(code)['historique'][0]['details']
    da = next(d for d in h if d['pseudo'] == 'Awa'); db = next(d for d in h if d['pseudo'] == 'Koffi')
    ok('Bonne réponse à ~2 s ≈ 900 points', abs(da['points'] - 900) <= 10 and da['points'] == pts(da['tempsMs']), f"{da['points']} pts à {da['tempsMs']} ms")
    ok('Bonne réponse à ~8 s ≈ 600 points', abs(db['points'] - 600) <= 10 and db['points'] == pts(db['tempsMs']), f"{db['points']} pts à {db['tempsMs']} ms")
    ok('Résultat identique chez les deux joueurs', js(A, "document.getElementById('classementProvisoire').innerText") == js(B, "document.getElementById('classementProvisoire').innerText"))
    ok('Explication et source affichées', len(A.inner_text('#explication')) > 10 and A.get_attribute('#lienSource', 'href').startswith('http'))
    ok('Verdict avec texte + icône', '✓' in B.inner_text('#verdict') and 'points' in B.inner_text('#verdict'), B.inner_text('#verdict').replace('\n', ' '))
    time.sleep(0.6); A.screenshot(path=f'{OUT}/07_resultat_ordinateur.png'); B.screenshot(path=f'{OUT}/08_resultat_mobile.png')

    # 4. Double appui et réponse tardive
    attendre_question(code, 1); attendre(lambda: A.is_visible('#question'), 3)
    bonne = etat(code)['bonne']
    A.evaluate(f'() => {{ const b = document.querySelector(\'.rep[data-i="{bonne}"]\'); b.click(); b.click(); }}')
    A.evaluate("() => window.__iq.ws.send(JSON.stringify({t:'repondre', index: window.__iq.q.index, choix: %d}))" % ((bonne + 1) % 4))  # tentative de changer de réponse
    time.sleep(0.4)
    rep_a = [r for r in etat(code)['reponses'] if r['choix'] is not None]
    ok('Un double appui ne compte qu\'une fois', len(rep_a) == 1 and rep_a[0]['choix'] == bonne, rep_a)
    # B ne répond pas ; on attend la clôture puis il envoie quand même
    attendre(lambda: B.is_visible('#resultat'), 13)
    B.evaluate("() => { window.__iq.dernierMsg = null; window.__iq.ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.t === 'reponse') window.__iq.dernierMsg = m; }); window.__iq.ws.send(JSON.stringify({t:'repondre', index: 1, choix: %d})); }" % bonne)
    m = attendre(lambda: js(B, 'E.dernierMsg'), 3)
    ok('Réponse reçue après la clôture refusée', m and m['statut'] == 'tardive', m and m['message'])
    hist = etat(code)['historique'][1]['details']
    dbb = next(d for d in hist if d['pseudo'] == 'Koffi')
    ok('Absence / retard : 0 point', dbb['points'] == 0 and dbb['statut'] == 'absente', dbb)
    ok('Verdict « Temps écoulé » côté téléphone', 'Temps écoulé' in B.inner_text('#verdict'), B.inner_text('#verdict').replace('\n', ' '))

    # 5. Actualisation en pleine partie
    attendre_question(code, 2)
    score_avant = next(d for d in etat(code)['historique'][0]['details'] if d['pseudo'] == 'Koffi')['points']
    B.reload()
    ok('Après actualisation, retour dans la même question', attendre(lambda: B.is_visible('#question') and js(B, 'E.q && E.q.index') == 2, 6))
    ok('Même identité après actualisation', js(B, 'E.salon && E.salon.joueurs.find(j => j.id === E.id).pseudo') == 'Koffi')
    sc = js(B, 'E.salon.joueurs.find(j => j.id === E.id).score')
    ok('Score conservé après actualisation', sc == score_avant, f'{sc} pts')
    # petit écran (iPhone SE)
    B.set_viewport_size({'width': 375, 'height': 667}); time.sleep(0.3)
    sh = B.evaluate('() => [document.documentElement.scrollHeight, innerHeight, [...document.querySelectorAll(".rep")].every(b => b.getBoundingClientRect().bottom <= innerHeight)]')
    ok('Petit téléphone (375×667) : 4 choix visibles sans défilement', sh[0] <= sh[1] and sh[2], sh)
    time.sleep(0.3); B.screenshot(path=f'{OUT}/09_question_petit_ecran.png')
    B.set_viewport_size({'width': 412, 'height': 915})

    # 6. Fin de partie : tout le monde répond vite
    for i in range(2, 10):
        attendre_question(code, i); attendre(lambda: A.is_visible('#question') and B.is_visible('#question'), 3)
        e = etat(code)
        cliquer_a(A, code, 1200, e['bonne']); cliquer_a(B, code, 2500, (e['bonne'] + (1 if i % 3 == 0 else 0)) % 4, tap=True)
    ok('Podium affiché à la fin', attendre(lambda: A.is_visible('#fin') and B.is_visible('#fin'), 15))
    e = etat(code)
    tot = {}
    for q in e['historique']:
        for d in q['details']: tot.setdefault(d['pseudo'], [0, 0]); tot[d['pseudo']][0] += d['points']; tot[d['pseudo']][1] += d['points'] > 0
    lignes = A.evaluate('() => [...document.querySelectorAll("#tableauFinal tr")].map(r => [...r.cells].map(c => c.innerText))')
    attendu = sorted(tot.items(), key=lambda x: -x[1][0])
    ok('Total de points et bonnes réponses exacts', all(l[1] == n and l[2].replace(' ', '').replace(' ', '') == str(v[0]) and l[3] == f'{v[1]}/10' for l, (n, v) in zip(lignes, attendu)), lignes)
    ok('Même podium chez les deux joueurs', A.inner_text('#tableauFinal') == B.inner_text('#tableauFinal'))
    time.sleep(0.6); A.screenshot(path=f'{OUT}/10_podium_ordinateur.png'); B.screenshot(path=f'{OUT}/11_podium_mobile.png')
    ids1 = {q['id'] for q in e['historique']}
    ok('Aucune question répétée dans la partie', len(ids1) == 10)

    # 7. Rejouer dans ce salon
    ok('« Rejouer dans ce salon » pour l\'organisateur', A.is_visible('#btnRejouer') and not B.is_visible('#btnRejouer'))
    A.click('#btnRejouer')
    ok('Retour au salon pour les deux', attendre(lambda: A.is_visible('#salon') and B.is_visible('#salon'), 4))
    ok('Même salon, scores remis à zéro', js(B, 'E.salon.code') == code and all(j['score'] == 0 for j in js(B, 'E.salon.joueurs')))
    A.click('#btnLancer'); e2 = attendre_question(code, 0)
    ok('Nouvelle partie lancée dans le même salon', e2 and etat(code)['historique'] == [])
    ok('La 2e partie ne reprend pas les questions de la 1re', e2['id'] not in ids1, e2['id'])

    # 8. Interface en français
    textes = ' '.join(pg.inner_text('body') for pg in (A, B))
    anglais = [m for m in [' the ', 'Loading', 'Error', 'Submit', 'Waiting', 'Players', 'Score:'] if m in textes]
    ok('Aucun texte anglais visible', not anglais, anglais)
    ok('Aucune erreur JavaScript', not erreurs, erreurs)

    # 9. Administration
    adm = nav_a.new_context(viewport={'width': 1200, 'height': 1400}).new_page()
    adm.goto(BASE + '/admin'); adm.fill('#mdp', MDP); adm.click('#btnEntrer')
    adm.wait_for_selector('#contenu:not(.cache)')
    ok("L'administration affiche le nombre réel de questions jouables", adm.inner_text('#nJouables').replace(' ', '') == str(api('/api/banque')['jouables']), adm.inner_text('#nJouables'))
    adm.screenshot(path=f'{OUT}/12_administration.png', full_page=False)
    lot = {'questions': [
        {'id': 'T-1', 'theme': 'sport', 'difficulte': 1, 'question': "Quel est le surnom de l'équipe nationale de football ?", 'choix': ['Les Éléphants', 'Les Lions', 'Les Aigles', 'Les Étalons'], 'bonne': 'Les Éléphants', 'explication': 'x', 'source': 'https://exemple.org/a'},
        {'id': 'T-2', 'theme': 'sport', 'difficulte': 1, 'question': "Quel surnom porte l'équipe nationale ivoirienne de football ?", 'choix': ['Les Éléphants', 'Les Panthères', 'Les Aigles', 'Les Étalons'], 'bonne': 'Les Éléphants', 'explication': 'x', 'source': 'https://exemple.org/a'},
        {'id': 'T-3', 'theme': 'cuisine', 'difficulte': 1, 'question': 'Test choix identiques ?', 'choix': ['Riz', 'riz', 'Maïs', 'Mil'], 'bonne': 'Riz', 'explication': 'x', 'source': 'https://exemple.org/b'},
        {'id': 'T-4', 'theme': 'cuisine', 'difficulte': 1, 'question': 'Test sans source ?', 'choix': ['A1', 'B1', 'C1', 'D1'], 'bonne': 'A1', 'explication': 'x', 'source': ''},
        {'id': 'T-5', 'theme': 'cuisine', 'difficulte': 2, 'question': 'Test bonne réponse absente ?', 'choix': ['A1', 'B1', 'C1', 'D1'], 'bonne': 'E1', 'explication': 'x', 'source': 'https://exemple.org/c'},
        {'id': 'T-6', 'theme': 'nature', 'difficulte': 2, 'question': 'Quel oiseau au gros bec vit dans les forêts ivoiriennes ?', 'choix': ['Le calao', 'Le flamant', 'Le manchot', "L'autruche"], 'bonne': 'Le calao', 'explication': 'Les calaos vivent en forêt.', 'source': 'https://fr.wikipedia.org/wiki/Calao'},
    ]}
    r = api('/api/admin/importer', {'contenu': json.dumps(lot), 'nomFichier': 'test.json', 'simulation': True}, admin=True)
    raisons = {x['id']: ' ; '.join(x['raisons']) for x in r['rejetees']}
    ok('Contrôle : doublon / reformulation détecté', 'T-1' in raisons and 'T-2' in raisons, {k: raisons.get(k) for k in ('T-1', 'T-2')})
    ok('Contrôle : choix identiques, source manquante, bonne réponse absente', 'identiques' in raisons.get('T-3', '') and 'source' in raisons.get('T-4', '') and 'exactement une fois' in raisons.get('T-5', ''), raisons)
    ok('Contrôle : la question correcte est acceptée', r['acceptees'] == 1, r['acceptees'])
    nav_a.close(); nav_b.close()

n = sum(1 for x in res if x[1])
print(f'\n{n}/{len(res)} vérifications réussies')
json.dump([{'verification': a, 'ok': b, 'detail': c} for a, b, c in res], open(os.path.join(OUT, 'resultats.json'), 'w'), ensure_ascii=False, indent=1)
sys.exit(0 if n == len(res) else 1)
