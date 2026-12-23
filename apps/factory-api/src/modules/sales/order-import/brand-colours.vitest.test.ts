import { describe, expect, it } from 'vitest'
import { orderImportAdapter } from './importer'

/**
 * s2-lines-tabs (the brand wall, D7): an order sheet finds a colour by its code or name among everyone's and the customer's own; a colour
 * made for another customer reads exactly as one the product does not have. Made-up reads (no row of these orders reaches the whole-order
 * judgement: each order has one row with an unknown colour); the order itself: ../other-products/other-products.pg.
 */

const COLOURS = [{ id: 'blk', code: 'BLK', name: 'Black', brandPartyId: null }, { id: 'teal', code: 'ALPHA001', name: 'Alpha teal', brandPartyId: 'party-A' }]
const PARTIES = [{ id: 'party-A', code: 'A', roles: ['CUSTOMER'], teamPartyId: null }, { id: 'party-B', code: 'B', roles: ['CUSTOMER'], teamPartyId: null }, { id: 'party-R', code: 'R', roles: ['CUSTOMER'], teamPartyId: 'party-A' }]
/** A product of our range, and one that is party-A's own. */
const STYLES = [{ id: 'range', code: 'JKT-01', brandPartyId: null, companyId: null }, { id: 'theirs', code: 'TEAM-09', brandPartyId: 'party-A', companyId: null }]
type Json = Record<string, any>
const fits = (row: Json, where: Json): boolean =>
  Object.entries(where).every(([key, wanted]) => {
    if (key === 'AND') return (wanted as Json[]).every((part) => fits(row, part))
    if (key === 'OR') return (wanted as Json[]).some((part) => fits(row, part))
    if (wanted === null || typeof wanted !== 'object') return row[key] === wanted
    return wanted.in ? wanted.in.includes(row[key]) : String(wanted.equals).toLowerCase() === String(row[key]).toLowerCase()
  })
type Or = { brandPartyId: null | { in: string[] } }[]
const client = {
  party: { findFirst: async ({ where }: { where: { code: { equals: string } } }) => PARTIES.find((party) => party.code === where.code.equals) ?? null },
  style: { findFirst: async ({ where }: { where: Json }) => STYLES.find((style) => fits(style, where)) ?? null },
  colourway: { findMany: async ({ where }: { where: { OR?: Or } }) => COLOURS.filter((row) => !where.OR || where.OR.some((entry) => (entry.brandPartyId === null ? row.brandPartyId === null : entry.brandPartyId.in.includes(row.brandPartyId ?? '')))) },
} as never
const actor = { audience: 'office', tenantId: 'tenant', grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties: 'all' }] } as never

const answersFor = async (customer: string) => {
  const rows = ['Alpha teal', 'ALPHA001', 'Black', 'No such colour'].map((colour, index) => ({ rowNumber: index + 1, key: { order: 'S-1', style: 'JKT-01', colour, size: String(48 + index * 2) }, values: { customer, quantity: 1 } }))
  return (await orderImportAdapter.check!(client, rows as never, { companyId: 'co' } as never, actor)).map((issues) => issues.map((issue) => issue.message))
}

describe('the colours an order sheet finds', () => {
  it('are everyone\'s and the customer\'s own; another customer\'s reads as no colour of the product', async () => {
    const none = (colour: string) => [`JKT-01 has no active colour ${colour}.`]
    expect(await answersFor('B')).toEqual([none('Alpha teal'), none('ALPHA001'), [], none('No such colour')])
    expect(await answersFor('A')).toEqual([[], [], [], none('No such colour')])
  })
  it('a customer beyond the person who sends the sheet reads as one nobody has', async () => {
    const kept = { audience: 'office', tenantId: 'tenant', grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties: ['party-B'] }] } as never
    const row = (customer: string, index: number) => ({ rowNumber: index + 1, key: { order: `S-${index}`, style: 'JKT-01', colour: 'Black', size: '50' }, values: { customer, quantity: 1 } })
    const told = (await orderImportAdapter.check!(client, ['A', 'NOPE'].map(row) as never, { companyId: 'co' } as never, kept)).map((issues) => issues.map((issue) => issue.message))
    expect(told).toEqual([['No customer A in this company.'], ['No customer NOPE in this company.']])
  })
  it('a product of a rider\'s team is found in the rider\'s own order, also by who has the rider and not the team; in no other order', async () => {
    const kept = (...parties: string[]) => ({ audience: 'office', tenantId: 'tenant', grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties }] }) as never
    const told = async (customer: string, who: never) => {
      const row = { rowNumber: 1, key: { order: 'S-9', style: 'TEAM-09', colour: 'No such colour', size: '50' }, values: { customer, quantity: 1 } }
      return (await orderImportAdapter.check!(client, [row] as never, { companyId: 'co' } as never, who))[0]!.map((issue) => issue.message)
    }
    const found = ['TEAM-09 has no active colour No such colour.']
    expect([await told('R', kept('party-R')), await told('A', kept('party-A')), await told('R', actor)]).toEqual([found, found, found])
    expect(await told('B', kept('party-B', 'party-R'))).toEqual(['No style TEAM-09 in this company.'])
  })
  it('and those of the team a rider is of', async () => {
    expect((await answersFor('R')).slice(0, 2)).toEqual([[], []])
  })
})
