# 0029 - Tasks by email: one mailbox per instance, the sender gives the right

Status: accepted

Context: a request often arrives as an email, and copying it into a task by hand loses its text and files. Members want to forward it to Looty and find a task. A self-hosted instance has no mail server of its own, and an address that creates tasks attracts spam and forged messages: anyone can write any name in a `From` header.

Decision:

**One dedicated mailbox per instance, read over IMAP.** The instance administrator gives Looty a mailbox it owns (`looty@example.com`). Every minute Looty reads the messages that arrived after the configuration; older ones are never touched. No mail server, DNS record or incoming port is needed.

**A board can have its own address, with a "+"** (an extension of the board, ADR 0031). `looty+site@example.com` leads to the board whose short name is `site`. The name is unique in the instance, taken from the board's name when the address is first shown. Nobody can change it afterwards, administrators included, and renaming the board does not either: an address saved in contacts keeps working. Not every provider delivers "+" addresses, so the feature turns on only once a test message sent to one has arrived. The account that sends notifications sends it, so setting up SMTP comes first; if the message cannot be sent, nothing is saved and the mailbox in use stays in place. An unknown name, a board the sender cannot edit and the plain address all lead to the member's default board, at first "To sort" in their personal space. The sender is not told which of these happened: that would reveal which boards exist.

**The address is not a secret; the sender gives the right.** A secret address per person or board leaks with the first forwarded message and must then be changed everywhere. Looty accepts members only, and creates the task with the member's own rights on the board, never with those of an instance administrator.

**Which address belongs to whom.** No extra step when Looty already knows: the address the OIDC provider declares verified, recorded at each sign-in and forgotten when it changes, and the verified address of a local account. A member with no proven address is told so where they copy Looty's address, with a button to receive a link. A member can add up to five others, each confirmed by a link that works only while signed in to the account that asked. If two accounts prove the same address, it belongs to neither.

**Proof that the member wrote the message.** Looty checks the DKIM signature itself, and does not trust the `Authentication-Results` header, whose author it cannot know. The signature must come from the sender's domain or a parent of it, and cover `From`, `Subject` and the header that names Looty. Without the last one, anyone who once received a message from a member could send it on to Looty. A signature limited to part of the body (`l=`) is not enough, since text can be added after it.

| Sender | Signature | Result |
|---|---|---|
| Member | Valid | Task created |
| Member | Missing or not sufficient | "To confirm" in the member's inbox |
| Anyone else | Any | Nothing, no reply; address and reason shown to the administrator |

If DNS does not answer, the message is tried again at the next pass. A message already received is skipped. Every other message filed without a task, automatic replies included, leaves its address and reason with the administrator: a message that disappears without a trace cannot be explained to its author. Messages sent from Looty's own mailbox are refused, because notifications may leave from it, unless a member proved that address and names a board. Looty never answers an email, so it cannot be used to send mail to a forged address or start a loop.

**"To confirm" stays bounded.** One notification for the whole list, updated in place; several messages can be decided at once; a message leaves after 14 days; beyond 20 waiting for one member the rest are refused and reported to the administrator. After 100 tasks in a day, a member's signed messages wait too.

**What becomes of the message.** Subject without reply prefixes: title. Text, reduced to what the editor keeps: description. Attachments: copied to the task, where they do not expire. Images in the text, text beyond the limit and files that cannot be kept are left out, and the task's activity says so. The task's identifier is derived from the message, so a pass interrupted halfway does not create it twice.

Processed messages, refused ones included, move to a folder of the mailbox and are deleted after 30 days (15 to 365, set by the administrator). Until then the person who wrote the message, and nobody else, can read the original from the task. Looty keeps no copy: it finds the message by its identifier and checks its SHA-256, because an identifier is easy to imitate. The database keeps the subject and an excerpt only while a message waits for its author.

**The button on the Mail page uses the same conversion.** "Create a task" opens the usual form filled in from the message, with its attachments to tick. Nothing is created before the person confirms.

Alternatives: a secret address per board or member (leaks, and says nothing about who wrote); receiving SMTP (a port, DNS and spam filtering for every self-hoster); a commercial inbound service (a third party would read the messages); trusting the mailbox provider's `Authentication-Results` (its format and presence vary, and a sender can write one); the board named in the subject (typed by hand, and it stays in the title).

Consequences: DKIM needs the `mail-auth` crate and outgoing DNS. Members whose provider does not sign, or signs with another domain, confirm each message. Unavailable in the demo. Later, additive: replying by email to a comment. People without an account, and creating a GitHub issue from an email, are out of scope.
