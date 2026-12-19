## Schéma

```mermaid
flowchart LR
  PC["Poste navigateur<br/>192.168.10.10"]

  subgraph VM["VM Serveur Web / Node.js (une seule machine)"]
    direction LR
    ETH0["eth0 : Web<br/>192.168.10.1"]
    NGINX["Nginx<br/>HTTPS 443"]
    NODE["API Node.js<br/>127.0.0.1:3000"]
    ETH1["eth1 : Gestion<br/>10.77.99.1"]
    ETH0 --> NGINX --> NODE --> ETH1
  end

  subgraph GEST["VLAN 99 : gestion 10.77.99.0/24"]
    SW1["SW1 (SVI Vlan99)<br/>10.77.99.11"]
    SW2["SW2 (extension)<br/>10.77.99.12"]
  end

  TEST["Poste de test<br/>Fa0/10 de SW1"]

  PC -- "HTTPS 443<br/>réseau Web isolé 192.168.10.0/24" --> ETH0
  ETH1 -- "SSH v2 (22) via Fa0/1" --> SW1
  SW1 -- "Fa0/24" --- SW2
  SW1 -- "Fa0/10" --- TEST
```

Nginx et Node.js tournent sur la même VM : le navigateur ne joint que Nginx (eth0), et Node.js écoute uniquement sur 127.0.0.1:3000. Les deux réseaux (Web et gestion) ne sont pas routés entre eux : la VM relaie uniquement les requêtes de l'API, jamais le trafic IP.