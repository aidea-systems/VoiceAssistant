# 0022 — A call sends its tools without `strict`; chat keeps it

## Context

Every request's tools carried `strict: true` (decision 0009: zod is the schema source,
`toAnthropicTool` adds `strict`), so the API guaranteed a tool input that matches its schema.
With `strict` the API first compiles a grammar from the strict schemas, and caches it per exact
set. Measured on 2026-12-01 with `max_tokens: 0` requests of the call's ~10.5k-token prefix, each
with a fresh prefix so the prompt cache was always cold:

| The schema set                            | `strict` on every tool | without `strict` |
| ----------------------------------------- | ---------------------- | ---------------- |
| seen recently (the grammar cached)        | 2.3 s                  | 0.7–1.2 s        |
| not seen (the grammar compiled)           | 8.6–10.6 s             | 0.65 s           |
| `strict` on the two confirmed writes only | 4.9–5.2 s              |                  |

On a phone call that morning the first question waited 12.7 s, 10 s of it this compilation; the
first request after every deploy, after a quiet spell, and for each Landmark role's tool set
pays it again. The prompt cache does not help: the grammar is not part of it.

## Decision

- A per-channel setting, `strictTools` (`ChannelSettings`): `true` for chat, `false` for voice
  and phone. `registry.anthropicTools(ctx, channel, allowed, { strict })` sends every tool
  without `strict` when it is false (same names, schemas and cache breakpoint), memoised apart.
  The worker's turn and its warm-up send the same array.
- On a call the zod check at dispatch is the only schema check, as it already was for every tool
  past the API's strict caps (`MAX_STRICT_TOOLS`, `MAX_STRICT_OPTIONAL_PARAMS`, `CORE-18`). An
  input that breaks a schema becomes an `is_error` result before the handler runs, and the model
  corrects it in the next round.
- Chat keeps `strict`: a slow first reply after a quiet spell is tolerable in a chat window.

Alternatives: `strict` on the confirmed writes only (still about 5 s cold); a keep-warm request
every few minutes per tool set (the grammar cache's lifetime is not documented, and each Landmark
role's set needs its own); a longer prompt cache (does not cover the grammar).

## Consequences

- A malformed tool input on a call costs one more model round (about 1–2 s) instead of being
  impossible; writes are unaffected in safety, since a write still runs only after the caller's
  "da" against a preview built from the exact, zod-validated input (decision 0015).
- The `CORE-18` caps no longer bind a call; they still bind chat (`R03`).
- The voice bench and a phone call after the next deploy show the first-question time.

Date: 2026-12-01. Amends decision 0009 for the spoken channels.
