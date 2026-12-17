import { describe, expect, it } from 'vitest'
import { assertColours } from './rounds'

/** s2-lines-tabs (the brand wall, D7): a sample round in a colour made for another customer. The reads are made up here. */
const PARTIES = [{ id: 'A', teamPartyId: null }, { id: 'B', teamPartyId: null }, { id: 'rider', teamPartyId: 'A' }]
const db = {
  colourway: { findMany: async ({ where }: { where: { id: { in: readonly string[] } } }) => [{ id: 'teal', brandPartyId: 'A' }].filter((row) => where.id.in.includes(row.id)) },
  party: { findUnique: async ({ where }: { where: { id: string } }) => PARTIES.find((party) => party.id === where.id) ?? null },
} as never
const cells = [{ size: '48', quantity: 1 }, { colourwayId: 'blk', size: '50', quantity: 1 }, { colourwayId: 'teal', size: '50', quantity: 1 }]

describe('a sample round in a colour made for one customer', () => {
  it('is refused for another customer, on the cell, the words naming no customer and no colour', async () => {
    await expect(assertColours(db, cells, 'JKT-01', 'B')).rejects.toMatchObject({ issues: [{ path: 'body/cells/2/colourwayId', message: 'JKT-01: this colour was made for another customer. Pick another colour.' }] })
  })
  it('is made for its own customer, a rider of its team and an internal round', async () => {
    for (const partyId of ['A', 'rider', null]) await expect(assertColours(db, cells, 'JKT-01', partyId)).resolves.toBeUndefined()
    await expect(assertColours(db, cells.slice(0, 2), 'JKT-01', 'B')).resolves.toBeUndefined()
  })
})
