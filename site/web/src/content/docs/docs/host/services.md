---
title: "Email, push, Moodle, Jupyter and storage"
seoTitle: "Looty email, push, Moodle, Jupyter and file storage"
description: "Set up Looty optional services: SMTP email, Web Push and UnifiedPush notifications, Moodle, Jupyter and file storage, from the admin settings or variables."
---

## Email (SMTP)

Set it up in *Administration > Services & storage > Email* (recommended), or with variables as a fallback: `SMTP_HOST`, `SMTP_FROM` (both required to enable it), `SMTP_PORT`, `SMTP_SECURITY` (`starttls`, `tls`, `none`), `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_NAME`. The compose files pass these from `.env`.

## Tasks by email (IMAP)

Members can write to a mailbox reserved for Looty and find a task (see [Mail](/docs/use/features/mail/)). Set it up in *Administration > Services & storage > Email*:

Set up [sending email](#email-smtp) first: that account sends the test message, and the links that confirm members' other addresses.

1. Create a mailbox used for nothing else, for example `looty@example.com`. Your provider must deliver "+" addresses (`looty+site@example.com`) to it.
2. Enter its address and password, check the suggested server, then choose **Connect and test**. Looty creates a `Looty-processed` folder and sends a test message to a "+" address of this mailbox. If it cannot be sent, nothing is saved and the error is shown.
3. The feature turns on when that message arrives, usually within a minute.
4. Give Looty's address to the members. They also find it in the Mail page.

| Provider | Good to know |
|---|---|
| Gmail, Google Workspace | Needs an [app password](https://support.google.com/accounts/answer/185833), and so 2-Step Verification. |
| iCloud, Fastmail | Needs an app password. |
| Outlook.com, Microsoft 365 | Does not work: Microsoft no longer accepts IMAP with a password. |
| Other | Ask whether "+" addresses (*subaddressing*) are delivered. |

Looty reads the messages that arrive after the setup and leaves older ones alone. Processed messages move to the `Looty-processed` folder and are deleted after 30 days (15 to 365). Only members are recognised. Anyone else is ignored without a reply, and the last 30 refusals are listed on the same page.

To check who wrote a message, the server looks up DKIM keys and needs outgoing DNS. A mailbox on a private network needs `CALDAV_ALLOW_PRIVATE=true`.

### If it does not work

- **The test message does not arrive**: look for it in the spam folder and move it to the inbox. If it is nowhere, the provider does not deliver "+" addresses.
- **"Looty can't read the mailbox"**: the password has probably changed. Enter the new one under *Mailbox connection*. Emails that arrived in the meantime will be processed.
- **A member's email is refused**: the *Emails not acted on* list gives the reason. Most often, the member wrote from an address that is not confirmed on their account. With OIDC sign-in, the address is recognised at the next sign-in if the provider declares it verified (`email_verified`); otherwise the member confirms it with a link.
- **An email is in `Looty-processed` but no task shows up**: Looty read it and made a decision. If it is not in *Emails not acted on*, it is waiting for its author to confirm it in their Looty inbox, or the task is in their default board.
- **You are testing with Looty's own mailbox**: write from a member's address, not from that mailbox.

## Push notifications

- **Web Push** (browsers and iPhone web app) works out of the box: Looty creates its own VAPID key on first use and stores it encrypted. Your instance must be served over HTTPS and be able to reach the push services of the browsers.
- **UnifiedPush** (Android): people install a UnifiedPush distributor (for example ntfy) on their phone and choose it in the app. You can run your own distributor server; nothing to set in Looty.

## Moodle

People link their own Moodle account from their settings; nothing is required on the instance. Optional tuning: `MOODLE_POLL_SECONDS`, `MOODLE_CACHE_MB`, `MOODLE_CACHE_FILE_MB` (not passed by the compose files: add them in a `docker-compose.override.yml`).

## Jupyter

Project Jupyter servers are contacted by the Looty server only. By default servers on a private network or over `http` are refused: set `JUPYTER_ALLOW_PRIVATE=true` if your Jupyter server runs on your LAN or the same host. To let people use their own computer as a Jupyter server without opening any port, see [PC tunnels](/docs/host/operate/tunnels/).

## CalDAV and AI providers

External CalDAV servers on a private network need `CALDAV_ALLOW_PRIVATE=true`; AI providers on a private network (for example Ollama) need `AI_ALLOW_PRIVATE=true`.

## File storage

Uploads are kept in `./backend/uploads` and backups in `./backend/backups` next to the compose file (mounted into the backend). PostgreSQL data is in `./data/postgres` (`LOOTY_DB_DATA` changes it). Include all of them in your backups. LaTeX needs a compiler in the backend image or in `LATEX_BIN_DIR`.
