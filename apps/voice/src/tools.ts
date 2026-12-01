// The worker's composition of the engine's registry: the packs it serves and what a caller may
// reach by voice. Default-deny per channel: only the tools named here are advertised and
// dispatchable on voice, every one read-only or waiting for the caller's confirmation (asserted
// at load, decision 0015), and no other channel is named (an absent channel gets nothing). A tool
// joins this list in a reviewed diff whose commit says why it is safe on a call: no ids spoken,
// at most five items, plain numbers, and for a write the confirmation it waits for.
import { type ChannelAllowlist, ToolRegistry } from '@va/core'
import type { TokenStore } from '@va/integrations'
import { demoPack } from '@va/tools-demo'
import { createLandmark, type LandmarkPackConfig } from '@va/tools-landmark'
import { createMailPack } from '@va/tools-mail'

import { mailTokenProvider } from './mail.js'

// search_items: at most five names with category and price, no ids; get_item: one item's
// name, category, price and a clipped description, no id (both shape their output for voice).
// The four mail reads (Part 13b), each read-only and shaped for the ear on voice and phone:
// list_mail and search_mail at most five messages with the sender's name (never an address),
// the subject, the time and a 120-character preview; read_mail the new text clipped to 600
// characters with names only; list_calendar at most five live events, times only (and each event's day when the
// call covers several days). They carry
// short refs (m1 …) for chaining, which the pack's prompt rules say are never spoken.
// The two mail writes (Part 13c), each `confirmation: 'required'`: nothing is sent or flagged
// until the caller's "da", decided in code from a closed set (answers.ts); the preview is read
// out verbatim before the model asks (VOICE-19); a reply goes only to the message's sender, never
// a Reply-To, and no address is spoken. A reply may carry one Cognilion document (Part 15,
// decision 0020) when Landmark is registered: the preview read out names the file and its size,
// and the bytes go to Graph only after the "da".
// New mail on a call (decision 0021): find_recipient is read-only and returns at most three
// people the user may write to (someone the user wrote to, or a colleague at the user's domain
// who wrote), name and address; the pack's rules say the address is never spoken by the model.
// send_mail, `confirmation: 'required'`, takes on a call only an address find_recipient returned
// to the same user, and its preview reads each recipient's name and the address spelled out, the
// subject and the whole text (at most 500 characters) before the caller's "da".
const SPOKEN_TOOLS = [
  'search_items',
  'get_item',
  'list_mail',
  'read_mail',
  'search_mail',
  'list_calendar',
  'find_recipient',
  'reply_mail',
  'flag_mail',
  'send_mail',
] as const

// Landmark's thirteen (Part 14, the document list from Part 15), written out here like every other spoken tool: every one is
// read-only in Landmark's own catalogue and on the v1 list its voice plan chose; on `voice`
// Landmark clamps the data (at most five items per list with the total, text clipped to 200
// characters) and the pack clamps again on its side; the ids kept for chaining are never spoken
// (the pack's rules). The pack hides what Landmark's role may not call (`/me`), and the phone
// sends `channel: voice` like the in-app call. list_documents_for_entity (Part 15, decision
// 0020): metadata of one entity's files, at most five with the total, names clipped to 200
// characters, ids for chaining only; a caller attaches one to a reply, and only a file heard
// here can be attached (`ListedDocuments`). Another Landmark tool reaches a call only by being
// added here and to the pack's reviewed list (`W45` pins both lists to each other).
export const LANDMARK_SPOKEN_TOOLS = [
  'search_projects',
  'get_project_details',
  'list_project_phases',
  'search_subcontractors',
  'list_cost_classifications',
  'list_contracts',
  'get_subcontractor_payment_status',
  'list_unpaid_invoices',
  'list_payments_for_subcontractor',
  'get_invoice_summary',
  'get_project_financial_summary',
  'search_help',
  'list_documents_for_entity',
] as const

/** One list for the two spoken channels: the phone (Part 11) hears exactly what the in-app
 * call hears. The readOnly assertion at load covers both keys. */
export const VOICE_ALLOWLIST: ChannelAllowlist = {
  voice: SPOKEN_TOOLS,
  phone: SPOKEN_TOOLS,
}

/** The demo pack's two reads: on a call only while Landmark is not registered. */
const DEMO_SPOKEN_TOOLS = ['search_items', 'get_item'] as const

/** The spoken allowlist of a process: the base list, or, when the Landmark pack is registered,
 * the mail tools and Landmark's thirteen without the demo catalogue (an allowlist may not name an
 * unregistered tool; and every tool a caller may reach costs the model deliberation before its
 * first call, measured 2026-11-11, so a demo catalogue has no place next to the company's data). */
export function voiceAllowlist(withLandmark: boolean): ChannelAllowlist {
  if (!withLandmark) return VOICE_ALLOWLIST
  const spoken = [
    ...SPOKEN_TOOLS.filter((name) => !(DEMO_SPOKEN_TOOLS as readonly string[]).includes(name)),
    ...LANDMARK_SPOKEN_TOOLS,
  ]
  return { voice: spoken, phone: spoken }
}

/** The mail pack is always registered, so the prompt and the tools are the same in every
 * deployment; without a token store (no MS_ variables) its tools answer outlook_unavailable.
 * The Landmark pack joins only when the worker has its URL and secret (`landmarkConfig`).
 * `graphFetch` is the tests' fake Graph; a Landmark config may carry the fake's fetch. */
export function createRegistry(
  tokens: TokenStore | null = null,
  landmark: LandmarkPackConfig | null = null,
  graphFetch?: typeof fetch,
): ToolRegistry {
  // The pack and the mail pack's document source share which documents each user was shown.
  const lm = landmark ? createLandmark(landmark) : null
  const mail = createMailPack({
    token: mailTokenProvider(tokens),
    ...(graphFetch ? { fetch: graphFetch } : {}),
    // Attachments from Cognilion (Part 15): the documents come from Landmark, as the caller.
    ...(lm ? { documents: lm.documents } : {}),
  })
  const packs = [demoPack, mail, ...(lm ? [lm.pack] : [])]
  return new ToolRegistry(packs, voiceAllowlist(landmark !== null))
}
