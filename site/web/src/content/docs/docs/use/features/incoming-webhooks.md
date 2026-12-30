---
title: "Incoming webhooks"
seoTitle: "Create Looty tasks from Uptime Kuma, n8n or a script"
description: "Give another tool a secret address on a Looty board: it creates tasks, updates them and completes them, with no access token and nothing to read."
---

An incoming webhook is a secret address on a board. Another tool sends a message there and Looty creates a task. A site goes down: the task appears. It comes back: the task is completed.

For the other direction, from Looty to your tools, see [API, access tokens and webhooks](/docs/use/features/api-webhooks/).

## Create a webhook

You need the right to manage boards.

1. In *Board settings > Extensions*, turn on **Incoming webhook**. Its page opens.
2. Choose **New webhook**, then the tool: **Uptime Kuma**, or **Other** for anything else. Give the webhook a name and choose the column where tasks arrive.
3. Copy the address. It is shown only once. Below it is what to paste in the tool: the Uptime Kuma template, or a command to try.
4. To see where tasks arrive, choose **Send a test**, there or later in **Messages received**. The test starts from Looty: it does not prove that your tool can reach the address.

Whoever has the address can create tasks in this board, but can read nothing. The webhook only acts on the tasks it created, as long as they stay in the board. If the address leaks, choose **New address** in the webhook's **⋯** menu: the old one stops working at once.

## Send a message

Send JSON with `POST`:

```sh
curl -X POST 'https://looty.example.org/api/hooks/board/SECRET' \
  -d '{"title": "Backup failed", "description": "See https://backup.example.org", "key": "backup"}'
```

| Field | Role |
|---|---|
| `title` | Title of the task. Required, except with `done`. Cut after 255 characters. |
| `description` | Plain text. Addresses become links. Cut after 10,000 characters. |
| `priority` | `1` urgent, `2` high, `3` medium, `4` low, `0` none. |
| `due_date` | `2027-01-31`, or a full date such as `2027-01-31T18:00:00Z`. |
| `key` | Your identifier for the subject. If an open task already has this key, it is updated and no other one is created. |
| `done` | `true` completes the open task with this `key`. The other fields are then ignored. |

Without a `key`, each message creates a task. Once a task is completed, the next message with its key creates a new one.

A message never replaces what someone changed in the task: a title, description, priority or due date edited by hand stays. `done` does not complete a task that has open sub-tasks: the message is ignored.

Looty answers `{"status": "created"}`, `updated`, `completed` or `ignored`. An error gives its reason, for example `{"error": "title_required"}`. The same information is in **Messages received**, which keeps the last 20, without their content.

A webhook accepts 60 messages a minute, 64 KB each, and 500 open tasks. Beyond that, it refuses messages. `done` messages are counted separately, up to 600 a minute: the end of an alert still gets through after a flood of messages.

## Uptime Kuma

Add a notification of type **Webhook**, paste the address, choose **Custom body**, and enter this template, which Looty also offers to copy under the address:

```liquid
{
  "title": {{ msg | json }},
  "description": {{ hostnameOrURL | json }},
  "key": {{ monitorJSON.id | default: msg | truncate: 200 | json }},
  "done": {% if heartbeatJSON.status == 1 %}true{% else %}false{% endif %}
}
```

Each monitor has one task: created when the monitor goes down, completed when it is up again. The **Test** button and the expiry notices (certificate, domain name) also create a task, which Uptime Kuma never completes: complete it yourself.

## n8n and other automation tools

In n8n, use an **HTTP Request** node: method `POST`, the webhook's address, and a JSON body with the fields above. This is also the way for a tool that does not let you choose what it sends: n8n receives its message and sends Looty the right fields.

## If nothing arrives

- **Messages received** is empty, or only shows your tests: the message did not reach Looty. Check the address, that the extension is on, and that no proxy asks for a sign-in on `/api/hooks/`. The person who hosts Looty can read [Addresses called by other services](/docs/host/install/#addresses-called-by-other-services).
- The list of extensions shows a warning while the last message of a webhook was refused, for 24 hours at most.
- The message is **Refused** or **Ignored**: the list gives the reason. A task that became a GitHub issue is no longer changed by the webhook.
