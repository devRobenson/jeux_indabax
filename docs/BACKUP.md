# Sauvegarde et restauration — INDABAX QUIZ

## Ce qui est persistant

Tout est dans `database/indabax.db` (SQLite, mode WAL) : questions, sessions, participants, réponses, résultats, violations, logs d'audit. Les sessions interrompues par un arrêt sont marquées `aborted` au redémarrage ; les scores et résultats déjà calculés survivent.

## Sauvegarde

### Depuis l'application
Administration technique → **Statistiques** → **Sauvegarder la base**. Le fichier est copié dans `backups/indabax_AAAAMMJJ-HHMMSS.db` après un checkpoint WAL.

### Manuellement (serveur arrêté)
Copier `database/indabax.db` (et supprimer les fichiers `-wal`/`-shm` si présents après checkpoint propre).

### Par script
```bash
npm run export   # scripts utilitaires si presents
```

## Restauration

1. Arrêter le serveur (`Ctrl+C`).
2. Remplacer `database/indabax.db` par le fichier de sauvegarde.
3. Redémarrer : `npm start`. Le seed ne duplique rien (comptes et questions idempotents).

## Exports métier

- Résultats d'une session : admin → Sessions → **Export CSV** (ou `GET /api/admin/sessions/:id/export`).
- Banque de questions : `GET /api/admin/export/questions.csv` — ré-importable tel quel.
