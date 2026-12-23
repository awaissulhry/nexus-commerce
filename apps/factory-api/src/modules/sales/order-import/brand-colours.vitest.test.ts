import { describe, expect, it } from 'vitest'
import { orderImportAdapter } from './importer'

/**
 * s2-lines-tabs (the brand wall, D7): an order sheet finds a colour by its code or name among everyone's and the customer's own; a colour
 * made for another customer reads exactly as one the product does not have. Made-up reads (no row of these orders reaches the whole-order
 * judgement: each order has one row with an unknown colour); the order itself: ../other-products/other-products.pg.
 */

const COLOURS = [{ id: 'blk', code: 'BLK', name: 'Black', brandPartyId: null }, { id: 'teal', code: 'ALPHA001', name: 'Alpha teal', brandPartyId: 'party-A' }]
const PARTIES = [{ id: 'party-A', code: 'A', roles: ['CUSTOMER'], teamPartyId: null }, { id: 'party-B', code: 'B', roles: ['CUSTOMER'], teamPartyId: null }, { id: 'party-R', code: 'R', roles: ['CUSTOMER'], teamPartyId: 'party-A' }]
type Or = { brandPartyId: null | { in: string[] } }[]
const client = {
  party: { findFirst: async ({ where }: { where: { code: { equals: string } } }) => PARTIES.find((party) => party.code === where.code.equals) ?? null },
  style: { findFirst: async () => ({ id: 'range', code: 'JKT-01' }) },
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
  it('and those of the team a rider is of', async () => {
    expect((await answersFor('R')).slice(0, 2)).toEqual([[], []])
  })
})
