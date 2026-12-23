---
title: "Issues GitHub"
seoTitle: "Suivre les issues GitHub dans un tableau Looty"
description: "Reliez un tableau Looty à un dépôt GitHub : les issues deviennent des tâches, et terminer ou rouvrir une tâche agit sur GitHub au nom de chacun."
---

Un tableau peut suivre un **dépôt GitHub** : ses issues ouvertes deviennent des tâches, et les nouvelles arrivent d’elles-mêmes. Terminer une tâche ferme l’issue, la rouvrir rouvre l’issue, toujours **au nom de la personne qui l’a fait**.

| Vient de GitHub | Appartient à Looty |
|---|---|
| Titre, description, ouverte ou fermée | Colonne, dates, priorité, personnes, commentaires |

Les étiquettes GitHub sont reprises sur les tâches. Celles que vous ajoutez dans Looty restent dans Looty. Les pull requests ne sont pas importées.

## Configurer l’instance (administrateur)

*Administration > GitHub* indique ce qu’il reste à faire.

1. **Créer l’application.** Looty la prépare et vous confirmez sur GitHub, pour votre compte ou une organisation. Rien à recopier.
2. **L’installer** sur les dépôts que Looty pourra suivre. Pour une organisation, un propriétaire doit parfois accepter.
3. **Connecter votre propre compte GitHub.**
4. **Créer un tableau** depuis un dépôt.

Looty ne demande accès qu’aux issues, jamais au code.

GitHub annonce les changements à `https://votre-adresse/api/github/webhook`. Si un proxy filtre l’accès à Looty, laissez passer cette adresse. Sans elle, Looty relève les changements toutes les cinq minutes. *Administration > Diagnostic* signale un problème avec l’application ou avec ces messages.

Pour une application créée avant que Looty ne ramène les personnes après l’installation, ajoutez `https://votre-adresse/api/github/installed` comme *Setup URL* dans les réglages de l’application sur GitHub, et cochez *Redirect on update*.

## Créer ou relier un tableau (administrateur de l’espace)

- **Nouveau tableau** : choisissez *Dépôt GitHub* parmi les modèles. Le tableau prend le nom du dépôt, avec les colonnes *À trier, À faire, En cours, En revue, Terminé*.
- **Tableau existant** : *Paramètres du tableau > GitHub*, puis choisissez la colonne des issues ouvertes et celle des issues fermées.

Il faut pouvoir écrire dans le dépôt sur GitHub. Une étiquette facultative limite l’import aux issues qui la portent. Si le dépôt est privé, toutes les personnes qui voient le tableau verront ses issues.

Un dépôt manque dans la liste ? L’application n’y est pas installée. Un fork a ses issues désactivées par défaut : activez-les dans ses réglages sur GitHub.

Délier un tableau garde ses tâches, qui deviennent ordinaires.

## Fermer et rouvrir des issues (tout le monde)

Connectez votre compte GitHub une fois, depuis le bandeau du tableau ou depuis *Paramètres > Sécurité*. Si vous terminez une tâche avant cela, Looty propose de vous connecter, puis de reprendre l’action à votre retour.

Il faut aussi avoir le droit de fermer l’issue sur GitHub. Dans l’app de bureau, connectez-vous depuis votre navigateur : la connexion vaut ensuite partout.
