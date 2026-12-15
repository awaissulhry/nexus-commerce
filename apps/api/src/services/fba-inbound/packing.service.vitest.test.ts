/**
 * FBA v3 FB-15 — the packing station (boards F52 Pack & weigh, F52 phone, F53, F57).
 *
 *   open     the next number, the size from the plan's box of that number; a taken number → 409 CONFLICT.
 *   scan     by SKU / FNSKU; a SKU the plan puts in another box → WRONG_BOX "Not in box 1: … belongs in box 3"; never more
 *            than the plan's units (across boxes); a stale version → 409 with the server's sentence; someone else's open
 *            box → 409 LOCKED unless taken over.
 *   weight   SCALE → a SCALE_WEIGHT proof (verified); TYPED → not verified (WEIGHT_UNVERIFIED); over 23 kg / 63.5 cm →
 *            refused with words and nothing kept; > 15 kg Heavy.
 *   send     must-fix → 409 NOT_READY; MANUAL / typed weight → 409 EXCEPTION until a person accepts; writes off → HELD, no
 *            Amazon call, no box changes; writes on → exactly ONE setPackingInformation through the client with the real
 *            boxes, boxes SENT, a later change → CHANGED; after placement → 409 WRONG_STATE.
 *   preview  per box vs what Amazon placed (FBAShipment.boxes); a read.
 *
 * Real SQL (PGlite with the production schema and row-level security); Amazon is a test transport (nothing leaves).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import type { FbaPackingSnapshot } from '@nexus/shared/fba-send'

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
// The job never runs in the background of these tests.
const dispatch = vi.hoisted(() => vi.fn(async () => 'inline'))
vi.mock('./dispatch.js', async (importOriginal) => ({ ...(await importOriginal<object>()), dispatchFbaPlan: dispatch }))
const audit = vi.hoisted(() => ({ write: vi.fn(async () => undefined) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: audit }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const anna = { actor: 'anna@example.test', userId: 'u-anna' }
const AMAZON_IT = 'APJ6JRA9NG5V4'
const WRITES = 'NEXUS_ENABLE_FBA_INBOUND_SEND'

const PACKING: FbaPackingSnapshot = {
  packingOptionId: 'po-1', fees: [], sentAt: '2026-12-14T09:00:00.000Z',
  groups: [{
    packingGroupId: 'pg-1', items: [{ msku: 'GRY', quantity: 48 }, { msku: 'HLM', quantity: 6 }],
    boxes: [
      { kind: 'case', packingGroupId: 'pg-1', quantity: 2, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, items: [{ productId: '', msku: 'GRY', quantity: 24 }] },
      { kind: 'case', packingGroupId: 'pg-1', quantity: 1, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9, items: [{ productId: '', msku: 'HLM', quantity: 6 }] },
    ],
  }],
}

let svc: typeof import('./packing.service.js')
let client: typeof import('../../clients/amazon-fba-inbound-v2.client.js')
const ids = { a: '', b: '', plan: '' }
const sent: Array<{ method: string; path: string; operation: string; body: unknown }> = []
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number; details: Record<string, any> } } }

async function newPlan(over: Record<string, unknown> = {}): Promise<string> {
  return inside(async () => {
    const packing = { ...PACKING, groups: PACKING.groups.map((g) => ({ ...g, boxes: g.boxes.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i, productId: i.msku === 'GRY' ? ids.a : ids.b })) })) })) }
    const plan = await db().fbaInboundPlanV2.create({
      data: {
        name: 'IT restock 12-15', source: 'matrix', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', planId: `wf-${Math.random().toString(36).slice(2, 8)}`,
        channelConnectionId: 'conn-amazon-1', marketplaceId: AMAZON_IT, packing: packing as never, ...over,
        lines: { create: [
          { productId: ids.a, msku: 'GRY', quantity: 48, caseCounts: [{ unitsPerCase: 24, cases: 2 }] as never, prepOwner: 'SELLER', labelOwner: 'SELLER' },
          { productId: ids.b, msku: 'HLM', quantity: 6, caseCounts: [{ unitsPerCase: 6, cases: 1 }] as never, prepOwner: 'SELLER', labelOwner: 'AMAZON' },
        ] },
      },
    })
    return plan.id
  })
}

/** Open box n, scan its units, size it, weigh it and close it (as marco). */
async function pack(planId: string, code: string, units: number, weight: { kg: number; source: 'SCALE' | 'TYPED' }) {
  let box = await inside(() => svc.openBox(planId, {}, marco))
  box = await inside(() => svc.changeBox(planId, box.id, { version: box.version, scan: { code, units } }, marco))
  box = await inside(() => svc.changeBox(planId, box.id, { version: box.version, weight }, marco))
  return inside(() => svc.changeBox(planId, box.id, { version: box.version, close: true }, marco))
}

