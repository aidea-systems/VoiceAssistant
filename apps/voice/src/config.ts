// What the worker hands the engine for every turn and for the warm-up: the Anthropic client,
// the registry, the voice settings and a clock, turned into a `LoopConfig` for one caller. The
// system blocks are the static voice prompt (with the cache breakpoint), the per-user block (with
// the packs' per-user context) and the call's date line, fixed when the call starts
// (`CallSession.date`) so the prompt never changes mid-call (API-18); the warm-up sends the same
// blocks, so the first question hits the cache.
import type Anthropic from '@anthropic-ai/sdk'

import {
  type AllowedTools,
  type AuthContext,
  buildStaticSystemPrompt,
  buildUserContext,
  type Channel,
  type ChannelSettings,
  type ConfirmationStore,
  dateLine,
  type LoopConfig,
  MemoryConfirmationStore,
  type ToolRegistry,
} from '@va/core'

export const LOG_TAG = '[voice]'

/** The two spoken channels this worker answers: the in-app call and the phone (Part 11). */
export type SpokenChannel = Extract<Channel, 'voice' | 'phone'>

export interface VoiceDeps {
  anthropic: Anthropic
  registry: ToolRegistry
  /** Which channel's prompt, settings and allowlist a call uses. */
  channel: SpokenChannel
  settings: ChannelSettings
  clock: () => Date
}

/** `confirmations` is the call's own store (`CallSession` keeps one); the warm-up needs none.
 * `userContext` is the packs' per-user blocks the call read once (`CallSession.userContextFor`),
 * appended to the uncached user block; `allowed` the packs' per-user gate
 * (`CallSession.allowedToolsFor`, Landmark's role), which shapes the tools array and binds
 * dispatch; the warm-up sends the same blocks and tools (`warm.ts`). */
export function voiceLoopConfig(
  deps: VoiceDeps,
  ctx: AuthContext,
  confirmations: ConfirmationStore = new MemoryConfirmationStore(),
  userContext: readonly string[] = [],
  allowed: AllowedTools = null,
  /** The call's date line (`CallSession.date`); today's when absent (the bench). */
  date: string = dateLine(deps.clock()),
): LoopConfig {
  return {
    anthropic: deps.anthropic,
    channel: deps.channel,
    settings: deps.settings,
    system: [
      {
        type: 'text',
        text: buildStaticSystemPrompt(deps.channel, deps.registry.domainRules()),
        cache_control: { type: 'ephemeral' },
      },
      { type: 'text', text: buildUserContext(ctx, userContext) },
      { type: 'text', text: date },
    ],
    tools: deps.registry.anthropicTools(ctx, deps.channel, allowed, { strict: deps.settings.strictTools }),
    registry: deps.registry,
    allowed,
    confirmations,
    logTag: LOG_TAG,
  }
}
