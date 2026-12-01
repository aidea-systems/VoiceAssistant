// One call's turns: the per-call turn cap, the identity read (cached up to a minute), the
// packs' per-user context (read once per call), the `last_seen_at` bump, the engine turn and
// its timing line. The LiveKit adapter
// (`assistant-llm.ts`) hands every user turn here; the bench runs turns through it too.
import { randomUUID } from 'node:crypto'

import {
  type AllowedTools,
  type AuthContext,
  dateLine,
  dbConfirmationStore,
  declineConfirmation,
  type ErrorCode,
  errorReason,
  log,
  type ConfirmEvent,
  MESSAGES_HR,
  type SpokenEnd,
} from '@va/core'
import type { Json } from '@va/db'

import { classifyAnswer, courtesyReply, type CourtesyKind, isGoodbye } from './answers.js'
import type { CallIdentity } from './call.js'
import { LOG_TAG, type VoiceDeps } from './config.js'
import { withDeadline } from './deadline.js'
import { CALL_ENDED_HR } from './greeting.js'
import { type CallRow, callHistory } from './messages.js'
import { persistTurn, runVoiceTurn, type VoiceTurnResult } from './turn.js'

/** What the caller hears when the identity cannot be read (`call_ended` is handled before). */
export function identityCode(
  err: unknown,
): Extract<ErrorCode, 'unauthorized' | 'no_profile' | 'internal_error'> {
  const message = err instanceof Error ? err.message : ''
  if (message === 'unauthorized') return 'unauthorized'
  if (message === 'no_profile') return 'no_profile'
  return 'internal_error'
}

/** The brief's voice rate limit: turns per call. */
export const MAX_TURNS_PER_CALL = 50

/** How long a turn waits for the identity read (normally 0.2–0.3 s, cached for a minute) before
 * the caller hears `internal_error` instead of silence: well inside the turn's 25 s budget, and
 * the turns behind it in the chain wait no longer than this. */
export const IDENTITY_TIMEOUT_MS = 5_000

/** How long the one-per-call read of the packs' per-user context may take (the catalogue read
 * is ~0.1 s) before the call goes without it: the hint saves a model round, it must never cost
 * one. */
/** The packs' per-user reads run while the greeting plays; the Landmark projects block is four
 * calls to Landmark one after another, about three seconds (2026-11-11), so the deadline leaves
 * room for them and still ends a hung read before the caller's first question waits long. */
export const USER_CONTEXT_TIMEOUT_MS = 6_000
/** How long a turn waits for a warm-up still writing the prompt cache (VOICE-25). A cold first
 * question took 5–10 s live; a warm-up of the same prefix finishes in a second or two, after
 * which the question reads the cache. Past this the turn goes ahead uncached. */
export const WARM_WAIT_MS = 3_000

export interface TurnIO {
  /** What the caller just said. */
  userText: string
  say: (text: string) => Promise<void>
  end: (reason: SpokenEnd) => Promise<void>
  signal: AbortSignal
}

export interface CallSessionOptions {
  maxTurns?: number
  /** The deadline on the identity read (`IDENTITY_TIMEOUT_MS`). */
  identityTimeoutMs?: number
  /** The deadline on the per-user context read (`USER_CONTEXT_TIMEOUT_MS`). */
  userContextTimeoutMs?: number
  /** The longest a turn waits for an unfinished warm-up (`WARM_WAIT_MS`). */
  warmWaitMs?: number
  pickFiller?: () => string
  pickEarlyFiller?: () => string
  /** Called once, after the goodbye was handed to the stream: when the call's row is gone (the
   * 15-minute cap, or the API's end; `call_ended`) or after the answer to the caller's own
   * goodbye (`caller_goodbye`, VOICE-24). The owner hangs up once that speech has played. */
  onEnded?: (reason: 'call_ended' | 'caller_goodbye') => void
}

export class CallSession {
  private turns = 0
  private readonly pending = new Set<Promise<unknown>>()
  /** The call's turns run one after another: a turn LiveKit starts while the cancelled one is
   * still unwinding (a barge-in) waits for it, so its history has the cut-short turn's rows and
   * its save chains off them (VOICE-9). */
  private last: Promise<unknown> = Promise.resolve()
  /** The call's saves run one after another, so each turn chains off the previous one's rows. */
  private saves: Promise<unknown> = Promise.resolve()
  /** The call's own rows so far, the model's history (tool rounds included; VOICE-5). */
  private readonly rows: CallRow[] = []
  /** The write the model asked about last, until the caller answers or it expires. */
  private pendingConfirmation: ConfirmEvent | null = null
  private readonly maxTurns: number
  private readonly identityTimeoutMs: number
  private readonly userContextTimeoutMs: number
  /** The call's date line, fixed when the call starts: the system prompt of every turn and of
   * the warm-up carries it, so a call that crosses midnight keeps its thinking valid (API-18). */
  readonly date: string
  /** The packs' per-user blocks, read once for the call (`userContextFor`). */
  private userContext: Promise<readonly string[]> | null = null
  /** The warm-up writing this call's prompt cache, until it settles (`warming`). */
  private warm: Promise<unknown> | null = null
  private readonly warmWaitMs: number
  /** Set once the goodbye was spoken: later turns (the caller spoke before the hang-up landed)
   * say nothing. */
  private ended = false