/** A person accepts every difference from the plan (FW-30), one by one. */
async function acceptAll(planId: string) {
  for (const d of (await inside(() => svc.listBoxes(planId))).differences) {
    const { version } = await inside(() => db().fbaPackedBox.findFirstOrThrow({ where: { id: d.boxId } }))
    await inside(() => svc.acceptDifference(planId, d.boxId, { version, kind: d.kind, words: d.words }, marco))
  }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.a = (await db().product.create({ data: { sku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', basePrice: '100.00', fnsku: 'X00GRY0001' } as never })).id
    ids.b = (await db().product.create({ data: { sku: 'XAVIA-HLM-WHT-M', name: 'XAVIA helmet white M', basePrice: '200.00', fnsku: 'X002K9QW71' } as never })).id
  })
  svc = await import('./packing.service.js')
  client = await import('../../clients/amazon-fba-inbound-v2.client.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  sent.length = 0
  client.setInboundTransportForTests({
    kind: 'fake',
    send: async (request) => {
      sent.push({ method: request.method, path: request.path, operation: request.operation, body: request.body })
      return { status: 202, text: JSON.stringify({ operationId: `op-${sent.length}` }) }
    },
  })
  ids.plan = await newPlan()
})
afterEach(() => {
  vi.unstubAllEnvs()
  client.setInboundTransportForTests(null)
})

describe('open and scan', () => {
  it('opens the next number with the plan box\'s size, locked to the person; a taken number → 409', async () => {
    const one = await inside(() => svc.openBox(ids.plan, {}, marco))
    expect(one).toMatchObject({ boxNumber: 1, state: 'OPEN', stateWords: 'Packing now', packedBy: 'marco@example.test', version: 1, lengthCm: 60, widthCm: 40, heightCm: 35, packingGroupId: 'pg-1', units: 0 })
    expect(one.planned).toMatchObject({ boxNumber: 1, weightKg: 14.8 })
    const three = await inside(() => svc.openBox(ids.plan, { boxNumber: 3 }, anna))
    expect(three).toMatchObject({ boxNumber: 3, lengthCm: 62, heightCm: 42 })
    expect((await inside(() => svc.openBox(ids.plan, {}, marco))).boxNumber).toBe(4)
    expect(await caught(() => inside(() => svc.openBox(ids.plan, { boxNumber: 1 }, anna)))).toMatchObject({ code: 'CONFLICT', httpStatus: 409, message: 'Box 1 is already open (by marco@example.test): read the boxes again' })
    expect(await caught(() => inside(() => svc.openBox('nope', {}, marco)))).toMatchObject({ code: 'NOT_FOUND', httpStatus: 404 })
  })

  it('scans by SKU or FNSKU; a SKU of another box is refused with where it belongs; never more than the plan', async () => {
    const box = await inside(() => svc.openBox(ids.plan, {}, marco))
    const wrong = await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'X002K9QW71' } }, marco)))
    expect(wrong).toMatchObject({ code: 'WRONG_BOX', httpStatus: 400, message: 'Not in box 1: XAVIA-HLM-WHT-M belongs in box 3' })
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'NOPE-1' } }, marco)))).toMatchObject({ code: 'WRONG_BOX', message: 'Not in this plan: NOPE-1' })

    let one = await inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'gale-jkt-gry-m', units: 20 } }, marco))
    one = await inside(() => svc.changeBox(ids.plan, box.id, { version: one.version, scan: { code: 'X00GRY0001', units: 4 } }, marco))
    expect(one).toMatchObject({ version: 3, units: 24, state: 'OPEN', contents: [{ productId: ids.a, sku: 'GALE-JKT-GRY-M', msku: 'GRY', fnsku: 'X00GRY0001', units: 24 }] })

    const two = await inside(() => svc.openBox(ids.plan, {}, marco))
    const over = await caught(() => inside(() => svc.changeBox(ids.plan, two.id, { version: 1, scan: { code: 'GRY', units: 25 } }, marco)))
    expect(over).toMatchObject({ code: 'REFUSED', message: 'GALE-JKT-GRY-M: the plan sends 48; 24 are already in boxes 1, so box 2 takes at most 24' })
    // "Undo the scan": a negative scan takes units out.
    one = await inside(() => svc.changeBox(ids.plan, box.id, { version: one.version, scan: { code: 'GRY', units: -1 } }, marco))
    expect(one.units).toBe(23)
  })

  it('a stale version → 409 with the server\'s sentence; someone else\'s open box → LOCKED unless taken over', async () => {
    const box = await inside(() => svc.openBox(ids.plan, {}, marco))
    await inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'GRY' } }, marco))
    const stale = await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'GRY' } }, marco)))
    expect(stale).toMatchObject({ code: 'CONFLICT', httpStatus: 409, details: { version: 2 } })
    expect(stale!.message).toMatch(/^Changed by someone else: box 1 is now at version 2 \(Packing now, marco@example\.test, .+\)\. Read it again\.$/)
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 2, scan: { code: 'GRY' } }, anna)))).toMatchObject({ code: 'LOCKED', message: 'Box 1 is being packed by marco@example.test: take it over to change it' })
    const taken = await inside(() => svc.changeBox(ids.plan, box.id, { version: 2, scan: { code: 'GRY' }, takeOver: true }, anna))
    expect(taken).toMatchObject({ packedBy: 'anna@example.test', units: 2, version: 3 })
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { scan: { code: 'GRY' } }, anna)))).toMatchObject({ code: 'REFUSED', message: 'Send the version you read (a whole number)' })
  })
})

