# 0030 - Task dependencies: they warn, they never forbid

Status: accepted (`backend/src/dependencies.rs`)

GLOSSARY: *Dépendance*.

Context: a task often has to wait for another one, and Looty had no way to say so. Other tools tie this to rules: a blocked task cannot be closed, moving one shifts all the others. Those rules suit a planned project, much less a student group or an association whose links are often out of date.

Decision: **a dependency is information. Completing a blocked task asks for a confirmation in the interface, and the server accepts it.**

- The warning lives in the web interface only (the desktop app included). CalDAV, GitHub and the API have no way to ask a question, and the Android app shows the links without asking yet.
- No date is ever changed. The timeline marks a pair whose dates overlap.
- It is part of every board, with nothing to turn on: a board without links shows nothing more than two empty rows in the task panel.

## What can be linked

- Two tasks of the same workspace, with the right to edit its boards. The server accepts tasks of two boards, so that a link survives a move; the picker only offers those of the current board.
- Never a loop, and never a task with its own parent or sub-task: a parent already waits for its sub-tasks. This is checked when the link is added: filing a linked task under the other one later is allowed and keeps the link. Adding a link locks the workspace row, otherwise two people adding opposite links at the same time would form a loop.
- A shared task cannot wait for a personal one (ADR 0002): its title would show to everyone. The opposite is allowed, and only the owner sees it.
- At most 50 blocking tasks per task.

## Life of a link

The view `live_task_dependencies` decides what is shown: both tasks out of the trash, in the same workspace, with the personal rule above. The row itself stays, so a restored task finds its links again. Moving a task to another board keeps them. The next occurrence of a recurring task and a board made from a template start without any.

Links travel with the task (`blocked_by`, `blocks`) and only hold what everyone who sees the task may see, because the same message goes to the whole workspace.

## Left out

Choosing a task of another board, shifting dates in a chain, critical path, delays between two tasks, drawing a link on the timeline, editing links on Android, and GitHub's own issue dependencies.
