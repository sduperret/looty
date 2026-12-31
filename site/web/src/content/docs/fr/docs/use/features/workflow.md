---
title: "Flux de travail"
seoTitle: "Limites de colonnes et tâches dormantes dans Looty"
description: "Repérez les goulots d’étranglement d’un tableau Looty grâce aux limites indicatives par colonne et au signalement des tâches dormantes."
---

L’extension **Flux de travail** aide à voir où le travail s’accumule et quelles tâches n’avancent plus. Elle reste strictement **indicative** : elle ne bloque jamais la création ou le déplacement d’une tâche, ne déplace rien toute seule et n’envoie aucune notification.

## Activer l’extension

Il faut le droit de gérer les tableaux.

1. Ouvrez *Paramètres du tableau > Extensions*.
2. Activez **Flux de travail** : sa page de réglages s’ouvre.
3. Ajustez les limites par colonne et le seuil des tâches dormantes, puis enregistrez.

La liste des extensions affiche en direct le nombre de limites configurées, le seuil choisi, ainsi que les dépassements et les tâches dormantes en cours.

Désactiver l’extension masque les indicateurs et refuse toute modification de ses réglages, mais conserve les valeurs enregistrées pour le jour où vous la réactivez.

## Limites de colonnes

Chaque colonne peut recevoir un nombre maximal indicatif de tâches (de `1` à `999`), sauf la colonne **Terminé** qui est toujours exclue.

- En vue **Tableau** et en vue **Liste**, l’en-tête affiche `6 / 5` et met en évidence les dépassements.
- Le compteur **ignore les filtres actifs et les sous-tâches**, pour refléter la charge réelle de la colonne.
- Depuis le menu **⋯** d’une colonne, le raccourci **Limite de colonne…** ouvre directement les réglages.
- Si vous changez la colonne **Terminé** dans les automatisations du tableau, son éventuelle limite est retirée automatiquement.

## Tâches dormantes

Une tâche ouverte qui reste dans la même colonne au-delà du seuil configuré (**14 jours** par défaut, de `1` à `365`, ou vide pour désactiver) affiche son ancienneté sur la carte, dans la vue **Liste** et dans le panneau de détail.

- Les tâches terminées et celles dans la colonne **Terminé** ne sont pas concernées.
- Réordonner une tâche dans sa colonne ne remet pas son compteur à zéro ; la déplacer vers une autre colonne le réinitialise automatiquement.
- Le filtre **Dormantes** (aussi disponible dans la palette de commandes) isole les tâches concernées.
- Le tri **Temps dans la colonne** classe par défaut les tâches les plus anciennes en premier.

## Modèles

Un [modèle de tableau](/fr/docs/use/features/templates/) enregistré alors que l’extension est active conserve le seuil des tâches dormantes et les limites des colonnes (hors colonne **Terminé**). Si l’extension est inactive sur le tableau d’origine, ces réglages ne sont pas repris.

## Ce que l’extension ne fait pas

- Elle n’empêche jamais d’ajouter ou de déplacer une carte au-delà d’une limite.
- Elle ne déplace ni ne ferme aucune tâche automatiquement.
- Elle n’envoie aucun rappel ni aucune notification.
