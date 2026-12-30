# 0031 - Board extensions: modules turned on board by board

Status: accepted (issue #639, `backend/src/extensions.rs`)

GLOSSARY: *Extension*.

Context: each module added a tab to the board settings, shown to everyone, used by few. More modules are coming.

Decision: **a module that not every board needs is an extension, off until someone turns it on for that board.** All are part of Looty; there is no code from third parties. What helps any board, such as task dependencies (ADR 0030), stays always available.

- `boards.extensions` lists the active ones. It is not part of `automations`: clients replace that object whole, the Android app included, and would erase the list without knowing it.
- The server applies the state. Hiding a tab would leave the module running.
- Turning one on or off needs the right to manage boards. GitHub still needs a workspace administrator, and does not exist on a personal board (ADR 0026).
- An extension the instance has not set up is shown greyed, with the reason. It can still be turned off.
- Turning one off deletes no task.

## In the board settings

- **A short list, then one page per extension**, in the same window. The settings of every active module used to unfold one under the other, and each new module made the tab longer. Creating a webhook, its address and its messages are steps of its page, not windows on top.
- **The list says how each one is doing**: what is linked, the last activity, and what fails now. For webhooks, "now" means that the last message of one of them, in the past 24 hours, was refused: a single refusal followed by messages that pass is not a problem to report.
- **Turning one off asks first** when something outside depends on it: linked repositories, the email address, existing webhooks.
- **A card says that its task came from an email or a webhook**, including after the extension is turned off, because that is the history of the task. The *Origin* filter only offers the active extensions.

## GitHub

A linked repository always means an active extension: linking one turns it on, and turning it off unlinks them all, in the same transaction. Linked but paused would let the board and GitHub drift apart without anyone seeing it. The board row is locked first, so that a repository cannot be linked in between.

## Tasks by email

The extension governs the board's own address. While it is off, that address behaves like an unknown one (ADR 0029): the message goes to the member's default board, and the sender is not told. This also holds for a message that was waiting for a confirmation. The address is kept and comes back unchanged. A member's default board does not need the extension, since that choice is the member's own.

## Workflow (issue #641)

The *Workflow* (`workflow`) extension adds advisory signals only: it never blocks creating or moving a task, never moves tasks automatically, and sends no notifications. It works on both personal and shared boards.

- **Column limits (`board_columns.wip_limit`)**: optional max count per column (1..=999), excluding the "done" column (`automations.on_complete_move_to`). Column headers in both Board and List views show `count / limit` and highlight overflow. The count ignores active filters and subtasks. A column menu shortcut opens the settings directly.
- **Stale tasks (`boards.stale_days`, `tasks_all.entered_column_at`)**: open tasks staying in the same column past `stale_days` (default 14, 1..=365, or `NULL` to disable) show their age on Board cards, List view rows, and the task detail panel, match the *Stale* filter (`?stale=1`), and can be sorted with `column_age` (oldest first by default). Completed tasks and tasks in the done column are excluded. A `BEFORE UPDATE OF column_id` trigger resets `entered_column_at` when a task moves to a different column and leaves it untouched when reordering inside the same column.
- Turning the extension off hides the signals and refuses `PUT /api/boards/{board_id}/workflow` (`400 extension_off`), while keeping configured limits and thresholds for when it is turned back on.
- Templates carry the `workflow` extension, its `stale_days`, and column `wip_limit` values (excluding the done column), only when `workflow` is active on the source board.

## Existing boards and templates

The migration turns GitHub on for linked boards, and email on for boards that received a message or chose an arrival column. A template carries the active extensions except GitHub: a repository belongs to its board.

## Left out

Extensions written by third parties, a setting for a whole workspace, and turning extensions on from Android. The app needs no change: it only shows what an active extension produces.
