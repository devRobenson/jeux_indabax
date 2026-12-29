# INDABAX QUIZ

Application web de quiz interactif en direct pour la conférence IndabaX : les participants répondent en temps réel depuis leur téléphone, le modérateur pilote le concours, et un écran de projection affiche questions et classement.

## Stack

- **Backend** : Node.js (≥22.5), Express, Socket.IO, SQLite via `node:sqlite` (aucune dépendance native)
- **Frontend** : HTML5 / CSS3 / JavaScript vanilla — aucun CDN, tout est local
- **Temps réel** : Socket.IO (rooms par session)
- **Base** : SQLite en mode WAL, transactions, requêtes paramétrées

## Démarrage rapide

```bash
npm install
npm start          # http://localhost:3000
```

Comptes créés au premier démarrage (modifiables via `.env`, voir `.env.example`) :

| Espace | URL | Accès |
|---|---|---|
| Participant | `/` → NEXT → pseudonyme | libre, session officielle unique |
| Modérateur | `/moderator` | `modo` / `modo-change-me` |
| Admin technique | `/technical-admin` | `tech` / `tech-admin-change-me` |
| Écran projeté | `/screen` | public (session officielle) |

**Une seule session officielle** : le modérateur la crée/sélectionne, ouvre les inscriptions, puis lance. Les participants rejoignent sans code ni QR code.

**Changez les mots de passe** dès la première connexion (Réglages → mot de passe, ou variables d'env avant le premier démarrage).

## Banques de questions

- `samples/questions_indabax.csv` : 70 QCM en français (7 modules × 10), format d'import officiel.
- Le seed (`npm run seed`) est idempotent : relancé sans doublonner. `--force` réinitialise la banque.
- Chaque question : 6 propositions A–F, une seule bonne réponse, explication, catégorie, difficulté, durée 10 s, source optionnelle.

## Fonctionnement du concours

1. Le modérateur ouvre `/moderator`, se connecte, **crée/sélectionne le quiz officiel** (nombre de questions, mélange), puis clique **Ouvrir les inscriptions**.
2. Les participants rejoignent depuis la page d'accueil (pseudonyme → JOIN NOW), sans code.
3. Le modérateur clique **Lancer** : le serveur diffuse chaque question pendant **10 s** (chronomètre 100 % serveur). Une seule réponse par participant et par question ; les réponses tardives sont refusées.
3. Le serveur diffuse chaque question pendant **10 s** (chronomètre 100 % serveur). Une seule réponse par participant et par question ; les réponses tardives sont refusées.
4. Le passage à la question suivante est **automatique** (pause de 3 s avec répartition des réponses, sans révéler la bonne réponse).
5. **Confidentialité** : le modérateur ne reçoit jamais les bonnes réponses, scores ni réponses individuelles pendant le concours — filtré au niveau Socket.IO, pas seulement en CSS.
6. À la fin : scores calculés par le serveur (`P = 500 + 500×(10−t)/10`, plancher), classement par score → bonnes réponses → temps cumulé, top 10 et podium sur `/screen`, résultat personnel sur chaque téléphone.
7. **Anti-triche** : premier changement de visibilité confirmé pendant une question = disqualification (Page Visibility API). Limite documentée : le navigateur ne peut pas distinguer triche et interruptions système (appels, verrouillage) ; une perte réseau n'est pas comptée comme triche.

## API REST (extrait)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/admin/auth/login` | public |
| GET/POST/PUT/DELETE | `/api/admin/questions[/:id]` | technical |
| POST | `/api/admin/questions/import/preview` puis `/commit` | technical |
| GET/POST | `/api/admin/sessions` | technical + moderator (GET : tout rôle admin) |
| GET | `/api/admin/sessions/:id/export` | technical → CSV |
| GET | `/api/session/official`, `/api/session/:code`, POST `/api/join`, GET `/api/me` | public |

## Tests

```bash
npm test           # unitaires + integration (≈ 45 s)
```

- `tests/unit/core.test.js` : barème, classement, validation questions, parsing CSV.
- `tests/integration/e2e.test.js` : flux complet réel (seed, auth, session, Socket.IO, réponse unique, confidentialité, disqualification, résultats, export).
- `tests/load/` : simulation de charge (voir `tests/load/README.md`).

## Sauvegarde / restauration

- Sauvegarde à chaud : admin → Statistiques → **Sauvegarder la base** (copie dans `backups/`).
- Restauration : arrêter le serveur, remplacer `database/indabax.db` par la sauvegarde, redémarrer.
- Export questions : `/api/admin/export/questions.csv` (compatible ré-import).

## Structure

```
src/            backend (config, database, security, services, routes, sockets)
public/         frontend (admin, technical-admin, moderator, participant, screen)
database/       schema.sql, migrations/, seeds/
samples/        questions_indabax.csv (banque initiale)
tests/          unit, integration, load
docs/           NETWORK.md (deploiement LAN), BACKUP.md, USER_GUIDE.md
backups/ exports/   (crees au runtime)
```

## Documentation

- `docs/NETWORK.md` — déploiement réseau local, `qcm.lan`, pare-feu, port 80.
- `docs/BACKUP.md` — sauvegarde et restauration.
- `docs/USER_GUIDE.md` — guide d'utilisation.
