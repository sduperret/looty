# 0034 - Board insights: computed in the browser, from what the person can see

Status: accepted (`frontend/app/utils/boardInsights.ts`)

GLOSSARY: *Synthèse*.

Context: people want to see how a project is going without counting cards. The home page is personal ("what do I have to do?"), and the Prometheus endpoint describes the instance, with one token for everything.

Decision: **a fifth view of the board, computed in the browser from the tasks the board already loaded.**

- **No new route.** The board already holds every task the person may see, so personal tasks stay private and the filters apply without being written a second time on the server.
- **Always there, not an extension** (ADR 0031): it helps any board. It shows column limits and stale tasks when the *Workflow* extension is on.
- **Completed tasks always count**, even when the board hides them, otherwise progress would read 0%.
- **A column limit is only drawn next to the count it applies to.** The limit ignores filters and sub-tasks; as soon as the view counts something else, the limit disappears.
- **By person, only open work.** A ranking of completed tasks would turn the view into a way to watch people.
- It is not called *Statistiques* / *Analytics*: that page measures how members use the space, and is for administrators.

## Over time

- **`tasks_all.completed_at`, kept by a trigger**, because about ten places write `is_completed`. Reopening clears it. A task has one completion date, not a history: reopening one rewrites the past weeks.
- **A date is never invented.** For tasks completed before the update, it comes from the activity log, which keeps 30 days. The others have none; they are left out of the charts, and the view says how many. `updated_at` changes with every edit and would be wrong.
- The charts describe the tasks that are on the board today: a deleted or moved task leaves them.
- "Completed this week" on the home page uses this date too. It used to count any completed task edited during the week.

## On the home page

Each block of the view can be pinned to the person's own home page, for several boards at once. The widget id carries the board and the block (`insight:<board>:<kind>`), so the stored layout keeps its format and an older client simply skips it. A pinned block shows the whole board, without the filters of the moment, and loads the board as its page does. Once the person loses access, it says that the board cannot be found.

## Left out

Metrics in Prometheus (no notion of members, roles or filters), the average time spent in each column (only the last arrival is kept), and Android.
