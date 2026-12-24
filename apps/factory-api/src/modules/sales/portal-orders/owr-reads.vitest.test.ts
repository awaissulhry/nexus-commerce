import { describe, expect, it, vi } from 'vitest'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { designerFollowed, designerHelpsOf } from '../orders/designer-helps'
import { linePairsFor } from './line-pictures'
import { remakesOf } from './remakes'
import { requestDepartmentsIn } from './request-departments'

// owr-s2-1 P11 c: the presign and the content wall are the platform's (their own tests); here only the pair's choice and walls.
const { WALLED_FILE } = vi.hoisted(() => ({ WALLED_FILE: '0190f0e2-5151-7000-8000-00000000f0ff' }))
vi.mock('../../product/images/small-pictures', () => ({
  linePictureKey: (line: { styleId: string; colourwayId: string }) => `${line.styleId}:${line.colourwayId}`,
  portalLinePictureFiles: vi.fn(async () => new Map()),
  smallAddresses: vi.fn(async (_caller: unknown, files: readonly { id: string }[]) => new Map(files.map((file) => [file.id, { url: `https://files.example.com/small/${file.id}`, expiresAt: '2026-11-30T10:01:00.000Z' }]))),
}))
vi.mock('../../../platform/files/content-wall', () => ({
  contentWalledFor: vi.fn(async (_client: unknown, _partyId: string, ids: Iterable<string>) => new Set([...ids].filter((id) => id === WALLED_FILE))),
}))

/**
 * owr-s2-1 (owr- "orders, both doors", step 1 + 4 + 5; tests written, run at the end run — the Owner's rule): the pure halves of the
 * new reads, on a FAKE client (the tables as arrays, `where` matched by the few operators the reads use). The database halves:
 * owr-reads.pg.vitest.test.ts (portal) and ../orders/owr-office-reads.pg.vitest.test.ts (office).
 *
 *   P8   requestDepartmentsIn: a Draft/Sent order's bar — its products' route (the customer's own route first), every department
 *        TO_COME; no product → null; WALL: another brand's product, another party's line or customer route never counts
 *   P15  remakesOf: a copied order line → the past order by the customer's own number; WALL: another party's order never named
 *   P15  designerHelpsOf: the customer's Factory designer (or backup) follows the order or its request; an approved design ends it;
 *        WALL: any other follower is no designer; the answer is ids only
 *   P11c linePairsFor: front + back in the line's colour, else the colourless one, never another colour's; WALL: another brand's
 *        product and a walled file give nothing
 */

type Row = Record<string, unknown>
type Where = Record<string, unknown>

/** The few Prisma where operators the reads use: equality, null, { in }, { not }, OR, AND. */
function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Where[]).some((part) => matches(row, part))
    if (key === 'AND') return (condition as Where[]).every((part) => matches(row, part))
    const value = row[key]
    if (condition === null) return value === null || value === undefined
    if (typeof condition === 'object' && !Array.isArray(condition)) {
      const ops = condition as { in?: unknown[]; not?: unknown }
      if ('in' in ops) return (ops.in ?? []).includes(value)
      if ('not' in ops) return ops.not === null ? value !== null && value !== undefined : value !== ops.not
      return false
    }
    return value === condition
  })
}

/** A client whose every model reads its array (findMany, findFirst, count); the order of the array is the answer's order. */
function fakeClient(tables: Record<string, Row[]>): any {
  return new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: async (args?: { where?: Where }) => (tables[model] ?? []).filter((row) => matches(row, args?.where)),
        findFirst: async (args?: { where?: Where }) => (tables[model] ?? []).find((row) => matches(row, args?.where)) ?? null,
        count: async (args?: { where?: Where }) => (tables[model] ?? []).filter((row) => matches(row, args?.where)).length,
      }),
    },
  )
}

const uuid = (n: number): string => `0190f0e2-5151-7000-8000-${n.toString(16).padStart(12, '0')}`
const P1 = uuid(0xa1)
const P2 = uuid(0xa2)
const JACKET = uuid(0x51)
const OTHER_BRAND = uuid(0x52)
const NO_RELEASE = uuid(0x53)
const REV = uuid(0x61)
const REV_OTHER = uuid(0x62)
const DEPT = { cut: uuid(0xd1), sew: uuid(0xd2), qc: uuid(0xd3), pack: uuid(0xd4) }
const OP = { cut: uuid(0x71), sew: uuid(0x72), qc: uuid(0x73), pack: uuid(0x74) }

