# Test de charge

`simulate.js` simule N participants simultanés (inscription REST + sockets Socket.IO + réponses aléatoires).

## Usage

1. Démarrer le serveur : `npm start`
2. Créer une session de test via `/technical-admin` (compter les questions voulues)
3. Lancer :

```bash
node tests/load/simulate.js --url=http://localhost:3000 --code=XXXXXX --participants=200
```

Le script attend la fin du quiz puis affiche : connectés, réponses OK, erreurs, durée.

## Méthodologie conseillée

- Matériel représentatif : le PC serveur réel + un smartphone par tranche de test.
- Réseau : Wi-Fi de la salle, pas de câble.
- Commencer à 25, 50, 100, 200 participants ; surveiller CPU/RAM du serveur (`/stats` admin, Gestionnaire des tâches).
- Mesurer : temps de connexion (`[load] inscrits … ms`), latence des réponses (non instrumentée — à ajouter si besoin), erreurs socket.

## Limites

La simulation tourne depuis **une seule machine** : elle mesure la charge serveur (Socket.IO, SQLite) mais pas la bande passante Wi-Fi réelle de 200 téléphones. Un test réel avec une centaine d'appareils reste indispensable avant l'événement.
