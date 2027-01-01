---
title: "Ligne de commande et clavier"
seoTitle: "Ligne de commande (CLI) de Looty, raccourcis clavier et Vim"
description: "Créez et terminez des tâches, consultez votre agenda et envoyez des pages Markdown vers Looty depuis un terminal Windows, Linux ou macOS, ou sans la souris."
---

`looty` est un petit programme pour le terminal : il crée et termine des tâches, montre votre agenda, et lit ou écrit des pages en Markdown. Il fonctionne sous Windows, Linux et macOS.

## Installer

- **Windows, Linux, macOS** : téléchargez l’archive `looty-cli-…` de votre système dans les [versions](https://github.com/untypequicode/looty/releases) nommées `cli-v…`, puis placez `looty` dans un dossier de votre `PATH`.
- **Debian, Ubuntu** : téléchargez le `.deb` au même endroit, puis `sudo apt install ./looty-cli_….deb`.
- **Nix** : `nix run github:untypequicode/looty#cli -- task list`.

:::note
Avec les paquets Debian et Nix, la commande s’appelle `looty-cli`, car `looty` y lance l’app de bureau.
:::

## Se connecter

1. Dans Looty, ouvrez **Paramètres > Sécurité & accès > Jetons d’API** et créez un [jeton d’accès](/fr/docs/use/features/api-webhooks/). Il doit pouvoir écrire pour créer des tâches ou modifier des pages.
2. Lancez `looty login https://looty.example.org` et collez le jeton (il ne s’affiche pas).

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
```

`push` remplace le texte de la page ; la version précédente reste dans son historique. C’est refusé si la page contient des images, des contenus intégrés ou des commentaires, que Markdown perdrait : utilisez `--append`, ou modifiez la page dans Looty.

## Dans des scripts

Ajoutez `--json` à n’importe quelle commande. Sans fichier de configuration, définissez `LOOTY_URL` et `LOOTY_API_TOKEN` (et `LOOTY_ALLOW_HTTP=1` si l’adresse est en simple `http://`). Une commande qui échoue se termine avec un code différent de 0.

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