const departments: Row[] = [
  { id: DEPT.cut, companyId: null, number: 3, workCentreKind: 'CUTTING', status: 'ACTIVE' },
  { id: DEPT.sew, companyId: null, number: 5, workCentreKind: 'SEWING', status: 'ACTIVE' },
  { id: DEPT.qc, companyId: null, number: 8, workCentreKind: 'INSPECTION', status: 'ACTIVE' },
  { id: DEPT.pack, companyId: null, number: 9, workCentreKind: 'PACKING', status: 'ACTIVE' },
]
const step = (id: number, revisionId: string, seq: number, op: keyof typeof OP, departmentId: string, kind: string): Row => ({ id: uuid(id), revisionId, seq, operationId: OP[op], code: `SEED-${op}`, name: op, workCentreKind: kind, departmentId, parallelGroup: null, standardMinutes: '10.000' })

function routeWorld(extra: Record<string, Row[]> = {}) {
  return fakeClient({
    portalOrderRequestLine: [
      { requestId: uuid(0x101), partyId: P1, removedAt: null, styleId: JACKET, seq: 1 },
      { requestId: uuid(0x102), partyId: P1, removedAt: null, styleId: null, seq: 1 },
      { requestId: uuid(0x103), partyId: P1, removedAt: null, styleId: OTHER_BRAND, seq: 1 },
      { requestId: uuid(0x104), partyId: P1, removedAt: null, styleId: NO_RELEASE, seq: 1 },
      // Another party's line on the same request id: never read (the party filter).
      { requestId: uuid(0x102), partyId: P2, removedAt: null, styleId: JACKET, seq: 2 },
      // A line taken out: never read.
      { requestId: uuid(0x104), partyId: P1, removedAt: new Date(), styleId: JACKET, seq: 2 },
    ],
    style: [
      { id: JACKET, brandPartyId: P1 },
      { id: OTHER_BRAND, brandPartyId: P2 },
      { id: NO_RELEASE, brandPartyId: null },
    ],
    styleRevision: [
      { id: REV, styleId: JACKET, status: 'RELEASED' },
      { id: REV_OTHER, styleId: OTHER_BRAND, status: 'RELEASED' },
      { id: uuid(0x63), styleId: NO_RELEASE, status: 'DRAFT' },
    ],
    routingOperation: [
      step(0x81, REV, 40, 'pack', DEPT.pack, 'PACKING'),
      step(0x82, REV, 10, 'cut', DEPT.cut, 'CUTTING'),
      step(0x83, REV, 20, 'sew', DEPT.sew, 'SEWING'),
      step(0x84, REV, 30, 'qc', DEPT.qc, 'INSPECTION'),
      step(0x85, REV_OTHER, 10, 'cut', DEPT.cut, 'CUTTING'),
    ],
    styleRoute: [],
    styleRouteStep: [],
    operation: [
      { id: OP.cut, code: 'SEED-cut', name: 'cut', workCentreKind: 'CUTTING' },
      { id: OP.sew, code: 'SEED-sew', name: 'sew', workCentreKind: 'SEWING' },
      { id: OP.qc, code: 'SEED-qc', name: 'qc', workCentreKind: 'INSPECTION' },
      { id: OP.pack, code: 'SEED-pack', name: 'pack', workCentreKind: 'PACKING' },
    ],
    department: departments,
    ...extra,
  })
}

describe('P8 requestDepartmentsIn: the bar of a Draft or Sent order', () => {
  it('its product\'s route in step order, every department TO_COME (a true "not started")', async () => {
    const bars = await requestDepartmentsIn(routeWorld(), P1, [uuid(0x101)])
    expect(bars.get(uuid(0x101))).toEqual([
      { no: 3, state: 'TO_COME' },
      { no: 5, state: 'TO_COME' },
      { no: 8, state: 'TO_COME' },
      { no: 9, state: 'TO_COME' },
    ])
  })

  it('no line names a product → null (never an invented route); a product with no released version → null', async () => {
    const bars = await requestDepartmentsIn(routeWorld(), P1, [uuid(0x102), uuid(0x104)])
    expect(bars.get(uuid(0x102))).toBeNull()
    expect(bars.get(uuid(0x104))).toBeNull()
  })

  it('WALL: another brand\'s product never gives a bar; another party\'s line on the same request is never read', async () => {
    const bars = await requestDepartmentsIn(routeWorld(), P1, [uuid(0x103), uuid(0x102)])
    expect(bars.get(uuid(0x103))).toBeNull()
    expect(bars.get(uuid(0x102))).toBeNull()
  })

  it('the customer\'s OWN route on the version wins; another customer\'s route is never used', async () => {
    const own = uuid(0x91)
    const theirs = uuid(0x92)
    const client = routeWorld({
      styleRoute: [
        { id: theirs, styleId: JACKET, revisionId: REV, companyId: null, name: 'Their route', kind: 'CUSTOMER', partyId: P2, seq: 0, version: 1 },
        { id: own, styleId: JACKET, revisionId: REV, companyId: null, name: 'Own route', kind: 'CUSTOMER', partyId: P1, seq: 1, version: 1 },
      ],
      styleRouteStep: [
        { id: uuid(0x93), routeId: own, seq: 10, departmentId: DEPT.sew, operationId: OP.sew, minutes: null },
        { id: uuid(0x94), routeId: own, seq: 20, departmentId: DEPT.pack, operationId: OP.pack, minutes: '2.000' },
        { id: uuid(0x95), routeId: theirs, seq: 10, departmentId: DEPT.qc, operationId: OP.qc, minutes: null },
      ],
    })
    const bars = await requestDepartmentsIn(client, P1, [uuid(0x101)])
    expect(bars.get(uuid(0x101))).toEqual([
      { no: 5, state: 'TO_COME' },
      { no: 9, state: 'TO_COME' },
    ])
  })

  it('numbers and states only: no worker, team, basket or step name in the answer', async () => {
    const bars = await requestDepartmentsIn(routeWorld(), P1, [uuid(0x101)])
    for (const entry of bars.get(uuid(0x101)) ?? []) expect(Object.keys(entry).sort()).toEqual(['no', 'state'])
  })
})

