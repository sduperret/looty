---
title: "Webhooks entrants"
seoTitle: "Créer des tâches Looty depuis Uptime Kuma, n8n ou un script"
description: "Donnez à un autre outil une adresse secrète sur un tableau Looty : il crée des tâches, les met à jour et les termine, sans jeton d’accès et sans rien lire."
---

Un webhook entrant est une adresse secrète sur un tableau. Un autre outil y envoie un message et Looty crée une tâche. Un site tombe : la tâche apparaît. Il revient : la tâche est terminée.

Pour l’autre sens, de Looty vers vos outils, voir [API, jetons d’accès et webhooks](/fr/docs/use/features/api-webhooks/).

## Créer un webhook

Il faut le droit de gérer les tableaux.

1. Dans *Paramètres du tableau > Extensions*, activez **Webhook entrant**. Sa page s’ouvre.
2. Choisissez **Nouveau webhook**, puis l’outil : **Uptime Kuma**, ou **Autre** pour tout le reste. Donnez un nom au webhook et choisissez la colonne d’arrivée des tâches.
3. Copiez l’adresse. Elle n’est affichée qu’une fois. Dessous se trouve ce qu’il faut coller dans l’outil : le modèle pour Uptime Kuma, ou une commande pour essayer.
4. Pour voir où arrivent les tâches, choisissez **Envoyer un essai**, à cet endroit ou plus tard dans **Messages reçus**. L’essai part de Looty : il ne prouve pas que votre outil peut joindre l’adresse.

Qui connaît l’adresse peut créer des tâches dans ce tableau, mais ne peut rien lire. Le webhook n’agit que sur les tâches qu’il a créées, tant qu’elles restent dans le tableau. Si l’adresse fuite, choisissez **Nouvelle adresse** dans le menu **⋯** du webhook : l’ancienne cesse de fonctionner tout de suite.

## Envoyer un message

Envoyez du JSON avec `POST` :

```sh
curl -X POST 'https://looty.example.org/api/hooks/board/SECRET' \
  -d '{"title": "Sauvegarde en échec", "description": "Voir https://backup.example.org", "key": "sauvegarde"}'
```

| Champ | Rôle |
|---|---|
| `title` | Titre de la tâche. Obligatoire, sauf avec `done`. Coupé après 255 caractères. |
| `description` | Texte simple. Les adresses deviennent des liens. Coupé après 10 000 caractères. |
| `priority` | `1` urgente, `2` haute, `3` moyenne, `4` basse, `0` aucune. |
| `due_date` | `2027-01-31`, ou une date complète comme `2027-01-31T18:00:00Z`. |
| `key` | Votre identifiant pour le sujet. Si une tâche ouverte a déjà cette clé, elle est mise à jour et aucune autre n’est créée. |
| `done` | `true` termine la tâche ouverte qui a cette `key`. Les autres champs sont alors ignorés. |

Sans `key`, chaque message crée une tâche. Une fois la tâche terminée, le message suivant de même clé en crée une nouvelle.

Un message ne remplace jamais ce que quelqu’un a modifié dans la tâche : le titre, la description, la priorité ou l’échéance changés à la main restent. Une tâche qui a des sous-tâches ouvertes n’est pas terminée par `done` : le message est ignoré.

Looty répond `{"status": "created"}`, `updated`, `completed` ou `ignored`. Une erreur donne sa raison, par exemple `{"error": "title_required"}`. Les mêmes informations sont dans **Messages reçus**, qui garde les 20 derniers, sans leur contenu.

Un webhook accepte 60 messages par minute, de 64 Ko chacun, et 500 tâches ouvertes. Au-delà, il refuse les messages. Les messages `done` sont comptés à part, jusqu’à 600 par minute : la fin d’une alerte passe encore après une avalanche de messages.

## Uptime Kuma

Ajoutez une notification de type **Webhook**, collez l’adresse, choisissez un **corps personnalisé** (*Custom body*) et saisissez ce modèle, que Looty propose aussi de copier sous l’adresse :

```liquid
{
  "title": {{ msg | json }},
  "description": {{ hostnameOrURL | json }},
  "key": {{ monitorJSON.id | default: msg | truncate: 200 | json }},
  "done": {% if heartbeatJSON.status == 1 %}true{% else %}false{% endif %}
}
```

Chaque sonde a une tâche : créée quand la sonde tombe, terminée quand elle revient. Le bouton **Test** et les avis d’expiration (certificat, nom de domaine) créent aussi une tâche, que Uptime Kuma ne termine jamais : terminez-la vous-même.

## n8n et les autres outils d’automatisation

Dans n8n, utilisez un nœud **HTTP Request** : méthode `POST`, adresse du webhook, et un corps JSON avec les champs ci-dessus. C’est aussi la solution pour un outil qui ne laisse pas choisir ce qu’il envoie : n8n reçoit son message et envoie à Looty les bons champs.

## Si rien n’arrive

- **Messages reçus** est vide, ou ne montre que vos essais : le message n’a pas atteint Looty. Vérifiez l’adresse, que l’extension est active, et qu’aucun proxy ne demande de connexion sur `/api/hooks/`. La personne qui héberge Looty peut lire [Adresses appelées par d’autres services](/fr/docs/host/install/#adresses-appelées-par-dautres-services).
- La liste des extensions affiche un avertissement tant que le dernier message d’un webhook a été refusé, pendant 24 heures au plus.
- Le message est **Refusé** ou **Ignoré** : la liste donne la raison. Une tâche devenue une issue GitHub n’est plus modifiée par le webhook.