  constructor(
    private readonly deps: VoiceDeps,
    readonly identity: CallIdentity,
    private readonly options: CallSessionOptions = {},
  ) {
    this.date = dateLine(deps.clock())
    this.maxTurns = options.maxTurns ?? MAX_TURNS_PER_CALL
    this.identityTimeoutMs = options.identityTimeoutMs ?? IDENTITY_TIMEOUT_MS
    this.warmWaitMs = options.warmWaitMs ?? WARM_WAIT_MS
    this.userContextTimeoutMs = options.userContextTimeoutMs ?? USER_CONTEXT_TIMEOUT_MS
  }

  /**
   * The packs' per-user context blocks for this caller (`ToolRegistry.userContext`: the
   * catalogue, …), read as the caller once per call and kept for its turns: the worker starts
   * the read while the greeting plays and the first turn finds it done. A deadline, a failure
   * or an abort costs the blocks, never the turn (logged, no content).
   */
  userContextFor(ctx: AuthContext): Promise<readonly string[]> {
    this.userContext ??= this.readUserContext(ctx)
    return this.userContext
  }

  /**
   * The packs' per-user gate for this caller (`ToolRegistry.allowedTools`: the names Landmark's
   * role lets them call), read for every turn and by the warm-up; the pack behind it answers
   * from a cache for a minute (invariant 7), so the read costs a request once per call in
   * practice. A deadline, a failure or an abort means no restriction (null): dispatch then
   * meets the pack's own error, spoken by the model from its rules.
   */
  async allowedToolsFor(ctx: AuthContext): Promise<AllowedTools> {
    const t0 = performance.now()
    const ids = { user_id: this.identity.userId, session_id: this.identity.sessionId }
    const controller = new AbortController()
    try {
      const read = await withDeadline(
        this.deps.registry.allowedTools(ctx, this.deps.channel, controller.signal),
        this.userContextTimeoutMs,
      )
      if (read.timedOut) {
        controller.abort()
        log('warn', LOG_TAG, 'allowed tools timeout', { ...ids, timeout_ms: this.userContextTimeoutMs })
        return null
      }
      if (read.value !== null)
        log('info', LOG_TAG, 'allowed tools', {
          ...ids,
          ms: Math.round(performance.now() - t0),
          count: read.value.size,
        })
      return read.value
    } catch (err) {
      log('warn', LOG_TAG, 'allowed tools failed', { ...ids, reason: errorReason(err) })
      return null
    }
  }

  private async readUserContext(ctx: AuthContext): Promise<readonly string[]> {
    const t0 = performance.now()
    const ids = { user_id: this.identity.userId, session_id: this.identity.sessionId }
    const controller = new AbortController()
    try {
      const read = await withDeadline(
        this.deps.registry.userContext(ctx, this.deps.channel, controller.signal),
        this.userContextTimeoutMs,
      )
      const ms = Math.round(performance.now() - t0)
      if (read.timedOut) {
        // The hung read is told to stop; the registry logs its abort as the pack's failure.
        controller.abort()
        log('warn', LOG_TAG, 'user context timeout', { ...ids, ms, timeout_ms: this.userContextTimeoutMs })
        return []
      }
      log('info', LOG_TAG, 'user context', {
        ...ids,
        ms,
        blocks: read.value.length,
        chars: read.value.reduce((n, b) => n + b.length, 0),
      })
      return read.value
    } catch (err) {
      log('warn', LOG_TAG, 'user context failed', { ...ids, reason: errorReason(err) })
      return []
    }
  }

  /**
   * The warm-up the worker started for this call (`warm.ts`). Until it settles, a turn waits for
   * it, at most `warmWaitMs`, so the first question reads the prompt cache instead of writing it
   * a second time in parallel (VOICE-25). Its outcome does not matter here: a failed warm-up is
   * the worker's log line, and the turn goes ahead uncached.
   */
  warming(warm: Promise<unknown>): void {
    const settled = warm.then(
      () => undefined,
      () => undefined,
    )
    this.warm = settled
    void settled.then(() => {
      if (this.warm === settled) this.warm = null
    })
  }

