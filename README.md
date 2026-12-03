<p align="center">
  <img src="docs/assets/banner.png" alt="J.A.R.V.I.S. - votre assistant personnel. Il écoute, il parle, il agit." width="880">
</p>

# J.A.R.V.I.S.

Assistant personnel vocal pour Windows : une interface holographique plein écran, une voix de majordome, et un cerveau qui agit réellement sur le PC (applications, fichiers, rappels, domotique).

> **État du projet : version 0.4.1, pré-version.** L'application s'installe, se configure et répond sur un PC vierge. Voir la [feuille de route](docs/ROADMAP.md) pour ce qui est vérifié et ce qui reste à faire.

## Ce que fait JARVIS

- **Il écoute et il parle.** Dites « Jarvis », puis votre demande. Il répond à voix haute, en français.
- **Il agit.** Ouvrir une application, retrouver un fichier, lancer une commande, tenir votre liste de choses à faire, régler une alarme.
- **Il affiche.** Panneaux, tableaux et applications holographiques dans une interface inspirée du cinéma.
- **Il s'étend.** Maison connectée (Home Assistant), second PC piloté à distance, téléphone : chaque intégration est optionnelle et reste éteinte tant qu'elle n'est pas configurée.

## Installation

1. Téléchargez `JARVIS-Setup-x.y.z.exe` depuis la page des versions (ou `JARVIS-Portable-x.y.z.exe`, qui se lance sans installation).
2. Lancez-le. L'installation se fait en un clic, sans droits administrateur.
3. Au premier démarrage, un assistant vous guide pas à pas. **Rien n'est obligatoire**, chaque étape peut être passée.

| Étape | Ce qui s'y passe |
|---|---|
| **Bienvenue** | Ce que vous voulez faire sur ce PC : installer JARVIS, rejoindre un JARVIS existant, ou en faire un connecteur |
| **Vous** | Votre prénom et la façon dont JARVIS s'adresse à vous |
| **La voix** | Choix de la voix, avec un bouton pour l'écouter. Pour Fish Audio ou ElevenLabs : un lien pour obtenir la clé, et un essai immédiat qui dit si elle fonctionne |
| **Le cerveau** | Mode gratuit, ou votre abonnement Claude |
| **Installation** | JARVIS installe lui-même tout ce qu'il lui faut et vérifie votre matériel |

### Ce que l'assistant installe et vérifie pour vous

Vous n'avez aucun outil à installer vous-même.

- **Le cerveau** (OpenCode, environ 120 Mo) : téléchargé et démarré automatiquement.
- **L'oreille** (reconnaissance de la parole Whisper et son modèle, environ 65 Mo) : téléchargée automatiquement, avec les bibliothèques Microsoft nécessaires si elles manquent.
- **Le microphone** : détecté, avec un niveau sonore pour voir qu'il vous entend. S'il est bloqué par Windows, un lien ouvre directement le bon réglage.
- **La reconnaissance vocale de Windows en français** : vérifiée, avec un lien vers les langues si elle manque.

Sans connexion internet au premier démarrage, vos réglages sont enregistrés et JARVIS reprend seul les téléchargements au démarrage suivant.

Configuration requise : Windows 10 ou 11 en 64 bits, une connexion internet.

## Plusieurs PC

Le même installateur sert aux trois rôles. Le choix se fait sur le premier écran de l'assistant.

| Rôle | Ce que fait ce PC |
|---|---|
| **JARVIS principal** | JARVIS complet : le cerveau, la mémoire, les listes. C'est lui le « serveur » auquel les autres se relient |
| **Poste client** | Un écran, un micro et une voix de plus pour le JARVIS principal. Rien n'est dupliqué : même cerveau, même mémoire |
| **Connecteur** | Pas d'écran JARVIS. Le PC se laisse piloter par le JARVIS principal : ouvrir une application, voir l'écran, contrôler la lecture, lire son état |

### Relier un PC

1. Sur le JARVIS principal, dites « Jarvis, appaire un appareil ». Un code à huit chiffres s'affiche, valable dix minutes.
2. Sur le PC à relier, lancez JARVIS, choisissez « Rejoindre un JARVIS existant » ou « Connecteur ». Il trouve le JARVIS principal sur le réseau.
3. Tapez le code. C'est relié.

Aucun fichier, aucune clé, aucune adresse à manipuler. Si la recherche automatique échoue (réseau qui filtre la diffusion), l'adresse du JARVIS principal est affichée avec le code et peut être saisie à la main.

### Mac et Linux

Un Mac ou un PC Linux se relie comme connecteur, y compris un serveur sans écran. Dans son terminal :

```sh
curl -fsSL https://github.com/Obywne/jarvis-assistant/releases/latest/download/install.sh | sh
```

