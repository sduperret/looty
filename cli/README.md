# looty, the command line client

Tasks, agenda and Markdown pages of a Looty instance, from a terminal or a script. Works on Windows, Linux and macOS.

```sh
looty login https://looty.example.org      # asks for an access token
looty task add Buy milk --due friday -p high
looty task list --due week
looty task done 3f2a91bc
looty agenda                               # events and due tasks of the day
looty page get "Meeting notes" > notes.md
looty page push "Meeting notes" notes.md
git log --oneline -5 | looty page push "Journal" --append
```

`looty <command> --help` lists every option. Add `--json` to any command for scripts.

## Install

- **Archive** (Windows, Linux, macOS): download `looty-cli-<version>-<os>-<arch>` from the releases tagged `cli-v*` and put `looty` in a folder of your `PATH`.
- **Debian, Ubuntu**: `sudo apt install ./looty-cli_<version>_amd64.deb`
- **Nix**: `nix run github:untypequicode/looty#cli -- task list`, or `nix profile add github:untypequicode/looty#cli`.
- **From source**: `cargo install --path cli --locked`

With the Debian and Nix packages the command is `looty-cli`: on Linux, `looty` already starts the desktop application. Without it, `alias looty=looty-cli`.

Completion: `looty completions bash|zsh|fish|powershell` prints the script of your shell.

## Sign in

Create a token in Looty, **Settings > Security & access > API tokens**. `task add`, `task done`, `page push` and `page new` need one that can write; a read-only token is enough for the rest. The token can also be limited to some workspaces.

`looty login` asks for it without showing it; a script can pipe it in. It is kept in `%APPDATA%\looty-cli\config.json` on Windows and `~/.config/looty-cli/config.json` elsewhere, in clear, in a file only you can read. `looty logout` forgets it here; revoke it in Looty if it may have leaked.

The instance needs a version with `/api/pages/{page}/markdown` for `page get`, `page push` and `page new`.

**Several instances**: run `looty login` for each one (`--name work`), then `looty instance use work`, or `-i work` for one command.

**Without a file** (CI): set `LOOTY_URL` and `LOOTY_API_TOKEN`. An `http://` address other than this machine also needs `LOOTY_ALLOW_HTTP=1`, as the token travels in clear.

## Good to know

- `looty workspace use NAME` and `looty board use NAME` choose where new tasks and pages go. `task list`, `task done` and `agenda` look in every workspace, unless `-w NAME` is given.
- Tasks and pages are named by their id, its first characters, or their title. A command that writes wants the exact title, and refuses to choose between two.
- `task add` assigns the task to you (`--unassigned` to avoid it), so that it shows in `task list`.
- `task done` never reopens a task: running it twice is harmless.
- `page push` keeps the previous version in the page's history. It refuses to replace a page that holds images, embeds or comments, which Markdown would lose (`--append` still works), and refuses an empty text.
- Plain `http://` is refused except on this machine, because the token would travel in clear (`--allow-http` to accept it).

Design: [ADR 0038](../docs/adr/0038-command-line-client.md).
