# 0023 — The keypad PIN can be switched off for every caller: `PHONE_PIN_ROLES=none`

## Context

Decisions 0013 and 0014 made identity on the phone channel an enrolled number plus a keypad PIN
for every pilot caller, because the caller ID a trunk presents is not proof of who is calling. The pilot caller drives: typing
four digits and `#` on a phone in a car is the hard part of every call, and on 2026-12-07 the
user asked for the PIN to go, since only an enrolled number is admitted anyway.

Two things were checked that day before building it:

- **The network.** The caller ID of a call is supplied by the side that places it, and services
  that let a caller present a number of their choice exist. Twilio passes on what it receives.
- **The trunk.** The inbound trunk of `docs/DEPLOY-RUNBOOK.md` → 11.2 carries only `numbers`.
  LiveKit's documentation says a trunk whose `allowed_addresses` is empty "accepts calls from any
  address", that Twilio Elastic SIP Trunking does not support the trunk's username and password,
  and that `allowed_addresses` "must be enabled for your project" by LiveKit support: "until it's
  enabled, the list is saved but not enforced". So a SIP request sent straight to the project's
  SIP endpoint, with any number in it, reaches the worker without passing Twilio at all.

With the PIN neither matters: a forged number still meets the prompt and the lockout.

## Decision

- `PHONE_PIN_ROLES` takes `none`, alone: no role is asked for a PIN, and the gate admits an
  active enrolled number on the plain greeting ("Dobar dan, ovdje asistent tvrtke. Izvolite.").
  The default stays every role. An empty value stays a start-up error, so a blank line in an env
  file never switches the PIN off; `none` beside a role is refused.
- Nothing else changes: an unknown, withheld or inactive number is refused with the same line; a
  number locked while the PIN was on stays locked until the lock passes; the call's JWT, the
  limits and the confirmed writes (decision 0015) are as they were. An enrolment without a
  `pin_hash` is complete under `none` and refused (`no_pin`) under any other value.
- The worker says `phone pin off` (warn) once at start, and every admission carries
  `pin_used: false`.
- The PIN code, the columns and the lockout stay, so the PIN comes back with one env line.
- **Before `none` goes on a host that real mailboxes are connected to** (`REL-21`): the inbound
  trunk accepts SIP only from Twilio's signalling addresses, enforced (LiveKit support enables
  the field; the list is Twilio's published one, all regions).

Alternatives:

- **Keep the PIN and let the phone type it.** A contact saved as the number, two pauses, the PIN
  and `#` (`+385800410083,,1234#`) makes the phone send the digits itself after the call
  connects; the keypad queue keeps keys pressed before the prompt (`W28`), so the gate needs no
  change. Nothing to type in the car, and decisions 0013 and 0014 untouched. Not tried on this trunk; it
  remains the safer way and works with the default.
- **Delete the PIN** (code, columns, script): a migration and nothing gained over the switch.
- **A PIN-free flag per number:** more to enrol and to test for two callers.

## Consequences

- Under `none` a caller is whoever presents an enrolled number. Someone who knows the assistant's
  number and an enrolled caller's number, and can place a call with a caller ID of their choice,
  is that caller for the length of the call: mail and calendar read out, Landmark's figures under
  the caller's Landmark role, and a reply or a new mail sent from the caller's mailbox after a
  spoken "da". There is no lockout to notice it by; the trace is the session rows and the
  `phone gate` lines. Pinned as `VOICE-33`.
- The trunk restriction closes the direct SIP path only. A forged caller ID that arrives through
  the telephone network and Twilio is not stopped by anything in this system.
- The default and every test of the PIN path are unchanged; `W52` (the env value) and `W53` (the
  gate under it) pin the switch.

Date: 2026-12-07. Amends decisions 0013 (the PIN policy) and 0014: the PIN is the default, no
longer a requirement.
