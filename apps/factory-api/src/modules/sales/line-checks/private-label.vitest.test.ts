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
const LISTS: { id: string; kind: string; baseListId: string | null }[] = [{ id: 'listA', kind: 'CUSTOMER', baseListId: null }, { id: 'listB', kind: 'GROUP', baseListId: null }]
const TERMS: Record<string, string> = {}
type Where = { readonly id?: { readonly in: readonly string[] }; readonly brandPartyId?: unknown }
const named = (rows: readonly Row[], where: Where) => rows.filter((row) => (!where.id || where.id.in.includes(row.id as string)) && (where.brandPartyId === undefined || row.brandPartyId !== null))
const db = {
  company: { findMany: async () => [{ id: 'co', timezone: 'Europe/Rome' }] },
  style: { findMany: async ({ where }: { where: Where }) => named(STYLES, where) },
  colourway: { findMany: async ({ where }: { where: Where }) => named(COLOURS, where).map((row) => ({ ...row, style: STYLES.find((style) => style.id === row.styleId) })) },
  party: {
    findUnique: async ({ where }: { where: { id: string } }) => PARTIES.find((party) => party.id === where.id) ?? null,
    // Who has one of these lists: by name, or (TERMS) by the terms of one company.
    findMany: async ({ where: { OR } }: { where: { OR: readonly [{ priceListId: { in: readonly string[] } }] } }) => PARTIES.filter((party) => OR[0].priceListId.in.includes(party.priceListId ?? '') || OR[0].priceListId.in.includes(TERMS[party.id] ?? '')),
  },
  priceList: {
    findUnique: async ({ where }: { where: { id: string } }) => LISTS.find((list) => list.id === where.id) ?? null,
    findMany: async ({ where }: { where: { baseListId: { in: readonly string[] }; id: { notIn: readonly string[] } } }) => LISTS.filter((list) => where.baseListId.in.includes(list.baseListId ?? '') && !where.id.notIn.includes(list.id)),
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
  it('never in the list of the house, nor when somebody else has it by the terms of a company or through a list that falls back to it, nor in a mail to another customer', async () => {
    const plain = ['e1', 'e2']
    const to = async (goesTo: string) => (await printableEntries(db, 'listA', entries, [], goesTo)).entries.map((entry) => entry.id)
    expect([await to('A'), await to('B')]).toEqual([['e1', 'e2', 'e3', 'e4'], plain])
    TERMS.B = 'listA'
    expect([await ids('listA'), await to('A')]).toEqual([plain, plain])
    delete TERMS.B
    // B is priced from a list that falls back to A's.
    LISTS[1]!.baseListId = 'listA'
    expect(await ids('listA')).toEqual(plain)
    LISTS[1]!.baseListId = null
    LISTS[0]!.kind = 'BASE'
    expect(await ids('listA')).toEqual(plain)
    LISTS[0]!.kind = 'CUSTOMER'
    expect(await ids('listA')).toEqual(['e1', 'e2', 'e3', 'e4'])
  })
  it('says which prices and products are not printed: their quantity prices and size surcharges go too', async () => {
    const left = await printableEntries(db, 'listB', entries)
    expect([[...left.hidden], [...left.styles]]).toEqual([['e3', 'e4'], ['theirs']])
    // A product of the version's size surcharges only.
    expect([...(await printableEntries(db, 'listB', entries.slice(0, 2), ['theirs', null])).styles]).toEqual(['theirs'])
    expect((await printableEntries(db, 'listA', entries, ['theirs'])).styles.size).toBe(0)
  })
})
