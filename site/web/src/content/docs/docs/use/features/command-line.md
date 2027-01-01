---
title: "Command line and keyboard"
seoTitle: "Looty command line (CLI), keyboard shortcuts and Vim keys"
description: "Capture and complete tasks, read your agenda and push Markdown pages to Looty from a terminal on Windows, Linux or macOS, and use Looty without the mouse."
---

`looty` is a small program for the terminal: it creates and completes tasks, shows your agenda, and reads or writes pages in Markdown. It works on Windows, Linux and macOS.

## Install

Linux and macOS, in a terminal:

```sh
curl -fsSL https://looty.untypequicode.fr/cli.sh | sh
```

Windows, in PowerShell:

```powershell
irm https://looty.untypequicode.fr/cli.ps1 | iex
```

It installs for you only, without administrator rights. Run the same line again to update.

:::note[On Linux, type `looty-cli`]
There, `looty` starts the desktop app. The examples below say `looty`: type `looty-cli`, or add `alias looty=looty-cli` to your shell’s start-up file (`~/.bashrc`, `~/.zshrc`).
:::

### Other ways

- **Archives**: download the `looty-cli-…` archive of your system from the [releases](https://github.com/untypequicode/looty/releases) tagged `cli-v…`, and put `looty` in a folder of your `PATH`.
- **Debian, Ubuntu**: download the `.deb` from the same place, then `sudo apt install ./looty-cli_….deb`.
- **Nix**: `nix run github:untypequicode/looty#cli -- task list`.

## Sign in

1. In Looty, open **Settings > Security & access > API tokens** and create an [access token](/docs/use/features/api-webhooks/). It must be able to write if you want to create tasks or change pages.
2. Run `looty login https://looty.example.org` and paste the token (it is not shown). The address of any page of your instance works too.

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
looty page edit "Meeting notes"
```

`push` replaces the text of the page; the previous version stays in its history. It is refused if the page holds images, embeds or comments, which Markdown would lose: use `--append`, or edit the page in Looty.

`edit` opens the page in your text editor (`$EDITOR`) and writes it back when you close it. If someone changed the page in the meantime, nothing is overwritten and your text is kept in a file.

:::caution[Windows PowerShell 5 and accents]
The PowerShell that comes with Windows damages accents in pipes and with `>`. Use files there: `looty page get "Notes" -o notes.md`, then `looty page push "Notes" notes.md`. PowerShell 7.4 and later have no such problem.
:::

## In scripts

Add `--json` to any command. Without a configuration file, set `LOOTY_URL` and `LOOTY_API_TOKEN` (and `LOOTY_ALLOW_HTTP=1` if the address is in plain `http://`). Exit codes: 0 done, 1 refused or incomplete, 2 wrong command line, 3 instance out of reach (try later), 4 sign in again.

If the instance is restarting, the command tries again for a few seconds, without creating anything twice. Piped text that could not be sent is kept in a file, named in the message.

## If something goes wrong

`looty status` checks the instance, its version, the token and your default choices.

- **`looty` is not found** right after installing: open a new terminal (in an editor, restart the editor).
- **`which workspace?` or `which board?`**: you have several. Choose once with `looty workspace use NAME` and `looty board use NAME`.
- **The instance refuses the token**: it was revoked or has expired. Create another one and sign in again; your choices are kept.
- **`page get` or `page push` answers "not found"** for a page you can open: the instance needs an update.
- **Your instance is behind another sign-in page** (a proxy): `/api/` must be reachable without it.
- **Remove it**: `looty logout`, then delete the program: `~/.local/bin/looty-cli` on Linux, `~/.local/bin/looty` on macOS, `%LOCALAPPDATA%\Programs\looty-cli` on Windows.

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
