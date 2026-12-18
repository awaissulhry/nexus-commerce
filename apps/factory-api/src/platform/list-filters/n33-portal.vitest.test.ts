import { describe, expect, it } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_PRODUCTION_FILTERS, PORTAL_RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { LIST_KEY } from '@nexus/factory-domain/views/state'
import { problemValueOf, productionAsks, productionKeeps, type ProductionBarRow } from '../../modules/production/brand-portal/bar'
import { barKeeps, complaintBarCase, portalReturnsAsks, returnBarCase, returnChoiceFacts } from '../../modules/sales/portal-returns/bar'
import { portalChoicesContract } from './contract'
import { listedChoices, portalFilterSources } from './portal'
import { askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — the filter bars of the customer's portal, without a database: what each bar keeps of a row, the brand wall of their values and
 * choices, and that the choices door never takes a party. What the reads find, a second brand's session and the route: the *.pg tests
 * (portal-returns/portal-bar.pg, brand-portal/production-bar.pg).
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
// The orders and products of the rows (an id in a term is a real id).
const [O1, O9, S1, S2, S3] = ['a1', 'a9', 'b1', 'b2', 'b3'].map((end) => `0190f0e2-6666-7000-8000-0000000000${end}`) as [string, string, string, string, string]
const today = '2026-12-15' as never
const partner = { audience: 'partner', tenantId: ID, actorId: ID, partyId: ID, grants: [{ permissions: ['portal.returns.view', 'portal.production.view'], companies: [ID], sites: 'all', parties: [ID] }] } as unknown as Actor

describe('N33 — the portal bars', () => {
  it('one source per list, a known list key, a right of its own, and no field the customer does not read on its row', () => {
    const sources = portalFilterSources()
    expect(sources.map((source) => source.spec.list).sort()).toEqual(['portal.production', 'portal.returns'])
    for (const { spec, permission } of sources) {
      expect(LIST_KEY.test(spec.list), spec.list).toBe(true)
      expect(permission, spec.list).toMatch(/^portal\./)
      const keys = spec.fields.map((field) => field.key)
      expect(new Set(keys).size, spec.list).toBe(keys.length)
      // Never an office person, site, team or department, never the customer (it is the session's), never a price.
      expect(keys.filter((key) => ['customer', 'owner', 'person', 'madeBy', 'department', 'site', 'team', 'line', 'decision', 'price', 'amount', 'value'].includes(key)), spec.list).toEqual([])
      expect(spec.fields.filter((field) => field.kind === 'amount' || (field.needs ?? []).length > 0), spec.list).toEqual([])
    }
  })

  it('the choices door takes no party: it is always the session’s', () => {
    expect(portalChoicesContract.querystring.safeParse({ party: ID }).success).toBe(false)
    expect(portalChoicesContract.querystring.safeParse({ q: 'jack', picked: `${ID},X` }).success).toBe(true)
  })

  for (const [spec, asks] of [
    [PORTAL_RETURNS_FILTERS, portalReturnsAsks],
    [PORTAL_PRODUCTION_FILTERS, productionAsks],
  ] as const) {
    it(`${spec.list} reads every field and refuses an unknown one in words`, () => {
      for (const term of everyAsk(spec)) expect(asks(partner, term).size, term).toBeGreaterThan(0)
      expect(() => asks(partner, 'customer:X')).toThrow(/does not know one of these filters/)
    })
  }
})

describe('N33 — the customer’s Returns & claims', () => {
  const sold = new Map([
    ['ol1|-', { orderLine: { orderId: O1 }, style: { id: S1 } }],
    ['ol2|-', { orderLine: { orderId: O9 }, style: { id: S2 } }],
  ]) as never
  type Rma = Parameters<typeof returnBarCase>[0]
  const rma: Rma = { id: 'r1', status: 'REQUESTED', outcomeWanted: null, requestedAt: new Date('2026-12-15T09:00:00.000Z') }
  const lines = [
    { salesOrderLineId: 'ol1', invoiceLineId: null, reasonCode: 'SIZE', outcomeWanted: 'REPLACE' },
    { salesOrderLineId: 'ol2', invoiceLineId: null, reasonCode: 'DEFECT', outcomeWanted: null },
  ]
  // o9 is not among the party's own orders: it is never a value of the bar.
  const ret = returnBarCase(rma, lines, sold, new Set([O1]))
  const claim = complaintBarCase({ id: 'c1', status: 'NEW', styleId: S3, receivedAt: new Date('2026-12-01T09:00:00.000Z') })
  const keeps = (term: string) => [ret, claim].filter(barKeeps(portalReturnsAsks(partner, term), today)).map((entry) => entry.id)

  it('a return reads its own state, its live rows and its own orders only', () => {
    expect(ret).toEqual({ id: 'r1', status: 'REQUESTED', kind: 'RETURN', wish: ['REPLACE', 'NONE'], reason: ['SIZE', 'DEFECT'], order: [O1], product: [S1, S2], opened: '2026-12-15' })
    expect(claim).toMatchObject({ kind: 'COMPLAINT', wish: [], reason: [], order: [], product: [S3], opened: '2026-12-01' })
  })

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['r1', 'c1'])
    expect(keeps('kind:COMPLAINT')).toEqual(['c1'])
    expect(keeps('status:REQUESTED,RECEIVED')).toEqual(['r1', 'c1'])
    expect(keeps('reason:SIZE')).toEqual(['r1'])
    expect(keeps(`order:${O9}`)).toEqual([])
    expect(keeps('wish:NONE')).toEqual(['r1'])
    expect(keeps(`product:${S3}`)).toEqual(['c1'])
    expect(keeps('opened:today')).toEqual(['r1'])
    expect(keeps('opened>=2026-11-30;opened<=2026-12-02')).toEqual(['c1'])
  })

  it('the case’s own wish stands for its rows that say none', () => {
    const own = returnBarCase({ ...rma, outcomeWanted: 'REPAIR' } satisfies Rma, [lines[1]!], sold, new Set([O1]))
    expect(own.wish).toEqual(['REPAIR'])
  })

  it('its choices ask the database about this party’s rows only', async () => {
    const { client, asked } = askOnlyClient()
    await expect(returnChoiceFacts(client as never, { companyId: ID, partyId: ID })).resolves.toEqual({ reasons: [], orders: [], products: [] })
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((sql) => !/"(ReturnAuthorisation|Complaint)"/.test(sql) || sql.includes('"partyId"'))).toBe(true)
  })
})

