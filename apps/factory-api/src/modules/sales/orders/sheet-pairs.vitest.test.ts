import { describe, expect, it, vi } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { rowPairOf, sheetPairFiles, sheetPairs, type PairFiles } from './sheet-pairs'

// The presign is the platform's (its own tests); here only the pair's choice, its walls and the store that does not answer.
const { STORE } = vi.hoisted(() => ({ STORE: { down: false } }))
vi.mock('../../product/images/small-pictures', () => ({
  smallAddresses: vi.fn(async (_caller: unknown, files: readonly { id: string }[]) => {
    if (STORE.down) throw new Error('made-up: the store did not answer')
    return new Map(files.map((file) => [file.id, { url: `https://files.example.com/small/${file.id}`, expiresAt: '2026-12-01T10:01:00.000Z' }]))
  }),
}))

/**
 * owr-s2-40 (plan.md § 3 D3 a; tests written, run at the end — the brief's checks): the office orders sheet's front + back pair
 * (./sheet-pairs.ts) on a FAKE client (the tables as arrays, `where` matched by the few operators the read uses). The database half:
 * ./owr-s2-40-pair.pg.vitest.test.ts.
 *
 *   PA-1  each side: the line's colourway's own picture marked so, else one with no colourway; never another colourway's; a DETAIL,
 *         a priced file, a file that is no picture, a file not AVAILABLE: never
 *   PA-2  WALL brand: a line of customer B holding customer A's own-label style draws nothing; our own collection: every customer
 *   PA-3  WALL files: without files.read nothing is read at all
 *   PA-4  the addresses: only the small preview's; a store that does not answer: the pairs stay, with no address (the sheet answers)
 *   PA-5  the row's pair: its first line that names a product, only while no picture of its own is chosen
 */

type Row = Record<string, unknown>
type Where = Record<string, unknown>

/** The few Prisma where operators the read uses: equality, null, { in }, AND, OR; `{}` matches every row. */
function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Where[]).some((part) => matches(row, part))
    if (key === 'AND') return (condition as Where[]).every((part) => matches(row, part))
    const value = row[key]
    if (condition === null) return value === null || value === undefined
    if (typeof condition === 'object' && !Array.isArray(condition)) {
      const ops = condition as { in?: unknown[] }
      if ('in' in ops) return (ops.in ?? []).includes(value)
      return false
    }
    return value === condition
  })
}

/** A client whose every model reads its array; the array's order is the answer's order (the read's orderBy is the fixture's). */
function fakeClient(tables: Record<string, Row[]>): any {
  return new Proxy({}, { get: (_target, model: string) => ({ findMany: async (args?: { where?: Where }) => (tables[model] ?? []).filter((row) => matches(row, args?.where)) }) })
}

const uuid = (n: number): string => `0190f0e2-5151-7000-8000-${n.toString(16).padStart(12, '0')}`
const TENANT = uuid(0x1)
const P1 = uuid(0xa1)
const P2 = uuid(0xa2)
const OWN = uuid(0x51) // P1's own label
const RANGE = uuid(0x52) // our own collection
const BLK = uuid(0x61)
const RED = uuid(0x62)
const WHITE = uuid(0x63)

const actor = (permissions: string[]): Actor => ({ audience: 'office', tenantId: TENANT, grants: [{ permissions: permissions as never, companies: 'all', sites: 'all', parties: 'all' }] })
const READER = actor(['orders.view', 'files.read'])
const file = (n: number, extra: Row = {}): Row => ({ id: uuid(n), contentType: 'image/jpeg', originalName: `made-up-${n}.jpg`, storeAccountId: uuid(0xff), thumbnailKey: `small/${n}`, status: 'AVAILABLE', priced: false, companyId: null, ...extra })

const client = fakeClient({
  style: [
    { id: OWN, brandPartyId: P1 },
    { id: RANGE, brandPartyId: null },
  ],
  // In the read's order: the main one first, then by the place in the gallery.
  styleImage: [
    { styleId: OWN, colourwayId: BLK, fileId: uuid(0x201), view: 'FRONT' },
    { styleId: OWN, colourwayId: BLK, fileId: uuid(0x202), view: 'FRONT' },
    { styleId: OWN, colourwayId: BLK, fileId: uuid(0x203), view: 'BACK' },
    { styleId: OWN, colourwayId: null, fileId: uuid(0x204), view: 'FRONT' },
    { styleId: OWN, colourwayId: RED, fileId: uuid(0x205), view: 'FRONT' }, // priced: never
    { styleId: OWN, colourwayId: RED, fileId: uuid(0x206), view: 'BACK' }, // a PDF: never
    { styleId: OWN, colourwayId: RED, fileId: uuid(0x207), view: 'DETAIL' }, // a detail: never (not read)
    { styleId: OWN, colourwayId: WHITE, fileId: uuid(0x208), view: 'BACK' }, // not AVAILABLE: never
    { styleId: RANGE, colourwayId: null, fileId: uuid(0x209), view: 'FRONT' },
    { styleId: RANGE, colourwayId: null, fileId: uuid(0x20a), view: 'BACK' },
  ],
  storedFile: [
    file(0x201),
    file(0x202),
    file(0x203),
    file(0x204),
    file(0x205, { priced: true }),
    file(0x206, { contentType: 'application/pdf' }),
    file(0x207),
    file(0x208, { status: 'PENDING_UPLOAD' }),
    file(0x209),
    file(0x20a),
  ],
})

