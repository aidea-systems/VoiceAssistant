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
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  if (words.length === 0 || words.length > COURTESY_MAX_WORDS) return false
  const padded = ` ${words.join(' ')} `
  return COURTESY_HR.some((phrase) => padded.includes(` ${phrase} `))
}
