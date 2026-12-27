---
title: "Mail"
seoTitle: "Mail dans Looty : lire et écrire ses e-mails"
description: "Lire et écrire vos e-mails dans Looty, à côté des tâches, documents et agenda : connexion de votre boîte mail, mots de passe chiffrés sur l’instance."
---

Looty peut afficher votre boîte mail à côté de vos tâches, documents et agenda, pour ne pas avoir à changer d’app.

Connectez votre boîte avec les informations de votre fournisseur de messagerie. Les mots de passe sont stockés chiffrés sur l’instance. Votre administrateur décide si l’instance envoie aussi des e-mails de notification (voir [e-mails côté hébergement](/fr/docs/host/services/)).

## Créer une tâche depuis un mail

Ouvrez un message et choisissez **Créer une tâche**. Le formulaire habituel s’ouvre avec l’objet, le texte et la liste des pièces jointes : choisissez le tableau, la colonne et une échéance, décochez les fichiers inutiles, puis créez. Rien n’est créé avant.

## Écrire à Looty

Si votre administrateur a configuré la boîte de Looty, vous pouvez aussi lui envoyer ou lui transférer un mail, depuis n’importe quelle application :

- **Vers un tableau** : dans le menu du tableau, choisissez **Copier l’adresse mail**. Elle ressemble à `looty+site@example.com`.
- **Vers l’adresse simple de Looty** : la tâche va dans votre tableau par défaut, au départ « À trier » dans votre espace perso. Il se change dans **Réglages → Sécurité & accès**.

L’objet devient le titre, le texte la description, et les pièces jointes sont copiées sur la tâche. Si quelque chose n’a pas pu être repris, comme les images du texte, l’activité de la tâche le dit. Au même endroit, **Voir le mail d’origine** vous montre le message entier tant que l’instance le conserve (30 jours par défaut). Vous seul pouvez l’ouvrir.

Looty reconnaît l’adresse de votre compte. Pour écrire depuis une autre, ajoutez-la dans **Réglages → Sécurité & accès** et ouvrez le lien reçu.

### Mails à confirmer

N’importe qui peut écrire votre adresse dans le champ « De ». Quand la signature du serveur de messagerie ne prouve pas qu’un message vient de vous, Looty ne crée pas la tâche : le message attend en haut de votre boîte de réception, où vous créez la tâche ou l’ignorez. Sans réponse, il quitte la liste après 14 jours.
