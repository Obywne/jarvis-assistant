# Feuille de route

Objectif : un JARVIS complet que n'importe qui installe en quelques clics, sans rien configurer à la main.

## Principes

- **Vierge par défaut.** Aucune donnée personnelle dans le code. Tout ce qui est propre à une installation vit dans `jarvis.config.json`, les clés dans leurs propres fichiers.
- **Rien d'obligatoire.** JARVIS répond dès l'installation, sans compte. Chaque intégration reste éteinte tant qu'elle n'est pas configurée.
- **Rien à installer à côté.** Ni Node, ni outil tiers : l'application apporte ou télécharge ce dont elle a besoin.

## Fait

### Configuration

- `src/core/config.ts` lit `%LOCALAPPDATA%\Jarvis\jarvis.config.json` : propriétaire, PC distants, Home Assistant, cœur distant, noms des machines. Fichier absent, installation vierge.
- Modèle commenté : `jarvis.config.example.json`.

### Premier démarrage et installateur

- Assistant de premier démarrage en quatre étapes (`src/renderer/setup.html`, `src/main/setup.ts`) : vous, la voix, le cerveau, l'installation. Tout est optionnel.
- Étape voix : essai réel de chaque moteur (Edge, Fish Audio, ElevenLabs) sans repli silencieux, pour dire franchement si une clé fonctionne ; liens pour obtenir les clés.
- Étape installation : prérequis installés et vérifiés un par un, avec progression (`src/main/prereq.ts`) : cerveau, Whisper et son modèle, bibliothèques Visual C++ si besoin, microphone, reconnaissance vocale de Windows en français.
- Installateur Windows NSIS en un clic, par utilisateur, sans droits administrateur, et version portable (`npm run dist`).

### Cerveau

- `src/main/brain.ts` télécharge le CLI OpenCode (paquet npm `@opencode/cli-windows-x64`, variante `baseline` pour les processeurs sans AVX2), à une version figée dans `BRAIN_VERSION`.
- Le service du cerveau démarre seul ; si son port est pris, un port libre lui est attribué.
- Sans compte, modèles gratuits d'OpenCode. Abonnement Claude optionnel, relié par Claude Code (`jarvis claude`).
- Le serveur MCP et la ligne de commande de JARVIS tournent avec le moteur de l'application (`ELECTRON_RUN_AS_NODE`) : aucun Node requis.

### Plusieurs postes

- Trois rôles avec le même installateur (`role` dans la configuration) : principal, client, connecteur.
- Appairage par code à huit chiffres (`src/main/pairing.ts`) : dix minutes, usage unique, cinq essais ; recherche du principal par diffusion UDP, réponse seulement pendant un appairage.
- Liaisons chiffrées sur le réseau local (`src/main/tls.ts`) : certificat par poste, épinglé à l'appairage, chiffres de contrôle du code liés au certificat. Liaison en clair réservée à Tailscale.
- Téléchargements vérifiés par empreinte (`src/main/verify.ts`).
- Le principal n'écoute sur le réseau local qu'à partir du premier appairage (`network.lan`), sinon Tailscale seul.
- Connecteur (`src/main/connector.ts`) : l'agent tourne avec le moteur de l'application, démarre avec Windows, icône dans la zone de notification.
- Cœur sans écran : `npm run build:core`.

Vérifié avec trois profils isolés sur une même machine : le principal donne un code ; le client le trouve seul, un mauvais code est refusé, le bon le relie, et une question posée sur le client est traitée par le cerveau du principal ; le connecteur s'appaire, son agent répond, et le principal y ouvre une application.

### Vérifié sur un profil Windows vierge (application empaquetée)

- Assistant affiché, validé, configuration écrite, relance automatique.
- Cerveau téléchargé et démarré sans intervention.
- Réponse en 6 secondes environ sur modèle gratuit.
- Outil réel par MCP : une tâche ajoutée à la liste est bien enregistrée.
- Le nom saisi dans l'assistant est connu de JARVIS.

