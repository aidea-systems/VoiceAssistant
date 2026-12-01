// The caller's short turns that get no early filler: they are answered in a word and without a
// lookup, so "Samo trenutak." in front of the answer only delays it. Pure word rules over the
// transcript, each pinned by a table test (`phrases.test.ts`); the voice turn reads them when it
// arms the sink (`apps/voice/src/turn.ts`).

/** Courtesy phrases: a turn of at most `COURTESY_MAX_WORDS` words that contains one is a
 * greeting, thanks or goodbye, and gets no early filler ("Samo trenutak." before "Dobar dan"
 * sounds like a lookup, VOICE-20). Matched after lower-casing and stripping punctuation, as
 * whole words. <!-- needs native review --> */
export const COURTESY_HR: readonly string[] = [
  'dobar dan',
  'dobro jutro',
  'dobra večer',
  'dobar večer',
  'laku noć',
  'bok',
  'halo',
  'zdravo',
  'pozdrav',
  'hvala',
  'doviđenja',
  'dovidjenja',
  'ugodan dan',
]

/** The longest turn that still counts as courtesy: "Dobar dan, kako ste?" is four words;
 * "Dobar dan, koliko košta stol?" is five and is a question, so it keeps the filler. */
export const COURTESY_MAX_WORDS = 4

/**
 * Whether a caller's turn is a short courtesy (a greeting, thanks or goodbye) that should wait
 * for its answer in silence rather than hear the early filler. Pure; a table test pins it.
 */
export function isCourtesy(text: string): boolean {
  const words = wordsOf(text)
  if (words.length === 0 || words.length > COURTESY_MAX_WORDS) return false
  const padded = ` ${words.join(' ')} `
  return COURTESY_HR.some((phrase) => padded.includes(` ${phrase} `))
}

/** The words a dismissal is made of ("Ma ništa, ipak ne treba.", "U redu, to je sve."): a turn
 * of at most `DISMISSAL_MAX_WORDS` words that uses only these is the caller letting go, which
 * the model answers in a word and without a lookup, so "Samo trenutak." before "U redu." only
 * delays it (VOICE-31). Every word must be in the set, so "ne treba mi sastanak" keeps the
 * filler. Without diacritics too, as the transcript sometimes drops them.
 * <!-- needs native review --> */
export const DISMISSAL_WORDS_HR: readonly string[] = [
  'ma',
  'ništa',
  'nista',
  'ništ',
  'ipak',
  'ne',
  'treba',
  'nema',
  'veze',
  'zaboravi',
  'zaboravite',
  'pusti',
  'pustite',
  'nije',
  'bitno',
  'važno',
  'vazno',
  'u',
  'redu',
  'ok',
  'okej',
  'oke',
  'dobro',
  'onda',
  'to',
  'je',
  'sve',
  'hvala',
]

/** The longest turn that still counts as a dismissal: "Ma ništa, ipak ne treba." is five words,
 * the live case of 2026-12-01 (a barge-in, so the transcript is the whole sentence). */
export const DISMISSAL_MAX_WORDS = 6

const DISMISSAL_SET = new Set(DISMISSAL_WORDS_HR)

/**
 * Whether a caller's turn is a short dismissal ("ne treba", "nema veze", "u redu") that should
 * wait for its answer in silence rather than hear the early filler. Pure; a table test pins it.
 */
export function isDismissal(text: string): boolean {
  const words = wordsOf(text)
  if (words.length === 0 || words.length > DISMISSAL_MAX_WORDS) return false
  return words.every((w) => DISMISSAL_SET.has(w))
}

/** Lower-cased words, punctuation stripped: what both rules match on. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}
