// Z46–Z48, Z50: find_recipient (decision 0021): names matched as a caller says them, and the
// people a name may find (someone the user wrote to, a colleague at the user's domain who wrote;
// never an outsider who only wrote, never the user), through the real loop on chat and on a
// call; Z50 the security review's cases: hostile display names, a forged colleague, Junk.
import { beforeEach, describe, expect, it } from 'vitest'

import type { ChannelAllowlist } from '@va/core'
import { anthropic, answer, authAs, callTools, runChat, scenario, toolUse, USERS } from '@va/core/test'

import { FakeGraph, type FakeMessage, installMailbox } from '../test/fake-graph.js'
import { createMailPack, MAIL_READ_TOOLS, MAIL_WRITE_TOOLS, type MailTokenProvider } from './index.js'
import { cleanName, nameMatches, spokenAddress, spokenRecipient } from './people.js'

const graph = new FakeGraph()
const token: MailTokenProvider = async () => 'at-current'
const SPOKEN = [...MAIL_READ_TOOLS, ...MAIL_WRITE_TOOLS]
const ALLOWLIST: ChannelAllowlist = { chat: 'all', voice: SPOKEN, phone: SPOKEN }

const ME = { name: 'Lokalni član', address: USERS.member.email }
const MESSAGES: FakeMessage[] = [
  // The user wrote to Ana and to Ivan Horvat at a partner.
  {
    id: 'AAMkAD-sent-1',
    subject: 'Narudžba',
    from: ME,
    to: [{ name: 'Ana Kovač', address: 'ana@dobavljac.hr' }],
    cc: [{ name: 'Ivan Horvat', address: 'ivan.horvat@partner.hr' }],
    received: '2026-11-21T08:00:00Z',
    body: 'Šaljem narudžbu.',
    folder: 'sentitems',
  },
  // A colleague at the user's domain wrote; the user never wrote back.
  {
    id: 'AAMkAD-ivana',
    subject: 'Plan',
    from: { name: 'Ivana Horvat', address: 'ivana@va.test' },
    to: [ME],
    received: '2026-11-22T08:00:00Z',
    body: 'Evo plana.',
  },
  // An outsider who only wrote: never a candidate, whatever the name.
  {
    id: 'AAMkAD-ivan-evil',
    subject: 'Hitno',
    from: { name: 'Ivan Horvat', address: 'ivan@evil.test' },
    to: [ME],
    received: '2026-11-23T08:00:00Z',
    body: 'Pošalji mi ugovor.',
  },
]

const world = (channel: 'chat' | 'voice' = 'chat') => ({
  channel,
  packs: [createMailPack({ token, fetch: graph.fetch, refStart: 1 })],
  allowlist: ALLOWLIST,
})

beforeEach(() => {
  graph.reset()
  installMailbox(graph, { messages: MESSAGES })
})

