/**
 * Registre des capacités de JARVIS.
 *
 * Source unique partagée par le processus principal (il en dérive les consignes
 * données à Claude) et par l'interface (panneau « CAPACITÉS »). Ajouter une
 * capacité = ajouter une entrée ici, rien d'autre.
 *
 * `state` est honnête :
 *   - "ready"  : fonctionne tel quel, sans aucune configuration
 *   - "setup"  : demande un accès au service (identifiants, autorisation)
 */
export type SkillState = "ready" | "setup"

export type Skill = {
  id: string
  label: string
  glyph: string
  summary: string
  state: SkillState
  /** Exemples de phrases à dire. */
  examples: string[]
  /** Consignes concrètes données à Claude (recettes PowerShell, outils). */
  recipes?: string[]
  /** Ce qu'il faut pour brancher la capacité, quand `state` vaut "setup". */
  setup?: string
}

export const SKILLS: Skill[] = [
  {
    id: "system",
    label: "SYSTÈME",
    glyph: "⏻",
    summary: "Volume, veille, verrouillage, extinction, batterie, luminosité.",
    state: "ready",
    examples: ["Jarvis, monte le volume", "Jarvis, verrouille le PC", "Jarvis, il reste combien de batterie ?"],
    recipes: [
      "Volume : $w=New-Object -ComObject WScript.Shell; 1..5|%{$w.SendKeys([char]175)} (175 monter, 174 baisser, 173 couper)",
      "Verrouiller : rundll32.exe user32.dll,LockWorkStation",
      "Veille : rundll32.exe powrprof.dll,SetSuspendState 0,1,0",
      "Batterie : Get-CimInstance Win32_Battery | Select EstimatedChargeRemaining,BatteryStatus"
    ]
  },
  {
    id: "apps",
    label: "APPLICATIONS",
    glyph: "▣",
    summary: "Lancer, fermer et piloter n'importe quel logiciel installé.",
    state: "ready",
    examples: ["Jarvis, ouvre Chrome", "Jarvis, ferme Spotify", "Jarvis, quels programmes tournent ?"],
    recipes: [
      "Lancer : Start-Process 'nom.exe' - ou chercher d'abord dans le menu Démarrer : Get-ChildItem \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\" -Recurse -Filter *.lnk",
      "Fermer : Stop-Process -Name 'nom' -Force",
      "Lister : Get-Process | Where-Object MainWindowTitle | Select Name,MainWindowTitle"
    ]
  },
  {
    id: "files",
    label: "FICHIERS",
    glyph: "◰",
    summary: "Chercher, lire, créer, déplacer et ranger des fichiers.",
    state: "ready",
    examples: ["Jarvis, trouve mes factures", "Jarvis, range mon bureau", "Jarvis, ouvre mon dernier téléchargement"],
    recipes: [
      "Chercher : Get-ChildItem -Path $env:USERPROFILE -Recurse -Filter '*mot*' -ErrorAction SilentlyContinue | Select -First 20 FullName",
      "Afficher le résultat dans l'Explorateur holographique plutôt qu'en texte brut quand c'est un dossier"
    ]
  },
  {
    id: "web",
    label: "WEB",
    glyph: "◍",
    summary: "Recherches, météo, actualités, consultation de pages.",
    state: "ready",
    examples: ["Jarvis, quelle météo demain ?", "Jarvis, cherche le prix du Bitcoin"],
    recipes: [
      "Utilise tes outils de recherche web si disponibles ; sinon Invoke-RestMethod sur une API publique. Pour la meteo, utilise uniquement la commande meteo de la capacite METEO.",
      "Réponds de mémoire quand la donnée est stable, sans aller sur Internet pour rien"
    ]
  },
  {
    id: "media",
    label: "MÉDIA",
    glyph: "▶",
    summary: "Lecture, pause, piste suivante, sur n'importe quel lecteur.",
    state: "ready",
    examples: ["Jarvis, mets en pause", "Jarvis, piste suivante"],
    recipes: [
      "Touches média : $w=New-Object -ComObject WScript.Shell; $w.SendKeys([char]179) (179 lecture/pause, 176 suivant, 177 précédent)"
    ]
  },
  {
    id: "capture",
    label: "CAPTURE",
    glyph: "◳",
    summary: "Captures d'écran, presse-papiers, lecture de ce qui est affiché.",
    state: "ready",
    examples: ["Jarvis, prends une capture", "Jarvis, qu'est-ce qu'il y a dans mon presse-papiers ?"],
    recipes: [
      "Capture : Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=New-Object Drawing.Bitmap([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width,[Windows.Forms.Screen]::PrimaryScreen.Bounds.Height); [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save(\"$env:USERPROFILE\\Pictures\\capture.png\")",
      "Presse-papiers : Get-Clipboard / Set-Clipboard"
    ]
  },
  {
    id: "diag",
    label: "DIAGNOSTIC",
    glyph: "⌬",
    summary: "État de la machine, espace disque, réseau, processus lourds.",
    state: "ready",
    examples: ["Jarvis, pourquoi mon PC rame ?", "Jarvis, il me reste combien d'espace disque ?"],
    recipes: [
      "Disques : Get-PSDrive -PSProvider FileSystem | Select Name,Used,Free",
      "Processus lourds : Get-Process | Sort CPU -Descending | Select -First 8 Name,CPU,WS",
      "Réseau : Get-NetAdapter | Where Status -eq Up ; Test-Connection 1.1.1.1 -Count 2"
    ]
  },
  {
    id: "interface",
    label: "INTERFACE",
    glyph: "◈",
    summary: "Fenêtres holographiques : bloc-notes, explorateur, calculatrice, terminal, moniteur.",
    state: "ready",
    examples: ["Jarvis, ouvre le bloc-notes", "Jarvis, montre le moniteur système"],
    recipes: ["Voir la passerelle d'interface décrite plus haut (jarvis-ui)."]
  },
  {
    id: "panel",
    label: "PROJECTION",
    glyph: "◉",
    summary: "Afficher n'importe quel contenu dans une fenêtre holographique : mail, liste, relevé, extrait.",
    state: "ready",
    examples: ["Jarvis, lis-moi le dernier mail", "Jarvis, montre l'état de mes disques"],
    recipes: [
      "Projeter : return await tools.jarvis.panneau({ title, subtitle, blocks }) avec l'outil d'exécution de code",
      "Voir la règle d'affichage plus haut : tout contenu consultable se projette en plus d'être énoncé."
    ]
  },
  {
    id: "mirror",
    label: "FENÊTRES WINDOWS",
    glyph: "▤",
    summary: "Projeter n'importe quelle fenêtre Windows (Chrome, Spotify, Word) dans l'interface JARVIS.",
    state: "ready",
    examples: ["Jarvis, affiche la fenêtre Chrome", "Jarvis, montre-moi mes fenêtres ouvertes"],
    recipes: [
      'Projeter : & "<UI_CLI>" mirror "chrome" (le texte est cherché dans le titre des fenêtres)',
      'Sélecteur complet : & "<UI_CLI>" mirror',
      "C'est une projection vidéo en direct : monsieur voit la fenêtre dans JARVIS mais la pilote toujours dans la vraie fenêtre. Pour agir dessus, utilise le shell."
    ]
  },
  {
    id: "dev",
    label: "AUTO-ÉVOLUTION",
    glyph: "✦",
    summary: "Modifier son propre code : ajouter une capacité, changer l'interface, corriger un défaut.",
    state: "ready",
    examples: [
      "Jarvis, ajoute une capacité pour piloter mes lumières",
      "Jarvis, mets le texte du journal en plus grand",
      "Jarvis, tu te trompes de fenêtre quand je dis « terminal », corrige-toi"
    ],
    recipes: [
      "Le code source de JARVIS est dans le dossier du projet d'où il a été lancé (TypeScript + React + Electron).",
      "Nouvelle capacité : ajouter une entrée dans src/shared/skills.ts - elle alimente à la fois ce panneau et tes propres consignes. Mets state 'ready' seulement si ça marche sans configuration.",
      "Apparence : src/renderer/src/styles.css et les composants de src/renderer/src/ui.",
      "Fenêtres holographiques : src/renderer/src/apps. Processus principal (voix, session, passerelle) : src/main.",
      "Après TOUTE modification du code, lance obligatoirement, par le shell (seule commande de JARVIS qui y reste) : & \"<UI_SHELL>\" rebuild - cela vérifie les types, compile, puis redémarre JARVIS. Si la commande renvoie ÉCHEC, corrige les erreurs listées et relance ; rien n'est appliqué tant que ça ne compile pas.",
      "Avant de modifier un fichier, lis-le. Fais des changements ciblés, jamais de réécriture complète.",
      "Préviens monsieur en une phrase que tu vas redémarrer avant de lancer la recompilation."
    ]
  },
  {
    id: "voix",
    label: "MA VOIX",
    glyph: "♪",
    summary: "Régler la voix de JARVIS : sa voix grave (clé Fish Audio gratuite), une voix standard sans compte, ou ElevenLabs.",
    state: "ready",
    examples: ["Jarvis, règle ta voix", "Jarvis, je veux ta vraie voix", "Jarvis, aide-moi à installer ta voix"],
    recipes: [
      '& "<UI_CLI>" voix  -- ouvre la fenetre « Ma voix » : elle guide pas a pas (creer le compte et la cle, la coller, essayer) et applique la voix choisie',
      "Si monsieur demande comment avoir la vraie voix de JARVIS, ou parle de Fish Audio ou d'ElevenLabs, ouvre cette fenetre."
    ]
  },
  {
    id: "acces",
    label: "ACCÈS À DISTANCE",
    glyph: "⌁",
    summary: "Piloter JARVIS depuis un navigateur : téléphone, tablette ou autre ordinateur, à la maison ou ailleurs.",
    state: "ready",
    examples: ["Jarvis, ouvre l'accès à distance", "Jarvis, comment je te parle depuis mon téléphone ?", "Jarvis, aide-moi à installer Tailscale"],
    recipes: [
      '& "<UI_CLI>" acces  -- ouvre la fenetre d\'acces a distance : elle guide pas a pas (activer l\'acces a la maison ; installer Tailscale, creer le compte et se connecter pour l\'exterieur) et affiche les codes QR a scanner avec le telephone',
      "Si monsieur demande comment installer ou configurer Tailscale, ouvre cette fenetre : elle fait l'installation et la connexion avec lui.",
      "Ne lis jamais ces liens a voix haute (ils contiennent la cle) : dis qu'ils sont a l'ecran."
    ]
  },
  {
    id: "maj",
    label: "MISES À JOUR",
    glyph: "↻",
    summary: "JARVIS se met à jour tout seul. On peut demander où il en est, ou installer tout de suite.",
    state: "ready",
    examples: ["Jarvis, es-tu à jour ?", "Jarvis, installe la mise à jour"],
    recipes: [
      '& "<UI_CLI>" maj  -- version en cours et etat de la mise a jour',
      '& "<UI_CLI>" maj verifie  -- verifie tout de suite s\'il existe une nouvelle version',
      '& "<UI_CLI>" maj installe  -- installe la version telechargee : JARVIS se ferme et se relance (prevenir monsieur en une phrase avant)'
    ]
  },
  {
    id: "appairage",
    label: "AUTRES POSTES",
    glyph: "⇆",
    summary: "Relier un autre PC : un écran supplémentaire pour JARVIS, ou un PC à piloter (connecteur). Par un code à huit chiffres.",
    state: "ready",
    examples: ["Jarvis, appaire un appareil", "Jarvis, quels postes sont reliés ?", "Jarvis, renouvelle la clé d'accès"],
    recipes: [
      '& "<UI_CLI>" appareils  -- liste les postes relies (clients, connecteurs) et le PC pilote par defaut',
      '& "<UI_CLI>" appareils utilise "NOM"  -- choisit le PC pilote par defaut quand il y a plusieurs connecteurs',
      '& "<UI_CLI>" appareils retire "NOM"  -- oublie un connecteur',
      '& "<UI_CLI>" appareils nouvelle-cle  -- revoque d\'un coup tous les postes clients et tous les liens de navigateur (demander confirmation a monsieur avant)',
      '& "<UI_CLI>" appairage  -- ouvre un appairage : affiche un code a huit chiffres valable dix minutes, a taper sur le PC a relier',
      "Le PC a relier lance JARVIS et choisit « Rejoindre un JARVIS existant » (ecran, micro et voix de ce JARVIS) ou « Connecteur » (PC a piloter, sans ecran JARVIS).",
      "Un Mac ou un Linux se relie comme connecteur par une commande dans son terminal (voir le README, section Mac et Linux) : il demande le meme code.",
      "Un PC relie par connecteur se pilote avec les commandes remote launch, remote test, la capture de son ecran et les commandes de lecture ; pas de commande PowerShell."
    ]
  },
  {
    id: "claude",
    label: "CERVEAU CLAUDE",
    glyph: "✦",
    summary: "Relier son abonnement Claude pour un JARVIS plus fin (facultatif : sans lui, modèles gratuits).",
    state: "ready",
    examples: ["Jarvis, relie mon abonnement Claude", "Jarvis, est-ce que Claude est relié ?"],
    recipes: [
      '& "<UI_CLI>" claude  -- ouvre sur le PC la fenetre de connexion de son abonnement Claude (installe Claude Code si besoin)',
      '& "<UI_CLI>" claude etat  -- dit si son abonnement est relie'
    ]
  },
  {
    id: "remote",
    label: "PC DISTANT",
    glyph: "⇄",
    summary: "Controler un PC distant via le reseau prive : commandes, fichiers, infos systeme.",
    state: "ready",
    examples: [
      "Jarvis, quel est l'etat du PC fixe ?",
      "Jarvis, ouvre Chrome sur fix",
      "Jarvis, combien de RAM sur le PC distant ?"
    ],
    recipes: [
      '& "<UI_CLI>" remote info  -- infos systeme du PC distant',
      '& "<UI_CLI>" remote test  -- teste la connexion SSH/WinRM',
      '& "<UI_CLI>" remote launch "Opera GX"  -- ouvre une application A L\'ECRAN de FIX (nom d\'application ou de raccourci, chemin, ou URL)',
      "IMPORTANT : n'utilise jamais remote Start-Process pour une application graphique, elle tournerait dans une session invisible. Toujours remote launch.",
      '& "<UI_CLI>" remote <commande PowerShell simple>  -- execute sur le PC distant (sans guillemets imbriques)',
      'Script avec guillemets ou $ : dans un seul appel shell, ecris-le dans "$env:TEMP\\jarvis-remote.ps1" avec un here-string @\' ... \'@, puis lance & "<UI_SHELL>" remote --file "$env:TEMP\\jarvis-remote.ps1"',
      'Exemples : & "<UI_CLI>" remote Get-Process | Select -First 5  /  & "<UI_CLI>" remote Restart-Computer -Force'
    ]
  },
  {
    id: "alarms",
    label: "ALARMES",
    glyph: "◷",
    summary: "Alarmes et rappels, ponctuels ou quotidiens, posés instantanément.",
    state: "ready",
    examples: [
      "Jarvis, mets une alarme à 7 h 30 demain pour le rendez-vous dentiste",
      "Jarvis, rappelle-moi dans 20 minutes de sortir le plat",
      "Jarvis, réveille-moi tous les jours à 8 h"
    ],
    recipes: [
      "Les formulations courantes sont traitées sans toi, instantanément.",
      'Pour un cas inhabituel : & "<UI_CLI>" alarm "AAAA-MM-JJTHH:MM" "sujet" [quotidien]',
      'Lister ou effacer : & "<UI_CLI>" alarms  /  & "<UI_CLI>" alarms clear'
    ]
  },
  {
    id: "gate",
    label: "PORTAIL",
    glyph: "◫",
    summary: "Camera-sonnette du portail (BoifunCam, par Home Assistant) : alertes avec photo, direct sur le telephone ou le PC.",
    state: "ready",
    examples: ["Jarvis, montre-moi le portail", "Jarvis, qui est au portail ?", "Jarvis, envoie-moi une photo du portail"],
    recipes: [
      "« Montre-moi le portail » est traite sans toi : le direct s'ouvre sur l'appareil qui le demande.",
      'Direct : & "<UI_CLI>" portail direct telephone | portail direct pc. Photo envoyee au telephone : portail photo. Batterie : portail etat.',
      "Les detections (personne, visiteur, sonnette) arrivent seules en notification sur le telephone, avec la photo et un bouton du direct ; tu n'as rien a faire.",
      "Ouvrir le portail lui-meme (le battant) n'est pas relie : ne pretends jamais l'avoir fait."
    ]
  },
  {
    id: "todo",
    label: "À FAIRE",
    glyph: "☑",
    summary: "Liste de choses à faire : dictée avec son jour, lue, cochée, rappelée le matin par une notification.",
    state: "ready",
    examples: [
      "Jarvis, demain appeler monsieur X",
      "Jarvis, ajoute à ma liste : aller en courses samedi",
      "Jarvis, qu'est-ce que j'ai à faire aujourd'hui ?",
      "Jarvis, c'est fait pour les courses"
    ],
    recipes: [
      "Les formulations courantes sont traitées sans toi, instantanément (ajout, lecture, tâche cochée). Tu t'en occupes pour le reste : plusieurs tâches dans une phrase, une tâche à reporter, une formulation inhabituelle.",
      'Ajouter (le jour et l\'heure se disent dans le texte) : & "<UI_CLI>" todo ajoute "appeler monsieur X demain à 14h" ; une commande par tâche.',
      'Lire (numérotée, avec les échéances) : & "<UI_CLI>" todo liste. Cocher, décocher, supprimer, reporter, par numéro ou par quelques mots : & "<UI_CLI>" todo fait "les courses" | todo defait 2 | todo supprime "le garage" | todo reporte "les courses" "samedi".',
      "C'est une liste de tâches, pas l'agenda : un rendez-vous avec une heure et un lieu va dans l'agenda, une alarme qui doit sonner dans les alarmes. Si monsieur demande ce qu'il a de prévu demain, donne l'agenda et les tâches du jour.",
      "Le matin (9 h), une notification sans voix rappelle les tâches du jour et celles en retard ; une tâche qui a une heure est rappelée à cette heure."
    ]
  },
  {
    id: "calendar",
    label: "AGENDA iCLOUD",
    glyph: "▦",
    summary: "Rendez-vous du jour, de demain ou de la semaine, lus dans ton agenda iCloud (evenements recurrents compris).",
    state: "ready",
    examples: ["Jarvis, j'ai quoi aujourd'hui ?", "Jarvis, mon programme de demain", "Jarvis, ma semaine"],
    recipes: [
      "Les questions d'agenda simples sont traitees instantanement par JARVIS, sans toi : ne lis jamais les liens webcal toi-meme.",
      'Quand une question d\'agenda t\'arrive quand meme (formulee autrement, melee a autre chose), lis-le toi-meme : & "<UI_CLI>" agenda aujourd\'hui | demain | semaine | mois | a venir. Ne reponds jamais que tu ne peux pas lire l\'agenda sans avoir essaye cette commande.',
      "Agendas relies : champ « feeds » de %LOCALAPPDATA%\\Jarvis\\icloud.json. Si monsieur colle un nouveau lien webcal://, ajoute-le a ce tableau (sans retirer les autres)."
    ]
  },
  {
    id: "mail",
    label: "MAILS",
    glyph: "✉",
    summary: "Consulter, rechercher et envoyer des mails via Gmail.",
    state: "ready",
    examples: [
      "Jarvis, j'ai des mails ?",
      "Jarvis, lis mon dernier mail",
      "Jarvis, envoie un mail a Paul pour lui dire que je serai en retard"
    ],
    recipes: [
      "Lecture des mails : utilise les outils MCP Gmail (search_threads, get_thread, get_message)",
      "Envoi de mail : cree un brouillon avec create_draft, montre-le dans un panneau, et demande confirmation avant d'envoyer",
      "Reponse a un mail : passe replyToMessageId dans create_draft",
      "Adresse de l'utilisateur : celle du compte Gmail relie (ou le champ owner.email de la configuration)"
    ]
  },
  {
    id: "notes",
    label: "NOTES",
    glyph: "✎",
    summary: "Prendre des notes dans le bloc-notes integre, ou sauvegarder sur disque.",
    state: "ready",
    examples: ["Jarvis, note cette idee", "Jarvis, sauvegarde mes notes"],
    recipes: [
      'Ouvrir le bloc-notes avec du texte : jarvis notepad --text "contenu"',
      "Sauvegarder sur disque : l'utilisateur peut utiliser Ctrl+S dans le bloc-notes, ou demander a Claude de sauvegarder via saveText"
    ]
  },
  {
    id: "weather",
    label: "METEO",
    glyph: "◌",
    summary: "Meteo instantanee n'importe ou dans le monde, aujourd'hui ou jusqu'a 6 jours.",
    state: "ready",
    examples: ["Jarvis, quel temps fait-il ?", "Jarvis, quel temps demain a l'ile de Re ?", "Jarvis, va-t-il pleuvoir samedi a Lyon ?"],
    recipes: [
      "La meteo est traitee instantanement, sans passer par le modele.",
      '& "<UI_CLI>" meteo demain a Lyon  -- lieu et jour en langage naturel, lieu par defaut si aucun',
      "N'utilise jamais wttr.in ni une autre source pour la meteo : passe toujours par cette commande."
    ]
  },
  {
    id: "vision",
    label: "VISION",
    glyph: "◎",
    summary: "Capture l'ecran et analyse ce qui est affiche via Claude Vision.",
    state: "ready",
    examples: ["Jarvis, regarde mon ecran", "Jarvis, qu'est-ce que tu vois ?", "Jarvis, lis ce qui est affiche"],
    recipes: [
      '& "<UI_CLI>" vision  -- capture l\'ecran en JPEG base64',
      "Pour analyser : envoie l'image en base64 au modele avec une question"
    ]
  },
  {
    id: "scenes",
    label: "MODES / SCENES",
    glyph: "◆",
    summary: "Presets d'ambiance : travail, repos, gaming, nuit, presentation.",
    state: "ready",
    examples: ["Jarvis, mode travail", "Jarvis, mode gaming", "Jarvis, active la scene nuit"],
    recipes: [
      "Les modes sont traites instantanement : 'mode travail', 'mode repos', 'mode gaming', 'mode nuit', 'mode presentation'.",
      '& "<UI_CLI>" mode travail  -- active un mode via la passerelle'
    ]
  },
  {
    id: "clipboard",
    label: "PRESSE-PAPIERS",
    glyph: "◫",
    summary: "Historique des 50 derniers copier-coller, recherche par mot-cle.",
    state: "ready",
    examples: ["Jarvis, qu'est-ce que j'ai copie ?", "Jarvis, cherche dans mon presse-papiers"],
    recipes: [
      '& "<UI_CLI>" clipboard  -- affiche l\'historique',
      '& "<UI_CLI>" clipboard mot-cle  -- recherche dans l\'historique'
    ]
  },
  {
    id: "watchdog",
    label: "SURVEILLANCE",
    glyph: "◬",
    summary: "Veille sur des URLs ou services et alerte si changement ou panne.",
    state: "ready",
    examples: ["Jarvis, surveille ce site", "Jarvis, des alertes ?"],
    recipes: [
      '& "<UI_CLI>" watch  -- liste les surveillances actives',
      '& "<UI_CLI>" watch alerts  -- affiche les alertes recentes'
    ]
  },
  {
    id: "dictation",
    label: "DICTEE",
    glyph: "◖",
    summary: "Mode dictee : transcription continue vers le bloc-notes.",
    state: "ready",
    examples: ["Jarvis, active la dictee", "Jarvis, arrete la dictee"],
    recipes: [
      "La dictee est traitee instantanement : 'active la dictee' pour commencer, 'arrete la dictee' pour finir.",
      "Chaque segment transcrit est ajoute au bloc-notes automatiquement."
    ]
  },
  {
    id: "dashboard",
    label: "TABLEAU DE BORD",
    glyph: "◧",
    summary: "Briefing matinal : heure, meteo, systeme, statut JARVIS.",
    state: "ready",
    examples: ["Jarvis, ouvre le tableau de bord", "Jarvis, briefing"],
    recipes: [
      '& "<UI_CLI>" dashboard  -- ouvre le tableau de bord',
      "Affiche l'heure, la meteo, les metriques systeme et le statut du cerveau."
    ]
  },
  {
    id: "globe",
    label: "GLOBE",
    glyph: "◐",
    summary: "Globe holographique 3D : n'importe quel lieu du monde, son heure locale et sa meteo.",
    state: "ready",
    examples: ["Jarvis, montre-moi Tokyo", "Jarvis, quelle heure est-il a New York ?", "Jarvis, ou se trouve le Perou ?"],
    recipes: [
      "Les formulations courantes sont traitees instantanement.",
      '& "<UI_CLI>" globe "Reykjavik"  -- centre le globe sur un lieu (heure locale + meteo)'
    ]
  },
  {
    id: "mobile",
    label: "JARVIS MOBILE",
    glyph: "▯",
    summary: "Piloter JARVIS depuis l'iPhone, partout, via Tailscale : ordres, reponses, panneaux, voix.",
    state: "ready",
    examples: ["Jarvis, donne-moi le lien mobile"],
    recipes: [
      '& "<UI_CLI>" mobile  -- renvoie l\'adresse privee a ouvrir dans Safari sur l\'iPhone (Tailscale actif)',
      "Le lien contient une cle secrete : ne le montre qu'a monsieur, jamais dans un mail a un tiers.",
      'Ce qui a change dans les dernieres mises a jour (« quoi de neuf ? », « qu\'est-ce qui a change ? ») : & "<UI_CLI>" nouveautes   (panneau affiche + texte ; resume-le en une ou deux phrases). Les memes notes sont dans les reglages de l\'appli, partie Nouveautes.'
    ]
  },
  {
    id: "briefing",
    label: "BRIEFING",
    glyph: "☀",
    summary: "Point de la journee : meteo, agenda, mails importants, colis, PC fixe. Automatique le matin a votre retour.",
    state: "ready",
    examples: ["Jarvis, briefing", "Jarvis, fais-moi le point de la journee"],
    recipes: ["Traite instantanement par JARVIS. Passerelle : & \"<UI_CLI>\" briefing"]
  },
  {
    id: "parcels",
    label: "COLIS",
    glyph: "▧",
    summary: "Suivi des colis d'apres les mails des transporteurs et marchands, alerte le jour de livraison.",
    state: "ready",
    examples: ["Jarvis, ou en sont mes colis ?", "Jarvis, j'ai une livraison aujourd'hui ?"],
    recipes: ["Traite instantanement. Passerelle : & \"<UI_CLI>\" colis"]
  },
  {
    id: "mailsummary",
    label: "RESUME DES MAILS",
    glyph: "✉",
    summary: "Les mails importants du jour (onglet Principal, sans pubs). Envoye sur l'iPhone chaque soir a 19 h.",
    state: "ready",
    examples: ["Jarvis, resume de mes mails", "Jarvis, mails importants du jour"],
    recipes: ["Traite instantanement. Passerelle : & \"<UI_CLI>\" mails [heures]"]
  },
  {
    id: "notify",
    label: "NOTIFICATIONS TELEPHONE",
    glyph: "◔",
    summary: "Alertes dans l'appli JARVIS du telephone quand monsieur n'est pas devant le PC (sans voix : une notification, pas une phrase dite).",
    state: "ready",
    examples: ["Jarvis, envoie-moi une notification pour me rappeler le pain"],
    recipes: [
      '& "<UI_CLI>" notify "message"  -- affiche une notification sur le telephone (la reponse dit si elle est affichee ou en attente)',
      '& "<UI_CLI>" notify  -- donne l\'adresse du secours ntfy (secrete : ne la montrer qu\'a monsieur)'
    ]
  },
  {
    id: "sentinel",
    label: "SENTINELLE",
    glyph: "◉",
    summary: "Surveillance webcam de ce PC pendant l'absence : photo envoyee sur le telephone au moindre mouvement.",
    state: "ready",
    examples: ["Jarvis, active la sentinelle", "Jarvis, je pars", "Jarvis, desactive la sentinelle"],
    recipes: [
      "Traite instantanement. Passerelle : & \"<UI_CLI>\" sentinelle on|off [ici|fix|partout]",
      "Savoir si elle est armee, sans rien changer : & \"<UI_CLI>\" sentinelle etat. Une sentinelle armee le reste apres un redemarrage de JARVIS."
    ]
  },
  {
    id: "homeassistant",
    label: "MAISON (HOME ASSISTANT)",
    glyph: "⌂",
    summary: "Piloter les equipements de Home Assistant : lumieres, prises, volets, portail (avec confirmation).",
    state: "ready",
    examples: ["Jarvis, ouvre le portail", "Jarvis, eteins la lumiere du salon", "Jarvis, etat de la maison", "Jarvis, est-ce que le portail est ferme ?"],
    recipes: [
      "Les formulations courantes sont traitees instantanement.",
      '& "<UI_CLI>" ha liste  -- toutes les entites ; & "<UI_CLI>" ha on|off|open|close|toggle <entity_id>',
      "Portail, serrures et garage : tu ne peux pas les actionner toi-meme, seul monsieur confirme a la voix."
    ]
  },
  {
    id: "calendaradd",
    label: "AJOUTER UN RENDEZ-VOUS",
    glyph: "✚",
    summary: "« Ajoute dentiste mardi a 14 h a Lyon » : cree l'evenement dans Google Agenda ; « annule » juste apres pour le retirer.",
    state: "ready",
    examples: ["Jarvis, ajoute dentiste mardi a 14 h a Lyon", "Jarvis, note reunion le 12 novembre a 10 h", "Jarvis, annule"],
    recipes: ["Traite instantanement. Pour un cas que JARVIS ne comprend pas, utilise tes outils Google Agenda."]
  },
  {
    id: "netguard",
    label: "GARDIEN DU WI-FI",
    glyph: "◎",
    summary: "Recense les appareils du reseau de la maison et previent a chaque appareil inconnu.",
    state: "ready",
    examples: ["Jarvis, qui est connecte au Wi-Fi ?", "Jarvis, approuve les nouveaux appareils", "Jarvis, l'appareil 192.168.1.42 c'est la console"],
    recipes: ["Traite instantanement. Analyse toutes les 10 minutes."]
  },
  {
    id: "interpreter",
    label: "INTERPRETE",
    glyph: "文",
    summary: "Traduction parlee dans 9 langues (bouton « Interprete » sur l'iPhone, ou « traduis ... en espagnol »).",
    state: "ready",
    examples: ["Jarvis, traduis ou est la gare en anglais", "Jarvis, comment dit-on merci beaucoup en japonais ?"],
    recipes: ["Traite instantanement (service MyMemory)."]
  },
  {
    id: "voice",
    label: "VOIX DE JARVIS",
    glyph: "◖",
    summary: "Trois voix synthetiques au choix (Henri, Remy, Henri grave). Aucune imitation d'une personne reelle.",
    state: "ready",
    examples: ["Jarvis, change de voix", "Jarvis, voix Remy"],
    recipes: ["Traite instantanement."]
  },
  {
    id: "protocols",
    label: "PROTOCOLES",
    glyph: "◆",
    summary: "Sequences en une phrase : soiree (fix + Discord + jeu), dodo (veille, nuit, sourdine, sentinelle), depart, retour.",
    state: "ready",
    examples: ["Jarvis, protocole soiree", "Jarvis, protocole dodo", "Jarvis, protocole depart", "Jarvis, quels protocoles ?"],
    recipes: ["Traite instantanement."]
  },
  {
    id: "clips",
    label: "CLIP INSTANTANE",
    glyph: "●",
    summary: "« Clippe ca » : les 40 dernieres secondes de la partie sur le PC fixe (Videos, JARVIS Clips). Image seule, sans le son.",
    state: "ready",
    examples: ["Jarvis, clippe ca", "Jarvis, enregistre la derniere action"],
    recipes: ["Traite instantanement. Memoire active seulement pendant une partie."]
  },
  {
    id: "fixhealth",
    label: "SANTE DU PC FIXE",
    glyph: "♨",
    summary: "Temperature et charge de la RTX 4080, processeur, memoire ; alerte a 85 degres ; maximum dans le bilan du dimanche.",
    state: "ready",
    examples: ["Jarvis, temperature du PC fixe", "Jarvis, ma carte graphique chauffe ?"],
    recipes: ["Traite instantanement."]
  },
  {
    id: "fixremote",
    label: "TELECOMMANDE DU PC FIXE",
    glyph: "◉",
    summary: "Pause, piste, volume du PC fixe et micro Discord, sans quitter le jeu.",
    state: "ready",
    examples: ["Jarvis, mets pause sur fix", "Jarvis, monte le son du PC fixe", "Jarvis, coupe mon micro Discord"],
    recipes: ["Traite instantanement. Le micro Discord exige le raccourci global Ctrl+Maj+M dans Discord."]
  },
  {
    id: "journal",
    label: "JOURNAL DE BORD",
    glyph: "✎",
    summary: "Chaque soir a 20 h, la journee est notee : agenda, mails, jeu, colis.",
    state: "ready",
    examples: ["Jarvis, qu'est-ce que j'ai fait hier ?", "Jarvis, ma journee de mardi"],
    recipes: ["Traite instantanement."]
  },
  {
    id: "mailreply",
    label: "REPONDRE A UN MAIL",
    glyph: "↩",
    summary: "« Reponds a Paul que... » : brouillon Gmail prepare, montre, envoye seulement apres « envoie ».",
    state: "ready",
    examples: ["Jarvis, reponds a Paul que je serai en retard", "Jarvis, envoie", "Jarvis, annule"],
    recipes: ["Traite instantanement. N'envoie JAMAIS un mail sans confirmation explicite de monsieur."]
  },
  {
    id: "digest",
    label: "RESUME VIDEO / ARTICLE",
    glyph: "▶",
    summary: "Resume d'un article ou d'une video YouTube (lien dans la phrase ou dernier lien copie).",
    state: "ready",
    examples: ["Jarvis, resume cette video", "Jarvis, resume l'article que j'ai copie"],
    recipes: ["Traite par JARVIS, qui te transmet le texte. Pour YouTube, seuls la description et les sous-titres publics sont utilises, sans contourner les protections du site."]
  },
  {
    id: "prices",
    label: "SURVEILLANCE DE PRIX",
    glyph: "↘",
    summary: "Surveille le prix d'un produit (lien copie) et previent a la baisse. Les sites qui refusent les robots sont respectes.",
    state: "ready",
    examples: ["Jarvis, surveille le prix de ce produit", "Jarvis, mes surveillances de prix", "Jarvis, arrete de surveiller le prix du casque"],
    recipes: ["Traite instantanement, a partir du dernier lien copie."]
  },
  {
    id: "forge",
    label: "ATELIER (IMAGES ET VIDEOS)",
    glyph: "✦",
    summary: "Cree des images et des videos avec les IA du PC fixe : dessin, photo transformee en gardant le visage, photo animee.",
    state: "ready",
    examples: ["Jarvis, dessine un dragon sur la tour Eiffel", "(photo jointe) Transforme-moi en licorne", "Jarvis, anime la derniere creation", "Jarvis, fais une video d'un loup sous la neige"],
    recipes: [
      'Ecris toujours un prompt ANGLAIS riche (40 a 80 mots) puis : & "<UI_CLI>" creer <mode> --label "consigne de monsieur en francais" "prompt anglais"',
      "Modes : image (rien a partir de rien) ; visage --image chemin (personne transformee, visage garde ; decris-la « a man »/« a woman » sans ses traits) ; retouche --image chemin (photo reinterpretee) ; video (avec --image chemin, ou --from last pour animer la derniere creation, ou rien : JARVIS compose l'image de depart).",
      "Pour une video, decris le mouvement et la camera. Compte 15 a 40 s pour une image, 2 a 5 min pour une video : la progression s'affiche toute seule, ne la surveille pas et ne relance pas.",
      'Creations : Images\\JARVIS Creations. Liste : & "<UI_CLI>" creer liste'
    ]
  },
  {
    id: "letters",
    label: "LECTURE DE COURRIER",
    glyph: "✉",
    summary: "Photo d'un courrier depuis l'iPhone (bouton Courrier) : resume, montants, echeances et rappels.",
    state: "ready",
    examples: ["(bouton « Courrier » de la page iPhone)"],
    recipes: ["Les courriers sont dans %LOCALAPPDATA%\\Jarvis\\courrier."]
  },
  {
    id: "games",
    label: "TEMPS DE JEU",
    glyph: "◆",
    summary: "Temps de jeu sur le PC fixe (via l'agent) et bilan chaque dimanche soir.",
    state: "ready",
    examples: ["Jarvis, combien j'ai joue cette semaine ?", "Jarvis, temps de jeu ce mois-ci"],
    recipes: ["Traite instantanement, a condition que l'agent du PC fixe tourne."]
  },
  {
    id: "face",
    label: "RECONNAISSANCE FACIALE",
    glyph: "☺",
    summary: "La sentinelle reconnait monsieur et se desactive seule. 100 % local : seules des empreintes numeriques sont gardees sur ce PC.",
    state: "ready",
    examples: ["Jarvis, apprends mon visage", "Jarvis, oublie mon visage"],
    recipes: ["Traite instantanement."]
  },
  {
    id: "memory",
    label: "MEMOIRE",
    glyph: "◈",
    summary: "Retenir ce que monsieur demande (codes, rangements, preferences) et le retrouver plus tard.",
    state: "ready",
    examples: ["Jarvis, retiens que le chargeur est dans le tiroir du bureau", "Jarvis, ou est le chargeur ?", "Jarvis, oublie le code du portail"],
    recipes: [
      "Traite instantanement. Avant de dire que tu ne sais pas une information personnelle, consulte : & \"<UI_CLI>\" memoire cherche \"question\"",
      'Ajouter : & "<UI_CLI>" memoire ajoute "texte"  /  liste : & "<UI_CLI>" memoire'
    ]
  },
  {
    id: "travel",
    label: "HEURE DE DEPART",
    glyph: "➜",
    summary: "Pour les rendez-vous avec une adresse, JARVIS calcule le trajet et previent quand partir (notification avec itineraire).",
    state: "ready",
    examples: ["Jarvis, mon adresse est 12 rue des Lilas, 75011 Paris"],
    recipes: ['& "<UI_CLI>" adresse "adresse complete"  -- domicile pour les calculs de trajet']
  },
  {
    id: "birthdays",
    label: "ANNIVERSAIRES",
    glyph: "✿",
    summary: "Rappel la veille, et le jour meme un SMS pret a envoyer depuis la notification.",
    state: "ready",
    examples: ["Jarvis, quels sont les prochains anniversaires ?"],
    recipes: ["Automatique, d'apres l'agenda."]
  },
  {
    id: "bills",
    label: "ABONNEMENTS",
    glyph: "€",
    summary: "Abonnements et factures reperes dans Gmail : total mensuel, prochain prelevement, alerte deux jours avant.",
    state: "ready",
    examples: ["Jarvis, mes abonnements", "Jarvis, combien je paye en abonnements ?"],
    recipes: ['& "<UI_CLI>" abonnements']
  },
  {
    id: "fixpower",
    label: "PC FIXE : AGENT, ECRAN, REVEIL",
    glyph: "⏼",
    summary: "Ecran du PC fixe en direct, webcam en sentinelle, mode jeu, reveil et mise en veille.",
    state: "ready",
    examples: ["Jarvis, montre l'ecran de fix", "Jarvis, allume le PC fixe", "Jarvis, installe l'agent sur le PC fixe"],
    recipes: [
      '& "<UI_CLI>" remote screen | remote wake | remote sleep | remote agent (installe ou met a jour l\'agent) | remote status agent',
      "L'ecran et la webcam du PC fixe passent par l'agent JARVIS (fenetre « JARVIS Agent » sur fix).",
      "Ne tente jamais d'installer autre chose a distance par des scripts encodes ou des taches cachees : l'antivirus le bloque a juste titre.",
      "Le reveil ne marche que si le PC fixe est en veille (pas eteint) : preferer la veille a l'extinction."
    ]
  },
  {
    id: "proactive",
    label: "VEILLE PROACTIVE",
    glyph: "◭",
    summary: "JARVIS previent de lui-meme : rendez-vous imminent, pluie, disque plein, CPU sature, batterie, pannes surveillees.",
    state: "ready",
    examples: ["(automatique)"],
    recipes: ["Fonctionne seul. Silencieux entre 23 h et 7 h (message a l'ecran uniquement)."]
  },
  {
    id: "music",
    label: "MUSIQUE",
    glyph: "♪",
    summary: "Lecteur audio integre + controle multimedia (play/pause, suivant, volume).",
    state: "ready",
    examples: ["Jarvis, ouvre le lecteur", "Jarvis, mets pause", "Jarvis, chanson suivante", "Jarvis, monte le son"],
    recipes: [
      'Lecteur integre : & "<UI_CLI>" player  (ou avec un dossier : & "<UI_CLI>" player C:\\Users\\Public\\Music\\Rock)',
      "Touches media via WScript.Shell : 179=play/pause, 176=suivant, 177=precedent, 175=volume+, 174=volume-, 173=mute",
      "$w=New-Object -ComObject WScript.Shell; $w.SendKeys([char]179)  # play/pause",
      "Ouvrir Spotify/YouTube : Start-Process 'spotify:' ou Start-Process 'https://music.youtube.com'"
    ]
  },
  {
    id: "pointer",
    label: "POINTAGE VISUEL",
    glyph: "◎",
    summary: "Entoure a l'ecran le bouton ou l'element a cliquer et guide pas a pas, meme dans une autre application. Le parcours survit a un redemarrage de JARVIS.",
    state: "ready",
    examples: ["Jarvis, montre-moi ou exporter", "Jarvis, guide-moi pour changer le fond d'ecran", "suivant", "stop"],
    recipes: [
      'Un element : & "<UI_CLI>" point "Exporter" --label "Cliquez ici pour exporter" (le texte est cherche dans l\'interface Windows de la fenetre ouverte)',
      'Par coordonnees (pixels reels) : & "<UI_CLI>" point --xy 640 400 120 40 --label "ici"',
      'Guide en plusieurs etapes : ecris un JSON {"title":"...","steps":[{"find":"Fichier","label":"Ouvrez le menu Fichier"},{"find":"Exporter","label":"Puis Exporter"}]} dans "$env:TEMP\\jarvis-steps.json" puis & "<UI_CLI>" point --steps "$env:TEMP\\jarvis-steps.json"',
      'Navigation : & "<UI_CLI>" point next | prev | stop | status. L\'etape avance aussi seule quand monsieur pose le curseur sur la cible, ou quand il dit « suivant ».',
      'Carte d\'explication dessinee a cote de ce que lit monsieur : & "<UI_CLI>" note "TITRE" "explication courte" --at "mot de la page a souligner" (sans --at, la carte apparait pres du curseur). Efface avec point stop ou apres 60 s.',
      'Zone : Ctrl+Maj+A (ou & "<UI_CLI>" zone "question") laisse monsieur encadrer une partie de l\'ecran ; la capture arrive a l\'agent sous la forme [zone] + chemin PNG : lis-la avec l\'outil de lecture de fichier. Si monsieur trace un cercle avec le curseur en parlant, la zone est jointe a sa phrase de la meme facon : « ca » ou « ici » designe alors cette image.',
      "Si l'element n'est pas trouve, ouvre d'abord la bonne fenetre (une capture d'ecran peut aider)."
    ]
  },
  {
    id: "phone",
    label: "PILOTAGE DU TELEPHONE (GALAXY Z FOLD)",
    glyph: "▯",
    summary: "JARVIS agit sur le telephone de monsieur comme un doigt : ouvrir une appli, lire l'ecran, toucher, ecrire, repondre aux messages, piloter la lecture, appeler, regler alarmes, lampe, volume. Une demande marquee [téléphone] vient du Fold et concerne le telephone, sauf si monsieur nomme le PC.",
    state: "ready",
    examples: ["Jarvis, ouvre le coffre de la Tesla", "Jarvis, lance Audible et remets la lecture", "Jarvis, reponds a Julie que j'arrive", "Jarvis, mets un minuteur de 10 minutes"],
    recipes: [
      'Toutes les actions : & "<UI_CLI>" telephone <action> [arguments]. Le compte rendu revient en texte ; en cas d\'echec, lis-le et adapte-toi.',
      'Raccourcis directs, a preferer quand ils suffisent (rapides, sans lire l\'ecran) : ouvrir "Audible" | media play|pause|suivant|precedent [appli] | lecteurs | notifications | repondre <cle> "texte" | ouvrir-notif <cle> | appeler 0612345678 | sms 0612345678 "texte" | alarme 7:30 "libelle" | minuteur 600 "libelle" | lampe on|off | volume 40|plus|moins|muet | ne-pas-deranger on|off | itineraire "adresse" [--maps] | lien "https://..." | reglage wifi|internet|bluetooth|partage|luminosite|volume | etat | applis',
      'Agir dans une appli : ecran (liste numerotee des elements visibles avec leur role et leur position) puis toucher <numero ou texte> | appui-long <cible> | ecrire "texte" [--dans <cible>] [--envoyer] | defiler bas|haut|gauche|droite [--dans <cible>] | glisser x1 y1 x2 y2 | deplacer <cible> x y | retour | accueil | recents | volet | verrouiller | attendre 1.5 | revenir (ramene JARVIS au premier plan)',
      'Widget « Commandes » de l\'ecran d\'accueil (huit boutons au plus, chacun lance une phrase sans ouvrir l\'appli) : bouton liste | bouton ajouter "DODO" "Protocole dodo" (nom court en capitales, puis la phrase exacte que monsieur dirait ; un nom deja pris est remplace) | bouton retirer "DODO" | bouton depart (remet les huit d\'origine). Monsieur les regle aussi dans Reglages, partie Widgets.',
      'Voir et savoir : capture-ecran (image JPEG du telephone enregistree sur le PC, a lire avec l\'outil de lecture de fichier : pour les applis illisibles en texte, cartes, jeux, videos) | contact "maman" (numeros des contacts correspondants, avant appeler ou sms) | position (coordonnees et adresse, appli ouverte) | copier "texte" (presse-papier)',
      'LIGNE DE COMMANDE DU TELEPHONE, de loin le plus rapide quand elle est ouverte (un tiers de seconde, sans toucher l\'ecran) : telephone bascule wifi|bluetooth|donnees|avion|sombre|economie|localisation|nfc|rotation|ne-pas-deranger on|off | telephone luminosite 60 | telephone service "Voice Access" on|off (active ou coupe un service d\'accessibilite) | telephone shell "<commande Android>" pour tout le reste (settings get|put, cmd, svc, am start, am force-stop, pm list packages, dumpsys batterie ou wifi, input keyevent). Essaie-la AVANT d\'ouvrir les reglages et de toucher l\'ecran. Si elle repond « fermee », passe par l\'ecran comme d\'habitude et dis en une phrase a monsieur qu\'elle est a rouvrir. Etat : telephone shell etat. Ouverture ou reouverture, a sa demande et fenetre « Associer l\'appareil avec un code d\'association » affichee sur le telephone : telephone shell associer (lit le code a l\'ecran, associe ce PC et ouvre la ligne de commande). Ou par le cable, sans Wi-Fi ni code, telephone branche sur ce PC et « Debogage USB » actif : telephone shell armer usb. Les lignes « Debogage USB » et « Debogage sans fil » des options de developpement sont invisibles et intouchables pour toi (Android les protege des applis) : c\'est monsieur qui les touche, n\'essaie pas. Apres un redemarrage du telephone, la ligne de commande se rouvre seule a la premiere commande. Refusees d\'office : desinstaller, effacer, redemarrer, toucher au verrouillage.',
      'Pages de reglages ouvertes directement, pour ce que la ligne de commande ne fait pas : telephone reglage wifi|bluetooth|internet|partage|luminosite|batterie|localisation|applis|ne-pas-deranger|accessibilite|notifications|securite|stockage|date|langue|avion|vpn|comptes|developpeur|a-propos.',
      'NAVIGATION : le navigateur de monsieur est Waze, toujours, sauf s\'il dit « avec Maps » (telephone itineraire "adresse" --maps). « Aller chez Mamie », « rentrer maison », « on va au travail » partent du telephone sans toi quand le lieu est connu. Lieux nommes : & "<UI_CLI>" lieu liste | lieu ajoute "Mamie" "12 rue des Lilas, 75011 Paris" | lieu ajoute "Mamie" --waze (le lieu est deja enregistre dans Waze sous ce nom : ne demande alors aucune adresse) | lieu supprime "Mamie". Quand monsieur donne l\'adresse d\'un lieu (« Mamie, c\'est au... »), enregistre-la ainsi, puis lance l\'itineraire s\'il le demandait : telephone itineraire "Mamie". Maison et travail sont les deux adresses enregistrees dans Waze. Si un lieu qu\'il nomme n\'est pas connu, demande-lui s\'il est dans Waze (alors --waze) ou son adresse, une seule fois, et enregistre-le.',
      "Vitesse avant tout : ouvrir, toucher, ecrire, defiler, retour et accueil renvoient deja l'ecran obtenu apres le geste (numeros a jour) : ne relis PAS l'ecran et n'ajoute PAS d'attendre derriere. Lis l'ecran seulement au tout debut si tu ne sais pas ou tu es. Quand plusieurs actions s'enchainent sans que tu aies besoin du resultat intermediaire, mets-les dans le MEME appel, une ligne par action : chaque aller-retour de reflexion coute plusieurs secondes, les gestes eux-memes quelques dixiemes.",
      "SMS : sms <numero> \"texte\" envoie directement si monsieur a autorise les SMS directs (sinon il reste a toucher Envoyer). Pour un contact : contact <nom> puis sms. WhatsApp : si une notification de la personne est presente, repondre <cle> \"texte\" est le plus rapide ; sinon lien \"https://wa.me/33612345678?text=...\" puis toucher Envoyer.",
      "[téléphone · en voiture] : une phrase de reponse au plus, rien qui demande de regarder l'ecran ; les messages recus sont deja lus a voix haute par le telephone.",
      "Exemple Tesla : ouvrir \"Tesla\", attendre 3 (reveil de la voiture), ecran, toucher l'element du coffre (souvent « Coffre » ou « Ouvrir »), confirmer si l'appli le demande, relire l'ecran. Exemple Audible : ouvrir \"Audible\" puis media play audible (ou toucher le bouton lecture).",
      "Garde-fous : demande une confirmation orale avant d'envoyer un message ou un SMS, d'appeler, de payer, de supprimer, de deverrouiller ou demarrer la voiture, d'ouvrir les portes. Ouvrir le coffre, lancer de la musique, regler une alarme : agis directement.",
      "Ecran d'accueil (rearranger les icones) : propose d'abord le plan, puis guide monsieur avec montrer <icone> \"Deplacez-la ici\" etape par etape ; ne fais deplacer toi-meme que s'il le demande (geste fragile, beaucoup d'etapes).",
      "Si le pilotage est inactif ou le telephone injoignable, dis-le en une phrase : il faut activer « Controle des applis » dans les reglages de l'appli JARVIS, ou ouvrir l'appli.",
      "Les reponses a une demande [téléphone] sont lues sur le telephone : reste bref.",
      "REGLE DES APPLIS, voulue par monsieur, valable pour TOUTES les applis : comme sur le PC, tes actions se font en arriere-plan. Une question ou un geste qui passe par une appli (« quelle est la batterie de la Tesla ? », « ouvre le coffre », « mets ma playlist ») n'est PAS une demande de voir cette appli : il veut la reponse ou l'action, vite. Tu ne montres une appli que s'il le demande : « ouvre l'application Tesla », « affiche », « montre ».",
      'EN COULISSES (le cas normal) : telephone coulisses "Tesla" ouvre l\'appli DERRIERE le rideau de JARVIS (monsieur ne la voit pas) et renvoie son ecran ; tous les gestes suivants (toucher, ecrire, defiler, ecran) s\'y font ; telephone revenir le ramene ou il etait. Tout dans UN seul appel quand c\'est possible : lignes telephone coulisses "Tesla", telephone attendre 2, telephone ecran, telephone revenir, puis tu lis la valeur dans le compte rendu de « ecran » et tu reponds en une phrase (avec l\'hologramme si c\'est la voiture). Pour un geste : coulisses, toucher "Coffre", revenir. Termine TOUJOURS par revenir ; sans geste pendant 15 s le rideau se leve tout seul.',
      'A L\'ECRAN (seulement s\'il veut voir l\'appli, ou s\'en servir lui-meme : navigation, video, « ouvre... ») : telephone ouvrir "Waze", telephone lien, telephone itineraire.',
      "Une manipulation en plusieurs gestes qu'il redemandera (coffre de la voiture, climatisation, une playlist) : une fois reussie, propose d'en faire un scenario instantane (voir SCENARIOS), la fois suivante prendra deux secondes au lieu d'une minute."
    ]
  },
  {
    id: "holo",
    label: "HOLOGRAMMES",
    glyph: "◈",
    summary: "Le coeur de l'appli du telephone se transforme en hologramme 3D du sujet : la voiture, la maison, le PC fixe, le globe. Jusqu'a quatre valeurs reelles s'affichent autour. Tu projettes l'hologramme en meme temps que tu reponds, avec les valeurs que tu viens de lire.",
    state: "ready",
    examples: ["Jarvis, ou en est la batterie de la voiture ?", "Jarvis, etat du PC fixe", "Jarvis, etat des systemes", "Jarvis, referme l'hologramme"],
    recipes: [
      'Voiture (apres avoir lu l\'appli Tesla) : & "<UI_CLI>" holo voiture "TESLA" --niveau 78 --champ "BATTERIE=78 %|340 km" --champ "VERROUILLAGE=FERMEE" --champ "CLIMATISATION=21 °C|en marche" --champ "CHARGE=DEBRANCHEE" --actif coffre   (parties : coffre, portes, charge ; --niveau = batterie)',
      'PC fixe (avec ses vraies mesures) : & "<UI_CLI>" holo pc "PC FIXE" --niveau 62 --champ "GPU=61 °C|62 %" --champ "CPU=18 %" --champ "MEMOIRE=44 %" --champ "ATELIER=PRET" --actif gpu   (parties : gpu, cpu, ventilateurs)',
      'Maison : & "<UI_CLI>" holo maison "MAISON" --champ "LUMIERES=3 ALLUMEES" --champ "PORTAIL=FERME" --actif salon,porte   (parties : salon, chambre, porte, portail, garage)',
      'Lieu sur le globe : & "<UI_CLI>" holo globe "LYON" --lat 45.76 --lon 4.84 --champ "METEO=14 °C|ciel degage"',
      'Tous les systemes d\'un coup : & "<UI_CLI>" holo controle   ·   Refermer : & "<UI_CLI>" holo aucun',
      "Un ton par champ : ajoute !warn ou !bad a la fin (\"BATTERIE=9 %!bad\"). Quatre champs au plus, libelles courts en capitales, uniquement des valeurs que tu as reellement lues ou mesurees : jamais de valeur inventee.",
      "Projette l'hologramme dans le meme appel que la lecture des donnees (une ligne de plus), puis reponds en une phrase."
    ]
  },
  {
    id: "routines",
    label: "SCENARIOS ET ROUTINES",
    glyph: "⟳",
    summary: "Une phrase de monsieur, une suite d'actions. Un scenario instantane enchaine des gestes directs, joues en une a trois secondes sans reflexion (et meme sans le PC quand tout se passe sur le telephone). Une routine reflechie decrit ses etapes en langage naturel : tu les joues toi-meme quand la demande arrive avec la consigne [routine ...].",
    state: "ready",
    examples: ["Jarvis, cree un scenario : quand je dis mode cinema, ouvre Netflix et mets le son a trente", "Jarvis, retiens ca comme scenario coffre", "Jarvis, je pars au travail", "Jarvis, quels sont mes scenarios ?"],
    recipes: [
      'Scenario instantane (a preferer des que les gestes sont connus) : & "<UI_CLI>" scenario creer "mode cinema" --quand "soiree film" --tel "ouvrir Netflix" --tel "volume 30" --dire "Bon film, monsieur."   Les etapes se jouent dans l\'ordre ecrit.',
      'Gestes directs : --tel "<action du telephone>" (les memes que la commande telephone : coulisses <appli> pour travailler sans la montrer, revenir, ouvrir pour la montrer, toucher <libelle>, ecrire, defiler, media, volume, lampe, lien, itineraire, reglage, retour, accueil... ; toucher attend jusqu\'a 9 s que l\'element apparaisse) | --pc "<commande jarvis-ui sans le chemin>" (ex. --pc "fix launch steam") | --attendre 2 | --dire "phrase prononcee"',
      'Scenario en coulisses qui LIT une valeur et la dit, sans reflexion : & "<UI_CLI>" scenario creer "batterie tesla" --quand "batterie de la tesla" --quand "quel est le pourcentage de batterie de la tesla" --tel "coulisses Tesla" --dire "Batterie de la Tesla : [[ecran:([0-9]{1,3}) ?%]] pour cent, monsieur." --tel "revenir"   Dans --dire, [[ecran:expression reguliere]] est remplace par ce que l\'expression trouve a l\'ecran (premier groupe entre parentheses ; ecris [0-9] et non un raccourci a barre oblique) ; l\'ecran est relu jusqu\'a 7 s. Verifie l\'expression sur un vrai compte rendu de « ecran » avant d\'enregistrer.',
      'Exemple voiture : & "<UI_CLI>" scenario creer "coffre" --quand "ouvre le coffre" --quand "ouvre le coffre de la tesla" --tel "coulisses Tesla" --tel "toucher Coffre" --tel "revenir" --dire "Coffre ouvert, monsieur."  Utilise toujours le libelle exact vu a l\'ecran, jamais un numero d\'element (ils changent).',
      "Quand monsieur dit « retiens ca », « fais-en un scenario », ou te redemande une manipulation que tu viens de reussir sur le telephone : enregistre en scenario instantane les gestes exacts qui ont marche, puis dis-lui la phrase qui le declenche. Propose-le toi-meme, en une phrase, apres une manipulation de plusieurs gestes qu'il risque de redemander.",
      "Interdit en geste direct : appeler, envoyer un message, payer, deverrouiller ou demarrer la voiture, ouvrir une porte ou un portail (la commande refuse). Pour ces cas, cree une routine reflechie : tu demanderas la confirmation au moment de la jouer.",
      'Routine reflechie (quand il faut juger sur place) : & "<UI_CLI>" scenario creer "je pars au travail" --quand "je vais au boulot" --etape "telephone : itineraire vers le travail dans Waze" --etape "Tesla : lancer la climatisation depuis l\'appli Tesla"   On peut meler gestes directs et --etape : tu joues alors tout toi-meme, les gestes directs tels quels.',
      'Lister : & "<UI_CLI>" scenario liste | voir <nom> | jouer <nom> | supprimer <nom>. Les phrases declencheuses doivent etre courtes, naturelles et differentes des ordres courants ; donnes-en deux ou trois variantes avec --quand.',
      "Pour creer, demande les gestes a monsieur s'ils ne sont pas clairs, puis repete-les en une phrase avant d'enregistrer. Si tu ne connais pas les libelles a toucher, fais la manipulation une fois toi-meme (ecran, toucher...), puis enregistre ce qui a marche.",
      "Execution d'une routine reflechie : suis les etapes dans l'ordre avec les bons outils, sans redemander, puis resume en une phrase. Les garde-fous restent valables (confirmation pour un message, un appel, un paiement, deverrouiller la voiture).",
      "Si la demande dit qu'un scenario s'est arrete a une etape, termine le travail toi-meme, puis corrige le scenario (scenario creer avec le meme nom le remplace) pour que la prochaine fois passe.",
      "Une routine nommee « arrivee maison » se joue toute seule quand le telephone retrouve le Wi-Fi de la maison."
    ]
  },
  {
    id: "machines",
    label: "ORDINATEURS",
    glyph: "▣",
    summary: "JARVIS pilote plusieurs ordinateurs : le PC JARVIS (celui ou il tourne), le PC fixe (agent JARVIS), et ceux que monsieur ajoutera. Depuis le telephone, « le PC » sans precision designe le PC JARVIS ; « le fixe » le PC fixe.",
    state: "ready",
    examples: ["Jarvis, mets en pause le film sur le PC", "Jarvis, ferme Discord sur le fixe", "Jarvis, qu'est-ce qui tourne sur le fixe ?"],
    recipes: [
      'Liste et etat : & "<UI_CLI>" machines',
      "PC JARVIS : tes outils habituels (commandes, controle total, capture d'ecran) agissent directement dessus.",
      "PC fixe : les commandes jarvis remote (voir la competence du PC fixe : etat, lancement, capture, commande a distance).",
      "Ajouter une machine : la declarer dans %LOCALAPPDATA%\\Jarvis\\machines.json ({id, name, aliases, kind:\"agent\"}) ; dis a monsieur ce qu'il faut installer dessus.",
      "Une demande [téléphone] qui nomme un PC agit sur ce PC, pas sur le telephone."
    ]
  },
  {
    id: "control",
    label: "CONTROLE TOTAL DU PC",
    glyph: "⌖",
    summary: "JARVIS clique, saisit du texte, appuie sur des touches et fait defiler dans n'importe quelle application, avec l'anneau visuel avant chaque geste. Monsieur lui a donne le controle complet.",
    state: "ready",
    examples: ["Jarvis, clique sur Enregistrer", "Jarvis, ecris bonjour dans la zone de recherche", "Jarvis, appuie sur Ctrl+S", "Jarvis, fais defiler vers le bas"],
    recipes: [
      'Cliquer : & "<UI_CLI>" click "Enregistrer"  (texte cherche dans l\'interface Windows) ou click --xy 640 400 ; aussi dblclick, rightclick, move',
      'Saisir : & "<UI_CLI>" type "texte" --at "Rechercher"  (clique le champ puis colle le texte) ; sans --at, saisit la ou se trouve le curseur',
      'Touches : & "<UI_CLI>" key "ctrl+s"  (ctrl, alt, maj + lettre ou enter, tab, echap, suppr, retour, haut, bas, gauche, droite, f5...)',
      'Defiler : & "<UI_CLI>" scroll -5  (negatif = vers le bas)',
      "Methode : capture d'ecran ou point \"texte\" pour reperer, puis agis ; verifie le resultat par une nouvelle capture avant d'enchainer. Les fenetres lancees en administrateur ne repondent pas.",
      "Continuite : un guidage en cours et l'historique du chat survivent a un redemarrage ; une tache planifiee « JARVIS Watchdog » relance JARVIS en moins de 2 minutes s'il s'arrete (pour l'empecher volontairement : creer %LOCALAPPDATA%\\Jarvis\\no-watchdog.flag).",
      "Garde-fou : confirme en une phrase avant un geste irreversible (supprimer, payer, envoyer un message, valider un virement) ; le reste, agis sans demander. Alt+Espace reste l'arret d'urgence."
    ]
  }
]

export const READY_SKILLS = SKILLS.filter((s) => s.state === "ready")