Le script n'utilise pas les droits administrateur. Il installe le connecteur dans `~/.jarvis-connector` (et Node, s'il manque), trouve votre JARVIS principal, vous demande le code d'appairage, puis fait démarrer le connecteur avec votre session. Chaque fichier téléchargé est comparé à son empreinte.

JARVIS peut alors y ouvrir une application, un fichier ou une page, voir l'écran, piloter la lecture et le volume, et lire l'état de la machine. Pour le retirer : `~/.jarvis-connector/jarvis-connector uninstall`.

Pour parler à JARVIS depuis un Mac ou un Linux, passez par le navigateur (voir « Accès à distance ») : l'interface complète n'existe pour l'instant que sous Windows.

### Gérer les postes reliés

| Vous dites | Effet |
|---|---|
| « Jarvis, quels postes sont reliés ? » | La liste : postes clients, connecteurs, et celui qu'il pilote par défaut |
| « Jarvis, pilote le poste … » | Choisit le connecteur visé quand il y en a plusieurs |
| « Jarvis, retire le poste … » | Oublie un connecteur |
| « Jarvis, renouvelle la clé d'accès » | Révoque d'un coup tous les postes clients et tous les liens de navigateur déjà donnés |

### Réseau et sécurité

- Par défaut, JARVIS n'écoute que sur [Tailscale](https://tailscale.com) s'il est installé, sinon sur rien. Il ne s'ouvre au réseau local qu'au premier appairage.
- **Pare-feu de Windows.** Sans autorisation, Windows bloque en silence les autres appareils. Au moment d'ouvrir un accès, JARVIS demande donc à Windows de l'autoriser (vous confirmez). La règle est la plus étroite possible : ce programme seul, ses seuls ports, et seulement les appareils du même réseau local ou de votre Tailscale. Elle n'ouvre rien vers internet.
- **Tout est chiffré sur le réseau local.** Chaque poste a son certificat ; à l'appairage, l'autre poste le retient et n'accepte plus que lui. Quelqu'un sur le même Wi-Fi ne peut ni lire les échanges, ni se faire passer pour votre JARVIS.
- Le code ne sert qu'une fois et s'annule après cinq erreurs. Ses deux derniers chiffres sont liés au certificat du JARVIS principal : le poste qui rejoint les vérifie avant d'envoyer quoi que ce soit. Le JARVIS principal ne répond aux recherches que pendant qu'un code est en cours.
- Un connecteur ne reçoit que la clé de son propre agent, jamais la clé de contrôle du JARVIS principal. Il n'exécute pas de commandes arbitraires : seulement des actions précises.
- Sur Tailscale, la liaison existante est conservée : Tailscale chiffre déjà tout de bout en bout.

### Serveur sans écran

Pour faire tourner le JARVIS principal sur une machine toujours allumée, sans interface : `npm run build:core` produit `out/core/jarvis-core.cjs`, à lancer avec Node 20 ou plus récent (variables `JARVIS_DATA`, `JARVIS_BIND`, `JARVIS_PORT`). Usage avancé, sans installateur pour l'instant.

## Accès à distance

JARVIS se pilote aussi depuis un navigateur : téléphone, tablette, autre ordinateur (Windows, Mac ou Linux), sans rien y installer. Dites « Jarvis, ouvre l'accès à distance » : une fenêtre vous guide pas à pas et affiche un code QR à scanner avec le téléphone.