## À faire

| Sujet | Détail |
|---|---|
| Abonnement Claude | Jouer la connexion de bout en bout avec un compte non encore relié |
| Installateur | L'exécuter sur un PC tiers (seule l'application empaquetée a été lancée) |
| Écoute vocale | L'installation automatique de Whisper (`prereq.ts`) est écrite mais **n'a pas encore été exécutée de bout en bout** : à valider sur un PC vierge, y compris le cas où les bibliothèques Visual C++ manquent |
| Reconnaissance vocale Windows | Si le français manque, l'assistant renvoie vers les réglages ; l'installation automatique de la langue reste à faire |
| Version portable | Les données restent dans le profil Windows de l'utilisateur ; un mode « tout sur la clé USB » reste à faire |
| Finition de l'exécutable | Icône et métadonnées (demande le Mode développeur Windows pour la compilation, voir ci-dessous) |
| Appellation | Les consignes disent « monsieur » ; une autre appellation passe par une consigne ajoutée, à généraliser |
| Multi-PC, réseau | Essai entre deux PC distincts fait par Tailscale : appairage par code, certificats épinglés dans les deux sens, pilotage du connecteur, refus sans clé. Constaté au passage : sans règle de pare-feu, Windows bloque bien le réseau local, d'où la règle demandée par JARVIS (voir firewall.ts). Restent à jouer : la création de cette règle (demande de Windows) et la recherche automatique sur le réseau local entre deux PC |
| Appairage | Remplacer les chiffres de contrôle par un échange authentifié par mot de passe (PAKE), pour fermer la dernière fenêtre d'interception active |
| Voix | Fenêtre « Ma voix » faite (`src/main/voice-setup.ts`). Reste à jouer un essai avec une vraie clé Fish Audio et une vraie clé ElevenLabs dans le produit |
| Multi-PC, postes clients | Tous les postes clients partagent une même clé : on ne peut pas en retirer un seul, seulement tout révoquer. Une clé par poste reste à faire |
| Serveur sans écran | Installateur (Windows et Linux) ; aujourd'hui build manuel |
| Mises à jour | Écrites (`src/main/updater.ts`), actives dès que les versions sont publiques ; à valider sur une vraie montée de version |
| Mac et Linux | Le connecteur est fait (`src/connector/unix.ts`, `connector/install.sh`) : appairage et liaison chiffrée vérifiés en le faisant tourner sous Node. **Jamais exécuté sur un vrai Mac ni un vrai Linux** : ouverture d'application, capture d'écran, lecture, service systemd et launchd restent à valider. Poste client (interface complète) pour ces systèmes : à faire |
| Accès à distance | La fenêtre guidée et ses codes QR sont faits. Reste à jouer l'installation de Tailscale et la connexion de bout en bout sur un PC qui ne l'a pas |
| Android | Application compagnon |
| Signature | Certificat de signature de code, pour supprimer l'avertissement SmartScreen |

## Notes de compilation

- `win.signAndEditExecutable` vaut `false` dans `package.json`. Sans cela, electron-builder extrait l'archive `winCodeSign`, qui contient des liens symboliques que Windows refuse de créer hors Mode développeur. Conséquence : l'exécutable n'a pas encore son icône. Pour la remettre : activer le Mode développeur de Windows, retirer ce réglage, fournir `build/icon.ico`.
- Les releases GitHub d'OpenCode (v1.x) sont une autre lignée que celle utilisée ici (2.x, distribuée par npm) : elles n'ont pas la commande `service`. Ne pas changer de source sans essai complet.

## Tester sans toucher à une installation existante

Lancer `release\win-unpacked\JARVIS.exe` avec `USERPROFILE`, `LOCALAPPDATA` et `APPDATA` redirigés vers un dossier temporaire, et le paramètre `--user-data-dir=<dossier>`. On obtient un profil vierge isolé. Ajouter `--remote-debugging-port=<port>` pour piloter la fenêtre.
