import { describe, expect, it } from 'vitest'
import type { StyleRow } from './common'
import { readDeclarationFacts, type RevisionRow } from './facts'

/**
 * s2-lines-tabs (the brand wall, D7): the declaration of a product of our range is ONE paper, read by every customer of it (the portal's
 * certificates, the public page): it names everyone's colours and never a colour made for one customer. Made-up reads; the same on
 * PostgreSQL: ../../sales/other-products/other-products.pg.
 */

const COLOURS = [
  { id: 'blk', code: 'BLK', name: 'Black', status: 'ACTIVE', brandPartyId: null },
  { id: 'teal', code: 'ALPHA001', name: 'Alpha teal', status: 'ACTIVE', brandPartyId: 'A' },
  { id: 'red', code: 'RED', name: 'Red', status: 'ACTIVE', brandPartyId: null },
]
const nothing = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null }
const db = new Proxy({}, {
  get: (_target, model) =>
    model !== 'colourway'
      ? nothing
      : { findMany: async ({ where }: { where: Record<string, unknown> }) => COLOURS.filter((row) => row.status === where.status && (!('brandPartyId' in where) || row.brandPartyId === where.brandPartyId)) },
}) as never
const style = { id: 'st', code: 'JKT-01', name: 'Made-up jacket', nameI18n: null, sizes: ['50', '52'], ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null, brandPartyId: null, soldUnderOurName: false } as unknown as StyleRow
const coloursOf = async (releasedColourwayIds: string[] | null) => {
  const revision = releasedColourwayIds === null ? null : ({ id: 'rev', revision: 1, releasedColourwayIds, releasedSizes: [], labelTemplateId: null } as unknown as RevisionRow)
  return (await readDeclarationFacts(db, { style, revision, companyId: null, marketCode: null, day: '2026-12-17' as never })).facts.colourways.map((colourway) => colourway.code)
}

describe('the colours a declaration of conformity names', () => {
  it('are everyone\'s: a colour made for customer A is on no paper, with no release and with one of every colour', async () => {
    expect(await coloursOf(null)).toEqual(['BLK', 'RED'])
    expect(await coloursOf([])).toEqual(['BLK', 'RED'])
  })
  it('nor when the revision is released for it', async () => {
    expect(await coloursOf(['red', 'teal'])).toEqual(['RED'])
    expect(await coloursOf(['teal'])).toEqual([])
  })
})
