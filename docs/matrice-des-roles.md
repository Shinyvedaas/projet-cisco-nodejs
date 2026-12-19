# Matrice des rôles

Deux profils applicatifs, distincts du compte SSH du switch.

| Fonction | Route | `user` | `admin` | Statut si refusé |
|---|---|:---:|:---:|---|
| Consulter interfaces, VLAN, table MAC, config d'un port | POST /api/read | oui | oui | 401 sans identification valide |
| Créer / supprimer un VLAN | POST /api/write | non | oui | 403 |
| Affecter un port à un VLAN | POST /api/write | non | oui | 403 |
| Activer / désactiver un port | POST /api/write | non | oui | 403 |
| Description, Trunk, Port-Security, write memory | POST /api/write | non | oui | 403 |
| Exporter la running-config | POST /api/export | non | oui | 403 |
| Consulter le journal | GET /api/logs | non | oui | 403 |

## Vérification côté serveur

- `requireAuth` : lit `x-user` et `x-pass`, retrouve le compte dans l'inventaire des comptes
  chargé depuis `.env`. Compte inconnu ou mot de passe faux : **401**.
- `requireAdmin` : vérifie `req.user.role === 'admin'`. Sinon : **403**, et l'événement est
  écrit dans le journal avec le statut `REFUSÉ (403)`.
- Le contrôle a lieu **avant** tout appel SSH : un refus n'envoie aucune commande au switch.
- Les identifiants SSH ne sont jamais envoyés au navigateur.

## Preuves

- 401 : compte rendu, tâche T06 (mauvais mot de passe).
- 403 : compte rendu, tâches T06 et T10 (`user` tente `create_vlan`).
- Journal des refus : compte rendu, tâche T08.