| Où | Comment |
|---|---|
| **À la maison** (même réseau) | Lien chiffré avec le certificat de votre PC. Au premier accès, le navigateur affiche un avertissement : « Paramètres avancés », puis « Continuer » |
| **Partout** | Par [Tailscale](https://tailscale.com), gratuit. La fenêtre vous accompagne : elle installe Tailscale sur le PC (installateur officiel, signature vérifiée), ouvre la page de création de compte et de connexion, vous indique l'application à installer sur le téléphone, puis affiche le code à scanner. Elle détecte seule chaque étape franchie |

JARVIS n'est jamais exposé directement sur internet. Les liens contiennent votre clé d'accès : ne les partagez pas.

## Mises à jour

JARVIS se met à jour tout seul. Il vérifie au démarrage puis régulièrement, télécharge la nouvelle version en fond (son empreinte est contrôlée) et l'installe à la fermeture suivante. Pour l'installer tout de suite : « Jarvis, installe la mise à jour ».

La version portable ne se met pas à jour seule : retéléchargez-la.

## Le cerveau

JARVIS s'appuie sur [OpenCode](https://opencode.ai), qu'il installe et pilote lui-même.

| Mode | Ce qu'il faut | Résultat |
|---|---|---|
| **Gratuit** (par défaut) | Rien, aucun compte | JARVIS répond avec les modèles gratuits d'OpenCode |
| **Claude** (optionnel) | Votre propre abonnement Claude | Réponses nettement plus fines |

Pour relier un abonnement Claude : cochez la case dans l'assistant de démarrage, ou dites plus tard « Jarvis, relie mon abonnement Claude ». Une fenêtre vous guide pour vous connecter dans votre navigateur.

## La voix

| Voix | Ce qu'il faut | Résultat |
|---|---|---|
| **La voix de JARVIS** (recommandée) | Une clé Fish Audio, gratuite | Sa voix française, grave et posée, avec son réglage : débit lent, timbre descendu, légère réverbération |
| **Voix standard** | Rien | Voix françaises Microsoft. « Henri Grave » est la plus proche |
| **ElevenLabs** | Une clé ElevenLabs | Voix très naturelles, à choisir parmi celles de votre compte |

La voix de JARVIS est proposée en premier dans l'assistant de démarrage. À tout moment, dites « Jarvis, règle ta voix » : une fenêtre vous guide pas à pas (créer le compte, créer la clé, la coller), puis l'essaie pour de bon. Si la clé est refusée, elle vous le dit franchement au lieu de basculer en silence sur une autre voix, et rien n'est changé.

## Vos données restent chez vous

- Tout est stocké sur votre PC, dans `%LOCALAPPDATA%\Jarvis`.
- Vos clés ne quittent jamais la machine et ne sont jamais écrites dans ce dépôt.
- Les réglages propres à votre installation vivent dans un seul fichier, `jarvis.config.json`. Un modèle commenté est fourni : [`jarvis.config.example.json`](jarvis.config.example.json).

## Raccourcis utiles

| Raccourci | Effet |
|---|---|
| `Ctrl` + `Maj` + `J` | Afficher ou masquer JARVIS |
| `Alt` + `Espace` | Arrêt d'urgence (coupe la réponse en cours) |
| `F11` ou `Échap` | Quitter le plein écran |
| `Ctrl` + `Maj` + `A` | Poser une question sur une zone de l'écran |

## Développement

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent, Windows.

```bash
npm install
npm run dev        # lance l'application en mode développement
npm run typecheck  # vérifie les types
npm run build      # compile dans out/
npm run dist            # produit l'installateur dans release/
npm run build:connector # produit le connecteur macOS et Linux dans out/connector/
```

### Organisation du code

| Dossier | Rôle |
|---|---|
| `src/main` | Processus principal : session du cerveau, voix, outils, intégrations |
| `src/renderer` | Interface (React, Three.js) et assistant de premier démarrage |
| `src/preload` | Pont sécurisé entre l'interface et le processus principal |
| `src/core` | Configuration, et cœur sans écran pour un usage serveur |
| `src/shared` | Types et catalogue des compétences |
| `agent` | L'agent du rôle « connecteur » sous Windows, embarqué dans l'application |
| `src/connector`, `connector` | Le connecteur pour macOS et Linux, et son script d'installation |

Les points d'entrée à connaître :

- `src/core/config.ts` : toute la configuration d'une installation, vierge par défaut.
- `src/main/setup.ts` : l'assistant de premier démarrage.
- `src/main/brain.ts` : installation et démarrage du cerveau.
- `src/main/prereq.ts` : les autres prérequis (reconnaissance de la parole, bibliothèques).
- `src/main/pairing.ts` : appairage par code et recherche sur le réseau local.
- `src/main/connector.ts` : le rôle « connecteur ».
- `src/main/session.ts` : la conversation, les consignes, la chaîne de modèles.

## Sécurité

JARVIS est un assistant qui **agit** : il lance des applications et des commandes sur votre PC à partir de ce qu'il comprend. À savoir avant de l'installer :

- **Il peut se tromper, ou être trompé.** Un contenu piégé (une page web, un mail, un document qu'on lui fait lire) peut tenter de lui faire exécuter une action. N'installez JARVIS que sur un PC qui est le vôtre, et relisez ce qu'il propose avant toute action sensible.
- **Ce qu'il télécharge est vérifié.** Le cerveau, la reconnaissance de la parole et son modèle sont comparés à une empreinte inscrite dans le code ; un fichier altéré est refusé. Le composant Microsoft éventuel n'est lancé que si sa signature Microsoft est valide.
- **Les échanges entre vos PC sont chiffrés** (voir « Plusieurs PC »).
- **L'exécutable n'est pas signé.** Windows SmartScreen peut afficher un avertissement au premier lancement : « Informations complémentaires », puis « Exécuter quand même ». Ne téléchargez JARVIS que depuis la page des versions de ce dépôt.
- **Abonnement Claude.** La liaison passe par Claude Code, l'outil officiel d'Anthropic, avec votre propre compte. Assurez-vous que cet usage respecte les conditions de votre abonnement.

Pour signaler une faille : voir [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Le logiciel est fourni tel quel, sans garantie.

J.A.R.V.I.S. est un projet indépendant, sans lien avec Marvel ni Disney. Les voix proposées viennent des services tiers que vous choisissez (Microsoft, Fish Audio, ElevenLabs), avec votre propre clé et selon leurs conditions.