  /** A user turn: what is spoken goes to `say`; `end` is called once unless a barge-in cancels
   * the turn. Returns the turn's result, or null when it was refused before the model. The turn
   * and its deferred write are tracked so `settle()` can wait for them. */
  turn(io: TurnIO): Promise<VoiceTurnResult | null> {
    const result = this.last.then(() => this.runTurn(io))
    this.last = result.catch(() => {})
    this.track(result.then((r) => r?.persisted))
    return result
  }

  private async runTurn(io: TurnIO): Promise<VoiceTurnResult | null> {
    const requestId = randomUUID()
    const ids = { request_id: requestId, user_id: this.identity.userId, session_id: this.identity.sessionId }
    // LiveKit cancelled this turn (a barge-in) while it waited behind the one before it: nobody
    // is listening for it, so it counts for nothing and reads and writes nothing (V-3).
    if (io.signal.aborted) {
      log('info', LOG_TAG, 'turn dropped', { ...ids, turns: this.turns })
      return null
    }
    if (++this.turns > this.maxTurns) {
      log('warn', LOG_TAG, 'turn limit reached', { ...ids, turns: this.turns, limit: this.maxTurns })
      await io.say(MESSAGES_HR.rate_limited)
      await io.end('error')
      return null
    }
    if (this.ended) {
      await io.end('done')
      return null
    }
    const t0 = performance.now()
    let ctx
    try {
      ctx = await this.identityWithinDeadline(ids)
    } catch (err) {
      // The row is gone: the cap, or the API ended the call. One goodbye, then the owner hangs up.
      if (err instanceof Error && err.message === 'call_ended') {
        this.ended = true
        log('info', LOG_TAG, 'call ended', { ...ids, turn: this.turns })
        await io.say(CALL_ENDED_HR)
        await io.end('done')
        this.options.onEnded?.('call_ended')
        return null
      }
      // The auth codes are the caller's situation (spoken as "not signed in"); anything else
      // (a failed lookup) is ours.
      const code = identityCode(err)
      log('warn', LOG_TAG, 'identity refused', { ...ids, code })
      await io.say(MESSAGES_HR[code])
      await io.end('error')
      return null
    }
    const authMs = Math.round(performance.now() - t0)
    this.identity.touch()
    // A greeting, plain thanks or a goodbye: the fixed line at once, no model call (VOICE-29).
    // Not while a write waits for the caller's answer: there "hvala" is the model's to read.
    const courtesy = this.pendingConfirmation ? null : courtesyReply(io.userText)
    if (courtesy) {
      await this.answerCourtesy(courtesy, io, ctx, ids, authMs)
      return null
    }
    // The per-user reads and the warm-up are awaited inside the turn, after its filler clock
    // starts (VOICE-28); on later turns they are already settled.
    const ready = Promise.all([this.userContextFor(ctx), this.allowedToolsFor(ctx)]).then(
      ([userContext, allowed]) => ({ userContext, allowed }),
    )
    // A pending write: "da" carries its id into dispatch, "ne" settles it, anything else is a
    // plain turn with the write still waiting (Part 12b). Decided here, never by the model.
    const confirmation = await this.answerPending(io.userText, ctx, ids)
    const result = await runVoiceTurn({
      deps: this.deps,
      ctx,
      sessionId: this.identity.sessionId,
      history: callHistory(this.rows),
      userText: io.userText,
      requestId,
      say: io.say,
      end: io.end,
      signal: io.signal,
      // The call's writes are rows of its session in `tool_confirmations`, like chat's, so the
      // daily mail cap counts what was confirmed on a call (VOICE-22). The id still comes back
      // only through the sink's `confirm`, for the yes/no turn (Part 12b).
      confirmations: dbConfirmationStore(ctx, this.identity.sessionId, this.deps.clock),
      ready,
      warm: this.warm,
      warmWaitMs: this.warmWaitMs,
      ...(confirmation ? { confirmation } : {}),
      onConfirm: (c) => {
        this.pendingConfirmation = c
      },
      persistAfter: this.saves,
      date: this.date,
      ...(this.options.pickFiller ? { pickFiller: this.options.pickFiller } : {}),
      ...(this.options.pickEarlyFiller ? { pickEarlyFiller: this.options.pickEarlyFiller } : {}),
    })
    this.saves = result.persisted
    this.rows.push(...result.rows)
    // The caller said goodbye and heard the answer to it: the call ends after that line plays,
    // and anything said before the line drops is not answered (VOICE-24).
    if (result.outcome === 'completed' && isGoodbye(io.userText)) {
      this.ended = true
      log('info', LOG_TAG, 'caller goodbye', { ...ids, turn: this.turns })
      this.options.onEnded?.('caller_goodbye')
    }
    // Where a turn's time goes: identity, then the model and tools until the first spoken text,
    // then the rest of the answer; the marks say when each model call and tool round started
    // and ended (`docs/OPS.md` → log fields).
    log('info', LOG_TAG, 'timing', {
      ...ids,
      turn: this.turns,
      auth_ms: authMs,
      warm_wait_ms: result.warmWaitMs,
      first_text_ms: result.firstTextMs,
      first_answer_ms: result.firstAnswerMs,
      total_ms: result.totalMs,
      marks: result.marks.map((m) => `${m.name}@${m.atMs}`).join(' '),
      spoken_len: result.spoken.length,
      input_tokens: result.usage.input,
      output_tokens: result.usage.output,
      cache_read_tokens: result.usage.cacheRead,
      cache_write_tokens: result.usage.cacheWrite,
      outcome: result.outcome,
    })
    return result
  }