describe('P15 remakesOf: the past order a row remakes', () => {
  const PAST = uuid(0x201)
  const PAST_OTHER = uuid(0x202)
  const ORDER = uuid(0x203)
  const RMA_ORDER = uuid(0x204)
  const DRAFT = uuid(0x205)
  const client = () =>
    fakeClient({
      portalOrderRequest: [{ id: uuid(0x211), salesOrderId: ORDER, partyId: P1, source: 'REORDER' }],
      portalOrderRequestLine: [
        { requestId: uuid(0x211), partyId: P1, sourceOrderLineId: uuid(0x221) },
        { requestId: DRAFT, partyId: P1, sourceOrderLineId: uuid(0x221) },
        { requestId: DRAFT, partyId: P1, sourceOrderLineId: uuid(0x222) },
        { requestId: DRAFT, partyId: P1, sourceOrderLineId: uuid(0x221) },
      ],
      salesOrderLine: [
        { id: uuid(0x221), orderId: PAST, partyId: P1 },
        // Another customer's line: the party filter never reads it.
        { id: uuid(0x222), orderId: PAST_OTHER, partyId: P2 },
      ],
      returnAuthorisation: [{ replacementOrderId: RMA_ORDER, salesOrderId: PAST, partyId: P1 }],
      salesOrder: [
        { id: PAST, partyId: P1, customerSeq: 7 },
        { id: PAST_OTHER, partyId: P2, customerSeq: 3 },
      ],
    })

  it('a reorder (the order\'s REORDER request, a draft\'s own copied lines) names the past order by the customer\'s own number', async () => {
    const remakes = await remakesOf(client(), P1, { orderIds: [ORDER], requestIds: [DRAFT] })
    expect(remakes.get(ORDER)).toEqual({ id: PAST, yourNumber: customerNumberOf('ORDER', 7) })
    expect(remakes.get(DRAFT)).toEqual({ id: PAST, yourNumber: customerNumberOf('ORDER', 7) })
  })

  it('else an ORDER a return\'s remake replaces', async () => {
    const remakes = await remakesOf(client(), P1, { orderIds: [RMA_ORDER], requestIds: [] })
    expect(remakes.get(RMA_ORDER)?.id).toBe(PAST)
  })

  it('WALL: another customer\'s order is never named (its number neither)', async () => {
    const remakes = await remakesOf(client(), P1, { orderIds: [ORDER], requestIds: [DRAFT] })
    expect(JSON.stringify([...remakes.values()])).not.toContain(PAST_OTHER)
    expect([...remakes.values()].every((remake) => remake.yourNumber.seq === 7)).toBe(true)
  })
})

