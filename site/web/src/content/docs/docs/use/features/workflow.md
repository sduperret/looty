---
title: "Workflow"
seoTitle: "Column limits and stale tasks in Looty"
description: "Spot bottlenecks on a Looty board with advisory column limits and stale task highlighting."
---

The **Workflow** extension helps you see where work piles up and which tasks have stopped moving. It is strictly **advisory**: it never blocks creating or moving a task, never moves anything automatically, and sends no notifications.

## Turn on the extension

You need permission to manage boards.

1. Open *Board settings > Extensions*.
2. Turn on **Workflow**: its settings page opens.
3. Set column limits and the stale task threshold, then save.

The Extensions list shows live status: configured limits, stale threshold, and current counts of columns over limit and stale tasks.

Turning the extension off hides the signals and rejects changes to its settings, while keeping your saved values for when you turn it back on.

## Column limits

Each column can have an optional advisory limit (`1` to `999`), except the **Done** column which is always excluded.

- Both **Board** and **List** views display `6 / 5` in the header and highlight overflow.
- The count **ignores active filters and sub-tasks**, so it reflects the real load of the column.
- From a column’s **⋯** menu, **Column limit…** jumps straight to the settings.
- Switching the **Done** column in board automations clears any limit that column had.

## Stale tasks

An open task that stays in the same column past the configured threshold (**14 days** by default, `1` to `365`, or blank to disable) displays how long it has been there on its card, in **List** view, and in the task detail panel.

- Completed tasks and tasks in the **Done** column are excluded.
- Reordering a task inside the same column keeps its timer; moving it to a different column resets it automatically.
- The **Stale** filter (also available from the command palette) isolates stale tasks.
- Sorting by **Time in column** puts the oldest tasks first by default.

## Templates

A [board template](/docs/use/features/templates/) saved while the extension is active keeps the stale task threshold and column limits (excluding the **Done** column). If the extension is off on the source board, those settings are omitted.

## What it does not do

- It never stops you from adding or moving a card past a limit.
- It never moves or closes tasks automatically.
- It sends no reminders or notifications.
