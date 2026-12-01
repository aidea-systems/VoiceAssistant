// Recipients by name (decision 0021): `find_recipient` turns the name a caller says into the
// addresses of people the user may write to, and `send_mail` on a call takes only an address it
// found. The candidates are exactly the people `recipients.ts` allows: someone the user has
// written to (the To and Cc of Sent Items) or a colleague at the user's own domain who wrote to
// the user. Someone outside the domain who only wrote to the user is never a candidate, so text
// in a message cannot make a stranger one.
import type { AuthContext } from '@va/core'

import { stripInvisible } from './clean.js'
import type { GraphClient } from './graph.js'
import { ADDRESS_PATTERN, RECENT_SENT } from './recipients.js'
import { kqlPhrase } from './tools/search-mail.js'
import { domainOf } from './tools/target.js'

export interface Person {
  name: string
  address: string
  /** The address's domain when it is not the user's own: said in the read-back, and how two
   * people of the same name are told apart. */
  external?: string
}

/** How long an address `find_recipient` returned may be used by `send_mail` on a call: as long
 * as a message ref lives, so a recipient found early in a call is still good at its end. */
export const FOUND_TTL_MS = 30 * 60_000
const FOUND_MAX_PER_USER = 100
/** The longest name the tool takes from the user. */
export const PERSON_NAME_MAX = 80
/** A display name as the read-back says it: at most this many characters and words. */
export const SPOKEN_NAME_MAX = 40
const SPOKEN_NAME_WORDS = 4

/**
 * A display name as the pack keeps it: letters, spaces, `-` and `'` only, at most four words and
 * 40 characters, or empty. The name comes from a mail header the other person chose, and the
 * read-back says it before the spelled address: with no digits, `@`, `.`, `:` or quotes left it
 * cannot imitate an address, a recipient line or the subject and text that follow. A name that
 * held an address is no name.
 */
