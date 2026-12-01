// S18: the courtesy rule, the caller's short turns that get no early filler (`phrases.ts`).
import { describe, expect, it } from 'vitest'

import { isCourtesy } from './phrases.js'

describe('isCourtesy (VOICE-20)', () => {
  it.each([
    ['Dobar dan.', true],
    ['Dobar dan, kako ste?', true],
    ['DOBAR DAN', true],
    ['Halo?', true],
    ['Bok!', true],
    ['Hvala.', true],
    ['Hvala, doviđenja.', true],
    ['Dovidjenja', true],
    ['Laku noć i hvala.', true],
    ['Dobar dan, koliko košta stol?', false],
    ['Koliko košta stol?', false],
    ['Koje stolove imate?', false],
    ['Da.', false],
    ['Ne, hvala, radije onaj drugi stol.', false],
    ['Pozdravite kolegu.', false],
    ['', false],
    ['   ', false],
  ])('S18: %j → %s', (text, expected) => {
    expect(isCourtesy(text)).toBe(expected)
  })
})
