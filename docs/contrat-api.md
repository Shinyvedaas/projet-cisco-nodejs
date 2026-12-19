# Contrat API

Base : `https://192.168.10.1/api` (Nginx, puis Node.js sur 127.0.0.1:3000).
Format : JSON, sauf `POST /api/export` (texte brut en téléchargement).
Limite : 60 requêtes par minute et par IP (`429` au-delà).

## Authentification actuelle

Chaque route protégée lit deux en-têtes : `x-user` et `x-pass`.
Compte inconnu ou mot de passe faux : `401`. Rôle insuffisant : `403`.
Le contrôle a lieu avant tout appel SSH.

## Routes

| Méthode | Route | Rôle | Corps / en-têtes |
|---|---|---|---|
| POST | /api/login | public | `{"username","password"}` |
| POST | /api/read | user, admin | `x-user`, `x-pass`, `{"target","type","port?"}` |
| POST | /api/write | admin | `x-user`, `x-pass`, `{"target","action", ...}` |
| GET | /api/logs | admin | `x-user`, `x-pass` |
| POST | /api/export | admin | `x-user`, `x-pass`, `{"target"}` |

`target` vaut `sw1` ou `sw2` (défaut `sw1`). Le serveur résout l'IP dans son inventaire :
le client ne fournit jamais d'adresse ni de commande IOS.

### POST /api/login

- 200 : `{"success":true,"username":"...","role":"user|admin"}`
- 401 : `{"error":"Identifiant ou mot de passe incorrect."}`

### POST /api/read

`type` : `interfaces` (show ip interface brief), `vlans` (show vlan brief),
`mac` (show mac address-table), `port_config` (show running-config interface `<port>`, champ `port` obligatoire).

- 200 : `{"success":true,"output":"..."}`
- 400 : switch invalide, type inconnu, ou nom de port invalide (regex `^[a-zA-Z0-9/.]+$`)
- 401 : identification invalide
- 500 : erreur SSH

### POST /api/write

| `action` | Champs requis | Effet IOS |
|---|---|---|
| `access_vlan` | `port`, `vlanId` | mode access, VLAN, no shutdown |
| `trunk_port` | `port`, `allowedVlans?` | mode trunk |
| `port_up` | `port` | no shutdown |
| `port_down` | `port` | shutdown |
| `port_desc` | `port`, `description` | description nettoyée |
| `create_vlan` | `vlanId`, `vlanName` | création du VLAN |
| `delete_vlan` | `vlanId` | suppression (VLAN 1 et 99 protégés) |
| `port_security` | `port` | max 1 MAC, violation restrict |
| `save_config` | aucun | write memory |

Validation : `vlanId` entier de 1 à 4094 ; nom de port par regex ; description et nom de VLAN nettoyés.

- 200 : `{"success":true,"output":"..."}`
- 400 : action inconnue, port ou VLAN invalide, tentative de supprimer le VLAN 1 ou 99
- 401 : identification invalide
- 403 : `{"error":"Accès refusé (403) : rôle Administrateur requis."}` (journalisé `REFUSÉ (403)`)
- 500 : erreur SSH

### GET /api/logs

- 200 : `{"success":true,"logs":[{"date","user","role","target","action","status"}]}` (100 entrées max, les plus récentes d'abord)
- 401, 403

### POST /api/export

- 200 : fichier `<target>-running-config.txt` (`text/plain`, en téléchargement)
- 400, 401, 403, 500

## Codes de statut

| Code | Cas |
|---|---|
| 200 | Succès |
| 400 | Requête invalide (switch, action, port, VLAN) |
| 401 | Pas d'identification valide |
| 403 | Rôle insuffisant |
| 429 | Limite de débit dépassée |
| 500 | Erreur SSH |

## Écarts connus avec le sujet

- Pas de liste de ports autorisés : l'API accepte tout port de forme valide, y compris le port de gestion Fa0/1.
- Les actions `trunk_port` et `port_security` sont exposées, alors que le sujet exclut les trunks et liaisons montantes.
- Pas de relecture de l'état après écriture, ni de 404 / 504 ; pas de délai maximal sur la session SSH.
- L'IHM utilise `x-user` / `x-pass` ; sessions, hachage et CSRF sont prévus dans la branche `fix/securite`.