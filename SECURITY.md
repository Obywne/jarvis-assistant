# Sécurité

## Signaler une faille

Merci de ne pas ouvrir de ticket public pour une faille de sécurité. Utilisez le signalement privé de GitHub : onglet « Security » du dépôt, puis « Report a vulnerability ».

Indiquez la version de JARVIS, ce qui est exposé, et de quoi reproduire le problème. Vous aurez une réponse dès que possible.

## Ce que JARVIS protège

- **Clés et jetons** : stockés uniquement sur le PC de l'utilisateur, dans `%LOCALAPPDATA%\Jarvis`. Jamais dans le dépôt, jamais envoyés ailleurs que vers le service auquel ils appartiennent.
- **Téléchargements** : chaque fichier téléchargé puis exécuté (cerveau, reconnaissance de la parole, modèle) est comparé à une empreinte inscrite dans le code. Un installeur Microsoft n'est lancé que si sa signature est valide.
- **Liaisons entre postes** : chiffrées (TLS) sur le réseau local, avec épinglage du certificat à l'appairage. Le code d'appairage ne sert qu'une fois, expire en dix minutes et s'annule après cinq erreurs.
- **Connecteur** : il ne reçoit que la clé de son propre agent, et n'exécute que des actions précises (ouvrir une application, capture d'écran, lecture, état), pas de commande arbitraire.

## Limites connues

- **Injection de consignes.** JARVIS exécute des actions décidées par un modèle de langage. Un contenu lu par lui peut tenter de détourner ces actions. C'est une limite de tous les assistants de ce type ; ne l'installez que sur un PC de confiance.
- **Appairage.** Un attaquant déjà présent sur le réseau et capable d'intercepter activement la liaison pendant les dix minutes de l'appairage a une chance sur cent de passer inaperçu. Faites l'appairage sur un réseau que vous maîtrisez.
- **Exécutable non signé.** Il n'y a pas de certificat de signature de code : vérifiez que vous téléchargez depuis la page des versions du dépôt officiel.
- **Liaison Tailscale.** Sur Tailscale, la liaison entre postes n'ajoute pas de chiffrement propre : elle s'appuie sur celui de Tailscale.