describe('size, weight, photo, close', () => {
  it('SCALE keeps a SCALE_WEIGHT proof and verifies; TYPED does not; Heavy above 15 kg', async () => {
    let box = await inside(() => svc.openBox(ids.plan, {}, marco))
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'GRY', units: 24 } }, marco))
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, weight: { kg: 16.9, source: 'SCALE', takenAt: '2026-12-14T10:20:00.000Z' } }, marco))
    expect(box).toMatchObject({ weightKg: 16.9, weightSource: 'SCALE', weightVerified: true, heavy: true })
    const proof = await inside(() => db().fbaProofFile.findFirstOrThrow({ where: { id: box.scaleProofId! } }))
    expect(proof).toMatchObject({ planId: ids.plan, kind: 'SCALE_WEIGHT', boxRef: '1', weightGrams: 16_900, uploadedBy: 'marco@example.test' })

    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, weight: { kg: '14.8', source: 'TYPED' } }, marco))
    expect(box).toMatchObject({ weightKg: 14.8, weightSource: 'TYPED', weightVerified: false, scaleProofId: null, heavy: false })
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, weight: { source: 'TEMPLATE' } }, marco))
    expect(box).toMatchObject({ weightKg: 14.8, weightSource: 'TEMPLATE', weightVerified: false })
  })

  it('over 23 kg or 63.5 cm is refused with words and nothing is kept; a one-unit box may be bigger', async () => {
    let box = await inside(() => svc.openBox(ids.plan, {}, marco))
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: 1, scan: { code: 'GRY', units: 24 } }, marco))
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, weight: { kg: 23.4, source: 'SCALE' } }, marco))))
      .toMatchObject({ code: 'REFUSED', message: 'Box 1: 23.4 kg is over 23 kg: split it into two boxes' })
    expect(await inside(() => db().fbaProofFile.count({ where: { planId: ids.plan } }))).toBe(0)
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, lengthCm: 64 }, marco))))
      .toMatchObject({ code: 'REFUSED', message: 'Box 1: size 64 × 40 × 35 cm is over 63.5 cm a side: repack it into a smaller box' })
    expect((await inside(() => db().fbaPackedBox.findFirstOrThrow({ where: { id: box.id } }))).version).toBe(box.version)

    const three = await inside(() => svc.openBox(ids.plan, { boxNumber: 3 }, marco))
    const big = await inside(() => svc.changeBox(ids.plan, three.id, { version: 1, scan: { code: 'HLM', units: 1 }, lengthCm: 70 }, marco))
    expect(big).toMatchObject({ lengthCm: 70, units: 1 })
  })

  it('a BOX_PHOTO proof of this box is linked; another kind or box is refused; close needs units; reopen opens it', async () => {
    let box = await inside(() => svc.openBox(ids.plan, {}, marco))
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 1, close: true }, marco)))).toMatchObject({ code: 'REFUSED', message: 'Box 1 is empty: scan what is in it first' })
    const photo = await inside(() => db().fbaProofFile.create({ data: { planId: ids.plan, kind: 'BOX_PHOTO', boxRef: '1', storageKey: 'k1', url: 'https://files.example.test/k1', uploadedBy: 'marco' } }))
    const other = await inside(() => db().fbaProofFile.create({ data: { planId: ids.plan, kind: 'BOX_PHOTO', boxRef: '2', storageKey: 'k2', uploadedBy: 'marco' } }))
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: 1, photoProofId: other.id }, marco)))).toMatchObject({ message: 'That photo is of box 2' })
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: 1, photoProofId: photo.id, scan: { code: 'GRY', units: 24 } }, marco))
    expect(box).toMatchObject({ photoProofId: photo.id, photos: 1 })
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, close: true }, marco))
    expect(box).toMatchObject({ state: 'PACKED', stateWords: 'Packed' })
    expect(box.packedAt).not.toBeNull()
    expect(await caught(() => inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, scan: { code: 'GRY' } }, marco)))).toMatchObject({ code: 'WRONG_STATE', message: 'Box 1 is closed: reopen it to change what is in it' })
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, weight: { kg: 14.9, source: 'TYPED' } }, anna))
    expect(box.state).toBe('WEIGHED')
    box = await inside(() => svc.changeBox(ids.plan, box.id, { version: box.version, reopen: true }, marco))
    expect(box).toMatchObject({ state: 'OPEN', packedAt: null })
  })
})

