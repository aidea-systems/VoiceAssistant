# Backlog — web

Ids: WEB-19 (next free)

The PWA (`apps/web`): chat, call, auth, i18n, service worker.

## Open

### WEB-18 · Medium · An invited user has no way to set a password, and the runbook says to invite

- **Check:** Code reading (found 2026-12-07 preparing the director's account; no invitation was
  sent to try it)
- **Where:** `apps/web/src/contexts/AuthContext.tsx` signs in with `signInWithPassword` only, and
  nothing in `apps/web/src` calls `updateUser` or handles an invite or recovery link;
  `docs/RELEASE-RUNBOOK.md` → Connecting Outlook, B.3 and G, add users by **Send invitation**
- **What happens:** the invitation link gives the user one session at most (supabase-js reads it
  from the URL) and no password, so after a sign-out, an expired session or on a second device
  the sign-in form refuses them and only the operator can help
- **Fix direction:** a set-password screen for invite and recovery links, or the runbook says
  **Add user → Create new user** with a password and **Auto Confirm User** (the workaround until
  then; the operator hands the password over in person)

### WEB-17 · Medium · A link the model writes from an email's text is clickable in chat

- **Check:** Code reading (the mail tool review, Part 13b)
- **Where:** `apps/web/src/components/ui/MarkdownView.tsx` renders Markdown links as anchors
  (images are already plain text)
- **What happens:** an email can carry instructions to write a link whose query string holds
  mail content (`https://evil.test/?d=…`); the model is told never to (the mail rules: no links
  from messages, the address as plain text), but the prompt is not a boundary, and one click
  sends the data out
- **Fix direction:** show a link's target in plain text beside it, or render links only for an
  allowlist of hosts, or not at all in answers that followed a mail tool; with a C or K test

### WEB-16 · Medium · OQ: the in-app call does not survive a locked phone, so it is not a car channel

- **Check:** Confirmed by platform behaviour, not by us (`docs/research/2026-11-03-call-first.md`
  §2: iOS suspends WebRTC and the microphone when the screen locks or the PWA leaves the
  foreground; Android Auto admits no third-party assistant; CarPlay's conversational-app
  entitlement is native-only)
- **Where:** `apps/web` call button and `useVoiceCall`; the PWA as a whole in a car
- **What happens:** a driver who starts the in-app call and locks the phone loses the call; the
  PWA cannot appear on the car's screen at all
- **Fix direction:** none in the PWA. The car channel is the phone number (decision 0012, Part 11);
  the call button stays behind `WEB-1` as the desk and test channel. A native wrapper with the
  `voip` background mode is roadmap step 7, only if the companion needs it (open question 15)

### WEB-1 · Low · The call button needs a per-user feature flag before a trial

- **Check:** Code reading (the button arrives in Part 6)
- **Where:** `apps/web` call button; the API's `POST /voice/sessions`
- **What happens:** Landmark's flag was a compile-time constant, all-or-nothing; a trial with a
  few users on production needs the button (and the endpoint) gated per user or per role
- **Fix direction:** a `users.features` column or a role check in the API, read by the PWA to
  show the button; the API refuses `POST /voice/sessions` for users without it (`not_found`)

### WEB-2 · Low · No live transcript during a voice call

- **Check:** Code reading (Part 6 left it out by plan)
- **Where:** `apps/web/src/components/Chat/ChatPanel.tsx` (the call banner), `useVoiceCall`
- **What happens:** during a call the panel shows only the "Poziv u tijeku" banner; what the
  caller and the agent say appears nowhere until the call's rows are loaded as a conversation
- **Fix direction:** subscribe to the agent's transcription events on the LiveKit room (or the
  worker's data messages) and render them as provisional rows under the banner

### WEB-3 · Low · OQ: tool chip and client-side error labels are Croatian only

- **Check:** Code reading
- **Where:** `apps/web/src/components/Chat/lib/labels.ts`
- **What happens:** with the UI switched to English, chips ("Pretraživanje artikala") and the
  inline failures ("Preimenovanje razgovora nije uspjelo.") stay Croatian, like the model's
  answers and the API's error messages; the plan chose one Croatian label map on purpose
- **Fix direction:** decide whether English users should see English chips; if so, move the two
  maps into the locale files and key `toolLabel` / `errorLabel` through `t()`

### WEB-12 · Low · A deploy while a page is open breaks the lazy LiveKit chunk (R-W9)

- **Check:** Confirmed, narrowed (R-W9, verified 2026-10-30)
- **Where:** `apps/web/vite.config.ts` (`registerType: 'autoUpdate'`), `useVoiceCall.ts`
  (`import('livekit-client')`), `main.tsx`
- **What happens:** the old `index-*.js` imports `vendor-livekit-<oldhash>.js`; while the old
  service worker controls the page the precache serves it, but once the new worker activates (a
  second tab, a navigation, the 24 h update check) the old chunk is gone from cache and server
  and the first call click fails with `start_failed`
- **Fix direction (2026-11-02):** either prompt for a reload when a new service worker is waiting
  (`registerType: 'prompt'` with `onNeedRefresh` → a toast "Nova verzija je dostupna" with a reload
  action, so the old page never meets the new precache), or retry the failed import once after a
  reload (`vite:preloadError` listener in `main.tsx` that calls `location.reload()` once per
  session). The prompt is the better fit for a PWA that stays open all day; the retry is the
  smaller change and also covers a CDN hiccup