describe('P15 designerHelpsOf: "Designer helps" (the office sheet\'s rule)', () => {
  const DESIGNER = uuid(0x301)
  const BACKUP = uuid(0x302)
  const SALES = uuid(0x303)
  const ORDER = uuid(0x311)
  const ORDER_APPROVED = uuid(0x312)
  const REQUEST = uuid(0x313)
  const REQUEST_OF_ORDER = uuid(0x314)
  const REQUEST_SALES = uuid(0x315)
  const LINE = uuid(0x321)
  const client = (reversedAt: Date | null = null) =>
    fakeClient({
      portalSettings: [{ partyId: P1, factoryDesignerId: DESIGNER, factoryDesignerBackupId: BACKUP }],
      recordFollower: [
        { recordType: 'PortalOrderRequest', recordId: REQUEST, userId: BACKUP },
        { recordType: 'PortalOrderRequest', recordId: REQUEST_OF_ORDER, userId: DESIGNER },
        { recordType: 'SalesOrder', recordId: ORDER_APPROVED, userId: DESIGNER },
        // Sales follows: no designer.
        { recordType: 'PortalOrderRequest', recordId: REQUEST_SALES, userId: SALES },
      ],
      salesOrderLine: [{ id: LINE, orderId: ORDER_APPROVED }],
      approvalRequest: [{ kind: 'PROOF', status: 'APPROVED', recordType: 'SalesOrderLine', recordId: LINE, reversedAt }],
    })
  const records = [
    { id: ORDER, partyId: P1, orderId: ORDER, requestIds: [REQUEST_OF_ORDER] },
    { id: ORDER_APPROVED, partyId: P1, orderId: ORDER_APPROVED, requestIds: [] },
    { id: REQUEST, partyId: P1, orderId: null, requestIds: [REQUEST] },
    { id: REQUEST_SALES, partyId: P1, orderId: null, requestIds: [REQUEST_SALES] },
  ]

  it('a yes that the office took back ends nothing: the designer helps again', async () => {
    expect([...(await designerHelpsOf(client(new Date('2026-12-01T09:00:00Z')), records))]).toContain(ORDER_APPROVED)
    expect([...(await designerHelpsOf(client(), records))]).not.toContain(ORDER_APPROVED)
  })

  it('a person the office gave the graphics to helps while they follow the order, also when the customer has no such slot', async () => {
    const tables = (userId: string) => ({
      recordFollower: [{ recordType: 'PortalOrderRequest', recordId: REQUEST_SALES, userId }],
      auditLog: [{ action: 'orders.designer.give', recordType: 'PortalOrderRequest', recordId: REQUEST_SALES, after: { userId: SALES } }],
    })
    expect([...(await designerHelpsOf(fakeClient(tables(SALES)), records))]).toEqual([REQUEST_SALES])
    expect([...(await designerHelpsOf(fakeClient(tables(DESIGNER)), records))]).toEqual([]) // given to someone who no longer follows it
  })

  it('the designer (or backup) following the order, or the request it came from, helps; an approved design ends it', async () => {
    const helps = await designerHelpsOf(client(), records)
    expect([...helps].sort()).toEqual([ORDER, REQUEST].sort())
  })

  it('WALL: another follower is no designer; another customer\'s designer never counts; ids only', async () => {
    const followed = await designerFollowed(client(), [{ id: REQUEST, partyId: P2, orderId: null, requestIds: [REQUEST] }, records[3]!])
    expect(followed.size).toBe(0)
    const helps = await designerHelpsOf(client(), records)
    expect(JSON.stringify([...helps])).not.toContain(DESIGNER)
  })
})

describe('P11 c linePairsFor: the front + back pair in the line\'s colour', () => {
  const STYLE = uuid(0x401)
  const FOREIGN = uuid(0x402)
  const RED = uuid(0x411)
  const BLUE = uuid(0x412)
  const file = (n: number, contentType = 'image/png'): Row => ({ id: uuid(n), contentType, originalName: `made-up-${n}.png`, storeAccountId: uuid(0x4ff), thumbnailKey: `small/${n}`, status: 'AVAILABLE' })
  const client = fakeClient({
    style: [
      { id: STYLE, brandPartyId: P1 },
      { id: FOREIGN, brandPartyId: P2 },
    ],
    styleImage: [
      { styleId: STYLE, colourwayId: BLUE, fileId: uuid(0x421), view: 'FRONT' },
      { styleId: STYLE, colourwayId: RED, fileId: uuid(0x422), view: 'FRONT' },
      { styleId: STYLE, colourwayId: null, fileId: uuid(0x423), view: 'BACK' },
      { styleId: STYLE, colourwayId: RED, fileId: WALLED_FILE, view: 'BACK' },
      { styleId: FOREIGN, colourwayId: null, fileId: uuid(0x424), view: 'FRONT' },
    ],
    storedFile: [file(0x421), file(0x422), file(0x423), { ...file(0x0), id: WALLED_FILE }, file(0x424)],
  })
  const inTenant = <T,>(work: (c: any) => Promise<T>) => work(client)
  const system = {} as never

  it('the line\'s colour first, else the colourless one; never another colour\'s; a walled file is left out', async () => {
    const pairs = await linePairsFor(inTenant, system, P1, [
      { id: 'red', styleId: STYLE, colourwayId: RED },
      { id: 'green', styleId: STYLE, colourwayId: uuid(0x413) },
    ])
    expect(pairs.get('red')).toEqual({ front: { small: { url: `https://files.example.com/small/${uuid(0x422)}`, expiresAt: '2026-11-30T10:01:00.000Z' } }, back: { small: { url: `https://files.example.com/small/${uuid(0x423)}`, expiresAt: '2026-11-30T10:01:00.000Z' } } })
    // Green has no front of its own and no colourless front (blue's and red's are other colours): only the colourless back.
    expect(pairs.get('green')).toEqual({ front: null, back: { small: { url: `https://files.example.com/small/${uuid(0x423)}`, expiresAt: '2026-11-30T10:01:00.000Z' } } })
  })

  it('WALL: another brand\'s product gives no pair; a line with no product neither; only the small address leaves', async () => {
    const pairs = await linePairsFor(inTenant, system, P1, [
      { id: 'foreign', styleId: FOREIGN, colourwayId: null },
      { id: 'none', styleId: null, colourwayId: null },
    ])
    expect(pairs.get('foreign')).toBeNull()
    expect(pairs.has('none')).toBe(false)
    expect(JSON.stringify([...pairs.values()])).not.toMatch(/fileId|originalName|storeAccountId/)
  })
})

