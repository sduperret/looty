# 0033 - External storage: attach a file, never synchronise

Status: accepted (`backend/src/external_storage.rs`, `backend/src/google_drive.rs`, `backend/src/task_links.rs`)

GLOSSARY: *Stockage externe*.

Context: files in the Looty Drive expire, so it does not replace a durable store, and people who host Looty often have a file server already. Until now they had to download a file and send it again, or paste its address (issue 595).

Decision: **each person connects their own account, browses it, and takes from it a link or a copy.** One connector, WebDAV, covers Nextcloud, OpenCloud, ownCloud, Seafile and simpler servers. Google Drive has its own.

## Whose rights

- **An account belongs to one person.** Nobody else can list it, import from it or learn that it exists, administrators included. A folder opened to a whole workspace was left out: its members would read with the rights of whoever connected it, around the access model (ADR 0022).
- **A link gives no access.** It opens the page of the file on the storage, which decides who reads it. The interface says so when choosing.
- **A copy is an ordinary upload**: tied to the page or the task (ADR 0022), 50 MB at most, and independent from the original.
- **Access tokens cannot use it**: a token given to a script for Looty should not open personal files kept elsewhere.

## Connecting

- **Nextcloud through its Login Flow v2**: the person approves in their browser and Looty receives an app password, never theirs. The pending request is not stored: the browser holds it, encrypted by the server and tied to the person. Disconnecting, or connecting the same account again, revokes the app password it had, if Nextcloud answers.
- **The others with an address, a username and a password** or an app token. OpenCloud tokens expire: connecting again replaces the password, in a window already filled in. The service is kept for this, and to name the account: the connector is the same.
- **The address of the server is enough**: Looty tries the usual WebDAV folders of that server, because people rarely know theirs. An address with a path is used as typed.
- Secrets are encrypted with `crypto.rs` and never sent back.

## Contacting a server someone typed

- **`STORAGE_ALLOW_PRIVATE`, separate from `CALDAV_ALLOW_PRIVATE`.** Reading files goes further than reading calendars, so an administrator who allowed one has not allowed the other.
- **Only what WebDAV describes is downloaded.** Looty asks for the properties of a file first, so an internal page that is not on a WebDAV server cannot be read this way.
- **The password never follows a redirection to another server.** The person is asked for the right address.
- The size is checked before and during the download, because the announced one can be wrong.

## Google Drive

- **`drive.file` only, with the picker Google shows in its own window** (the [redirect flow](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker)). Looty reaches the chosen files and nothing else. Browsing a whole Drive needs a restricted scope and a yearly security assessment, out of reach for a self-hosted instance.
- **No Google script and no API key.** The in-page picker needs both; the redirect needs neither, and works from the desktop app, whose links open in a browser.
- **No account is kept.** The access token lasts an hour, and the browser holds it encrypted by the server, like the Nextcloud request. People therefore go through Google each time, and an app left in testing is not affected by its refresh tokens expiring after 7 days.
- **The answer from Google is filed under the person signed in to the window that receives it**, in memory. Someone who follows an address prepared by another person does not hand them files.
- **Google documents have no file to download**: a copy is their PDF or Excel export. What cannot be copied is linked.
- Each instance sets its own client (`GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`); without it, Google Drive is not offered. **The administration checks it by redeeming a made-up code**: Google looks at the client first, so `invalid_grant` means that it accepts the ID and the secret. The redirect address cannot be checked this way, so it is shown to be copied.

## Links on a task

They have their own table instead of a row in the attachments: the Android versions already installed read every attachment as a file of Looty and would fail on an address.

## Left out

Synchronising both ways, which the clients of these servers already do. Next step, if people ask: Android.
