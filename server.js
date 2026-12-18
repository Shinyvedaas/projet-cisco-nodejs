// ============================================================================
// 1. IMPORTATION DES MODULES
// ============================================================================
require('dotenv').config({ path: require('path').join(__dirname, '.env') });          // Charge les variables secrètes depuis le fichier .env
const express = require('express');   // Framework web pour créer l'API HTTP (routes GET/POST)
const { Client } = require('ssh2');   // Module pour ouvrir une session SSH vers le switch Cisco
const cors = require('cors');         // Autorise les requêtes cross-origin entre le navigateur et l'API
const fs = require('fs');             // Module système de fichiers pour écrire le journal (audit.log)
const path = require('path');         // Module pour construire des chemins de fichiers compatibles Linux/Windows

// Initialisation de l'application Express
const app = express();
app.use(cors());                      // Active CORS sur toutes les routes
app.use(express.json());              // Permet de lire automatiquement le corps des requêtes au format JSON

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// 1. Masquer la signature Express (supprime l'en-tête X-Powered-By)
app.disable('x-powered-by');

// 2. Ajouter les en-têtes HTTP de sécurité (X-Content-Type-Options, X-Frame-Options, etc.)
app.use(helmet());

// 3. Protection anti brute-force / abus sur l'API (max 60 requêtes par minute par IP)
const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Trop de requêtes, veuillez patienter une minute.' }
});
app.use('/api/', apiLimiter);

// ============================================================================
// 2. CONFIGURATION DES COMPTES, SWITCHS ET ACCÈS SSH (DEPUIS .env)
// ============================================================================
// Comptes autorisés à se connecter à l'interface Web (rôle en lecture seule ou complet)
const USERS = {
    [process.env.VIEW_USER]: { password: process.env.VIEW_PASS, role: 'user' },
    [process.env.ADMIN_USER]: { password: process.env.ADMIN_PASS, role: 'admin' }
};

// Répertoire associant un nom court à l'adresse IP de gestion (VLAN 99) de chaque switch
const SWITCHES = {
    sw1: '10.77.99.11',
    sw2: '10.77.99.12'
};

// Identifiants du compte administrateur configuré sur Cisco IOS (privilège 15)
const SSH_AUTH = {
    username: process.env.SSH_USER,
    password: process.env.SSH_PASS
};

// ============================================================================
// 3. JOURNALISATION DES ACTIONS (AUDIT)
// ============================================================================
const LOG_FILE = path.join(__dirname, 'audit.log'); // Chemin complet vers le fichier de log
const actionLogs = [];                              // Tableau en mémoire pour affichage rapide dans l'IHM

/**
 * Enregistre une action dans le tableau en mémoire ET dans le fichier audit.log
 * @param {Object} entry - Contient user, role, target, action, status
 */
function addLog(entry) {
    const record = {
        date: new Date().toLocaleString('fr-FR'), // Horodatage au format français
        ...entry
    };
    actionLogs.unshift(record);                   // Ajoute l'événement en haut de la liste (le plus récent en premier)
    if (actionLogs.length > 100) actionLogs.pop();// Limite la mémoire à 100 entrées max
    fs.appendFileSync(LOG_FILE, JSON.stringify(record) + '\n'); // Écrit une ligne JSON dans audit.log
}

// ============================================================================
// 4. FONCTION DE CONNEXION SSH INTERACTIVE VERS CISCO IOS
// ============================================================================
/**
 * Ouvre une session SSH shell vers un switch Cisco et exécute une liste de commandes
 * @param {string} targetIp - Adresse IP du switch (ex: '10.77.99.11')
 * @param {string[]} commands - Tableau de commandes IOS à envoyer
 * @returns {Promise<string>} - Sortie texte brute retournée par le switch
 */
function runSshCommands(targetIp, commands) {
    return new Promise((resolve, reject) => {
        const conn = new Client(); // Crée un nouveau client SSH
        let output = '';           // Variable qui accumule la réponse texte du switch

        // Quand la connexion SSH est établie avec succès
        conn.on('ready', () => {
            // Ouvre un shell interactif (nécessaire pour enchaîner 'conf t', 'interface', etc. sur Cisco)
            conn.shell((err, stream) => {
                if (err) {
                    conn.end();
                    return reject(err);
                }

                // Quand le shell se ferme (après le 'exit'), on termine la connexion et on renvoie la sortie
                stream.on('close', () => {
                    conn.end();
                    resolve(output);
                // À chaque morceau de texte reçu du switch, on l'ajoute à la variable output
                }).on('data', (data) => {
                    output += data.toString();
                });

                // Désactive la pagination "--More--" d'IOS pour tout recevoir d'un bloc
                stream.write('terminal length 0\n');
                // Envoie chaque commande une par une suivie d'un retour à la ligne
                commands.forEach(cmd => stream.write(`${cmd}\n`));
                // Ferme proprement la session SSH sur le switch
                stream.write('exit\n');
            });
        // En cas d'erreur réseau ou d'authentification SSH
        }).on('error', (err) => {
            reject(err);
        // Paramètres de connexion SSH vers le switch
        }).connect({
            host: targetIp,
            port: 22,
            username: SSH_AUTH.username,
            password: SSH_AUTH.password,
            // Algorithmes explicites pour assurer la compatibilité avec les anciens modèles Cisco (ex: Catalyst 2960)
            algorithms: {
                kex: ['diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha256'],
                cipher: ['aes128-ctr', 'aes256-ctr', 'aes128-cbc']
            }
        });
    });
}