const ids = (files: Map<string, PairFiles>, lineId: string) => {
  const pair = files.get(lineId)
  return pair ? { front: pair.front?.id ?? null, back: pair.back?.id ?? null } : undefined
}

describe('PA-1 each side in the line\'s colour', () => {
  it('the colourway\'s own (its first), else the colourless one; never another colour\'s; never priced, a PDF, a detail, a file not ready', async () => {
    const files = await sheetPairFiles(client, READER, [
      { id: 'black', partyId: P1, styleId: OWN, colourwayId: BLK },
      { id: 'red', partyId: P1, styleId: OWN, colourwayId: RED },
      { id: 'white', partyId: P1, styleId: OWN, colourwayId: WHITE },
      { id: 'none', partyId: P1, styleId: null, colourwayId: null },
    ])
    expect(ids(files, 'black')).toEqual({ front: uuid(0x201), back: uuid(0x203) })
    // Red: its own front is priced, its own back a PDF → the colourless front; black's back is another colour: no back.
    expect(ids(files, 'red')).toEqual({ front: uuid(0x204), back: null })
    // White: its back is not ready, no colourless back → the colourless front alone.
    expect(ids(files, 'white')).toEqual({ front: uuid(0x204), back: null })
    expect(files.has('none')).toBe(false)
    for (const pair of files.values()) for (const side of [pair.front, pair.back]) if (side) expect([uuid(0x205), uuid(0x206), uuid(0x207), uuid(0x208)]).not.toContain(side.id)
  })
})

describe('PA-2 WALL brand', () => {
  it('a line of customer B holding customer A\'s own-label style draws nothing; our own collection draws for every customer', async () => {
    const files = await sheetPairFiles(client, READER, [
      { id: 'b-own-of-a', partyId: P2, styleId: OWN, colourwayId: BLK },
      { id: 'a-own', partyId: P1, styleId: OWN, colourwayId: BLK },
      { id: 'b-range', partyId: P2, styleId: RANGE, colourwayId: null },
      { id: 'a-range', partyId: P1, styleId: RANGE, colourwayId: BLK },
    ])
    expect(files.has('b-own-of-a')).toBe(false)
    expect(ids(files, 'a-own')).toEqual({ front: uuid(0x201), back: uuid(0x203) })
    expect(ids(files, 'b-range')).toEqual({ front: uuid(0x209), back: uuid(0x20a) })
    expect(ids(files, 'a-range')).toEqual({ front: uuid(0x209), back: uuid(0x20a) })
  })
})

describe('PA-3 WALL files', () => {
  it('without files.read nothing is read: no pair at all', async () => {
    const reads = vi.fn()
    const watched = new Proxy({}, { get: () => ({ findMany: async () => (reads(), []) }) }) as never
    const files = await sheetPairFiles(watched, actor(['orders.view']), [{ id: 'black', partyId: P1, styleId: OWN, colourwayId: BLK }])
    expect(files.size).toBe(0)
    expect(reads).not.toHaveBeenCalled()
  })
})

describe('PA-4 the addresses', () => {
  it('only the small preview\'s address leaves, never a file id or a name; a store that does not answer: no address, the pairs stay', async () => {
    const files = await sheetPairFiles(client, READER, [
      { id: 'black', partyId: P1, styleId: OWN, colourwayId: BLK },
      { id: 'red', partyId: P1, styleId: OWN, colourwayId: RED },
    ])
    STORE.down = false
    const pairs = await sheetPairs({} as never, files)
    expect(pairs.get('black')).toEqual({ front: { small: { url: `https://files.example.com/small/${uuid(0x201)}`, expiresAt: '2026-12-01T10:01:00.000Z' } }, back: { small: { url: `https://files.example.com/small/${uuid(0x203)}`, expiresAt: '2026-12-01T10:01:00.000Z' } } })
    expect(pairs.get('red')).toEqual({ front: { small: { url: `https://files.example.com/small/${uuid(0x204)}`, expiresAt: '2026-12-01T10:01:00.000Z' } }, back: null })
    expect(JSON.stringify([...pairs.values()])).not.toMatch(/fileId|originalName|storeAccountId|thumbnailKey/)
    STORE.down = true
    const down = await sheetPairs({} as never, files)
    expect(down.get('black')).toEqual({ front: { small: null }, back: { small: null } })
    expect(down.get('red')).toEqual({ front: { small: null }, back: null })
    STORE.down = false
  })
})

describe('PA-5 the row\'s pair', () => {
  const pair = { front: { small: { url: 'https://files.example.com/small/a', expiresAt: '2026-12-01T10:01:00.000Z' } }, back: null }
  const pairs = new Map([['l2', pair]])
  it('its first line that names a product; a picture of its own chosen: none', () => {
    const lines = [
      { id: 'l1', product: null },
      { id: 'l2', product: { styleId: OWN } },
      { id: 'l3', product: { styleId: OWN } },
    ]
    expect(rowPairOf(false, lines, pairs)).toEqual(pair)
    expect(rowPairOf(true, lines, pairs)).toBeNull()
    expect(rowPairOf(false, [{ id: 'l3', product: { styleId: OWN } }, ...lines], pairs)).toBeNull() // its first product line has none
    expect(rowPairOf(false, [{ id: 'l1', product: null }], pairs)).toBeNull()
  })
})
