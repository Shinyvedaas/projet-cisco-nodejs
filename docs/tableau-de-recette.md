# Tableau de recette

Version testée : v1.0. Tests faits les 17 et 18/12/2026 sur SW1 (10.77.99.11).
Les tests T05 à T11 ont d'abord été faits en HTTP, puis la migration HTTPS a été validée.
Les références P.. renvoient aux captures du compte rendu.

## Essais demandés par le sujet

| ID | Essai | Résultat attendu | Résultat observé | Preuve | Verdict |
|---|---|---|---|---|---|
| R01 | Sans identification : lecture | 401 | 401 `Authentification requise ou identifiants invalides.` | CR T06 | Conforme |
| R02 | Utilisateur : lecture (VLAN, interfaces, MAC, config port) | 200 et données IOS | 200, sortie `show vlan brief` identique à IOS | CR T05, T07 | Conforme |
| R03 | Utilisateur : écriture directe (`create_vlan`) | 403, aucune commande SSH | 403 `rôle Administrateur requis`, refus journalisé | CR T06, T08, T10 | Conforme |
| R04 | Admin : création du VLAN 20 `TEST_BTS` | 200, VLAN visible dans IOS, journal | VLAN 20 visible dans `show vlan brief`, entrée `WRITE: create_vlan OK` | CR T08 | Conforme |
| R05 | Admin : suppression du VLAN 20 (remise en état) | 200, VLAN absent d'IOS | VLAN 20 absent de `show vlan brief` | CR T11 | Conforme |
| R06 | Admin : changement du VLAN de Fa0/10 (10 vers 20) | VLAN relu dans IOS, journal | Fa0/10 est en VLAN 1 (VLAN 10 inexistant) | aucune | **Non testé** |
| R07 | Admin : désactiver puis réactiver Fa0/10 | État administratif relu, gestion intacte | Actions `port_down` / `port_up` codées | aucune | **Non testé** |
| R08 | Admin : VLAN interdit ou port de gestion | 400 ou 403, aucune écriture | VLAN 1 et 99 non supprimables (400). Port Fa0/1 **non protégé** | code uniquement | **Non conforme** |
| R09 | Switch inconnu | 404 | 400 `Switch cible invalide.` | CR T10 | Écart (400 au lieu de 404) |
| R10 | Switch indisponible | 504 | Pas de délai maximal : 500 ou attente | aucune | **Non implémenté** |

## Autres tests réalisés

| ID | Essai | Résultat observé | Preuve | Verdict |
|---|---|---|---|---|
| R11 | Export de la running-config (admin) | 200, fichier `sw1-running-config.txt` téléchargé | CR T09 | Conforme |
| R12 | Journal des actions (admin) | 200, entrées READ / WRITE / REFUSÉ | CR T08 | Conforme |
| R13 | HTTPS et redirection | 301 de HTTP vers HTTPS, cadenas dans le navigateur | CR T10 | Conforme |
| R14 | En-têtes de sécurité (helmet) et limite de débit | HSTS, CSP, X-Frame-Options, `RateLimit-Limit: 60` | CR 2.1 | Conforme |
| R15 | Services après essais | `pm2` online, `nginx` active | CR T11 | Conforme |

## État final et remise en état

- VLAN 20 supprimé, config de SW1 revenue à l'état de départ pour les VLAN (T11).
- Le sujet demande Fa0/10 en VLAN 10, activé, à la fin. À faire avant la démonstration : créer le VLAN 10, mettre Fa0/10 dedans (voir `schema-et-plan-ip.md`), puis tester R06 et R07 et relire l'état dans IOS.
- Ne pas enregistrer les changements de test dans la startup-config (ne pas utiliser `save_config` pendant les essais).

## Écarts connus

Voir aussi `contrat-api.md` : pas de liste de ports autorisés, actions trunk et port-security exposées, authentification par en-têtes `x-user` / `x-pass` sans hachage, pas de relecture automatique après écriture. Ces points sont traités dans la branche `fix/securite`.