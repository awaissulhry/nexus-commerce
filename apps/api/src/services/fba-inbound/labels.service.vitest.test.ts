/**
 * FBA v3 FB-16 — the label run (boards F55 Labels, F56).
 *
 *   read     rows in print order from the plan, its shipments and boxes; no Amazon call.
 *   items    a known FNSKU prints here (the FNSKU label designer's path); a new SKU → createMarketplaceItemLabels through
 *            the client (the fake checks the body against Amazon's model); Amazon writes off → not sent (HELD), the rest
 *            prints; labelOwner NONE (maker barcode) prints nothing.
 *   boxes    v0 getLabels per shipment once the boxes have Amazon's ids (UNIQUE; BARCODE_2D when the market sends 2D).
 *   heavy    two labels a box over 15 kg.
 *   pallets  Coming later (FB-18): rows say so, no bill of lading is asked for.
 *   pdf      ONE merged PDF in print order, kept as proof (LABEL_PDF); its link; reprint of one box.
 *   kinds    FB-21: only the rows named print, nothing else is asked of Amazon; an unknown kind → 400; `printedFull` = the
 *            last full run beside a partial one; who printed by display name or null.
 *   refusals cancelled plan, nothing to print, an expired Amazon link (nothing kept), the file store off.
 *
 * Real SQL (PGlite with the production schema and row-level security); Amazon is the fake Amazon (nothing leaves).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import type { ProofStorage } from '../fba-automation/proof-files.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
const audit = vi.hoisted(() => ({ write: vi.fn(async () => undefined) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: audit }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const anna = { actor: 'anna@example.test', userId: 'u-anna' }
const AMAZON_IT = 'APJ6JRA9NG5V4'
const WRITES = 'NEXUS_ENABLE_FBA_INBOUND_SEND'
const S1 = 'FBA15K2XQ7RM'
const S2 = 'FBA15K2XQ8TN'

let svc: typeof import('./labels.service.js')
let client: typeof import('../../clients/amazon-fba-inbound-v2.client.js')
let fakeMod: typeof import('./fake-amazon.js')
let fake: InstanceType<typeof import('./fake-amazon.js').FakeAmazon>
const ids = { known: '', fresh: '', maker: '', plan: '' }
const stored: Buffer[] = []
const storage: ProofStorage = {
  configured: () => true,
  put: vi.fn(async (buffer: Buffer) => { stored.push(buffer); return { key: `fba-proof/k-${stored.length}`, url: `https://files.example.test/fba-proof/${stored.length}.pdf` } }),
  remove: vi.fn(async () => undefined),
}
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number } } }
const pagesOf = async (bytes: Buffer) => (await PDFDocument.load(bytes)).getPageCount()

async function newPlan(over: Record<string, unknown> = {}): Promise<string> {
  return inside(async () => (await db().fbaInboundPlanV2.create({
    data: {
      name: 'IT restock 12-15', source: 'matrix', status: 'READY_TO_SHIP', currentStep: 'TRACKING', planId: `wf-${Math.random().toString(36).slice(2, 8)}`,
      channelConnectionId: 'conn-amazon-1', marketplaceId: AMAZON_IT, ...over,
      lines: { create: [
        { productId: ids.known, msku: 'GALE-JKT-BLK-L', quantity: 3, prepOwner: 'SELLER', labelOwner: 'SELLER' },
        { productId: ids.fresh, msku: 'XAVIA-HLM-WHT-L', quantity: 9, prepOwner: 'SELLER', labelOwner: 'SELLER' },
        { productId: ids.maker, msku: 'GALE-JKT-GRY-M', quantity: 24, prepOwner: 'NONE', labelOwner: 'NONE' },
      ] },
    },
  })).id)
}

async function addShipments(planId: string, mode = 'GROUND_SMALL_PARCEL') {
  const box = (boxId: string, weightKg: number) => ({ boxId, kind: 'mixed', lengthCm: 60, widthCm: 40, heightCm: 35, weightKg, items: [{ msku: 'GALE-JKT-BLK-L', quantity: 1 }] })
  const transport = { transportationOptionId: 'to-1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: mode, shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: null }
  await inside(async () => {
    await db().fBAShipment.create({ data: { shipmentId: `${S1}-${planId.slice(-5)}`, destinationFC: 'MXP5', planRowId: planId, amazonShipmentId: 'sh-1', transport: transport as never,
      boxes: [box(`${S1}U000001`, 12), box(`${S1}U000002`, 16.9)] as never } })
    await db().fBAShipment.create({ data: { shipmentId: `${S2}-${planId.slice(-5)}`, destinationFC: 'FCO1', planRowId: planId, amazonShipmentId: 'sh-2', transport: transport as never,
      boxes: [box(`${S2}U000001`, 9)] as never } })
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.known = (await db().product.create({ data: { sku: 'GALE-JKT-BLK-L', name: 'GALE jacket black L', basePrice: '100.00', fnsku: 'X00BLK0001' } as never })).id
    ids.fresh = (await db().product.create({ data: { sku: 'XAVIA-HLM-WHT-L', name: 'XAVIA helmet white L', basePrice: '200.00' } as never })).id
    ids.maker = (await db().product.create({ data: { sku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', basePrice: '100.00' } as never })).id
  })
  svc = await import('./labels.service.js')
  client = await import('../../clients/amazon-fba-inbound-v2.client.js')
  fakeMod = await import('./fake-amazon.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  stored.length = 0
  fake = new fakeMod.FakeAmazon()
  client.setInboundTransportForTests(fake.transport)
  ids.plan = await newPlan()
})
afterEach(() => {
  vi.unstubAllEnvs()
  client.setInboundTransportForTests(null)
})

describe('read', () => {
  it('rows in print order; the new SKU waits while Amazon writes are off; boxes wait for booking; no Amazon call', async () => {
    vi.stubEnv(WRITES, '0')
    const view = await inside(() => svc.readLabels(ids.plan))
    expect(view.rows.map((r) => [r.kind, r.state, r.count, r.waiting])).toEqual([
      ['ITEM', 'READY', 3, 9], ['BOX', 'WAITING', 0, 0], ['BOX_CONTENT', 'WAITING', 0, 0], ['HEAVY', 'NONE', 0, 0], ['PALLET', 'NONE', 0, 0], ['BOL', 'NONE', 0, 0],
    ])
    expect(view.items.map((i) => [i.sku, i.source, i.labels])).toEqual([['GALE-JKT-BLK-L', 'LOCAL', 3], ['XAVIA-HLM-WHT-L', 'AMAZON', 9], ['GALE-JKT-GRY-M', 'MAKER', 0]])
    expect(view).toMatchObject({ writesOn: false, printed: null, totals: { labels: 3, waiting: 9, canPrint: true } })
    expect(fake.requests).toEqual([])
    expect(await caught(() => inside(() => svc.readLabels('nope')))).toMatchObject({ code: 'NOT_FOUND', httpStatus: 404 })
  })

  it('after booking: box labels per shipment, Heavy for the 16.9 kg box (box 2 of the plan)', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan)
    const view = await inside(() => svc.readLabels(ids.plan))
    expect(view.rows.find((r) => r.kind === 'BOX')).toMatchObject({ state: 'READY', count: 3 })
    expect(view.rows.find((r) => r.kind === 'HEAVY')).toMatchObject({ state: 'READY', count: 2, forWords: 'Box 2 · top and side' })
    expect(view.heavyBoxes).toEqual([{ ref: `${S1}U000002`, boxNumber: 2, weightKg: 16.9 }])
    expect(view.totals).toEqual({ labels: 3 + 9 + 3 + 2, waiting: 0, canPrint: true })
  })
})

describe('build', () => {
  it('Amazon writes off: only the known FNSKU prints (no Amazon call), kept as LABEL_PDF with one audit row', async () => {
    vi.stubEnv(WRITES, '0')
    const built = await inside(() => svc.buildLabels(ids.plan, {}, anna, { storage }))
    expect(fake.requests).toEqual([])
    expect(built.built).toMatchObject({ pages: { ITEM: 3 }, totalPages: 3, duplicate: false })
    expect(await pagesOf(stored[0])).toBe(3)
    expect(built.printed).toMatchObject({ by: 'anna@example.test', labels: 3, url: 'https://files.example.test/fba-proof/1.pdf' })
    const proof = await inside(() => db().fbaProofFile.findFirstOrThrow({ where: { planId: ids.plan } }))
    expect(proof).toMatchObject({ kind: 'LABEL_PDF', mime: 'application/pdf', note: 'fba-labels: 3 labels · 3 pages' })
    expect(audit.write).toHaveBeenCalledTimes(1)
    expect(audit.write.mock.calls[0]).toMatchObject([{ action: 'fba_labels_built', entityId: ids.plan, userId: 'u-anna' }])
    expect(await inside(() => svc.labelsPdfLink(ids.plan))).toEqual({ proofId: proof.id, url: 'https://files.example.test/fba-proof/1.pdf' })
    expect((await inside(() => svc.readLabels(ids.plan))).printed).toMatchObject({ proofId: proof.id, labels: 3 })
  })

  it('Amazon writes on, after booking: item labels for the new SKU by Amazon, box labels per shipment, Heavy — one PDF in print order', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan)
    const built = await inside(() => svc.buildLabels(ids.plan, {}, anna, { storage }))
    expect(fake.invalid).toEqual([])
    const items = fake.calls('createMarketplaceItemLabels')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ method: 'POST', path: '/inbound/fba/2024-03-20/items/labels', accountId: 'conn-amazon-1' })
    expect(items[0].body).toMatchObject({ marketplaceId: AMAZON_IT, labelType: 'THERMAL_PRINTING', mskuQuantities: [{ msku: 'XAVIA-HLM-WHT-L', quantity: 9 }] })
    const boxes = fake.calls('getLabels')
    expect(boxes.map((c) => [c.path.split('?')[0], c.query.LabelType, c.query.PageType, c.query.PackageLabelsToPrint])).toEqual([
      [`/fba/inbound/v0/shipments/${S1}-${ids.plan.slice(-5)}/labels`, 'UNIQUE', 'PackageLabel_Thermal', `${S1}U000001,${S1}U000002`],
      [`/fba/inbound/v0/shipments/${S2}-${ids.plan.slice(-5)}/labels`, 'UNIQUE', 'PackageLabel_Thermal', `${S2}U000001`],
    ])
    expect(fake.calls('getBillOfLading')).toEqual([])
    expect(fake.downloads).toHaveLength(3)
    // Item: 3 local + 1 page of Amazon's (the fake: one a SKU); box: 2 + 1; Heavy: 2.
    expect(built.built).toMatchObject({ pages: { ITEM: 4, BOX: 3, HEAVY: 2 }, totalPages: 9 })
    expect(await pagesOf(stored[0])).toBe(9)
    expect(built.printed?.labels).toBe(3 + 9 + 3 + 2)
    expect(audit.write.mock.calls[0]).toMatchObject([{ metadata: { itemLabelsFromAmazon: 9 } }])
  })

  it('a 2D-barcode market asks for BARCODE_2D box labels', async () => {
    vi.stubEnv(WRITES, '1')
    await inside(() => db().fbaMarketSetting.create({ data: { marketplace: 'IT', boxContentMode: 'BARCODE_2D' } }))
    try {
      await addShipments(ids.plan)
      await inside(() => svc.buildLabels(ids.plan, {}, anna, { storage }))
      expect(fake.calls('getLabels').map((c) => c.query.LabelType)).toEqual(['BARCODE_2D', 'BARCODE_2D'])
    } finally {
      await inside(() => db().fbaMarketSetting.deleteMany({ where: { marketplace: 'IT' } }))
    }
  })

  it('reprints one box: its box label and Heavy labels only; a box not in the plan is refused', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan)
    const built = await inside(() => svc.buildLabels(ids.plan, { boxIds: [`${S1}U000002`] }, anna, { storage }))
    expect(fake.calls('createMarketplaceItemLabels')).toEqual([])
    expect(fake.calls('getLabels').map((c) => c.query.PackageLabelsToPrint)).toEqual([`${S1}U000002`])
    expect(built.built).toMatchObject({ pages: { BOX: 1, HEAVY: 2 }, totalPages: 3 })
    expect(await caught(() => inside(() => svc.buildLabels(ids.plan, { boxIds: ['FBA15NOPEU000001'] }, anna, { storage })))).toMatchObject({ code: 'REFUSED', message: 'Not a box of this plan: FBA15NOPEU000001' })
  })

  it('kinds: only the rows named print, nothing else is asked of Amazon; the last full run stays beside it', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan)
    const at = (minute: number) => ({ storage, now: new Date(Date.UTC(2026, 11, 14, 10, minute)) })
    const box = await inside(() => svc.buildLabels(ids.plan, { kinds: ['HEAVY', 'BOX'] }, anna, at(0)))
    expect(fake.calls('createMarketplaceItemLabels')).toEqual([])
    expect(box.built).toMatchObject({ pages: { BOX: 3, HEAVY: 2 }, totalPages: 5 })
    expect(box).toMatchObject({ printed: { partial: true, labels: 5, byName: null }, printedFull: null })
    expect((await inside(() => db().fbaProofFile.findFirstOrThrow({ where: { id: box.printed!.proofId } }))).note).toBe('fba-labels: 5 labels · 5 pages · only BOX, HEAVY')

    // every ready row named = a full run
    const full = await inside(() => svc.buildLabels(ids.plan, { kinds: ['ITEM', 'BOX', 'HEAVY'] }, anna, at(1)))
    expect(full).toMatchObject({ printed: { partial: false, labels: 17 }, printedFull: { proofId: full.printed!.proofId } })

    await inside(() => db().userProfile.create({ data: { id: 'u-anna', email: 'anna@example.test', displayName: 'Anna Rossi' } as never }))
    try {
      fake.requests.length = 0
      const item = await inside(() => svc.buildLabels(ids.plan, { kinds: ['ITEM'] }, anna, at(2)))
      expect(fake.calls('getLabels')).toEqual([])
      expect(item).toMatchObject({ printed: { partial: true, labels: 12, byName: 'Anna Rossi' }, printedFull: { proofId: full.printed!.proofId, labels: 17 } })
      // a reprint of one box is a partial print too
      const one = await inside(() => svc.buildLabels(ids.plan, { boxIds: [`${S1}U000002`], kinds: ['BOX'] }, anna, at(3)))
      expect(one.built).toMatchObject({ pages: { BOX: 1 }, totalPages: 1 })
      const read = await inside(() => svc.readLabels(ids.plan))
      expect(read).toMatchObject({ printed: { proofId: one.printed!.proofId, partial: true, labels: 1 }, printedFull: { proofId: full.printed!.proofId, partial: false, labels: 17, byName: 'Anna Rossi' } })
      expect((await inside(() => svc.labelsPdfLink(ids.plan))).proofId).toBe(one.printed!.proofId)
    } finally {
      await inside(() => db().userProfile.deleteMany({ where: { id: 'u-anna' } }))
    }
  })

  it('kinds: an unknown kind, an empty list or no list → 400, nothing asked or kept; a row with nothing to print → 409', async () => {
    vi.stubEnv(WRITES, '1')
    for (const kinds of [['ITEM', 'POSTER'], [], 'ITEM', null, [1]]) {
      expect(await caught(() => inside(() => svc.buildLabels(ids.plan, { kinds }, anna, { storage })))).toMatchObject({ code: 'REFUSED', httpStatus: 400 })
    }
    expect(await caught(() => inside(() => svc.buildLabels(ids.plan, { kinds: ['BOX'] }, anna, { storage })))).toMatchObject({ code: 'NOTHING_TO_PRINT', httpStatus: 409, message: expect.stringContaining('Box labels come from Amazon after booking') })
    expect(fake.requests).toEqual([])
    expect(stored).toEqual([])
  })

  it('a pallet plan: pallet labels + bill of lading Coming later, never asked of Amazon', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan, 'FREIGHT_LTL')
    const view = await inside(() => svc.readLabels(ids.plan))
    expect(view.rows.filter((r) => r.kind === 'PALLET' || r.kind === 'BOL').map((r) => r.state)).toEqual(['COMING_LATER', 'COMING_LATER'])
    await inside(() => svc.buildLabels(ids.plan, {}, anna, { storage }))
    expect(fake.calls('getBillOfLading')).toEqual([])
    expect(fake.calls('getLabels').map((c) => c.query.LabelType)).toEqual(['UNIQUE', 'UNIQUE'])
  })

  it('an expired Amazon link → 502, nothing kept', async () => {
    vi.stubEnv(WRITES, '1')
    await addShipments(ids.plan)
    fake.script.expiredDocuments = true
    expect(await caught(() => inside(() => svc.buildLabels(ids.plan, {}, anna, { storage })))).toMatchObject({ code: 'AMAZON_REFUSED', httpStatus: 502 })
    expect(stored).toEqual([])
    expect(await inside(() => db().fbaProofFile.count({ where: { planId: ids.plan } }))).toBe(0)
    expect(await caught(() => inside(() => svc.labelsPdfLink(ids.plan)))).toMatchObject({ code: 'NOT_BUILT', httpStatus: 404 })
  })

  it('refuses a cancelled plan, a plan with nothing to print, and answers 503 when the file store is off', async () => {
    vi.stubEnv(WRITES, '0')
    const cancelled = await newPlan({ status: 'CANCELLED' })
    expect(await caught(() => inside(() => svc.buildLabels(cancelled, {}, anna, { storage })))).toMatchObject({ code: 'WRONG_STATE', httpStatus: 409 })
    const onlyNew = await inside(async () => (await db().fbaInboundPlanV2.create({ data: {
      name: 'new only', source: 'matrix', status: 'READY_TO_SHIP', planId: 'wf-new-only', channelConnectionId: 'conn-amazon-1', marketplaceId: AMAZON_IT,
      lines: { create: [{ productId: ids.fresh, msku: 'XAVIA-HLM-WHT-L', quantity: 9, prepOwner: 'SELLER', labelOwner: 'SELLER' }] },
    } })).id)
    const nothing = await caught(() => inside(() => svc.buildLabels(onlyNew, {}, anna, { storage })))
    expect(nothing).toMatchObject({ code: 'NOTHING_TO_PRINT', httpStatus: 409 })
    expect(nothing?.message).toContain('Amazon writes are off')
    const off: ProofStorage = { ...storage, configured: () => false }
    expect(await caught(() => inside(() => svc.buildLabels(ids.plan, {}, anna, { storage: off })))).toMatchObject({ code: 'STORAGE_OFF', httpStatus: 503 })
    expect(fake.requests).toEqual([])
  })
})

describe('the client (FB-16 calls)', () => {
  it('createMarketplaceItemLabels is a POST: Amazon writes off → InboundWritesOff, nothing sent; over 100 SKUs refused before sending', async () => {
    vi.stubEnv(WRITES, '0')
    const input = { marketplaceId: AMAZON_IT, labelType: 'STANDARD_FORMAT' as const, pageType: 'A4_24' as const, mskuQuantities: [{ msku: 'A', quantity: 2 }] }
    await expect(client.createMarketplaceItemLabels('conn-amazon-1', input)).rejects.toBeInstanceOf(client.InboundWritesOff)
    vi.stubEnv(WRITES, '1')
    const many = Array.from({ length: 101 }, (_, i) => ({ msku: `S${i}`, quantity: 1 }))
    await expect(client.createMarketplaceItemLabels('conn-amazon-1', { ...input, mskuQuantities: many })).rejects.toThrow(/at most 100/)
    expect(fake.requests).toEqual([])
    const answer = await client.createMarketplaceItemLabels('conn-amazon-1', input)
    expect(fake.invalid).toEqual([])
    expect(fake.calls('createMarketplaceItemLabels')[0].body).toEqual({ marketplaceId: AMAZON_IT, mskuQuantities: [{ msku: 'A', quantity: 2 }], labelType: 'STANDARD_FORMAT', pageType: 'A4_24' })
    expect(await pagesOf(Buffer.from(await client.downloadInboundDocument(answer.documentDownloads[0].uri)))).toBe(1)
  })

  it('pallet labels (getLabels PALLET, 4 a pallet) and the bill of lading exist for FB-18; files only over https', async () => {
    const link = await client.getShipmentLabels('conn-amazon-1', { shipmentConfirmationId: 'FBA15PAL', packageLabelsToPrint: [], labelType: 'PALLET', numberOfPallets: 2, pageType: 'PackageLabel_Thermal' })
    expect(fake.calls('getLabels')[0].query).toMatchObject({ LabelType: 'PALLET', NumberOfPallets: '2' })
    expect(fake.calls('getLabels')[0].query.PackageLabelsToPrint).toBeUndefined()
    expect(await pagesOf(Buffer.from(await client.downloadInboundDocument(link.downloadUrl)))).toBe(8)
    await expect(client.getBillOfLading('conn-amazon-1', 'FBA15NOPE')).rejects.toMatchObject({ name: 'AmazonInboundError', status: 400 })
    await expect(client.downloadInboundDocument('http://fake-amazon.invalid/x.pdf')).rejects.toThrow(/not https/)
    await expect(client.downloadInboundDocument('https://fake-amazon.invalid/never-given.pdf')).rejects.toMatchObject({ status: 403 })
  })
})
