# Ivoire Quiz

Quiz de culture générale ivoirienne, en français, à jouer en direct entre amis (2 à 8 joueurs) depuis un téléphone ou un ordinateur, via un lien d'invitation et sans compte.

Un seul service Node.js fait tout : il sert les pages du jeu, fait tourner le serveur multijoueur (WebSocket sur `/ws`) et charge la banque de questions depuis `data/lots/`. Le serveur fixe le début et la fin de chaque question, mesure l'heure d'arrivée de chaque réponse et calcule les points : tous les joueurs voient donc le même résultat.

## Règles du jeu
- L'organisateur crée un salon, partage le lien, choisit **10, 20 ou 30 questions** et un thème (par défaut : 10 questions, mélange de thèmes), puis lance la partie (2 joueurs connectés au minimum).
- Décompte commun de 3 s, puis **10 s par question**, mêmes questions et mêmes propositions A, B, C, D dans le même ordre pour tout le monde.
- Un seul appui compte. Une bonne réponse rapporte `500 + arrondi(500 × secondes_restantes / 10)` points (900 à 2 s, 600 à 8 s). Une réponse fausse, absente ou reçue après la clôture rapporte 0.
- Pendant la manche, on ne voit que le nombre de joueurs ayant répondu. Ensuite : bonne réponse, explication, source, points gagnés et classement provisoire. À la fin : podium, points et bonnes réponses de chacun, et le bouton « Rejouer dans ce salon ».
- Une actualisation de page ramène le joueur dans son salon avec son score. Les questions ne se répètent pas dans une partie, ni d'une partie à l'autre dans le même salon tant que la banque le permet.

## Lancer en local
```bash
npm install
npm start                 # http://localhost:8080
```
Pour jouer avec un téléphone sur le même Wi-Fi, ouvrez le jeu avec l'adresse IP de l'ordinateur (par exemple `http://192.168.1.20:8080`) : le lien d'invitation sera construit à partir de cette adresse.

## Mise en ligne (jeu + serveur multijoueur + banque de questions)
Il faut un hébergeur qui garde un processus Node.js allumé et accepte les WebSockets. Les hébergeurs purement statiques ou « serverless » ne conviennent pas.

### Render (offre gratuite)
1. Créez un dépôt GitHub et envoyez-y **le contenu** du dossier `ivoire-quiz` (le dossier `data/lots/` contient la banque de questions et doit être envoyé avec le reste).
2. Sur render.com : **New → Blueprint**, puis choisissez le dépôt. Render lit `render.yaml`.
3. Renseignez la variable `ADMIN_MOT_DE_PASSE` quand Render la demande. Elle protège l'import de lots et la vérification des sources.
4. Une fois le service « Live », l'adresse du jeu est `https://<nom>.onrender.com` et l'administration est à `https://<nom>.onrender.com/admin`.
5. Dans l'administration, cliquez sur **Lancer la vérification** des sources : le serveur teste tous les liens et retire du jeu les questions dont la source est introuvable.

Le serveur gratuit s'endort après environ 15 minutes sans visite : la première ouverture prend 30 à 60 secondes.

### Railway ou Fly.io
- **Railway** : New Project → Deploy from GitHub, ajoutez la variable `ADMIN_MOT_DE_PASSE`, puis Settings → Networking → Generate Domain.
- **Fly.io** : `fly launch` (le `Dockerfile` est détecté, port 8080), `fly secrets set ADMIN_MOT_DE_PASSE=...`, puis `fly deploy`.

### Où vit la banque de questions
Les lots sont de simples fichiers dans `data/lots/`. **La méthode durable est de les ajouter au dépôt Git** : chaque nouveau lot importé en ligne de commande puis poussé sur GitHub est redéployé automatiquement.

Les lots importés depuis la page d'administration sont écrits sur le disque du serveur. Sur l'offre gratuite de Render, ce disque est effacé à chaque redéploiement. Pour conserver les imports faits en ligne, ajoutez un disque persistant (Render Disk, volume Railway ou Fly) monté sur un dossier, et indiquez ce dossier dans `DATA_DIR`.

| Variable | Rôle |
|---|---|
| `PORT` | Port d'écoute (fourni par l'hébergeur) |
| `ADMIN_MOT_DE_PASSE` | Active l'import et la vérification des sources dans `/admin` |
| `DATA_DIR` | Dossier de la banque (par défaut `./data`) |
| `DUREE_RESULTAT` | Durée de l'écran de résultat en ms (8000 par défaut) |

## Banque de questions et production par lots
Chaque question comporte : `id`, `theme`, `difficulte` (1, 2 ou 3), `question`, `choix` (4 propositions), `bonne`, `explication` et `source`, plus `annee` et `contexte` si utiles.

Thèmes : `histoire`, `geographie`, `villes`, `langues` (langues et nouchi), `traditions`, `cuisine`, `musique`, `cinema`, `litterature`, `sport`, `economie`, `nature`, `quotidien`.

**Livré : 1 lot de 251 questions rédigées à la main et sourcées. Il reste 9 749 questions à produire pour atteindre 10 000.**

Pour produire un nouveau lot :
1. Partez du modèle `outils/modele-lot.csv` (CSV séparé par des points-virgules, aussi téléchargeable sur `/modele-lot.csv`) ou du format JSON de `data/lots/lot-001.json`. Visez des lots de 200 à 500 questions, par thème ou par région.
2. Contrôlez le lot sans l'importer : `node outils/valider.js mon-lot.csv`.
3. Importez-le : `node outils/importer.js mon-lot.csv --nom lot-002`. Les questions refusées sont listées avec la raison du refus.
4. Envoyez `data/lots/lot-002.json` sur GitHub, ou importez le fichier depuis `/admin`.
5. Sur le serveur en ligne, relancez la vérification des sources.

Contrôles automatiques :
- champs obligatoires présents ;
- exactement quatre propositions distinctes, et une seule bonne réponse parmi elles ;
- pas de proposition de type « toutes » ou « aucune » ;
- question lisible en 10 secondes (140 caractères au maximum) ;
- source présente ;
- identifiant unique ;
- doublons exacts et reformulations probables (même bonne réponse et mots-clés très proches), comparés à toute la banque ;
- source introuvable, après vérification des liens.

Des avertissements signalent les questions liées à une édition ou une période sans année précisée.

La pertinence des mauvaises réponses et la justesse culturelle restent à relire par une personne. Le rapport de validation dans `/admin` liste ce qui doit être revu.

## Tests
```bash
IVOIRE_TEST=1 DUREE_RESULTAT=3000 ADMIN_MOT_DE_PASSE=test123 PORT=8090 npm start
python3 tests/e2e.py http://localhost:8090     # 45 vérifications, deux navigateurs indépendants
```
`IVOIRE_TEST=1` ouvre une route de test qui révèle la bonne réponse. Ne l'activez jamais en production.
