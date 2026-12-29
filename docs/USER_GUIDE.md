# Guide d'utilisation — INDABAX QUIZ

> **Architecture à deux espaces** : page d'accueil (participant) + `/moderator`. L'administration technique (`/technical-admin`) reste accessible directement pour la gestion de la banque de questions, mais n'est plus liée depuis l'accueil. **Une seule session officielle** : les participants la rejoignent sans code ni QR code.

## Pour le modérateur (`/moderator`)

1. Se connecter (compte modérateur).
2. **Préparer le quiz officiel** : choisir le nombre de questions (mélange actif) → *Créer / sélectionner le quiz*.
3. **Ouvrir les inscriptions** : les participants peuvent alors rejoindre depuis la page d'accueil.
4. **Lancer le concours** : le défilement est automatique — ne rien cliquer entre les questions.
5. Suivre : participants connectés, réponses reçues, temps restant, incidents (changements de visibilité).
6. **Interrompre** en cas de besoin (action définitive).
7. À la fin, le classement complet s'affiche sur l'écran de projection (`/screen`).

> Le modérateur ne voit **jamais** les bonnes réponses, explications ni scores individuels pendant le concours — c'est garanti côté serveur.

## Pour les participants

1. Ouvrir la page d'accueil → **NEXT →** → saisir un pseudonyme → **JOIN NOW**.
2. La salle d'attente s'affiche dès que les inscriptions sont ouvertes par le modérateur.
3. Attendre le lancement ; répondre aux questions (10 s, une seule réponse).
4. **Rester sur la page** : masquer l'onglet pendant une question = disqualification.
5. À la fin : score personnel et classement affichés. Le jeton permet de retrouver son score après reconnexion.

## Pour l'écran de projection (`/screen`)

- Accessible à l'URL `/screen` (session officielle la plus récente automatiquement).
- Affiche : question, 6 propositions, compte à rebours, réponses reçues ; à la fin : podium top 3, top 10 et classement complet.

## Cycle type d'un concours

```
Modérateur : /moderator → créer le quiz officiel → ouvrir les inscriptions
Participants : accueil → NEXT → pseudonyme → JOIN NOW → salle d'attente
Modérateur : Lancer → suivre → fin → classement public
Admin technique (optionnel) : /technical-admin pour la banque de questions
```
