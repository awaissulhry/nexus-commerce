import { describe, expect, it } from 'vitest'
import { checkedLines } from './inquiries'

/** s2-lines-tabs (the brand wall, D7): an inquiry line in a colour made for another customer. The reads are made up here. */
const db = {
  style: { findMany: async () => [{ id: 'range', code: 'JKT-01', companyId: null, status: 'ACTIVE', brandPartyId: null }] },
  colourway: { findMany: async () => [{ id: 'blk', styleId: 'range', brandPartyId: null }, { id: 'teal', styleId: 'range', brandPartyId: 'A' }] },
  party: { findUnique: async ({ where }: { where: { id: string } }) => ({ teamPartyId: where.id === 'rider' ? 'A' : null }) },
} as never
const ask = (partyId: string | null, ...colourways: string[]) => checkedLines(db, 'co', colourways.map((colourwayId) => ({ styleId: 'range', colourwayId, quantity: 2 })) as never, 'body/lines', partyId)

describe('an inquiry line in a colour made for one customer', () => {
  it('is refused for another customer and for a prospect, the words naming no customer and no colour', async () => {
    const issue = { path: 'body/lines/1/colourwayId', message: 'JKT-01: this colour was made for another customer. Pick another colour.' }
    await expect(ask('B', 'blk', 'teal')).rejects.toMatchObject({ issues: [issue] })
    await expect(ask(null, 'blk', 'teal')).rejects.toMatchObject({ issues: [issue] })
  })
  it('is kept for its own customer and a rider of its team', async () => {
    expect(await ask('A', 'blk', 'teal')).toHaveLength(2)
    expect(await ask('rider', 'teal')).toHaveLength(1)
  })
})
