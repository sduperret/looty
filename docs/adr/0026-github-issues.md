# 0026 - Boards linked to a GitHub repository, with actions made by each member

Status: accepted

Context: teams that code follow their work in GitHub issues and the rest of it in Looty. They want one board that shows both. Two requirements shape the design: it is configured by administrators for each board, and **an action is always attributed to the person who made it**, on GitHub and in Looty. A shared token cannot do that: every action would carry the name of the token's owner.

Decision:

**One GitHub App per instance.** The instance administrator creates it from Administration with GitHub's manifest flow: Looty sends the name, addresses and permissions, the administrator confirms on GitHub (for their account or an organization), and Looty receives the identifiers and secrets, stored encrypted (`crypto.rs`). Nothing is copied by hand, and no Looty-owned service sits between an instance and GitHub. Permissions: `Issues: write` and the mandatory `Metadata: read`. Event: `issues`. After installation GitHub returns to Looty (setup URL); the `installation_id` it adds can be forged and is ignored.

The app is registered as *public* by default, because only members of the owning organization can authorize a private one. Public means that strangers can install it on their own repositories: Looty ignores any installation that no board uses.

**Three mechanisms, one role each.**

| Mechanism | Role |
|---|---|
| Member's GitHub account (OAuth, `state` and PKCE) | Every write to GitHub, in the member's name |
| App installation token (1 hour) | Import and background reads |
| App webhook (one address for the instance) | Announces changes at once |

**GitHub account of a member.** Connected from the member's settings, not a way to sign in to Looty. GitHub shows the member as the author, with the app's badge, and grants only what both the member and the app may do. The access token lasts 8 hours and the refresh token 6 months, single use: a refresh holds a lock on the row, or two requests at once would disconnect the member. Both are encrypted and never returned. The account is identified by its numeric id, since a login can change.

**Linking a board.** A workspace administrator who has connected their GitHub account picks a repository, an optional label, the column for open issues and the done column (the board's existing automation). Looty checks **with the administrator's own token** that they can write to the repository: the app is shared by the whole instance, so its installation alone must not let one workspace read the repositories of another. One board, one repository. A personal board cannot be linked. A board can also be created from a repository in one step, already linked, with columns suited to issues. For a private repository, Looty warns that everyone who can see the board will see its issues.

**An issue is a normal task with a link.** `github_issues` holds the repository, number, issue id, task id and the last known state. Title, description and open/closed state belong to GitHub; title and description are read-only in Looty, refused by the API too. Column, dates, priority and comments belong to Looty and are not sent. Labels and people follow in both directions (below). Pull requests, which the issues API also returns, are skipped. A linked task cannot repeat or be validated per person. Descriptions come from GitHub as HTML and go through the usual sanitizer.

**Looty to GitHub: create, close and reopen.** Completing a linked task, or moving it to the done column, closes the issue; the opposite reopens it. GitHub is called first and the task changes only if GitHub accepts, so the two never disagree silently. If the member has no connected account, the action is refused with a "Connect GitHub" button; without the right on GitHub, it is refused with the reason. **Looty never falls back to another identity.** Every path that completes a task (board, bulk actions, public API, assistant, Android) goes through the same function.

**Creating an issue is always asked for.** On a linked board, a task never goes to GitHub by itself: someone presses "Create the issue", or ticks the option when creating the task, because the repository may be public and an issue is hard to take back. It is created in that person's name, then the task follows it like any other. The description is sent as Markdown. Mentions lose their `@`, which would notify an unrelated GitHub user, and images stored in Looty are left out, since nobody could open them from GitHub. Only labels of the repository are sent, plus the board's import label: GitHub would create the others in it. People are assigned one by one once the issue exists: a single person GitHub refuses would otherwise make the creation fail. The board's synchronization lock is held until the link is saved, so the webhook cannot import the new issue a second time. Subtasks and tasks that are personal, repeated, per person or already done are refused.

**Labels and people, in both directions.** Every synchronization reads the repository's labels, including unused ones, and offers new ones on the board; one deleted from the board does not come back unless an issue receives it. Adding or removing a repository label, or a person, on a linked task does the same on the issue, in the actor's name. Labels made in Looty are never sent. A person is matched through their connected account, only within the workspace; unknown GitHub accounts are ignored. People assigned through a group stay in Looty: GitHub accepts ten assignees, and nobody chose them one by one.

Unlike closing, these changes never wait for GitHub's approval: they matter in Looty even for someone GitHub does not know. The task changes first, then GitHub is called; if it refuses, the change stays in Looty and the person is told why. GitHub drops an assignee it does not accept without an error, so Looty reads its answer.

`github_issues` keeps the labels and assignees last seen on GitHub. Only the difference with that state is applied to the task, so what exists in Looty alone is never removed, and an echo changes nothing. Sending takes the board's synchronization lock, or a read that began earlier would undo the change. On boards linked before this, the first read only records the state: earlier assignments are left as they are.

**GitHub to Looty: the webhook is a signal, not the data.** Looty checks `X-Hub-Signature-256`, answers within GitHub's 10 seconds, then reads the issue again through the API. Events that arrive late, twice or out of order are therefore harmless, and the echo of Looty's own action finds nothing to change. The event's sender is shown as the author: the Looty member who connected that account, otherwise the GitHub login.

GitHub does not resend failed deliveries. A catch-up reads the issues changed since the last pass, every hour, and every 5 minutes when no webhook has arrived for a week (an instance unreachable from the Internet, or a broken webhook). It does not know who closed an issue, so it asks GitHub for that issue's events. A "Synchronize" button runs it at once.

**Ends of life.** Deleting a linked task never deletes the issue, and the issue is not imported again. The first import takes open issues only; an issue closed before it was ever imported stays out. An issue deleted or transferred on GitHub keeps its task, unlinked. Unlinking a board keeps its tasks as ordinary ones. If the app is uninstalled or loses the repository, the board says so and stops synchronizing.

Alternatives: a personal access token per workspace (wrong author, and a long-lived secret); a webhook alone (one direction, no existing issues, set up by hand per repository); an OAuth app (acts for members, but with access to all their repositories and no background identity); one public "Looty" app for all instances (its private key cannot be shared with self-hosted servers); full two-way editing (needs conflict resolution on text, left out on purpose).

Consequences: each member connects GitHub once before closing an issue from Looty. Signing the app's token needs RS256, done with `ring`, already in the dependency tree through rustls. Later steps, each additive: comments, then linked pull requests. GitHub Enterprise Server and other forges are out of scope, but tables and routes are named after GitHub rather than made generic too early.
