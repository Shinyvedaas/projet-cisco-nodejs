# Cisco Admin API

Administration de switchs Cisco (Catalyst 2960) via Node.js : un navigateur consulte
et modifie des ports de test à travers une API REST qui pilote le switch en SSH v2.
Projet BTS CIEL, binôme David Deumier-Marqueno / Devendra Magar.

## Architecture

```
Navigateur --HTTPS 443--> Nginx --> API Node.js (port 3000) --SSH v2--> Switch SW1
 192.168.10.10/24        192.168.10.1        VM : 10.77.99.1          10.77.99.11
 (réseau Web isolé)                           (VLAN 99 de gestion)
```

- Les deux réseaux (Web et gestion) ne sont pas routés entre eux.
- Le navigateur n'accède jamais au SSH du switch ni aux identifiants SSH.
- Le serveur choisit le switch dans un inventaire interne, le client ne fournit ni IP ni commande.

## Prérequis

- Ubuntu Serveur avec Node.js LTS, npm, Nginx, PM2 (`sudo npm i -g pm2`)
- Un Switch Cisco Catalyst 2960 avec SSH v2 activé et un compte de service
- Réseau de gestion VLAN 99 (SW1 = 10.77.99.11, SW2 = 10.77.99.12)

## Installation

```bash
git clone https://github.com/Shinyvedaas/projet-cisco-nodejs.git /opt/cisco-admin
cd /opt/cisco-admin
npm install --omit=dev
cp .env.example .env
chmod 600 .env
nano .env        # renseigner les vrais secrets (jamais commités)
```

## Configuration (`.env`)

| Variable | Rôle |
|---|---|
| `PORT` | Port interne du backend (3000) |
| `VIEW_USER` / `VIEW_PASS` | Compte Web du rôle `user` (lecture seule) |
| `ADMIN_USER` / `ADMIN_PASS` | Compte Web du rôle `admin` |
| `SSH_USER` / `SSH_PASS` | Compte de service SSH sur le switch |

## HTTPS et Nginx

```bash
sudo mkdir -p /etc/nginx/ssl
sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /etc/nginx/ssl/cisco-admin.key -out /etc/nginx/ssl/cisco-admin.crt \
  -subj "/CN=192.168.10.1"
sudo cp nginx/cisco-admin.conf /etc/nginx/sites-available/cisco-admin
sudo ln -s /etc/nginx/sites-available/cisco-admin /etc/nginx/sites-enabled/
sudo mkdir -p /var/www/cisco-admin && sudo cp -r public/* /var/www/cisco-admin/
sudo nginx -t && sudo systemctl reload nginx
```

Le certificat est auto-signé: le navigateur demande une exception. Le port 80 redirige en 301 vers HTTPS.

## Lancement

```bash
pm2 start server.js --name cisco-backend
pm2 save
pm2 status
```

## Rôles

| Profil | Droits |
|---|---|
| `user` | Consultation : interfaces, VLAN, table MAC, config d'un port |
| `admin` | Consultation + modifications, sauvegarde, export, journal |

Le rôle est vérifié côté serveur (`requireAuth`, `requireAdmin`) avant tout appel SSH :
401 sans identification valide, 403 si le rôle est insuffisant. Détails : `docs/matrice-des-roles.md`.
Contrat des routes : `docs/contrat-api.md`.

## Sécurité mise en place

- SSH v2 vers le switch, validation des entrées (anti-injection de commandes)
- Nginx : `server_tokens off`, HTTPS TLS 1.2/1.3, redirection HTTP vers HTTPS
- Express : `helmet`, `x-powered-by` désactivé, `express-rate-limit` (60 req/min/IP)
- Journal d'audit (`audit.log`, non versionné)
- Secrets uniquement dans `.env`

## Limites connues et améliorations prévues

- L'authentification utilise les en-têtes `x-user` / `x-pass` et les mots de passe sont comparés en clair. Mots de passe hachés (bcrypt), session serveur avec cookie
  HttpOnly/Secure/SameSite, protection CSRF.
- Le client SSH autorise des algorithmes anciens (`diffie-hellman-group14-sha1`, AES-CBC/CTR)
  requis par l'image IOS du 2960 de TP. À ne pas reproduire en production.
- Le certificat HTTPS est auto-signé.

## Remise en état après essais

Le port de test Fa0/10 doit revenir en VLAN 10, activé. Ne pas enregistrer les changements
de test dans la configuration de démarrage.

## Structure

```
server.js          API Express + client SSH + journal
public/            tableau de bord (index.html, style.css)
nginx/             configuration du reverse proxy
docs/              contrat API, matrice des rôles, plan IP, recette
.env.example       modèle de configuration (sans secret)
```