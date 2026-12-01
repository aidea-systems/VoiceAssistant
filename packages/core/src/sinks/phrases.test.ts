// S18 the courtesy rule and S19 the dismissal rule (VOICE-31): the caller's short turns that get no early filler (`phrases.ts`).
import { describe, expect, it } from 'vitest'

import { isCourtesy, isDismissal } from './phrases.js'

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

describe('isDismissal (VOICE-31)', () => {
  it.each([
    // Heard live on 2026-12-01: the caller interrupted the calendar answer with this.
    ['Ma ništa, ipak ne treba.', true],
    ['Ma ništa', true],
    ['Ne treba.', true],
    ['Nema veze.', true],
    ['Zaboravi.', true],
    ['U redu.', true],
    ['Ok.', true],
    ['Dobro, to je sve.', true],
    ['Ne, nije bitno.', true],
    ['Ne.', true],
    ['NISTA', true],
    ['Ne treba mi sastanak sutra.', false],
    ['Ne treba, nego pročitaj zadnji mail.', false],
    ['Dobro, a što imam sutra?', false],
    ['Da.', false],
    ['Ma ništa ništa ništa ne treba ne treba.', false],
    ['', false],
    ['   ', false],
  ])('S19: %j → %s', (text, expected) => {
    expect(isDismissal(text)).toBe(expected)
  })
})
