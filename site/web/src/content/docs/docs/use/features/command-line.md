---
title: "Command line and keyboard"
seoTitle: "Looty command line (CLI), keyboard shortcuts and Vim keys"
description: "Capture and complete tasks, read your agenda and push Markdown pages to Looty from a terminal on Windows, Linux or macOS, and use Looty without the mouse."
---

`looty` is a small program for the terminal: it creates and completes tasks, shows your agenda, and reads or writes pages in Markdown. It works on Windows, Linux and macOS.

## Install

- **Windows, Linux, macOS**: download the `looty-cli-…` archive of your system from the [releases](https://github.com/untypequicode/looty/releases) tagged `cli-v…`, and put `looty` in a folder of your `PATH`.
- **Debian, Ubuntu**: download the `.deb` from the same place, then `sudo apt install ./looty-cli_….deb`.
- **Nix**: `nix run github:untypequicode/looty#cli -- task list`.

:::note
With the Debian and Nix packages the command is called `looty-cli`, because `looty` starts the desktop app there.
:::

## Sign in

1. In Looty, open **Settings > Security & access > API tokens** and create an [access token](/docs/use/features/api-webhooks/). It must be able to write if you want to create tasks or change pages.
2. Run `looty login https://looty.example.org` and paste the token (it is not shown).

The token is kept in a file only you can read. For several instances, sign in to each one and switch with `looty instance use NAME`.

## Tasks and agenda

```sh
looty task add Buy milk --due friday --priority high
looty task list --due week
looty task done 3f2a91bc
looty agenda
looty agenda monday --days 5
```

`looty workspace use NAME` and `looty board use NAME` choose where new tasks go. The lists cover all your workspaces; add `-w NAME` for a single one.

## Pages

```sh
looty page get "Meeting notes" > notes.md
looty page push "Meeting notes" notes.md
date | looty page push "Journal" --append
looty page new "Report" report.md
```

`push` replaces the text of the page; the previous version stays in its history. It is refused if the page holds images, embeds or comments, which Markdown would lose: use `--append`, or edit the page in Looty.

## In scripts

Add `--json` to any command. Without a configuration file, set `LOOTY_URL` and `LOOTY_API_TOKEN` (and `LOOTY_ALLOW_HTTP=1` if the address is in plain `http://`). A command that fails ends with a code other than 0.

## Keyboard in Looty

Press `?` in Looty for the full list.

| Keys | Where | What |
| --- | --- | --- |
| `J` / `K` | My tasks, Inbox, Documents, boards | next / previous row |
| `Enter` | the same | open |
| `X` | My tasks, boards | complete the task |
| `X` | Inbox | mark as read or unread (`Shift` `X`: all as read) |
| `F`, `S` | Documents | filter, favorite |
| `G` then `H` `I` `M` `D` `C` `E` `P` `S` | everywhere | Home, Inbox, My tasks, Documents, Calendar, Mail, Projects, Settings |

**Vim keys**: turn them on in **Settings > Preferences > Writing**. They apply to project files (code, LaTeX, Markdown…) and notebooks, not to pages. The setting follows you on all your devices.