  /** The fixed answer to a courtesy turn: spoken, added to the call's rows (the model's history
   * sees the exchange) and saved in order with the other turns; a goodbye then ends the call
   * after the line has played. */
  private async answerCourtesy(
    reply: { kind: CourtesyKind; line: string },
    io: TurnIO,
    ctx: AuthContext,
    ids: Record<string, unknown>,
    authMs: number,
  ): Promise<void> {
    const t0 = performance.now()
    await io.say(reply.line)
    const firstTextMs = Math.round(performance.now() - t0)
    await io.end('done')
    const userRow: CallRow = {
      id: randomUUID(),
      role: 'user',
      turn_kind: 'user',
      content: [{ type: 'text', text: io.userText }] as Json,
      parent_id: null,
    }
    const replyRow: CallRow = {
      id: randomUUID(),
      role: 'assistant',
      turn_kind: 'assistant',
      content: [{ type: 'text', text: reply.line }] as Json,
      parent_id: userRow.id,
      model: null,
    }
    this.rows.push(userRow, replyRow)
    const sessionId = this.identity.sessionId
    this.saves = this.saves
      .catch(() => {})
      .then(() => persistTurn(ctx.serviceClient, sessionId, userRow.id, io.userText, [replyRow]))
      .catch((err: unknown) => {
        log('error', LOG_TAG, 'persist failed', { ...ids, rows: 2, reason: errorReason(err) })
      })
    this.track(this.saves)
    log('info', LOG_TAG, 'courtesy reply', { ...ids, turn: this.turns, kind: reply.kind })
    log('info', LOG_TAG, 'timing', {
      ...ids,
      turn: this.turns,
      auth_ms: authMs,
      warm_wait_ms: 0,
      first_text_ms: firstTextMs,
      first_answer_ms: firstTextMs,
      total_ms: Math.round(performance.now() - t0),
      marks: '',
      spoken_len: reply.line.length,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      outcome: 'courtesy',
    })
    if (reply.kind === 'goodbye') {
      this.ended = true
      log('info', LOG_TAG, 'caller goodbye', { ...ids, turn: this.turns })
      this.options.onEnded?.('caller_goodbye')
    }
  }

  private async answerPending(
    userText: string,
    ctx: AuthContext,
    ids: Record<string, unknown>,
  ): Promise<{ id: string } | null> {
    const pending = this.pendingConfirmation
    if (!pending) return null
    // The wall clock: dispatch stamps `expiresAt` with it (`CONFIRMATION_TTL_MS`).
    if (Date.parse(pending.expiresAt) <= Date.now()) {
      this.pendingConfirmation = null
      log('info', LOG_TAG, 'confirmation expired', { ...ids, tool: pending.tool })
      return null
    }
    const verdict = classifyAnswer(userText)
    if (verdict === 'other') return null
    this.pendingConfirmation = null
    log('info', LOG_TAG, 'confirmation answered', { ...ids, tool: pending.tool, verdict })
    if (verdict === 'yes') return { id: pending.id }
    // A failed update is logged by the store; the row then expires unconfirmed, which the cap
    // does not count either.
    await declineConfirmation(
      ctx,
      this.identity.sessionId,
      pending.id,
      this.deps.clock(),
      new AbortController().signal,
    )
    return null
  }

  /** The identity read under its deadline; a read that outlives it is the same failure as a
   * failed lookup (`internal_error`), logged with the timeout. The late result is discarded. */
  private async identityWithinDeadline(ids: Record<string, unknown>): Promise<AuthContext> {
    const read = this.identity.ctx()
    read.catch(() => {})
    const result = await withDeadline(read, this.identityTimeoutMs)
    if (result.timedOut) {
      log('error', LOG_TAG, 'identity timeout', { ...ids, timeout_ms: this.identityTimeoutMs })
      throw new Error('identity_timeout')
    }
    return result.value
  }

  private track(p: Promise<unknown>): void {
    this.pending.add(p)
    void p.catch(() => {}).finally(() => this.pending.delete(p))
  }

  /** Resolves once every turn in flight and every deferred write has settled (the tests and
   * the call's end wait on it). */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.pending])
  }
}
