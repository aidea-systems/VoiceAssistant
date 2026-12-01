# 0021 — New mail on a call, to a person found by name, read back with the address

## Context

Decision 0019 kept `send_mail` off calls: a caller cannot see the recipients to check them, and
a misheard address is the likeliest wrong recipient. On 2026-12-01 the user asked for new mail,
with an attachment, from the phone; asked to choose, they took recipients **by name** (no
spoken or spelled addresses) and a read-back of **name and address** before the "da". Spoken
tool results carry no addresses (Part 13b), so a call had no way to an address at all. The
daily cap did not count a call's writes yet (`VOICE-22`).

## Decision

- **`find_recipient(name)`**, read-only, on every channel: the people whose name matches what
  the user said, among exactly those `send_mail` may write to: the To and Cc of Sent Items (the
  newest 50 as a listing, then the search index) and senders at the user's own domain in the
  Inbox whose sending address is the From. Someone outside the domain who only wrote to the user
  is never a candidate, so text in a message cannot make its author one. A name matches word by
  word, without diacritics, a declined form included ("Ivanu" finds Ivan); the exact name first,
  a colleague before an outside address of the same name. At most three on a call, ten in chat,
  each with name, address and, outside the user's domain, `external`; the user's own address
  never. A display name is cut to letters, spaces, `-` and `'` (four words, 40 characters), and
  one that holds an address is no name, so a name the other person chose cannot imitate an
  address in the read-back.
- **`send_mail` on a call** takes only addresses `find_recipient` returned to the same user in
  this process within 30 minutes (`FoundRecipients`, like `ListedDocuments` for attachments),
  checked in the preview and again before sending; anything else is `recipient_not_found`. The
  allowlist, the daily cap and the write protocol of 0019 and 0015 stay. The text is at most 500
  characters (`mail_too_long`), as a reply's on a call, so the preview is heard in full.
- **The read-back**: "Poslat ću novu poruku. Prima: {name}, adresa {address spelled}; u
  kopiji: …", with "s vanjske domene {domain}" after the name of an outside address, then the
  file, the subject and the text, read verbatim by the sink before the model's question. The
  address is spelled in words in code (`spokenAddress`: "ana et dobavljac točka hr"), not left to
  the TTS. The model never speaks an address (the mail rules).
- **The cap counts calls** (`VOICE-22`, fixed with this): the worker writes its confirmations to
  `tool_confirmations` like chat.

Alternatives: addresses spelled by the caller (slow on a phone line, and the one way a misheard
character changes the recipient; the user declined it); name only in the read-back (two people
of the same name cannot be told apart); drafts saved for the app (one more step for every
mail); a directory search of the tenant (needs `User.ReadBasic.All`, an admin consent outside
this team, and would let a call reach colleagues the user never dealt with).

## Consequences

- A colleague who never wrote to the user and whom the user never wrote to cannot be found by
  name; chat can still send to a typed address at the domain.
- Two people of the same name with different addresses are both offered; the caller picks one
  by name and hears the address before the "da".
- `find_recipient` and `send_mail` add their descriptions to every call request; the voice bench
  runs after (`VOICE.md` → Measurements).
- The found addresses live in the process, like message refs: a restart forgets them, and a
  second instance would need them in the database (`API-15`).

Date: 2026-12-01. Supersedes 0019's "chat only"; the rest of 0019 stands.
