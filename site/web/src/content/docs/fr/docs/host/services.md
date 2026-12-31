---
title: "E-mails, push, Moodle, Jupyter et stockage"
seoTitle: "Services Looty : SMTP, push, Moodle, Jupyter, stockage"
description: "Configurer les services facultatifs de Looty : e-mails SMTP, notifications push (Web Push, UnifiedPush), Moodle, serveurs Jupyter et stockage des fichiers."
---

## E-mails (SMTP)

À configurer dans *Administration > Services et stockage > E-mail* (recommandé), ou par variables en repli : `SMTP_HOST`, `SMTP_FROM` (les deux pour l’activer), `SMTP_PORT`, `SMTP_SECURITY` (`starttls`, `tls`, `none`), `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_NAME`. Les fichiers compose les transmettent depuis `.env`.

## Tâches par mail (IMAP)

Les membres peuvent écrire à une boîte réservée à Looty et retrouver une tâche (voir [Mail](/fr/docs/use/features/mail/)). Configurez-la dans *Administration > Services et stockage > E-mail* :

Configurez d’abord l’[envoi d’e-mails](#e-mails-smtp) : c’est ce compte qui envoie le message d’essai, et les liens qui confirment les autres adresses des membres.

1. Créez une boîte qui ne sert qu’à cela, par exemple `looty@example.com`. Votre fournisseur doit y livrer les adresses en « + » (`looty+site@example.com`).
2. Saisissez son adresse et son mot de passe, vérifiez le serveur proposé, puis choisissez **Connecter et tester**. Looty crée un dossier `Looty-processed` et envoie un message d’essai à une adresse en « + » de cette boîte. S’il ne part pas, rien n’est enregistré et l’erreur s’affiche.
3. La fonction s’active quand ce message arrive, en général en moins d’une minute.
4. Donnez l’adresse de Looty aux membres. Ils la trouvent aussi dans la page Mail.

| Fournisseur | À savoir |
|---|---|
| Gmail, Google Workspace | Il faut un [mot de passe d’application](https://support.google.com/accounts/answer/185833), donc la validation en deux étapes. |
| iCloud, Fastmail | Il faut un mot de passe d’application. |
| Outlook.com, Microsoft 365 | Ne fonctionne pas : Microsoft n’accepte plus l’IMAP avec un mot de passe. |
| Autre | Demandez si les adresses en « + » (*subaddressing*) sont livrées. |

Looty lit les messages arrivés après la configuration et ne touche pas aux plus anciens. Les messages traités vont dans le dossier `Looty-processed` et sont supprimés après 30 jours (15 à 365). Seuls les membres sont reconnus. Les autres expéditeurs sont ignorés sans réponse, et les 30 derniers refus sont listés sur la même page.

Pour vérifier l’auteur d’un message, le serveur consulte les clés DKIM : il lui faut un accès DNS sortant. Une boîte sur un réseau privé demande `CALDAV_ALLOW_PRIVATE=true`.

### Si ça ne marche pas

- **Le message d’essai n’arrive pas** : cherchez-le dans les indésirables et déplacez-le vers la boîte de réception. S’il n’est nulle part, le fournisseur ne livre pas les adresses en « + ».
- **« Looty ne peut pas lire la boîte »** : le mot de passe a sans doute changé. Saisissez le nouveau dans *Connexion à la boîte*. Les mails arrivés pendant la panne seront traités.
- **Le mail d’un membre est refusé** : la liste *Mails sans suite* donne la raison. Le plus souvent, le membre a écrit depuis une adresse qui n’est pas confirmée sur son compte. Avec une connexion OIDC, l’adresse est reconnue à la connexion suivante si le fournisseur la déclare vérifiée (`email_verified`) ; sinon, le membre la confirme par un lien.
- **Un mail est dans `Looty-processed` mais aucune tâche n’apparaît** : Looty l’a lu et a pris une décision. S’il n’est pas dans *Mails sans suite*, il attend la confirmation de son auteur dans sa boîte de réception Looty, ou la tâche est dans son tableau par défaut.
- **Vous testez avec la boîte de Looty elle-même** : écrivez depuis l’adresse d’un membre, pas depuis cette boîte.

## Notifications push

- **Web Push** (navigateurs et web app iPhone) fonctionne sans réglage : Looty crée sa propre clé VAPID au premier besoin et la stocke chiffrée. L’instance doit être servie en HTTPS et pouvoir joindre les services push des navigateurs.
- **UnifiedPush** (Android) : les gens installent un distributeur UnifiedPush (par exemple ntfy) sur leur téléphone et le choisissent dans l’app. Vous pouvez héberger votre propre distributeur ; rien à régler dans Looty.

## Moodle

Chaque personne relie son propre compte Moodle depuis ses paramètres ; rien n’est requis sur l’instance. Réglages facultatifs : `MOODLE_POLL_SECONDS`, `MOODLE_CACHE_MB`, `MOODLE_CACHE_FILE_MB` (non transmis par les fichiers compose : ajoutez-les dans un `docker-compose.override.yml`).

## Jupyter

Les serveurs Jupyter des projets ne sont contactés que par le serveur Looty. Par défaut, les serveurs en réseau privé ou en `http` sont refusés : mettez `JUPYTER_ALLOW_PRIVATE=true` si votre serveur Jupyter tourne sur votre réseau local ou sur le même hôte. Pour que chacun utilise son propre ordinateur comme serveur Jupyter sans ouvrir de port, voir [Tunnels PC](/fr/docs/host/operate/tunnels/).

## CalDAV et fournisseurs d’IA

Les serveurs CalDAV externes en réseau privé demandent `CALDAV_ALLOW_PRIVATE=true` ; les fournisseurs d’IA en réseau privé (par exemple Ollama) demandent `AI_ALLOW_PRIVATE=true`.

## Stockage des fichiers

Les fichiers envoyés sont dans `./backend/uploads` et les sauvegardes dans `./backend/backups`, à côté du fichier compose (montés dans le backend). Les données PostgreSQL sont dans `./data/postgres` (`LOOTY_DB_DATA` les déplace). Incluez-les toutes dans vos sauvegardes. LaTeX demande un compilateur dans l’image backend ou dans `LATEX_BIN_DIR`.