// ============================================================================
// 5. MIDDLEWARES DE SÉCURITÉ (AUTHENTIFICATION & RÔLES)
// ============================================================================
/**
 * Vérifie que la requête contient des en-têtes x-user et x-pass valides
 */
function requireAuth(req, res, next) {
    const username = req.headers['x-user'];
    const password = req.headers['x-pass'];
    const account = USERS[username];

    // Si l'utilisateur n'existe pas ou que le mot de passe est faux -> HTTP 401
    if (!account || account.password !== password) {
        return res.status(401).json({ error: 'Authentification requise ou identifiants invalides.' });
    }
    // Stocke les infos de l'utilisateur connecté dans req.user pour la suite
    req.user = { username, role: account.role };
    next(); // Passe à l'étape suivante
}

/**
 * Vérifie que l'utilisateur connecté possède le rôle 'admin', sinon bloque en HTTP 403
 */
function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') {
        // Trace la tentative non autorisée dans le journal d'audit
        addLog({
            user: req.user.username,
            role: req.user.role,
            target: req.body?.target || '-',
            action: req.body?.action || req.path,
            status: 'REFUSÉ (403)'
        });
        return res.status(403).json({ error: 'Accès refusé (403) : rôle Administrateur requis.' });
    }
    next(); // Autorise l'exécution de la route
}

// ============================================================================
// 6. ROUTES DE L'API
// ============================================================================

// --- Route 1 : Connexion utilisateur ---
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    const account = USERS[username];

    if (!account || account.password !== password) {
        return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
    }
    // Retourne le nom d'utilisateur et son rôle (user ou admin) au frontend
    res.json({ success: true, username, role: account.role });
});

// --- Route 2 : Consultation / Lecture seule (accessible à 'user' ET 'admin') ---
app.post('/api/read', requireAuth, async (req, res) => {
    const { target = 'sw1', type, port } = req.body;
    const targetIp = SWITCHES[target];
    if (!targetIp) return res.status(400).json({ error: 'Switch cible invalide.' });

    let commands = [];
    // Associe le type demandé à la commande IOS correspondante
    if (type === 'interfaces') commands = ['show ip interface brief'];
    else if (type === 'vlans') commands = ['show vlan brief'];
    else if (type === 'mac') commands = ['show mac address-table'];
    else if (type === 'port_config') {
        // Validation par Regex pour empêcher l'injection de commandes dans le nom du port
        if (!port || !/^[a-zA-Z0-9\/\.]+$/.test(port)) {
            return res.status(400).json({ error: 'Nom de port invalide.' });
        }
        commands = [`show running-config interface ${port}`];
    } else {
        return res.status(400).json({ error: 'Type de consultation inconnu.' });
    }

    try {
        const output = await runSshCommands(targetIp, commands);
        addLog({ user: req.user.username, role: req.user.role, target, action: `READ: ${type}`, status: 'OK' });
        res.json({ success: true, output });
    } catch (err) {
        addLog({ user: req.user.username, role: req.user.role, target, action: `READ: ${type}`, status: 'ERREUR' });
        res.status(500).json({ error: `Erreur SSH vers ${targetIp} : ${err.message}` });
    }
});