describe('list and send', () => {
  it('FB-21: the packer by display name, never the e-mail; the planned boxes nobody opened with contents and plan kg', async () => {
    await inside(() => db().userProfile.create({ data: { id: 'u-marco', email: 'marco@example.test', displayName: 'Marco Bianchi' } as never }))
    try {
      const unopened = (await inside(() => svc.listBoxes(ids.plan))).unopenedBoxes
      expect(unopened.map((b) => b.boxNumber)).toEqual([1, 2, 3])
      expect((await inside(() => svc.openBox(ids.plan, {}, marco))).packedByName).toBe('Marco Bianchi')
      const second = await inside(() => svc.openBox(ids.plan, {}, anna))
      expect(second.packedByName).toBeNull()
      expect((await inside(() => svc.changeBox(ids.plan, second.id, { version: 1, scan: { code: 'GRY' }, takeOver: true }, marco))).packedByName).toBe('Marco Bianchi')
      const view = await inside(() => svc.listBoxes(ids.plan))
      expect(view.boxes.map((b) => [b.boxNumber, b.packedByName])).toEqual([[1, 'Marco Bianchi'], [2, 'Marco Bianchi']])
      expect(view.unopenedBoxes).toEqual([{
        boxNumber: 3, packingGroupId: 'pg-1', contents: [{ productId: ids.b, sku: 'XAVIA-HLM-WHT-M', msku: 'HLM', units: 6 }], units: 6,
        planKg: 9.9, weighedKg: null, weightVerified: false, lengthCm: 62, widthCm: 42, heightCm: 42, state: null,
      }])
      expect((await inside(async () => svc.listBoxes(await newPlan({ status: 'DRAFT', planId: null, packing: undefined })))).unopenedBoxes).toEqual([])
    } finally {
      await inside(() => db().userProfile.deleteMany({ where: { id: 'u-marco' } }))
    }
  })

  it('the list shows must-fix and exceptions; a send with must-fix → 409 NOT_READY', async () => {
    await pack(ids.plan, 'GRY', 24, { kg: 14.9, source: 'SCALE' })
    await inside(() => svc.openBox(ids.plan, {}, marco))
    const view = await inside(() => svc.listBoxes(ids.plan))
    expect(view).toMatchObject({ plannedBoxes: 3, contentMode: 'API', canSend: false, writesOn: false, totals: { boxes: 2, closed: 1, units: 24, plannedUnits: 54, plannedWeightKg: 39.5 } })
    expect(view.words).toBe('Nothing goes to Amazon until all 3 are closed')
    expect(view.mustFix.map((p) => p.words)).toEqual([
      'Box 2 is still open: close it first', 'Box 2 is empty', 'Box 2 is not weighed',
      "GRY: Amazon's packing group holds 48 units; the boxes hold 24", "HLM: Amazon's packing group holds 6 units; the boxes hold 0",
    ])
    const refused = await caught(() => inside(() => svc.sendPacking(ids.plan, {}, marco)))
    expect(refused).toMatchObject({ code: 'NOT_READY', httpStatus: 409 })
    expect(refused!.details.mustFix).toHaveLength(5)
    expect(sent).toEqual([])
  })

  it('writes off → HELD: nothing sent, no box changes; a typed weight is WEIGHT_UNVERIFIED until a person accepts', async () => {
    await pack(ids.plan, 'GRY', 24, { kg: 14.9, source: 'SCALE' })
    await pack(ids.plan, 'GRY', 24, { kg: 15.1, source: 'TYPED' })
    await pack(ids.plan, 'HLM', 6, { kg: 9.8, source: 'SCALE' })
    const view = await inside(() => svc.listBoxes(ids.plan))
    expect(view.mustFix).toEqual([])
    expect(view.exceptions.map((e) => [e.code, e.state])).toEqual([['WEIGHT_UNVERIFIED', 'STOP']])
    await acceptAll(ids.plan)
    const stop = await caught(() => inside(() => svc.sendPacking(ids.plan, {}, marco)))
    expect(stop).toMatchObject({ code: 'EXCEPTION', httpStatus: 409 })
    expect(stop!.details.exceptions.map((e: { code: string }) => e.code)).toEqual(['WEIGHT_UNVERIFIED'])

    vi.stubEnv(WRITES, '0')
    const held = await inside(() => svc.sendPacking(ids.plan, { accept: ['WEIGHT_UNVERIFIED'] }, marco))
    expect(held).toMatchObject({ status: 'HELD', sent: false, operationId: null, boxes: 3, units: 54, weightKg: 39.8, accepted: ['WEIGHT_UNVERIFIED'] })
    expect(held.words).toBe('Amazon writes are off on this server (NEXUS_ENABLE_FBA_INBOUND_SEND is not 1): nothing was sent. The 3 boxes wait here.')
    expect(sent).toEqual([])
    expect((await inside(() => db().fbaPackedBox.findMany({ where: { planId: ids.plan } }))).map((b) => b.state)).toEqual(['WEIGHED', 'WEIGHED', 'WEIGHED'])
  })

  it('writes on → exactly ONE setPackingInformation through the client with the real boxes; boxes SENT; a change → CHANGED', async () => {
    await pack(ids.plan, 'GRY', 24, { kg: 16.9, source: 'SCALE' })
    await pack(ids.plan, 'GRY', 24, { kg: 14.6, source: 'SCALE' })
    const three = await pack(ids.plan, 'HLM', 6, { kg: 9.8, source: 'SCALE' })
    await acceptAll(ids.plan)
    vi.stubEnv(WRITES, '1')
    const done = await inside(() => svc.sendPacking(ids.plan, {}, marco))
    expect(done).toMatchObject({ status: 'SENT', sent: true, operationId: 'op-1', boxes: 3, units: 54, contentMode: 'API', accepted: [] })
    const amazonPlanId = (await inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id: ids.plan } }))).planId
    expect(sent).toHaveLength(1)
    const box = (l: number, w: number, h: number, kg: number, items: unknown[]) => ({ contentInformationSource: 'BOX_CONTENT_PROVIDED', dimensions: { unitOfMeasurement: 'CM', length: l, width: w, height: h }, weight: { unit: 'KG', value: kg }, quantity: 1, items })
    expect(sent[0]).toEqual({
      method: 'POST', path: `/inbound/fba/2024-03-20/inboundPlans/${amazonPlanId}/packingInformation`, operation: 'fbaInbound.setPackingInformation',
      body: { packageGroupings: [{ packingGroupId: 'pg-1', boxes: [
        box(60, 40, 35, 16.9, [{ msku: 'GRY', quantity: 24, prepOwner: 'SELLER', labelOwner: 'SELLER' }]),
        box(60, 40, 35, 14.6, [{ msku: 'GRY', quantity: 24, prepOwner: 'SELLER', labelOwner: 'SELLER' }]),
        box(62, 42, 42, 9.8, [{ msku: 'HLM', quantity: 6, prepOwner: 'SELLER', labelOwner: 'AMAZON' }]),
      ] }] },
    })
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'fba_packing_sent', entityId: ids.plan }))
    const after = await inside(() => db().fbaPackedBox.findMany({ where: { planId: ids.plan }, orderBy: { boxNumber: 'asc' } }))
    expect(after.map((b) => b.state)).toEqual(['SENT', 'SENT', 'SENT'])

    const changed = await inside(() => svc.changeBox(ids.plan, three.id, { version: three.version + 1, weight: { kg: 10.2, source: 'SCALE' } }, marco))
    expect(changed).toMatchObject({ state: 'CHANGED', stateWords: 'Changed since sent' })
  })

  it('FW-30: at the choice the weighed boxes replace the options: PLACING again, the job asked; held by a run → refused', async () => {
    await pack(ids.plan, 'GRY', 24, { kg: 14.9, source: 'SCALE' })
    await pack(ids.plan, 'GRY', 24, { kg: 14.6, source: 'SCALE' })
    await pack(ids.plan, 'HLM', 6, { kg: 9.8, source: 'SCALE' })
    vi.stubEnv(WRITES, '1')
    const set = (data: object) => inside(() => db().fbaInboundPlanV2.update({ where: { id: ids.plan }, data }))
    const row = () => inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id: ids.plan } }))
    // A run is making the options now.
    const lease = new Date(Date.now() + 60_000)
    await set({ status: 'QUOTING', currentStep: 'QUOTE', nextCheckAt: lease })
    expect(await inside(() => svc.listBoxes(ids.plan))).toMatchObject({ canSend: false, words: expect.stringContaining('Amazon is working on this plan now') })
    expect(await caught(() => inside(() => svc.sendPacking(ids.plan, {}, marco)))).toMatchObject({ code: 'WRONG_STATE', message: expect.stringContaining('Nothing was sent') })
    expect(sent).toEqual([])
    expect((await row()).nextCheckAt).toEqual(lease)
    // Writes off: the plan is let go again, its options stand.
    await set({ status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', nextCheckAt: null })
    vi.stubEnv(WRITES, '0')
    expect(await inside(() => svc.sendPacking(ids.plan, {}, marco))).toMatchObject({ status: 'HELD' })
    expect(await row()).toMatchObject({ status: 'WAITING_FOR_CHOICE', nextCheckAt: null })
    vi.stubEnv(WRITES, '1')
    expect(await inside(() => svc.listBoxes(ids.plan))).toMatchObject({ canSend: true, words: expect.stringContaining('work out new options') })
    dispatch.mockClear()
    const done = await inside(() => svc.sendPacking(ids.plan, {}, marco))
    expect(done.words).toContain('It is working out new options now')
    expect(await row()).toMatchObject({ status: 'PLACING', currentStep: 'PLACE', nextCheckAt: null })
    expect(((await row()).steps as any[]).at(-1)).toMatchObject({ step: 'BOXES', call: 'setPackingInformation', operationId: 'op-1' })
    expect(dispatch).toHaveBeenCalledWith(ids.plan)
    // Amazon has the placement (a stopped plan): setPackingInformation is over.
    await set({ status: 'FAILED', currentStep: 'CONFIRM', steps: [{ step: 'CONFIRM', call: 'confirmPlacementOption', operationId: 'op-p', result: 'SUCCESS', startedAt: '', finishedAt: '', problems: [], note: null, shipmentId: null }] as never })
    expect(await inside(() => svc.listBoxes(ids.plan))).toMatchObject({ canSend: false })
    expect(await caught(() => inside(() => svc.sendPacking(ids.plan, {}, marco)))).toMatchObject({ code: 'WRONG_STATE', message: expect.stringContaining('Placement is confirmed at Amazon') })
    expect(sent).toHaveLength(1)
  })

  it('BARCODE_2D market → no items; manual → MANUAL_BOX_COUNT until accepted, then MANUAL_PROCESS', async () => {
    await inside(() => db().fbaMarketSetting.create({ data: { marketplace: 'IT', boxContentMode: 'BARCODE_2D' } }))
    try {
      await pack(ids.plan, 'GRY', 24, { kg: 14.9, source: 'SCALE' })
      await pack(ids.plan, 'GRY', 24, { kg: 14.6, source: 'SCALE' })
      await pack(ids.plan, 'HLM', 6, { kg: 9.8, source: 'SCALE' })
      vi.stubEnv(WRITES, '1')
      const twoD = await inside(() => svc.sendPacking(ids.plan, {}, marco))
      expect(twoD.contentMode).toBe('BARCODE_2D')
      expect((sent[0].body as any).packageGroupings[0].boxes.map((b: any) => [b.contentInformationSource, b.items])).toEqual([['BARCODE_2D', undefined], ['BARCODE_2D', undefined], ['BARCODE_2D', undefined]])

      const manual = await caught(() => inside(() => svc.sendPacking(ids.plan, { manual: true }, marco)))
      expect(manual).toMatchObject({ code: 'EXCEPTION' })
      expect(manual!.message).toMatch(/^Box contents would be counted by hand at Amazon \(a fee per unit\)\./)
      expect(sent).toHaveLength(1)
      expect(await caught(() => inside(() => svc.sendPacking(ids.plan, { manual: true, accept: ['MANUAL_BOX_COUNT'] }, { actor: 'fba-packing', userId: null })))).toMatchObject({ code: 'FORBIDDEN' })
      const counted = await inside(() => svc.sendPacking(ids.plan, { manual: true, accept: ['MANUAL_BOX_COUNT'] }, marco))
      expect(counted).toMatchObject({ status: 'SENT', contentMode: 'MANUAL', accepted: ['MANUAL_BOX_COUNT'] })
      expect((sent[1].body as any).packageGroupings[0].boxes[0].contentInformationSource).toBe('MANUAL_PROCESS')
    } finally {
      await inside(() => db().fbaMarketSetting.deleteMany({}))
    }
  })

  it('after placement or before Amazon: 409 WRONG_STATE and nothing sent', async () => {
    const placed = await newPlan({ status: 'READY_TO_SHIP' })
    expect(await caught(() => inside(() => svc.sendPacking(placed, {}, marco)))).toMatchObject({ code: 'WRONG_STATE', message: 'Placement is confirmed at Amazon: the boxes can only change by a content update (see the preview)' })
    const draft = await newPlan({ status: 'DRAFT', planId: null })
    expect(await caught(() => inside(() => svc.sendPacking(draft, {}, marco)))).toMatchObject({ code: 'WRONG_STATE' })
    expect(sent).toEqual([])
  })
})