describe('N33 — My production', () => {
  const row = (id: string, values: Partial<ProductionBarRow>): ProductionBarRow & { id: string } => ({
    id,
    stage: 'SEWING',
    health: 'ON_TRACK',
    waitingOn: 'US',
    problem: 'NONE',
    product: [S1],
    promised: '2026-12-20',
    ordered: '2026-12-01',
    ...values,
  })
  const rows = [row('a', {}), row('b', { stage: 'READY', health: 'LATE', waitingOn: 'YOU', problem: 'WAITING_ON_US', product: [S2], promised: '2026-12-10' }), row('c', { stage: null, health: null, promised: null })]
  const keeps = (term: string) => rows.filter(productionKeeps(productionAsks(partner, term), today)).map((entry) => entry.id)

  it('one term keeps the same rows for the List and the Board (both read listRows)', () => {
    expect(keeps('')).toEqual(['a', 'b', 'c'])
    expect(keeps('stage:READY')).toEqual(['b'])
    expect(keeps('health:LATE,ON_TRACK')).toEqual(['a', 'b'])
    expect(keeps('waitingOn:YOU')).toEqual(['b'])
    expect(keeps('problem:NONE')).toEqual(['a', 'c'])
    expect(keeps(`product:${S2}`)).toEqual(['b'])
    expect(keeps('promised:late')).toEqual(['b'])
    expect(keeps('promised:none')).toEqual(['c'])
    expect(keeps('ordered:this-month')).toEqual(['a', 'b', 'c'])
  })

  it('a problem answered in another order of its batch reads as answered', () => {
    expect([problemValueOf(undefined), problemValueOf(null), problemValueOf('WAITING_ON_US'), problemValueOf('ANSWERED'), problemValueOf('ANSWERED_IN')]).toEqual(['NONE', 'NONE', 'WAITING_ON_US', 'ANSWERED', 'ANSWERED'])
  })
})

describe('N33 — the choices of a short list read whole', () => {
  const rows = [
    { value: 'a', label: '#1 · PO-7' },
    { value: 'b', label: '#2' },
    { value: 'c', label: '#3 · PO-9' },
  ]
  it('those that match what is typed, the first ones, and the picked beside them', () => {
    expect(listedChoices(rows, { q: undefined, picked: [], take: 2 })).toEqual({ choices: rows.slice(0, 2), more: true })
    expect(listedChoices(rows, { q: 'po', picked: ['b'], take: 1 })).toEqual({ choices: [rows[0], rows[1]], more: true })
    expect(listedChoices(rows, { q: 'PO-9', picked: [], take: 5 })).toEqual({ choices: [rows[2]], more: false })
  })
})
