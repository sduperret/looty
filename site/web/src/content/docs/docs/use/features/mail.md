---
title: "Mail"
seoTitle: "Looty mail: read and write email next to your tasks"
description: "Connect your mailbox to Looty to read and write email beside tasks, documents and calendar, with passwords stored encrypted on your own instance."
---

Looty can show your mailbox next to your tasks, documents and calendar, so you do not have to switch apps.

Connect your mailbox with the details given by your mail provider. Passwords are stored encrypted on the instance. Your administrator decides whether the instance also sends notification emails (see [email for hosts](/docs/host/services/)).

## Create a task from an email

Open a message and press **Create a task**. The usual form opens with the subject, the text and the list of attachments: choose the board, the column and a due date, untick the files you do not need, then create. Nothing is created before that.

## Write to Looty

If your administrator has set up Looty's mailbox, you can also send or forward an email to it, from any mail app:

- **To a board**: open the board's menu and choose **Copy email address**. It looks like `looty+site@example.com`.
- **To Looty's plain address**: the task goes to your default board, at first "To sort" in your personal space. You can change it in **Settings → Security & access**.

The subject becomes the title, the text the description, and attachments are copied to the task. If something could not be kept, such as images in the text, the task's activity says so. **See the original email**, in the same place, shows you the whole message for as long as the instance keeps it (30 days by default). Only you can open it.

Looty recognises the address of your account. To write from another one, add it in **Settings → Security & access** and open the link you receive.

### Emails to confirm

Anyone can put your address in the "From" field. When the mail server's signature does not prove that a message comes from you, Looty does not create the task: the message waits at the top of your inbox, where you create the task or ignore it. Without an answer it leaves the list after 14 days.
