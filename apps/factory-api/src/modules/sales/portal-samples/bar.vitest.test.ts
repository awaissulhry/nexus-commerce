import { describe, expect, it } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { everyAsk } from '../../../platform/list-filters/testing/ask-only'
import { samplesPageContract } from './contract'
import { roundKeeps, sampleRoundsAsks, sampleStylesAsks, styleKeeps, type RoundBarRow, type StyleBarRow } from './bar'

/**
 * N33 — the two bars of the brand's Samples page, without a database: what each keeps of a built row (a round, a style), that a past
 * due day is late only while the round is open, that a sent or received moment is its day in the site's zone, and that a field the
 * lists do not have is refused in words. What the reads find, the counts under the terms, the choices and a second brand: the
 * *.pg test (samples-bar.pg).
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const [S1, S2] = ['b1', 'b2'].map((end) => `0190f0e2-6666-7000-8000-0000000000${end}`) as [string, string]
const today = '2026-12-15'
const partner = { audience: 'partner', tenantId: ID, actorId: ID, partyId: ID, grants: [{ permissions: ['portal.samples.view'], companies: [ID], sites: 'all', parties: [ID] }] } as unknown as Actor

describe('N33 — the rounds bar of Samples', () => {
  const round = (id: string, values: Partial<RoundBarRow>): RoundBarRow & { id: string } => ({ id, status: 'BEING_MADE', kind: 'FIT', stage: 'IN_MAKING', style: { id: S1 }, dueDate: null, shipment: null, ...values })
  const rows = [
    // Open and past its due day: late.
    round('a', { dueDate: '2026-12-10' }),
    // Decided: its past due day is no longer late. Received just after midnight in the site's zone (still the 14th in UTC).
    round('b', { status: 'APPROVED', kind: 'PROTO', stage: 'DECIDED', style: { id: S2 }, dueDate: '2026-12-10', shipment: { sentAt: '2026-12-01T09:00:00.000Z', receivedAt: '2026-12-14T23:30:00.000Z' } }),
    // Waiting for the brand, sent this month, no due day.
    round('c', { status: 'WAITING', stage: 'UNDER_REVIEW', shipment: { sentAt: '2026-12-14T09:00:00.000Z', receivedAt: null } }),
  ]
  const keeps = (term: string) => rows.filter(roundKeeps(sampleRoundsAsks(partner, term), today, 'Europe/Rome')).map((row) => row.id)

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['a', 'b', 'c'])
    expect(keeps('status:WAITING,APPROVED')).toEqual(['b', 'c'])
    expect(keeps('kind:PROTO')).toEqual(['b'])
    expect(keeps(`product:${S1}`)).toEqual(['a', 'c'])
    expect(keeps('due:none')).toEqual(['c'])
    expect(keeps('due>=2026-12-01;due<=2026-12-12')).toEqual(['a', 'b'])
    expect(keeps('sent:this-week')).toEqual(['c'])
    expect(keeps('sent:this-month')).toEqual(['b', 'c'])
    expect(keeps('received:today')).toEqual(['b'])
    expect(keeps('received:last-week')).toEqual([])
    // Between fields AND.
    expect(keeps(`product:${S1};status:WAITING`)).toEqual(['c'])
  })

  it('a past due day is late only while the round is open', () => {
    expect(keeps('due:late')).toEqual(['a'])
  })

  it('reads every field and refuses a field it does not have in words (never a decision, an office number or another brand)', () => {
    for (const term of everyAsk(PORTAL_SAMPLE_ROUNDS_FILTERS)) expect(sampleRoundsAsks(partner, term).size, term).toBeGreaterThan(0)
    for (const term of ['decision:APPROVED', 'number:SR-1', 'customer:X', 'stage:FIT', 'needsYou:yes']) expect(() => sampleRoundsAsks(partner, term), term).toThrow(/does not know one of these filters/)
    expect(() => sampleRoundsAsks(partner, 'product:not-an-id')).toThrow(/does not know one of these filters/)
  })
})

describe('N33 — the styles bar of Samples', () => {
  const style = (id: string, values: Partial<StyleBarRow>): StyleBarRow & { id: string } => ({ id, stage: 'FIT', season: 'FW27', nextDate: null, waiting: 0, ...values })
  const rows = [style('a', { nextDate: '2026-12-10', waiting: 2 }), style('b', { stage: 'APPROVED', season: ' SS28 ', nextDate: '2026-12-18' }), style('c', { stage: 'IN_DEVELOPMENT', season: null })]
  const keeps = (term: string) => rows.filter(styleKeeps(sampleStylesAsks(partner, term), today)).map((row) => row.id)

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['a', 'b', 'c'])
    expect(keeps('stage:FIT,APPROVED')).toEqual(['a', 'b'])
    // A season is its code as the row says it (without spaces).
    expect(keeps('season:SS28')).toEqual(['b'])
    expect(keeps('season:FW27,SS28')).toEqual(['a', 'b'])
    expect(keeps('next:this-week')).toEqual(['b'])
    expect(keeps('next:none')).toEqual(['c'])
    // Every next date is of an open round or an open request: a past one is late.
    expect(keeps('next:late')).toEqual(['a'])
  })

  it('needs you: a style with a decision of the brand waiting on it', () => {
    expect(keeps('needsYou:yes')).toEqual(['a'])
    expect(() => sampleStylesAsks(partner, 'needsYou:no')).toThrow(/does not know one of these filters/)
  })

  it('reads every field and refuses a field it does not have in words', () => {
    for (const term of everyAsk(PORTAL_SAMPLE_STYLES_FILTERS)) expect(sampleStylesAsks(partner, term).size, term).toBeGreaterThan(0)
    for (const term of ['status:WAITING', 'product:X', 'price>=1', 'notAField:X']) expect(() => sampleStylesAsks(partner, term), term).toThrow(/does not know one of these filters/)
  })
})

describe('N33 — the Samples page takes both terms', () => {
  it('f and f2 in its strict query, never a party, never a term too long', () => {
    expect(samplesPageContract.querystring.safeParse({ f: 'status:WAITING;due:late', f2: 'stage:FIT' }).success).toBe(true)
    expect(samplesPageContract.querystring.safeParse({}).success).toBe(true)
    expect(samplesPageContract.querystring.safeParse({ f: 'x'.repeat(5000) }).success).toBe(false)
    expect(samplesPageContract.querystring.safeParse({ party: ID }).success).toBe(false)
  })
})
