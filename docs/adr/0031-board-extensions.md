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

## GitHub

A linked repository always means an active extension: linking one turns it on, and turning it off unlinks them all, in the same transaction. Linked but paused would let the board and GitHub drift apart without anyone seeing it. The board row is locked first, so that a repository cannot be linked in between.

## Tasks by email

The extension governs the board's own address. While it is off, that address behaves like an unknown one (ADR 0029): the message goes to the member's default board, and the sender is not told. This also holds for a message that was waiting for a confirmation. The address is kept and comes back unchanged. A member's default board does not need the extension, since that choice is the member's own.

## Existing boards and templates

The migration turns GitHub on for linked boards, and email on for boards that received a message or chose an arrival column. A template carries the active extensions except GitHub: a repository belongs to its board.

## Left out

Extensions written by third parties, a setting for a whole workspace, and turning extensions on from Android. The app needs no change: it only shows what an active extension produces.