// --- Route 3 : Écriture / Modification (réservée à 'admin', sinon 403) ---
app.post('/api/write', requireAuth, requireAdmin, async (req, res) => {
    const { target = 'sw1', action, port, vlanId, vlanName, description, allowedVlans } = req.body;
    const targetIp = SWITCHES[target];
    if (!targetIp) return res.status(400).json({ error: 'Switch cible invalide.' });

    let commands = [];
    // Validation stricte des entrées utilisateur (protection anti-injection)
    const safePort = port && /^[a-zA-Z0-9\/\.]+$/.test(port);
    const safeVlan = vlanId && /^\d+$/.test(String(vlanId)) && Number(vlanId) >= 1 && Number(vlanId) <= 4094;

    // Construction de la séquence de commandes IOS selon l'action choisie
    if (action === 'access_vlan') {
        // Affecter un port en mode Access à un VLAN précis
        if (!safePort || !safeVlan) return res.status(400).json({ error: 'Port ou VLAN invalide.' });
        commands = ['configure terminal', `interface ${port}`, 'switchport mode access', `switchport access vlan ${vlanId}`, 'no shutdown', 'end'];
    } else if (action === 'trunk_port') {
        // Configurer un port en mode Trunk avec liste optionnelle de VLANs autorisés
        if (!safePort) return res.status(400).json({ error: 'Port invalide.' });
        commands = ['configure terminal', `interface ${port}`, 'switchport mode trunk'];
        if (allowedVlans && /^[0-9,]+$/.test(allowedVlans)) {
            commands.push(`switchport trunk allowed vlan ${allowedVlans}`);
        }
        commands.push('no shutdown', 'end');
    } else if (action === 'port_up') {
        // Activer un port
        if (!safePort) return res.status(400).json({ error: 'Port invalide.' });
        commands = ['configure terminal', `interface ${port}`, 'no shutdown', 'end'];
    } else if (action === 'port_down') {
        // Désactiver un port
        if (!safePort) return res.status(400).json({ error: 'Port invalide.' });
        commands = ['configure terminal', `interface ${port}`, 'shutdown', 'end'];
    } else if (action === 'port_desc') {
        // Définir une description textuelle nettoyée sur un port
        if (!safePort || !description) return res.status(400).json({ error: 'Port ou description invalide.' });
        const cleanDesc = description.replace(/[^a-zA-Z0-9_\- ]/g, '').trim();
        commands = ['configure terminal', `interface ${port}`, `description ${cleanDesc}`, 'end'];
    } else if (action === 'create_vlan') {
        // Créer un VLAN avec un nom nettoyé
        if (!safeVlan || !vlanName) return res.status(400).json({ error: 'ID VLAN ou nom invalide.' });
        const cleanName = vlanName.replace(/[^a-zA-Z0-9_\-]/g, '').trim();
        commands = ['configure terminal', `vlan ${vlanId}`, `name ${cleanName}`, 'end'];
    } else if (action === 'delete_vlan') {
        // Supprimer un VLAN tout en protégeant le VLAN 1 (défaut) et 99 (gestion)
        if (!safeVlan) return res.status(400).json({ error: 'ID VLAN invalide.' });
        if (Number(vlanId) === 1 || Number(vlanId) === 99) {
            return res.status(400).json({ error: 'Sécurité : impossible de supprimer le VLAN 1 ou 99 (gestion).' });
        }
        commands = ['configure terminal', `no vlan ${vlanId}`, 'end'];
    } else if (action === 'port_security') {
        // Activer Port-Security (1 seule adresse MAC autorisée, restriction en cas de violation)
        if (!safePort) return res.status(400).json({ error: 'Port invalide.' });
        commands = [
            'configure terminal',
            `interface ${port}`,
            'switchport mode access',
            'switchport port-security',
            'switchport port-security maximum 1',
            'switchport port-security violation restrict',
            'end'
        ];
    } else if (action === 'save_config') {
        // Sauvegarder la configuration active (running-config) dans la NVRAM (startup-config)
        commands = ['write memory'];
    } else {
        return res.status(400).json({ error: 'Action inconnue.' });
    }

    try {
        const output = await runSshCommands(targetIp, commands);
        addLog({ user: req.user.username, role: req.user.role, target, action: `WRITE: ${action}`, status: 'OK' });
        res.json({ success: true, output });
    } catch (err) {
        addLog({ user: req.user.username, role: req.user.role, target, action: `WRITE: ${action}`, status: 'ERREUR' });
        res.status(500).json({ error: `Erreur SSH vers ${targetIp} : ${err.message}` });
    }
});

// --- Route 4 : Consultation du journal des actions (réservée à 'admin') ---
app.get('/api/logs', requireAuth, requireAdmin, (req, res) => {
    res.json({ success: true, logs: actionLogs });
});

// --- Route 5 : Export de la configuration active en fichier .txt (réservée à 'admin') ---
app.post('/api/export', requireAuth, requireAdmin, async (req, res) => {
    const { target = 'sw1' } = req.body;
    const targetIp = SWITCHES[target];
    if (!targetIp) return res.status(400).json({ error: 'Switch cible invalide.' });

    try {
        const output = await runSshCommands(targetIp, ['show running-config']);
        addLog({ user: req.user.username, role: req.user.role, target, action: 'EXPORT: running-config', status: 'OK' });
        // Force le navigateur à télécharger le résultat sous forme de fichier texte
        res.setHeader('Content-Disposition', `attachment; filename="${target}-running-config.txt"`);
        res.setHeader('Content-Type', 'text/plain');
        res.send(output);
    } catch (err) {
        res.status(500).json({ error: `Erreur SSH : ${err.message}` });
    }
});

// ============================================================================
// 7. DÉMARRAGE DU SERVEUR
// ============================================================================
// Écoute uniquement sur 127.0.0.1 (boucle locale) : seul Nginx peut joindre l'API Node.js
const PORT = process.env.PORT || 3000;
app.listen(PORT, '127.0.0.1', () => {
    console.log(`Backend Node.js prêt sur le port interne ${PORT}`);
});