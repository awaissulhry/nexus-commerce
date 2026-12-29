import { beforeEach, describe, expect, it, vi } from 'vitest'
import { priceQuestion } from '@nexus/factory-domain/sales/order-price/rules'
import type { CommandCaller } from '../../core/command'
import { mailQuietAsk, quietAskMailHandler } from './quiet-mail'

/**
 * The small PR after session 2's PR 3 ("the customer's yes after a price"): the mail of a quiet ask leaves ten minutes later, with a
 * link made then, once; nothing for an ask a newer one took the place of, and nothing to an address the notice mail goes to.
 */
const { links, queued, sent, noticed, blind, state } = vi.hoisted(() => ({ blind: new Set<string>(), links: [] as Record<string, unknown>[], queued: [] as Record<string, unknown>[], sent: [] as string[], noticed: new Set<string>(), state: { question: 'Accettate la versione 3 di SO-2026-0007?', request: 'OPEN', locked: 'OPEN', replayed: false, ready: true, bounced: false } }))

vi.mock('./records', () => ({ adapterOf: () => ({ read: async () => ({ companyId: C, label: { it: 'SO-2026-0007 · versione 3', en: 'SO-2026-0007 · version 3' } }) }) }))
vi.mock('./office', () => ({ makeLinkInCommand: async (_tools: unknown, link: Record<string, unknown>) => void links.push(link) }))
vi.mock('./store', () => ({ RECORD: 'ApprovalRequest', localeOf: (value: string | null) => (value?.startsWith('en') ? 'en' : 'it'), lockRequest: async () => ({ status: state.locked }) }))
vi.mock('./mail', () => ({
  mailReadyFor: async () => state.ready,
  queueMail: async (_tools: unknown, mail: Record<string, unknown>) => (queued.push(mail), 'outbound-1'),
  deliverMail: async (_system: unknown, _id: string, mail: { body: string; link: string | null }) => (sent.push(`${mail.body} [button: ${mail.link}]`), 'SENT'),
}))
vi.mock('../email-out/outbound', () => ({ suppressedAmong: async (_tx: unknown, addresses: string[]) => new Set(state.bounced ? addresses : []) }))
vi.mock('../portal/notifications/mailed', () => ({ noticeMailedTo: async () => noticed }))
vi.mock('../portal/tasks/price-sight', () => ({ mayReadPrices: async (_client: unknown, _at: unknown, email: string) => !blind.has(email) }))
vi.mock('../portal/tasks/partner-label', () => ({
  partnerRefsOf: async () => ({ own: (text: string) => text.replaceAll('SO-2026-0007', '#12') }),
  partnerMailWords: () => ({ it: 'Il vostro ordine 12 · versione 3', en: 'Your order 12 · version 3' }),
}))
vi.mock('../../core/command', () => ({ command: async (_caller: unknown, _spec: unknown, work: (tools: unknown) => Promise<unknown>) => ({ result: await work({ tx: {} }), replayed: state.replayed }) }))

const C = '00000000-0000-4000-8000-00000000000c'
const T = '00000000-0000-4000-8000-00000000000d'
const P = '00000000-0000-4000-8000-00000000000e'
const R = '00000000-0000-4000-8000-00000000000f'
const client = {
  approvalRequest: { findUnique: async () => ({ status: state.request, kind: 'REVISED_ORDER', companyId: C, partyId: P, contactId: 'contact-1', recordType: 'SalesOrderAmendment', recordId: 'a3', question: state.question, dueAt: new Date('2026-12-24T10:00:00Z'), createdById: 'user-1' }) },
  partyContact: { findFirst: async () => ({ email: 'Ordini@Cliente.example', language: 'it' }) },
  party: { findUnique: async () => ({ language: 'it' }) },
  company: { findUnique: async () => ({ legalName: 'Pelletteria Srl', tradeName: null }) },
  user: { findUnique: async () => ({ id: 'user-1', displayName: 'Ada Conti', email: 'ada@pelletteria.example' }) },
}
const caller = { factoryContext: { audience: 'system', tenantId: T }, withClient: async (work: (db: typeof client) => unknown) => work(client) } as unknown as CommandCaller
const mail = (quiet?: boolean) => mailQuietAsk(caller, { eventId: 'event-1', payload: { requestId: R, ...(quiet === undefined ? {} : { quiet }) } }, { linkUrl: (token) => `https://factory.example/l#token=${token.length > 0 ? 'fresh' : ''}` })

describe('the mail of a quiet ask', () => {
  beforeEach(() => {
    links.length = queued.length = sent.length = 0
    noticed.clear()
    blind.clear()
    Object.assign(state, { question: 'Accettate la versione 3 di SO-2026-0007?', request: 'OPEN', locked: 'OPEN', replayed: false, ready: true, bounced: false })
  })

  it('still the one that waits: a link made now, to the contact asked, in its words and as the person who asked', async () => {
    expect(await mail(true)).toBe(true)
    expect(links).toEqual([expect.objectContaining({ requestId: R, partyId: P, email: 'ordini@cliente.example', contactId: 'contact-1', createdById: 'user-1' })])
    expect(queued).toEqual([expect.objectContaining({ to: 'ordini@cliente.example', locale: 'it', record: { type: 'OneOffLink', id: links[0]!.id }, sender: { userId: 'user-1', name: 'Ada Conti', email: 'ada@pelletteria.example' } })])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('https://factory.example/l#token=fresh')
    expect(sent[0]).toContain('[button: https://factory.example/l#token=fresh]')
    expect(sent[0]).toContain('12')
    expect(sent[0]).not.toContain('SO-2026-0007')
  })

  it('a question the app wrote itself is in the contact’s language, whatever language it is kept in', async () => {
    state.question = priceQuestion('en')
    expect(await mail(true)).toBe(true)
    expect(sent[0]).toContain(priceQuestion('it'))
    expect(sent[0]).not.toContain(priceQuestion('en'))
  })

  it('an ask that was not quiet, or one closed meanwhile (before the job, or while it starts), mails nobody', async () => {
    expect(await mail()).toBe(false)
    state.request = 'WITHDRAWN'
    expect(await mail(true)).toBe(false)
    Object.assign(state, { request: 'OPEN', locked: 'APPROVED' })
    expect(await mail(true)).toBe(false)
    expect([links, queued, sent]).toEqual([[], [], []])
  })

  it('never an address the notice mail goes to, never one that bounced, nothing while mail is off', async () => {
    noticed.add('ordini@cliente.example')
    expect(await mail(true)).toBe(false)
    noticed.clear()
    state.bounced = true
    expect(await mail(true)).toBe(false)
    Object.assign(state, { bounced: false, ready: false })
    expect(await mail(true)).toBe(false)
    expect([links, queued, sent]).toEqual([[], [], []])
  })

  it('its page shows sums, so an address whose login shows no prices gets no link and no mail', async () => {
    blind.add('ordini@cliente.example')
    expect(await mail(true)).toBe(false)
    expect([links, queued, sent]).toEqual([[], [], []])
  })

  it('a repeat of the job sends nothing again', async () => {
    state.replayed = true
    expect(await mail(true)).toBe(false)
    expect(sent).toEqual([])
  })

  it('the job waits ten minutes for a quiet ask only', () => {
    const at = '2026-12-17T10:00:00.000Z'
    const event = (quiet: boolean) => ({ type: 'approval_request.asked', occurredAt: at, payload: { quiet } }) as never
    expect(quietAskMailHandler().delayMs!(event(true), new Date(at))).toBe(600_000)
    expect(quietAskMailHandler().delayMs!(event(false), new Date(at))).toBe(0)
  })
})