describe('accept one difference (FW-30)', () => {
  const accept = (box: { id: string }, body: object, who = marco) => inside(() => svc.acceptDifference(ids.plan, box.id, body, who))
  const list = () => inside(() => svc.listBoxes(ids.plan))

  it('Send and the runner wait for every difference; each accept is kept with who and when; a change of the box ends it', async () => {
    await inside(() => db().userProfile.create({ data: { id: 'u-marco', email: 'marco@example.test', displayName: 'Marco Bianchi' } as never }))
    try {
      const one = await pack(ids.plan, 'GRY', 24, { kg: 16.9, source: 'SCALE' })
      await pack(ids.plan, 'GRY', 24, { kg: 14.6, source: 'SCALE' })
      await pack(ids.plan, 'HLM', 6, { kg: 9.8, source: 'SCALE' })
      let view = await list()
      expect(view.differences.map((d) => [d.boxNumber, d.kind, d.accepted, d.open])).toEqual([[1, 'WEIGHT', null, true], [1, 'HEAVY', null, true]])
      expect(view.canSend).toBe(false)
      expect(view.words).toBe('2 differences from the plan to accept first, or reopen the box')
      vi.stubEnv(WRITES, '1')
      const stop = await caught(() => inside(() => svc.sendPacking(ids.plan, {}, marco)))
      expect(stop).toMatchObject({ code: 'NOT_ACCEPTED', httpStatus: 409 })
      expect(stop!.details.differences).toHaveLength(2)
      expect(await inside(() => svc.readyRealPacking(ids.plan))).toBeNull()

      const [weight, heavy] = view.differences
      expect(await accept(one, { version: one.version, kind: weight.kind, words: weight.words })).toMatchObject({ kind: 'WEIGHT', open: false, accepted: { byName: 'Marco Bianchi' } })
      expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'fba_difference_accepted', entityId: one.id, userId: 'u-marco' }))
      view = await list()
      expect(view.canSend).toBe(false)
      // The version read before the first accept is stale now.
      expect(await caught(() => accept(one, { version: one.version, kind: heavy.kind, words: heavy.words }))).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
      await accept(one, { version: view.boxes[0].version, kind: heavy.kind, words: heavy.words })
      view = await list()
      expect(view).toMatchObject({ canSend: true, differences: [{ open: false }, { open: false }] })
      expect(JSON.stringify(view.differences)).not.toContain('@')
      expect(await inside(() => svc.readyRealPacking(ids.plan))).not.toBeNull()

      // Another weight is another box: both accepts end, and the old words cannot be accepted again.
      const changed = await inside(() => svc.changeBox(ids.plan, one.id, { version: view.boxes[0].version, weight: { kg: 17.4, source: 'SCALE' } }, marco))
      view = await list()
      expect(view.differences.map((d) => d.open)).toEqual([true, true])
      expect(await caught(() => accept(one, { version: changed.version, kind: weight.kind, words: weight.words }))).toMatchObject({ code: 'CONFLICT' })
      expect(sent).toEqual([])
    } finally {
      await inside(() => db().userProfile.deleteMany({ where: { id: 'u-marco' } }))
    }
  })

  it('an accept ends when the plan\'s own numbers change; a sent box waits for nobody', async () => {
    const one = await pack(ids.plan, 'GRY', 24, { kg: 13.1, source: 'SCALE' })
    const before = (await list()).differences[0]
    await accept(one, { version: one.version, kind: before.kind, words: before.words })
    expect((await list()).differences[0].open).toBe(false)
    const row = await inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id: ids.plan } }))
    const packing = structuredClone(row.packing) as any
    for (const g of packing.groups) for (const b of g.boxes) if (b.items.some((i: { msku: string }) => i.msku === 'GRY')) b.weightKg = 11.5
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: ids.plan }, data: { packing } }))
    expect((await list()).differences[0]).toMatchObject({ accepted: null, open: true })
    await inside(() => db().fbaPackedBox.update({ where: { id: one.id }, data: { state: 'SENT' } }))
    expect((await list()).differences[0]).toMatchObject({ accepted: null, open: false })
  })

  it('refuses: nobody signed in, an open box, a difference that is not there, a placed plan, another plan\'s box', async () => {
    const one = await pack(ids.plan, 'GRY', 24, { kg: 13.1, source: 'SCALE' })
    const d = (await list()).differences[0]
    const body = { version: one.version, kind: d.kind, words: d.words }
    expect(await caught(() => accept(one, body, { actor: 'fba-packing', userId: null as never }))).toMatchObject({ code: 'FORBIDDEN' })
    expect(await caught(() => accept(one, { ...body, words: 'something else' }))).toMatchObject({ code: 'CONFLICT' })
    expect(await caught(() => accept(one, { kind: d.kind, words: d.words }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => accept({ id: 'nope' }, body))).toMatchObject({ code: 'NOT_FOUND' })
    const open = await inside(() => svc.changeBox(ids.plan, one.id, { version: one.version, reopen: true }, marco))
    expect((await list()).differences[0].open).toBe(false)
    expect(await caught(() => accept(one, { ...body, version: open.version }))).toMatchObject({ code: 'WRONG_STATE' })
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: ids.plan }, data: { status: 'READY_TO_SHIP' } }))
    expect(await caught(() => accept(one, { ...body, version: open.version }))).toMatchObject({ code: 'WRONG_STATE' })
  })
})