// owr-s2-pairs (the lead 2026-12-02, after S4's owr-s4-32 — the Owner's 21A: pictures marked Front / Back; the portal sheet's rule,
// owr-s4-20c): the customer's pair shows the style's pictures of no revision and those of the line's OWN revision, else of the style's
// newest RELEASED one — never a DRAFT revision's (a customer never sees a picture of a revision not released).
describe('P11 c linePairsFor: the revision — the line\'s own, else the newest released; never a draft\'s', () => {
  const STYLE = uuid(0x501)
  const RED = uuid(0x511)
  const DRAFT = uuid(0x5d1)
  const NEWEST = uuid(0x5e2)
  const OLDER = uuid(0x5e1)
  const file = (n: number): Row => ({ id: uuid(n), contentType: 'image/png', originalName: `made-up-${n}.png`, storeAccountId: uuid(0x5ff), thumbnailKey: `small/${n}`, status: 'AVAILABLE' })
  const client = fakeClient({
    style: [{ id: STYLE, brandPartyId: P1 }],
    styleRevision: [
      { id: DRAFT, styleId: STYLE, revision: 3, status: 'DRAFT' },
      { id: NEWEST, styleId: STYLE, revision: 2, status: 'RELEASED' },
      { id: OLDER, styleId: STYLE, revision: 1, status: 'RELEASED' },
    ],
    salesOrderLine: [{ id: 'pinned', styleRevisionId: OLDER }],
    styleImage: [
      { styleId: STYLE, colourwayId: RED, fileId: uuid(0x521), view: 'FRONT', revisionId: DRAFT }, // the draft's, in the line's colour
      { styleId: STYLE, colourwayId: RED, fileId: uuid(0x522), view: 'BACK', revisionId: DRAFT }, // the draft's back
      { styleId: STYLE, colourwayId: null, fileId: uuid(0x523), view: 'FRONT', revisionId: null }, // the style's
      { styleId: STYLE, colourwayId: RED, fileId: uuid(0x524), view: 'BACK', revisionId: OLDER }, // the older released one's
    ],
    storedFile: [file(0x521), file(0x522), file(0x523), file(0x524)],
  })
  const inTenant = <T,>(work: (c: any) => Promise<T>) => work(client)
  const address = (n: number) => ({ small: { url: `https://files.example.com/small/${uuid(n)}`, expiresAt: '2026-11-30T10:01:00.000Z' } })

  it('a draft revision\'s front or back never reaches the customer\'s pair; a line pinned to an older release keeps its own', async () => {
    const pairs = await linePairsFor(inTenant, {} as never, P1, [
      { id: 'free', styleId: STYLE, colourwayId: RED },
      { id: 'pinned', styleId: STYLE, colourwayId: RED },
    ])
    // Free: the newest released holds no picture → the style's front only (never the draft's red front or back, never the older back).
    expect(pairs.get('free')).toEqual({ front: address(0x523), back: null })
    // Pinned to the older release: its own red back, the style's front.
    expect(pairs.get('pinned')).toEqual({ front: address(0x523), back: address(0x524) })
    const said = JSON.stringify([...pairs.values()])
    for (const n of [0x521, 0x522]) expect(said).not.toContain(uuid(n))
  })
})
