---
title: "GitHub issues"
seoTitle: "Follow GitHub issues on a Looty board"
description: "Link a Looty board to a GitHub repository: issues become tasks, and closing or reopening a task does the same on GitHub, in each member's own name."
---

A board can follow a **GitHub repository**: its open issues become tasks, and new ones arrive on their own. Completing a task closes the issue, reopening it reopens the issue, always **in the name of the person who did it**.

| Belongs to GitHub | Belongs to Looty |
|---|---|
| Title, description, open or closed | Column, dates, priority, people, comments |

GitHub labels are carried to the tasks. Labels you add in Looty stay in Looty. Pull requests are not imported.

## Set up the instance (administrator)

*Administration > GitHub* shows what is left to do.

1. **Create the app.** Looty prepares it and you confirm on GitHub, for your account or an organization. Nothing to copy.
2. **Install it** on the repositories Looty may follow. For an organization, an owner may have to accept.
3. **Connect your own GitHub account.**
4. **Create a board** from a repository.

Looty only asks for access to issues, never to code.

GitHub announces changes to `https://your-address/api/github/webhook`. If you filter access to Looty with a proxy, let this address through. Without it, Looty checks for changes every five minutes. *Administration > Diagnostic* reports a problem with the app or with these messages.

For an app created before Looty sent people back after installation, add `https://your-address/api/github/installed` as the *Setup URL* in the app's settings on GitHub, and tick *Redirect on update*.

## Create or link a board (workspace administrator)

- **New board**: choose *GitHub repository* among the templates. The board is named after the repository, with the columns *To triage, To do, In progress, In review, Done*.
- **Existing board**: *Board settings > GitHub*, then choose the column for open issues and the one for closed issues.

You need write access to the repository on GitHub. An optional label limits the import to the issues that carry it. If the repository is private, everyone who can see the board will see its issues.

A repository is missing from the list? The app is not installed on it. A fork has its issues disabled by default: enable them in its settings on GitHub.

Unlinking a board keeps its tasks, as ordinary ones.

## Close and reopen issues (everyone)

Connect your GitHub account once, from the banner on the board or from *Settings > Security*. If you try to complete a task before that, Looty offers to connect, then to resume the action when you return.

You also need the right to close the issue on GitHub. In the desktop app, connect from your browser: the connection then applies everywhere.