describe('content-update preview', () => {
  it('per box vs Amazon\'s placed boxes; nothing is sent', async () => {
    await pack(ids.plan, 'GRY', 24, { kg: 16.9, source: 'SCALE' })
    await pack(ids.plan, 'GRY', 23, { kg: 14.6, source: 'SCALE' })
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: ids.plan }, data: { status: 'READY_TO_SHIP' } }))
    await inside(() => db().fBAShipment.create({ data: {
      shipmentId: `FBA15K2XQ7RM-${ids.plan.slice(-6)}`, destinationFC: 'MXP5', planRowId: ids.plan, amazonShipmentId: 'sh-1',
      boxes: [
        { boxId: 'FBA15K2XQ7RMU000001', kind: null, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, items: [{ msku: 'GRY', quantity: 24 }] },
        { boxId: 'FBA15K2XQ7RMU000002', kind: null, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.6, items: [{ msku: 'GRY', quantity: 24 }] },
      ] as never,
    } as never }))
    const preview = await inside(() => svc.packingPreview(ids.plan))
    expect(preview.against).toBe('SHIPMENTS')
    expect(preview.rows).toEqual([
      { boxNumber: 1, amazonBoxId: 'FBA15K2XQ7RMU000001', shipmentId: 'sh-1', state: 'CHANGED', changes: ['Weight 14.8 kg → 16.9 kg'] },
      { boxNumber: 2, amazonBoxId: 'FBA15K2XQ7RMU000002', shipmentId: 'sh-1', state: 'CHANGED', changes: ['GRY 24 → 23'] },
    ])
    expect(preview.skus).toEqual([{ msku: 'GRY', placed: 48, packed: 47, difference: -1 }])
    expect(sent).toEqual([])
    const fresh = await newPlan()
    const before = await inside(() => svc.packingPreview(fresh))
    expect(before).toMatchObject({ against: 'PACKING', changed: 3 })
  })
})