## Resolved

### WEB-4 · High · A failed turn on an existing conversation is wiped, with the typed text (R-W1)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): the post-stream reload appends the stream's client-only tail (its error rows, and the typed row when no event arrived) after the canonical rows; tests `WEB-4` in `useChatStore.test.ts`.

### WEB-5 · High · A transient profile re-read failure at token refresh signs the user out of the UI (R-W2)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): a failed profile read keeps the session and the previous profile and is retried with a backoff (5 s, 15 s, 60 s); without a previous profile the form says `network`; only a missing row signs out. Tests `WEB-5` in `AuthContext.test.tsx`.

### WEB-6 · Medium · Conversation and session loads are capped at 1000 rows, and the leaf goes stale (R-W3)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): `listSessions` and `loadSession` page with `range()` (1000 per page) until an empty page (V-9, 2026-11-02; a short page was the stop before), ordered by `updated_at desc, id desc` and `created_at asc, id asc`; the API's bounded history was not used because it is the model's 200-row context window behind a service-role-only function, not what a reader of the conversation should see. Tests `WEB-6` in `chatService.test.ts`.

### WEB-7 · Medium · A foreign or deleted conversation id renders as an empty new conversation (R-W4)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): when a selected session has no rows the store reads the `ai_sessions` row by id (`findSession`, `maybeSingle`) and a null is `messagesStatus = 'not_found'`, rendered as a not-found state with the composer disabled; an owned empty session stays ready. Tests `WEB-7` in `useChatStore.test.ts` and `chatService.test.ts`.

### WEB-8 · Low · The call banner says "Poziv u tijeku" twice (R-W5)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): `call.banner` no longer starts with the `call.live` words in hr and en; test `WEB-8` in `locales.test.ts` (which also pins identical key sets, `I01`). <!-- needs native review -->

### WEB-9 · Low · Stopping or leaving a brand-new conversation plants the interrupted marker in the fresh view (R-W6)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): the store counts view replacements (new conversation, select, user change) and a stream whose view was replaced ends without touching it; a plain stop still leaves the typed row and the marker. Tests `WEB-9` in `useChatStore.test.ts`.

### WEB-10 · Low · `useVoiceCall`: a closed tab never ends the call; tracks are removed without `detach()`; `TrackUnsubscribed` is unhandled (R-W7)

- Fixed 2026-10-30 on fix/web-review (PR #25, `a38ae0f`): a `pagehide` listener ends the call through `endVoiceCall(id, { keepalive: true })`; tracks are kept and `detach()`ed before their elements are removed; `TrackUnsubscribed` detaches its track. Tests `WEB-10` in `useVoiceCall.test.ts` (livekit-client is a scripted module there: WebRTC has no wire a fetch fake could answer).

### WEB-11 · Low · No stall detection on the chat stream (R-W8)

- Fixed 2026-11-02 on fix/web-review (PR #25, `a38ae0f`): `readSseBody` races every read against a stall clock (`stallMs`, reset by any chunk, keepalive comments included) and throws `SseStallError` after cancelling the body; `streamMessage` passes 45 s (three missed keepalives) and the store renders it as the `stream_stalled` inline error. Tests `WEB-11` in `sse.test.ts`, `chatService.test.ts` and `useChatStore.test.ts`.

### WEB-13 · Low · The language switcher swallows a failed `updateLanguage` (R-W10)

- Fixed 2026-11-02 on fix/web-review (PR #25, `a38ae0f`): `setLanguage` puts i18next back on the previous language when `updateLanguage` fails and rethrows; the switcher shows the `common.language_save_failed` toast (hr/en). Test `WEB-13` in `AuthContext.test.tsx`.

### WEB-14 · Low · Accessibility gaps in the shell (R-W11)

- Fixed 2026-11-02 on fix/web-review (PR #25, `a38ae0f`): the drawer is a `dialog` (`aria-modal`, focus moves in, Tab cycles, Escape closes, focus returns to the toggle); toasts have a labelled dismiss button and Escape dismisses the newest; the message list is a `log` live region with the provisional bubble excluded; every Spinner has a label; `<html lang>` follows the switch. Tests `WEB-14` in `i18n.test.ts` and `Toast.test.tsx`. The manifest `description` stays Croatian: the manifest is static and the product name is a placeholder.

### WEB-15 · Low · The store, auth context, voice hook and services have no tests; `isChatEvent` checks only `type` (R-W12)

- Fixed 2026-11-02 on fix/web-review (PR #25, `a38ae0f`; two branch commits: the suites, then `isChatEvent` and the routes): tests for the store (`useChatStore.test.ts`), the auth context, the voice hook, the chat service and `lib/api` over the fakes in `src/test/`; `isChatEvent` checks the required fields of every event type (`types/api.test.ts`); `sw-routes.test.ts` builds the PWA and reads `sw.js` back, which showed that the function `urlPattern` lost its closure and matched the worker's own origin, so the routes are RegExps carrying the origin now.
