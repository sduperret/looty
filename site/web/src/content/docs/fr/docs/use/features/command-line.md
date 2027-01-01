---
title: "Ligne de commande et clavier"
seoTitle: "Ligne de commande (CLI) de Looty, raccourcis clavier et Vim"
description: "Créez et terminez des tâches, consultez votre agenda et envoyez des pages Markdown vers Looty depuis un terminal Windows, Linux ou macOS, ou sans la souris."
---

`looty` est un petit programme pour le terminal : il crée et termine des tâches, montre votre agenda, et lit ou écrit des pages en Markdown. Il fonctionne sous Windows, Linux et macOS.

## Installer

Linux et macOS, dans un terminal :

```sh
curl -fsSL https://looty.untypequicode.fr/cli.sh | sh
```

Windows, dans PowerShell :

```powershell
irm https://looty.untypequicode.fr/cli.ps1 | iex
```

L’installation est réservée à votre utilisateur, sans droits d’administrateur. Relancez la même ligne pour mettre à jour.

:::note[Sous Linux, tapez `looty-cli`]
`looty` y lance l’app de bureau. Les exemples ci-dessous disent `looty` : tapez `looty-cli`, ou ajoutez `alias looty=looty-cli` au fichier de démarrage de votre shell (`~/.bashrc`, `~/.zshrc`).
:::

### Autres moyens

- **Archives** : téléchargez l’archive `looty-cli-…` de votre système dans les [versions](https://github.com/untypequicode/looty/releases) nommées `cli-v…`, puis placez `looty` dans un dossier de votre `PATH`.
- **Debian, Ubuntu** : téléchargez le `.deb` au même endroit, puis `sudo apt install ./looty-cli_….deb`.
- **Nix** : `nix run github:untypequicode/looty#cli -- task list`.

## Se connecter

1. Dans Looty, ouvrez **Paramètres > Sécurité & accès > Jetons d’API** et créez un [jeton d’accès](/fr/docs/use/features/api-webhooks/). Il doit pouvoir écrire pour créer des tâches ou modifier des pages.
2. Lancez `looty login https://looty.example.org` et collez le jeton (il ne s’affiche pas). L’adresse de n’importe quelle page de votre instance convient aussi.

Le jeton est gardé dans un fichier que vous seul pouvez lire. Pour plusieurs instances, connectez-vous à chacune et passez de l’une à l’autre avec `looty instance use NOM`.

## Tâches et agenda

```sh
looty task add Acheter du lait --due friday --priority high
looty task list --due week
looty task done 3f2a91bc
looty agenda
looty agenda monday --days 5
```

`looty workspace use NOM` et `looty board use NOM` choisissent où vont les nouvelles tâches. Les listes couvrent tous vos espaces ; ajoutez `-w NOM` pour un seul.

## Pages

```sh
looty page get "Notes de réunion" > notes.md
looty page push "Notes de réunion" notes.md
date | looty page push "Journal" --append
looty page new "Rapport" rapport.md
looty page edit "Notes de réunion"
```

`push` remplace le texte de la page ; la version précédente reste dans son historique. C’est refusé si la page contient des images, des contenus intégrés ou des commentaires, que Markdown perdrait : utilisez `--append`, ou modifiez la page dans Looty.

`edit` ouvre la page dans votre éditeur de texte (`$EDITOR`) et la réécrit à la fermeture. Si quelqu’un a modifié la page entre-temps, rien n’est écrasé et votre texte est gardé dans un fichier.

:::caution[Windows PowerShell 5 et les accents]
Le PowerShell fourni avec Windows abîme les accents dans les tubes et avec `>`. Passez par des fichiers : `looty page get "Notes" -o notes.md`, puis `looty page push "Notes" notes.md`. PowerShell 7.4 et suivants n’ont pas ce problème.
:::

## Dans des scripts

Ajoutez `--json` à n’importe quelle commande. Sans fichier de configuration, définissez `LOOTY_URL` et `LOOTY_API_TOKEN` (et `LOOTY_ALLOW_HTTP=1` si l’adresse est en simple `http://`). Codes de sortie : 0 fait, 1 refusé ou incomplet, 2 commande mal écrite, 3 instance injoignable (à réessayer plus tard), 4 connexion à refaire.

Si l’instance redémarre, la commande réessaie pendant quelques secondes, sans rien créer en double. Un texte envoyé par un tube qui n’a pas pu partir est gardé dans un fichier, nommé dans le message.

## En cas de problème

`looty status` vérifie l’instance, sa version, le jeton et vos choix par défaut.

- **`looty` est introuvable** juste après l’installation : ouvrez un nouveau terminal (dans un éditeur, redémarrez l’éditeur).
- **`which workspace?` ou `which board?`** : vous en avez plusieurs. Choisissez une fois pour toutes avec `looty workspace use NOM` et `looty board use NOM`.
- **L’instance refuse le jeton** : il a été révoqué ou a expiré. Créez-en un autre et reconnectez-vous ; vos choix sont gardés.
- **`page get` ou `page push` répond « not found »** pour une page que vous pouvez ouvrir : l’instance doit être mise à jour.
- **Votre instance est derrière une autre page de connexion** (un proxy) : `/api/` doit être accessible sans elle.
- **Désinstaller** : `looty logout`, puis supprimez le programme : `~/.local/bin/looty-cli` sous Linux, `~/.local/bin/looty` sous macOS, `%LOCALAPPDATA%\Programs\looty-cli` sous Windows.

## Le clavier dans Looty

Appuyez sur `?` dans Looty pour la liste complète.

| Touches | Où | Effet |
| --- | --- | --- |
| `J` / `K` | Mes tâches, Boîte de réception, Documents, tableaux | ligne suivante / précédente |
| `Entrée` | les mêmes | ouvrir |
| `X` | Mes tâches, tableaux | terminer la tâche |
| `X` | Boîte de réception | marquer comme lu ou non lu (`Maj` `X` : tout marquer comme lu) |
| `F`, `S` | Documents | filtrer, favori |
| `G` puis `H` `I` `M` `D` `C` `E` `P` `S` | partout | Accueil, Boîte de réception, Mes tâches, Documents, Calendrier, Mail, Projets, Paramètres |

**Raccourcis Vim** : activez-les dans **Paramètres > Préférences > Écriture**. Ils s’appliquent aux fichiers des projets (code, LaTeX, Markdown…) et aux notebooks, pas aux pages. Le réglage vous suit sur tous vos appareils.