export function cleanName(raw: string | null | undefined, address: string): string {
  const text = stripInvisible(raw ?? '')
  if (text.includes('@') || text.trim().toLowerCase() === address) return ''
  const words = text
    .replace(/[^\p{L}\s'-]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter((w) => /\p{L}/u.test(w))
    .slice(0, SPOKEN_NAME_WORDS)
  let name = ''
  for (const w of words) {
    const next = name ? `${name} ${w}` : w
    if (next.length > SPOKEN_NAME_MAX) break
    name = next
  }
  return name
}

/** The addresses `find_recipient` returned to each user in this process, with the name it
 * returned them under. Like `ListedDocuments`: a call's `send_mail` may use only these. */
export class FoundRecipients {
  private readonly byUser = new Map<string, Map<string, { name: string; expires: number }>>()

  constructor(private readonly clock: () => Date = () => new Date()) {}

  record(userId: string, people: readonly Pick<Person, 'name' | 'address'>[]): void {
    const now = this.clock().getTime()
    const found = this.byUser.get(userId) ?? new Map<string, { name: string; expires: number }>()
    for (const p of people) {
      found.delete(p.address) // re-inserted last: the newest find stays longest
      found.set(p.address, { name: p.name, expires: now + FOUND_TTL_MS })
    }
    for (const [address, e] of found)
      if (e.expires <= now || found.size > FOUND_MAX_PER_USER) found.delete(address)
    this.byUser.set(userId, found)
  }

  /** The name the address was found under, or null when this user was never given it (or it
   * expired). */
  nameOf(userId: string, address: string): string | null {
    const e = this.byUser.get(userId)?.get(address.toLowerCase())
    return e && e.expires > this.clock().getTime() ? e.name : null
  }
}

/** Lower-case words without diacritics or punctuation: what names are compared on. */
export function nameWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

/** Two words name the same person when one starts with the other and the shorter has at least
 * three letters ("ivan" and "ivanu", "horvat" and "horvatu": a declined name still matches), or
 * when they are equal. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 3 && long.startsWith(short)
}

/** Every word the caller said matches a word of the candidate's name (or of the address's local
 * part when the name is empty): "Ivan", "Horvat" and "Ivan Horvat" all find Ivan Horvat. */
export function nameMatches(query: string, candidate: Person): boolean {
  const asked = nameWords(query)
  if (asked.length === 0) return false
  const words = nameWords(candidate.name || candidate.address.split('@')[0]!)
  return asked.every((q) => words.some((w) => sameWord(q, w)))
}

interface Recipient {
  emailAddress?: { name?: string; address?: string }
}
interface SentPage {
  value: Array<{ toRecipients?: Recipient[]; ccRecipients?: Recipient[] }>
}
interface ReceivedPage {
  value: Array<{ from?: Recipient; sender?: Recipient }>
}

/** How many messages each search reads; the matching happens on what comes back. */
export const SEARCH_TOP = 25

/**
 * The people the user may write to whose name matches `query`, best first: an exact name first
 * (a colleague before an outside address of the same name), then in the order found (recent Sent
 * Items, searched Sent Items, colleagues who wrote). Never the user's own address; never an
 * address `send_mail` would refuse to take. Graph errors throw.
 */
export async function findPeople(
  graph: GraphClient,
  ctx: AuthContext,
  query: string,
  signal: AbortSignal,
): Promise<Person[]> {
  const own = ctx.email ? domainOf(ctx.email) : null
  const phrase = kqlPhrase(query)
  const [recent, searched, received] = await Promise.all([
    graph.get<SentPage>('/me/mailFolders/sentitems/messages', {
      select: ['toRecipients', 'ccRecipients'],
      query: { $orderby: 'sentDateTime desc', $top: RECENT_SENT },
      signal,
    }),
    phrase
      ? graph.get<SentPage>('/me/mailFolders/sentitems/messages', {
          select: ['toRecipients', 'ccRecipients'],
          query: { $search: `"to:${phrase.slice(1, -1)}"`, $top: SEARCH_TOP },
          signal,
        })
      : { value: [] },
    // Colleagues: senders at the user's own domain, from the Inbox only (not Junk or Deleted Items,
    // where a forged own-domain From lands) and only where the sending address is the From
    // address. Only searched when the domain is known.
    phrase && own
      ? graph.get<ReceivedPage>('/me/mailFolders/inbox/messages', {
          select: ['from', 'sender'],
          query: { $search: phrase, $top: SEARCH_TOP },
          signal,
        })
      : { value: [] },
  ])
  const sentTo = (page: SentPage) =>
    page.value.flatMap((m) => [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])])
  const lower = (r: Recipient | undefined) => r?.emailAddress?.address?.trim().toLowerCase() ?? ''
  const colleagues = received.value
    .filter((m) => lower(m.from) !== '' && lower(m.from) === lower(m.sender ?? m.from))
    .map((m) => m.from!)
    .filter((r) => own !== null && domainOf(lower(r)) === own)
  const self = ctx.email?.toLowerCase() ?? null
  const byAddress = new Map<string, Person>()
  for (const r of [...sentTo(recent), ...sentTo(searched), ...colleagues]) {
    const address = lower(r)
    if (!ADDRESS_PATTERN.test(address) || address === self) continue
    const name = cleanName(r.emailAddress?.name, address)
    const known = byAddress.get(address)
    if (!known) {
      const domain = domainOf(address)
      byAddress.set(address, { name, address, ...(domain !== own ? { external: domain } : {}) })
    } else if (!known.name && name) known.name = name
  }
  const asked = nameWords(query).join(' ')
  const matches = [...byAddress.values()].filter((p) => nameMatches(query, p))
  const exact = matches.filter((p) => nameWords(p.name).join(' ') === asked)
  return [
    ...exact.filter((p) => !p.external),
    ...exact.filter((p) => p.external),
    ...matches.filter((p) => nameWords(p.name).join(' ') !== asked),
  ]
}

/** One recipient as the read-back says it: the name when there is one, the outside domain when
 * it is not the user's, then the address spelled out. <!-- needs native review --> */
export function spokenRecipient(name: string, address: string, own: string | null): string {
  const domain = domainOf(address)
  const outside = own === null || domain !== own ? ` s vanjske domene ${domain}` : ''
  return `${name ? `${name}${outside}, ` : outside ? `${outside.trim()}, ` : ''}adresa ${spokenAddress(address)}`
}

/** An address as the voice reads it, every sign as a word, so the caller hears exactly which
 * address the mail goes to. <!-- needs native review --> */
export function spokenAddress(address: string): string {
  return address
    .replace(/\./g, ' točka ')
    .replace(/@/g, ' et ')
    .replace(/-/g, ' crtica ')
    .replace(/_/g, ' donja crta ')
    .replace(/\+/g, ' plus ')
    .replace(/\s+/g, ' ')
    .trim()
}
