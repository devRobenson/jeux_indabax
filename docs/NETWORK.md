# Guide de deploiement reseau local — INDABAX QUIZ

Objectif : les telephones des participants joignent le serveur **sans Internet**, sur le meme Wi-Fi.

## 1. Demarrage

```bash
npm install
npm start          # ou node src/server.js
```

Le serveur ecoute sur `0.0.0.0:3000` par defaut. Au demarrage il affiche l'IP locale.

## 2. Fixer l'adresse du serveur

Deux options :

- **Reservation DHCP** (recommande) : attribuer une IP fixe a la machine serveur dans l'interface du routeur/box (ex. `192.168.1.50`).
- **IP fixe sur la machine** : configurer une IP statique dans les parametres reseau Windows.

## 3. URL publique et QR codes

Definir dans `.env` :

```
PUBLIC_BASE_URL=http://192.168.1.50:3000
```

puis redemarrer. Les QR codes et liens `/join?code=XXXXXX` pointeront vers cette adresse.

## 4. Nom local `qcm.lan` (optionnel)

`qcm.lan` n'est **pas** un TLD officiel : il n'est resolu que si le DNS local de votre reseau le connait.

- **Windows (sans domaine)** : ajouter une entree dans `C:\Windows\System32\drivers\etc\hosts` **sur chaque appareil client** :
  `192.168.1.50 qcm.lan` — fastidieux pour 200 telephones.
- **Routeur/box avec DNS local** : certains routeurs (pfSense, OPNsense, dnsmasq, Active Directory) permettent de declarer `qcm.lan -> IP`. C'est la solution propre si disponible.
- **DNS local leger** : lancer un petit resolveur (ex. dnsmasq sous WSL2 ou un serveur DNS sur la machine serveur) et pointer le DHCP du routeur vers lui.

**Repli garanti** : l'IP directe `http://192.168.1.50:3000` fonctionne toujours. L'ecran de projection et la page d'accueil affichent les deux.

### Mise en place rapide du nom `qcm.lan`

1. Fixer l'IP du serveur (section 2), ex. `192.168.1.50`.
2. Choisir selon votre box :
   - **Box/routeur avec DNS local** (pfSense, OPNsense, dnsmasq, box pro) : declarer `qcm.lan -> 192.168.1.50`. Solution propre pour 200 telephones.
   - **Box grand public sans DNS local** : `qcm.lan` ne marchera pas sur les telephones. Deux solutions :
     a. partager `http://192.168.1.50:3000` (recommande, zero config), ou
     b. taper `192.168.1.50 qcm.lan` dans `C:\Windows\System32\drivers\etc\hosts` sur **chaque PC client** (impossible sur telephone sans root).
3. Pour servir sur le port 80 sans `:3000`, ajouter le reverse proxy Caddy (section 6) — alors `http://qcm.lan` suffit.

**Recommandation conference** : envoyer le lien IP dans le groupe WhatsApp + l'afficher en grand sur l'ecran de projection. Le nom `qcm.lan` est un confort, pas une necessite.

## 5. Pare-feu

Autoriser le port TCP 3000 en entrant sur la machine serveur (et idealement TCP 80 si vous faites un proxy/redirect).

```powershell
# Windows (administrateur)
New-NetFirewallRule -DisplayName "INDABAX QUIZ" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

## 6. Port 80 / reverse proxy (optionnel)

Pour servir sur `http://qcm.lan` sans port : installer un reverse proxy local (Caddy, nginx, IIS ARR) qui ecoute sur 80 et relaie vers `localhost:3000`. Caddy est le plus simple :

```
qcm.lan {
  reverse_proxy localhost:3000
}
```

## 7. Checklist avant le concours

- [ ] `npm start` lance sans erreur
- [ ] Un telephone rejoint `http://IP:3000` et voit la page d'accueil
- [ ] Le QR code affiche la bonne URL (verifier `PUBLIC_BASE_URL`)
- [ ] Session de test creee depuis `/technical-admin`, lancee depuis `/moderator`
- [ ] `/screen` projete correctement sur grand ecran
- [ ] Sauvegarde `backups/` recente (admin → Statistiques → Sauvegarder)

## Limites connues

- `qcm.lan` depend du DNS local ; toujours communiquer l'IP en secours.
- Le serveur doit rester allume pendant tout le concours ; les sessions en cours sont cloturees (`aborted`) au redemarrage.
- Pas de HTTPS natif : acceptable sur un LAN de confiance, ne pas exposer le port sur Internet.
