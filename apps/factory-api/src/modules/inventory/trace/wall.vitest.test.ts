import { describe, expect, it } from 'vitest'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { lotWalled, walled, wallReach, workOrderReach } from './wall'

/**
 * FR-1c (fix round 2026-12-21; the brand wall): the rule of trace/wall.ts without a database — the cases the seed has none of
 * (trace-wall.pg covers the rest on the real stack): a work order of no customer (every-customer readers only), a site-only miss
 * (a customer the person reaches, at a site they do not: the site rule's, never "another customer's"), a person who reaches every
 * customer but only some sites (as before: every work order named), and a lot of a customer's own material.
 */

const T = '00000000-0000-4000-8000-000000000001'
const C = '00000000-0000-4000-8000-0000000000c1'
const [S1, S2] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']
const [P1, P2] = ['00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2']
const VIEW: Permission = 'inventory.stock.view'

const grant = (sites: Grant['sites'], parties: Grant['parties']): Grant => ({ permissions: [VIEW], companies: [C], sites, parties })
const office = (...grants: Grant[]): Actor => ({ audience: 'office', tenantId: T, grants })
const order = (siteId: string, partyId: string | null) => ({ companyId: C, siteId, partyId })
const work = (partyId: string | null) => ({ work: true, partyId })

describe('wallReach: how far a person reaches a record of customer work', () => {
  it('limited to P1 at every site: P1 work SEEN; P2 work and work of no customer OTHER_CUSTOMER', () => {
    const p1 = office(grant('all', [P1]))
    expect(wallReach(p1, VIEW, order(S1, P1), work(P1))).toBe('SEEN')
    expect(wallReach(p1, VIEW, order(S1, P2), work(P2))).toBe('OTHER_CUSTOMER')
    // A work order of no customer (a sample, a mixed one): every-customer readers only.
    expect(wallReach(p1, VIEW, order(S1, null), work(null))).toBe('OTHER_CUSTOMER')
    expect(walled(p1, VIEW, order(S1, null), work(null))).toBe(true)
  })

  it('every customer: work of no customer SEEN', () => {
    expect(wallReach(office(grant('all', 'all')), VIEW, order(S1, null), work(null))).toBe('SEEN')
  })

  it('a site-only miss: P1 at S1 only, P1 work at S2 is SITE (not walled: the site rule keeps it restricted), P2 work at S2 OTHER_CUSTOMER', () => {
    const p1AtS1 = office(grant([S1], [P1]))
    expect(wallReach(p1AtS1, VIEW, order(S2, P1), work(P1))).toBe('SITE')
    expect(walled(p1AtS1, VIEW, order(S2, P1), work(P1))).toBe(false)
    expect(wallReach(p1AtS1, VIEW, order(S2, P2), work(P2))).toBe('OTHER_CUSTOMER')
  })

  it('seeing the site for another customer only: P1 work there is another customer\'s (the decided rule)', () => {
    const mixed = office(grant([S1], [P2]), grant([S2], [P1]))
    expect(wallReach(mixed, VIEW, order(S1, P1), work(P1))).toBe('OTHER_CUSTOMER')
    expect(wallReach(mixed, VIEW, order(S2, P1), work(P1))).toBe('SEEN')
  })

  it('a record of one party (a shipment, a customer-owned lot): through that party; ours (none): the site only', () => {
    const p1 = office(grant('all', [P1]))
    expect(wallReach(p1, VIEW, order(S1, P1), { work: false, partyId: P1 })).toBe('SEEN')
    expect(wallReach(p1, VIEW, order(S1, P2), { work: false, partyId: P2 })).toBe('OTHER_CUSTOMER')
    expect(wallReach(p1, VIEW, order(S1, null), { work: false, partyId: null })).toBe('SEEN')
  })
})

describe('workOrderReach: the other inventory reads (roll history, leather photos, protector recall, receipt blockers)', () => {
  it('a person who reaches every customer at some sites only: every work order SEEN, as before (no site or company check added)', () => {
    const everyAtS1 = office(grant([S1], 'all'))
    expect(workOrderReach(everyAtS1, VIEW, order(S2, P1))).toBe('SEEN')
    expect(workOrderReach(everyAtS1, VIEW, order(S2, null))).toBe('SEEN')
  })

  it('a limited person: SEEN, SITE or OTHER_CUSTOMER as wallReach says', () => {
    const p1AtS1 = office(grant([S1], [P1]))
    expect(workOrderReach(p1AtS1, VIEW, order(S1, P1))).toBe('SEEN')
    expect(workOrderReach(p1AtS1, VIEW, order(S2, P1))).toBe('SITE')
    expect(workOrderReach(p1AtS1, VIEW, order(S1, P2))).toBe('OTHER_CUSTOMER')
    expect(workOrderReach(p1AtS1, VIEW, order(S1, null))).toBe('OTHER_CUSTOMER')
  })
})

describe('lotWalled: a lot of a customer own material', () => {
  const lot = (ownerPartyId: string | null) => ({ companyId: C, siteId: S1, ownerPartyId })
  it('ours: never; P2-owned for a P1 person: walled; P1-owned: not; every-customer people: never', () => {
    const p1 = office(grant('all', [P1]))
    expect(lotWalled(p1, VIEW, lot(null))).toBe(false)
    expect(lotWalled(p1, VIEW, lot(P2))).toBe(true)
    expect(lotWalled(p1, VIEW, lot(P1))).toBe(false)
    expect(lotWalled(office(grant([S2], 'all')), VIEW, lot(P2))).toBe(false)
  })
})
