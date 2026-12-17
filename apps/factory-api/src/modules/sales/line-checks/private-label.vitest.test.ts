import { describe, expect, it } from 'vitest'
import { printableEntries } from '../pricelists/pdf-store'
import { privateLabelCheck } from './private-label'

/**
 * s2-lines-tabs (the brand wall, D7): a colour made for one customer on a product of our range, at the ONE line rule quotes, amendments and
 * office orders run, and on the price list PDF (there a customer's private-label product too). The reads are made up here; the same on PostgreSQL: ../other-products/other-products.pg.
 */

type Row = Record<string, unknown>
const STYLES = [{ id: 'range', code: 'JKT-01', brandPartyId: null }, { id: 'theirs', code: 'PL-09', brandPartyId: 'A' }]
const COLOURS = [{ id: 'blk', code: 'BLK', styleId: 'range', brandPartyId: null }, { id: 'teal', code: 'ALPHA001', styleId: 'range', brandPartyId: 'A' }, { id: 'own', code: 'RED', styleId: 'theirs', brandPartyId: null }]
const PARTIES = [{ id: 'A', teamPartyId: null, priceListId: 'listA' }, { id: 'B', teamPartyId: null, priceListId: 'listB' }, { id: 'C', teamPartyId: null, priceListId: 'listB' }, { id: 'rider', teamPartyId: 'A', priceListId: null }]
type Where = { readonly id?: { readonly in: readonly string[] }; readonly brandPartyId?: unknown }
const named = (rows: readonly Row[], where: Where) => rows.filter((row) => (!where.id || where.id.in.includes(row.id as string)) && (where.brandPartyId === undefined || row.brandPartyId !== null))
const db = {
  style: { findMany: async ({ where }: { where: Where }) => named(STYLES, where) },
  colourway: { findMany: async ({ where }: { where: Where }) => named(COLOURS, where).map((row) => ({ ...row, style: STYLES.find((style) => style.id === row.styleId) })) },
  party: {
    findUnique: async ({ where }: { where: { id: string } }) => PARTIES.find((party) => party.id === where.id) ?? null,
    findMany: async ({ where }: { where: { priceListId: string } }) => PARTIES.filter((party) => party.priceListId === where.priceListId),
  },
} as never
const run = (partyId: string | null, ...lines: [styleId: string, colourwayId: string][]) =>
  privateLabelCheck.run(db, { kind: 'ORDER', companyId: 'co', priceListId: null, currency: 'EUR', partyId, lines: lines.map(([styleId, colourwayId], index) => ({ id: null, seq: (index + 1) * 10, styleId, colourwayId, styleRevisionId: null, quantity: 1, optionItemIds: [] })) })

describe('a line in a colour made for another customer', () => {
  it('is stopped as another customer\'s private-label style is, the words naming no customer and no colour', async () => {
    const found = await run('B', ['range', 'blk'], ['range', 'teal'])
    expect(found).toMatchObject([{ check: 'private-label', code: 'PRIVATE_LABEL', severity: 'BLOCKS', seqs: [20], details: { styleId: 'range' } }])
    expect(found[0]!.message).toBe('Line 20 (JKT-01): this colour was made for another customer; it is made and sold for that customer only. Pick another colour.')
  })
  it('passes for its own customer and a rider of its team; a style of another customer still says the style', async () => {
    expect(await run('A', ['range', 'teal'])).toEqual([])
    expect(await run('rider', ['range', 'teal'])).toEqual([])
    expect(await run(null, ['range', 'teal'])).toEqual([])
    expect((await run('B', ['theirs', 'own']))[0]!.message).toContain("another customer's private-label style")
  })
})

describe('the price list PDF, one for every customer it is mailed to', () => {
  const entries = [
    { id: 'e1', styleId: 'range', colourwayId: null },
    { id: 'e2', styleId: 'range', colourwayId: 'blk' },
    { id: 'e3', styleId: 'range', colourwayId: 'teal' },
    { id: 'e4', styleId: 'theirs', colourwayId: null },
  ]
  const ids = async (listId: string) => (await printableEntries(db, listId, entries)).entries.map((entry) => entry.id)
  it('prints a private-label product and a colour made for one customer only when the list prices that customer alone', async () => {
    expect(await ids('listA')).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(await ids('listB')).toEqual(['e1', 'e2'])
    expect(await ids('list of nobody')).toEqual(['e1', 'e2'])
  })
  it('says which prices and products are not printed: their quantity prices and size surcharges go too', async () => {
    const left = await printableEntries(db, 'listB', entries)
    expect([[...left.hidden], [...left.styles]]).toEqual([['e3', 'e4'], ['theirs']])
    // A product of the version's size surcharges only.
    expect([...(await printableEntries(db, 'listB', entries.slice(0, 2), ['theirs', null])).styles]).toEqual(['theirs'])
    expect((await printableEntries(db, 'listA', entries, ['theirs'])).styles.size).toBe(0)
  })
})