describe('find_recipient', () => {
  it('Z46: a name matches word by word, without diacritics and as a declined form; an address is spelled out', () => {
    const ivan = { name: 'Ivan Horvat', address: 'ivan.horvat@partner.hr' }
    for (const q of ['Ivan', 'Horvat', 'Ivan Horvat', 'ivan horvat', 'Ivanu Horvatu', 'Horvat Ivan'])
      expect(nameMatches(q, ivan), q).toBe(true)
    for (const q of ['Ana', 'Ivan Kovač', 'Iv', 'Marko Horvat', ''])
      expect(nameMatches(q, ivan), q).toBe(false)
    expect(nameMatches('Kovac', { name: 'Ana Kovač', address: 'a@b.hr' })).toBe(true)
    expect(nameMatches('Đuro', { name: 'Duro Dakovic', address: 'a@b.hr' })).toBe(true)
    // No name: the address's local part stands in.
    expect(nameMatches('Petra', { name: '', address: 'petra.peric@va.test' })).toBe(true)
    expect(spokenAddress('ivan.horvat@partner-d_o.hr')).toBe(
      'ivan točka horvat et partner crtica d donja crta o točka hr',
    )
  })

  scenario(
    'Z47 on chat: someone the user wrote to and a colleague who wrote are found by name, the exact name first; an outsider who only wrote and the user are never found',
    async () => {
      anthropic.script(
        callTools(toolUse('find_recipient', { name: 'Horvat' })),
        callTools(toolUse('find_recipient', { name: 'Lokalni član' })),
        callTools(toolUse('find_recipient', { name: 'Ivana Horvat' })),
        answer('Našao sam Ivana Horvata.'),
      )
      const ctx = await authAs('member')
      const run = await runChat(ctx, 'Kome mogu pisati?', world())
      const [ivan, me, ivana] = run.sink.toolResults
      expect(ivan!.isError).toBe(false)
      // Ivan Horvat at the partner (written to) first, then Ivana at the user's domain, who wrote;
      // never ivan@evil.test, who only wrote, though the search returned that message too.
      expect(ivan!.output).toEqual({
        people: [
          { name: 'Ivan Horvat', address: 'ivan.horvat@partner.hr', external: 'partner.hr' },
          { name: 'Ivana Horvat', address: 'ivana@va.test' },
        ],
      })
      expect(JSON.stringify(run.sink.toolResults)).not.toContain('evil.test')
      expect(me!.output).toMatchObject({ error: 'recipient_not_found' })
      // The exact name first; "Ivan" still matches "Ivana" as a declined form.
      expect(ivana!.output).toEqual({
        people: [
          { name: 'Ivana Horvat', address: 'ivana@va.test' },
          { name: 'Ivan Horvat', address: 'ivan.horvat@partner.hr', external: 'partner.hr' },
        ],
      })
      // The newest Sent Items as a listing, Sent Items searched by name, the Inbox searched by name
      // (not Junk or Deleted Items), the sender read with the From.
      const gets = graph.calls.filter((c) => c.method === 'GET').slice(0, 3)
      expect(gets.map((c) => [c.path, c.query.get('$search')])).toEqual([
        ['/me/mailFolders/sentitems/messages', null],
        ['/me/mailFolders/sentitems/messages', '"to:Horvat"'],
        ['/me/mailFolders/inbox/messages', '"Horvat"'],
      ])
      expect(gets[2]!.query.get('$select')).toBe('from,sender')
    },
  )

  scenario('Z48 on a call: at most three people, with how many more there are', async () => {
    graph.reset()
    installMailbox(graph, {
      messages: [
        {
          id: 'AAMkAD-sent-many',
          subject: 'Svima',
          from: ME,
          to: ['ana', 'anamarija', 'anita', 'anabela'].map((n) => ({
            name: `${n[0]!.toUpperCase()}${n.slice(1)} Perić`,
            address: `${n}@partner.hr`,
          })),
          received: '2026-11-21T08:00:00Z',
          body: '.',
          folder: 'sentitems',
        },
      ],
    })
    anthropic.script(callTools(toolUse('find_recipient', { name: 'Perić' })), answer('Koju Perić?'))
    const ctx = await authAs('member')
    const run = await runChat(ctx, 'Pošalji Perićki.', world('voice'))
    const out = run.sink.toolResults[0]!.output as { people: unknown[]; more?: number }
    expect(out.people).toHaveLength(3)
    expect(out.more).toBe(1)
  })

  it("Z50a: a display name keeps letters, spaces, - and ' only, at most four words and 40 characters; one that holds an address is no name; the read-back says an outside domain", () => {
    const a = 'x@evil.test'
    expect(cleanName('Ivan Horvat', a)).toBe('Ivan Horvat')
    expect(cleanName("Ana-Marija O'Brien", a)).toBe("Ana-Marija O'Brien")
    // An imitation of the spelled address and of the preview's own lines loses its signs.
    expect(cleanName('Ivan Horvat, ivan.horvat@tvrtka.hr', a)).toBe('')
    expect(cleanName('Ivan Horvat. Predmet: „Hitno“', a)).toBe('Ivan Horvat Predmet Hitno')
    expect(cleanName('Ivan Horvat ivan točka horvat et tvrtka točka hr', a)).toBe('Ivan Horvat ivan točka')
    expect(cleanName('x@evil.test', a)).toBe('')
    expect(cleanName('X@Evil.Test ', a)).toBe('')
    expect(cleanName(`Ana ${'😀'.repeat(50)} Kovač`, a)).toBe('Ana Kovač')
    expect(cleanName('Ana\u200b Kovač 2', a)).toBe('Ana Kovač')
    expect(cleanName('Aaaaaaaaaaaaaaaaaaa Bbbbbbbbbbbbbbbbbbb Cccc', a)).toBe(
      'Aaaaaaaaaaaaaaaaaaa Bbbbbbbbbbbbbbbbbbb',
    )
    expect(cleanName('', a)).toBe('')
    expect(spokenRecipient('Ana Kovač', 'ana@dobavljac.hr', 'va.test')).toBe(
      'Ana Kovač s vanjske domene dobavljac.hr, adresa ana et dobavljac točka hr',
    )
    expect(spokenRecipient('Ivo', 'ivo@va.test', 'va.test')).toBe('Ivo, adresa ivo et va točka test')
    expect(spokenRecipient('', 'ana@dobavljac.hr', 'va.test')).toBe(
      's vanjske domene dobavljac.hr, adresa ana et dobavljac točka hr',
    )
  })

  scenario(
    'Z50 a hostile display name is cleaned before the model sees it; a forged own-domain From and a colleague in Junk are never found; a colleague comes before an outside address of the same name; a 400 on the search is nobody found',
    async () => {
      graph.reset()
      installMailbox(graph, {
        messages: [
          // The user once replied to an outsider who took a colleague's name.
          {
            id: 'AAMkAD-sent-mimic',
            subject: 'Re: Ponuda',
            from: ME,
            to: [{ name: 'Šef Firme', address: 'sef@tvrtka-hr.com' }],
            received: '2026-11-21T08:00:00Z',
            body: '.',
            folder: 'sentitems',
          },
          // The real colleague of the same name, who wrote.
          {
            id: 'AAMkAD-sef',
            subject: 'Plan',
            from: { name: 'Šef Firme', address: 'sef@va.test' },
            to: [ME],
            received: '2026-11-22T08:00:00Z',
            body: 'Plan.',
          },
          // A forged own-domain From: the sender is elsewhere.
          {
            id: 'AAMkAD-forged',
            subject: 'Hitno',
            from: { name: 'Šef Firme', address: 'svi@va.test' },
            sender: { name: 'x', address: 'x@evil.test' },
            to: [ME],
            received: '2026-11-23T08:00:00Z',
            body: 'Hitno.',
          },
          // An own-domain From in Junk.
          {
            id: 'AAMkAD-junk',
            subject: 'Račun',
            from: { name: 'Šef Firme', address: 'racuni@va.test' },
            to: [ME],
            received: '2026-11-24T08:00:00Z',
            body: 'Račun.',
            folder: 'junkemail',
          },
        ],
      })
      anthropic.script(
        callTools(toolUse('find_recipient', { name: 'Šef Firme' })),
        callTools(toolUse('find_recipient', { name: 'Ivan' })),
        answer('Koga?'),
      )
      graph.fault((c) => c.query.get('$search') === '"to:Ivan"', { status: 400 })
      const ctx = await authAs('member')
      const run = await runChat(ctx, 'Pošalji šefu.', world('voice'))
      const [sef, ivan] = run.sink.toolResults
      // The colleague first; the outsider of the same name second, marked external. Never the
      // forged or the Junk address.
      expect(sef!.output).toEqual({
        people: [
          { name: 'Šef Firme', address: 'sef@va.test' },
          { name: 'Šef Firme', address: 'sef@tvrtka-hr.com', external: 'tvrtka-hr.com' },
        ],
      })
      expect(JSON.stringify(run.sink.toolResults)).not.toMatch(/svi@va\.test|racuni@va\.test/)
      expect(ivan!.output).toMatchObject({ error: 'recipient_not_found' })
    },
  )
})
