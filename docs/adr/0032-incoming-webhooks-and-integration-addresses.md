# 0032 - Incoming webhooks, and one address for the services that call Looty

Status: accepted (`backend/src/board_hooks.rs`, `backend/src/integrations.rs`)

GLOSSARY: *Webhook entrant*, *Extension*.

Context: a monitoring alert or a document that arrives should be able to become a task. The API allows it, but with a personal token, which can do far more than that. Outside services already called Looty in two ways (GitHub, MCP clients), at addresses built differently, and nothing told an administrator which paths a proxy must let through.

## Addresses

- **Webhooks received live under `/api/hooks/`**: `/api/hooks/github`, `/api/hooks/board/<secret>`. One rule in a proxy covers them all. They stay under `/api`, so existing proxies need no change.
- **`/api/github/webhook` keeps working**: GitHub holds it for the apps already created. **`/api/mcp` does not move**: it is in people's client configuration, and it is not a webhook.
- **`INTEGRATIONS_BASE_URL`** gives webhooks and MCP another address than `BASE_URL`, so that a private instance can expose these paths only. A malformed value is ignored and reported by the diagnostic. Pages opened in a browser (return from GitHub, agreements of an MCP client) stay on `BASE_URL`, where the session is.
- **The server gives these addresses**; the interface shows them and does not build them from the browser's.
- The diagnostic calls each full address (an unknown webhook, MCP without a token, the GitHub webhook without a signature) and expects the refusal only Looty gives, because a proxy can let one through and not another. For GitHub it calls the address GitHub holds, which an app keeps when the domain changes. A sign-in page in front is therefore seen, but not a block that only applies outside the network.

One variable and not one per service: nobody has asked for two domains, and each variable is one more thing to get wrong. Free prefixes were left out for the same reason.

## Incoming webhooks

- **An extension of the board** (ADR 0031). While it is off, the address answers like an unknown one, and comes back unchanged.
- **The secret is in the address**, because many tools can only be given an address. It is shown once and kept as a hash, like access tokens. It can be renewed. An access token can neither create nor renew one, since the address would outlive the token. The cost: it appears in the proxy's logs, which the documentation says.
- **It acts only on the tasks it created**, while they are in its board, and the answer says nothing but the outcome. A leaked address allows unwanted tasks, not reading.
- **`key` ties messages together**: an open task with the same key is updated, `done` completes it, and the next message starts a new one. Messages of a webhook are handled one at a time, otherwise two alerts received together would make two tasks.
- **What a person wrote wins.** Looty keeps the last values the webhook sent; a field that differs was edited by someone and is left alone. `done` is ignored while the task has open sub-tasks, as in the interface. A repeating task gets its next occurrence, which no longer belongs to the webhook.
- **One format, Looty's own.** Reading each tool's format would mean following their changes. A tool that cannot choose what it sends goes through an automation tool.
- **The content is untrusted text**: it is escaped, never read as HTML or Markdown.
- **The declared content type is ignored**: Uptime Kuma sends its JSON as a form.
- **A task that became a GitHub issue is left alone**: its text and state are decided on GitHub, in someone's name (ADR 0026).
- **Limits**: 64 KB per message, 60 messages a minute, 500 open tasks per webhook, 20 webhooks per board. `done` messages have their own count, 600 a minute: more than the open tasks, so that a flood of alerts does not get their end refused, since most tools send it only once. The last 20 outcomes are kept, without the content.
- **A test sent from the settings** follows the same path as a message received, except the address, which the server no longer knows. It does not prove that the address can be reached, and the interface says so.

## Left out

Formats specific to a tool, attachments, a signature of the messages, and settings from Android.
