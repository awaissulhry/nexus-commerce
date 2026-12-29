/**
 * FBA v3 FB-19 — receiving reconcile + the claim draft (board F57 "IT restock 12-15": GALE-JKT-BLK-L sent 52, received 48).
 *
 *   reconcile  sent / received / difference per SKU and the boxes that held it; not shipped → left false; no gap after
 *              Amazon closed receiving → noGap.
 *   draft      one claim per shipment: the short SKU, its box, the value (cost × missing), the proof of that box and the
 *              shipment held (heldBy claim:<id>), another box's proof not; DRAFT while Amazon receives, READY once
 *              closed with the proof complete; refresh bumps the version; NO_GAP / NOT_SHIPPED refused.
 *   hold       the held proof refuses a person's delete (409 HELD) and the retention purge skips it (FB-14).
 *   change     version → 409 "Changed by someone else"; a typed amount wins over the cost on a refresh.
 *   file       a signed-in person only; the case id; FILED freezes the lines (refresh 409); warnings from DRAFT.
 *   resolve    REJECTED only from FILED and keeps the hold; RESOLVED lets the proof go.
 *   table      one claim per shipment.
 * Every step writes one audit row. Nothing calls Amazon (no client is imported here).
 *
 * Real SQL (PGlite with the production schema and row-level security).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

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
const machine = { actor: 'fba-claims', userId: null }
const CHECKED_IN = new Date('2026-12-18T07:14:00.000Z')

let svc: typeof import('./claims.service.js')
let proofSvc: typeof import('../fba-automation/proof-files.service.js')
const ids = { plan: '', grey: '', black: '', ship: '', other: '', box1: '', box5: '' }
const proof = { photo5: '', weight5: '', photo1: '', pod: '', content: '', labels: '' }
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string; httpStatus: number } } }

async function seedProof(kind: string, extra: Record<string, unknown> = {}) {
  return (await db().fbaProofFile.create({
    data: {
      planId: ids.plan, kind, storageKey: `k-${kind}-${Math.random()}`, url: 'https://files.example.test/x', mime: 'image/jpeg', uploadedBy: 'marco@example.test',
      keepUntil: new Date('2028-06-14T00:00:00Z'), ...extra,
    } as never,
  })).id
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.grey = (await db().product.create({ data: { sku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', basePrice: '159.00', costPrice: '60.00' } as never })).id
    ids.black = (await db().product.create({ data: { sku: 'GALE-JKT-BLK-L', name: 'GALE jacket black L', basePrice: '159.00', weightedAvgCostCents: 7190 } as never })).id
    // The average comes from the pieces that lie here.
    await db().stockCostLayer.create({ data: { productId: ids.black, unitCost: '71.90', unitsReceived: 60, unitsRemaining: 9 } as never })
    ids.plan = (await db().fbaInboundPlanV2.create({ data: { name: 'IT restock 12-15', source: 'matrix', status: 'SHIPPED' } as never })).id
  })
  svc = await import('./claims.service.js')
  proofSvc = await import('../fba-automation/proof-files.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })

beforeEach(async () => {
  audit.write.mockClear()
  await inside(async () => {
    await db().fbaInboundClaim.deleteMany({})
    await db().fbaProofFile.deleteMany({})
    await db().fbaPackedBox.deleteMany({})
    await db().fBAShipmentItem.deleteMany({})
    await db().fBAShipment.deleteMany({})
    ids.ship = (await db().fBAShipment.create({ data: {
      shipmentId: 'FBA15K2XQ7RM', destinationFC: 'MXP5', status: 'RECEIVING', amazonStatus: 'RECEIVING', planRowId: ids.plan, amazonShipmentId: 'sh-1',
      shippedAt: new Date('2026-12-16T09:00:00Z'), receivedSyncedAt: new Date('2026-12-18T09:00:00Z'),
    } as never })).id
    await db().fBAShipmentItem.create({ data: { shipmentId: ids.ship, productId: ids.grey, quantitySent: 96, quantityReceived: 96, msku: 'GALE-JKT-GRY-M', receivedAt: CHECKED_IN } as never })
    await db().fBAShipmentItem.create({ data: { shipmentId: ids.ship, productId: ids.black, quantitySent: 52, quantityReceived: 48, msku: 'GALE-JKT-BLK-L', receivedAt: CHECKED_IN } as never })
    ids.other = (await db().fBAShipment.create({ data: { shipmentId: 'FBA15NOTSENT', destinationFC: 'FCO1', status: 'WORKING', planRowId: ids.plan } as never })).id
    await db().fBAShipmentItem.create({ data: { shipmentId: ids.other, productId: ids.grey, quantitySent: 10 } as never })
    ids.box1 = (await db().fbaPackedBox.create({ data: { planId: ids.plan, boxNumber: 1, contents: [{ productId: ids.grey, sku: 'GALE-JKT-GRY-M', msku: 'GALE-JKT-GRY-M', fnsku: null, units: 24 }], state: 'SENT', packedBy: 'marco@example.test', weightKg: '15.1', weightVerified: true, weightSource: 'SCALE', scaleProofId: 'proof-scale-1' } as never })).id
    ids.box5 = (await db().fbaPackedBox.create({ data: { planId: ids.plan, boxNumber: 5, contents: [{ productId: ids.black, sku: 'GALE-JKT-BLK-L', msku: 'GALE-JKT-BLK-L', fnsku: null, units: 24 }], state: 'SENT', packedBy: 'marco@example.test', weightKg: '16.9', weightVerified: true, weightSource: 'SCALE', scaleProofId: 'proof-scale-5' } as never })).id
    proof.photo5 = await seedProof('BOX_PHOTO', { boxRef: '5' })
    proof.weight5 = await seedProof('SCALE_WEIGHT', { boxRef: '5', weightGrams: 16900, storageKey: null, url: null, mime: null })
    proof.photo1 = await seedProof('BOX_PHOTO', { boxRef: '1' })
    proof.labels = await seedProof('LABEL_PDF', { mime: 'application/pdf' })
  })
})

const closeReceiving = () => inside(() => db().fBAShipment.update({ where: { id: ids.ship }, data: { status: 'CLOSED', amazonStatus: 'CLOSED' } as never }))
const addPod = async () => { proof.pod = await inside(() => seedProof('CARRIER_PROOF', { shipmentId: 'FBA15K2XQ7RM', mime: 'application/pdf', takenAt: new Date('2026-12-18T07:14:00Z') })) }

describe('reconcile', () => {
  it('answers sent / received / difference per SKU with the boxes that held it, and that receiving is still open', async () => {
    const view = await inside(() => svc.reconcileShipment(ids.ship))
    expect(view).toMatchObject({
      left: true, receivingClosed: false, sent: 148, received: 144, missing: 4, extra: 0, noGap: false, claim: null,
      shipment: { shipmentConfirmationId: 'FBA15K2XQ7RM', destinationFc: 'MXP5', planName: 'IT restock 12-15', checkedInAt: CHECKED_IN.toISOString() },
    })
    expect(view.receivingWords).toContain('up to 25 days after check-in')
    expect(view.lines.map((l) => [l.sku, l.sent, l.received, l.diff, l.boxes.map((b) => b.boxNumber)])).toEqual([
      ['GALE-JKT-GRY-M', 96, 96, 0, [1]], ['GALE-JKT-BLK-L', 52, 48, -4, [5]],
    ])
  })

  it('a shipment that has not left has no numbers; an unknown one is 404; no gap after closing says so', async () => {
    expect(await inside(() => svc.reconcileShipment(ids.other))).toMatchObject({ left: false, lines: [], sent: 0 })
    expect(await caught(() => inside(() => svc.reconcileShipment('nope')))).toMatchObject({ code: 'NOT_FOUND', httpStatus: 404 })
    await inside(() => db().fBAShipmentItem.updateMany({ where: { shipmentId: ids.ship, productId: ids.black }, data: { quantityReceived: 52 } }))
    await closeReceiving()
    expect(await inside(() => svc.reconcileShipment(ids.ship))).toMatchObject({ noGap: true, missing: 0, receivingClosed: true })
  })
})

describe('draft', () => {
  it('drafts one claim: the short SKU, its box, its value, the proof of that box held, DRAFT while Amazon receives', async () => {
    const { claim, created } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
    expect(created).toBe(true)
    expect(claim).toMatchObject({
      status: 'DRAFT', reason: 'MISSING_UNITS', unitsMissing: 4, expectedCents: 4 * 7190, valueBasis: 'COST', version: 1,
      shipmentConfirmationId: 'FBA15K2XQ7RM', deadlineAt: null, caseId: null, textEdited: false,
      actions: { refresh: true, change: true, file: true, resolve: true, reject: false },
    })
    expect(claim.deadlineWords).toContain('not known to Nexus')
    expect(claim.lines).toEqual([expect.objectContaining({ sku: 'GALE-JKT-BLK-L', sent: 52, received: 48, missing: 4, unitValueCents: 7190, boxes: [expect.objectContaining({ boxNumber: 5, units: 24, weightKg: 16.9 })] })])
    expect(claim.proof.map((p) => p.id).sort()).toEqual([proof.photo5, proof.weight5, proof.labels].sort())
    expect(claim.proof.every((p) => p.heldHere)).toBe(true)
    expect(claim.missingEvidence.join(' | ')).toMatch(/receiving closed\?.*\| No carrier proof/)
    expect(claim.text).toBe([
      'Shipment FBA15K2XQ7RM (MXP5), checked in 18 Dec.',
      'GALE-JKT-BLK-L: sent 52, received 48, missing 4.',
      'Box 5 held 24 units, weighed 16.9 kg at packing.',
      'The photos and the box content are attached.',
      'Please investigate and reimburse the 4 units.',
    ].join('\n'))
    const rows = await inside(() => db().fbaProofFile.findMany({ orderBy: { createdAt: 'asc' } }))
    expect(rows.find((r) => r.id === proof.photo1)?.heldBy).toBeNull()
    expect(rows.filter((r) => r.heldBy === `claim:${claim.id}`)).toHaveLength(3)
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'FbaInboundClaim', entityId: claim.id, action: 'fba_claim_drafted', userId: 'u-anna' }))
  })

  it('READY once Amazon closed receiving and the carrier proof is kept; the refresh holds the new proof and bumps the version', async () => {
    const first = (await inside(() => svc.draftClaim(ids.ship, {}, anna))).claim
    await closeReceiving()
    await addPod()
    const { claim, created } = await inside(() => svc.draftClaim(ids.ship, { version: 1 }, anna))
    expect(created).toBe(false)
    expect(claim).toMatchObject({ id: first.id, status: 'READY', version: 2, missingEvidence: [] })
    expect(claim.proof.find((p) => p.id === proof.pod)).toMatchObject({ heldHere: true, kind: 'CARRIER_PROOF' })
    expect(claim.text).toContain('The carrier\'s proof of delivery is attached (kept 18 Dec 08:14).')
    expect(audit.write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'fba_claim_refreshed' }))
    // A refresh that names an old version: 409, nothing changes.
    expect(await caught(() => inside(() => svc.draftClaim(ids.ship, { version: 1 }, anna)))).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
  })

  it('refuses a shipment that has not left (409 NOT_SHIPPED) and one with nothing missing and no claim (409 NO_GAP)', async () => {
    expect(await caught(() => inside(() => svc.draftClaim(ids.other, {}, anna)))).toMatchObject({ code: 'NOT_SHIPPED', httpStatus: 409 })
    await inside(() => db().fBAShipmentItem.updateMany({ where: { shipmentId: ids.ship, productId: ids.black }, data: { quantityReceived: 52 } }))
    expect(await caught(() => inside(() => svc.draftClaim(ids.ship, {}, anna)))).toMatchObject({ code: 'NO_GAP', message: expect.stringContaining('still receiving') })
    expect(await inside(() => db().fbaInboundClaim.count())).toBe(0)
  })

  it('🔴 an average of 0 (the last piece has gone, or nobody knew a cost) never wins over the cost a person typed, and never makes a claim of €0.00', async () => {
    const product = (data: Record<string, unknown>) => inside(() => db().product.update({ where: { id: ids.black }, data: data as never }))
    const layers = (data: Record<string, unknown>) => inside(() => db().stockCostLayer.updateMany({ where: { productId: ids.black }, data: data as never }))
    const value = async () => {
      const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
      return [claim.lines[0].unitValueCents, claim.expectedCents, claim.valueBasis]
    }
    try {
      // The sale of the last piece writes an average of 0.
      await layers({ unitsRemaining: 0 }); await product({ weightedAvgCostCents: 0, costPrice: '60.00' })
      expect(await value()).toEqual([6000, 4 * 6000, 'COST'])
      // Nobody typed a cost: what the last delivery cost.
      await product({ costPrice: null })
      expect(await value()).toEqual([7190, 4 * 7190, 'COST'])
      // Pieces that lie there at 0: the typed cost, and without one the value is not known.
      await layers({ unitsRemaining: 9, unitCost: '0' })
      expect(await value()).toEqual([null, null, null])
      await product({ costPrice: '60.00' })
      expect(await value()).toEqual([6000, 4 * 6000, 'COST'])
      // A claim from before today holds a 0: "the cost again" does not bring the 0 back.
      const row = await inside(() => db().fbaInboundClaim.findFirstOrThrow({}))
      await inside(() => db().fbaInboundClaim.update({ where: { id: row.id }, data: { expectedCents: 0, lines: (row.lines as object[]).map((l) => ({ ...l, unitValueCents: 0 })) } }))
      expect(await inside(() => svc.changeClaim(row.id, { version: row.version, expectedCents: null }, anna))).toMatchObject({ expectedCents: null, valueBasis: null })
    } finally {
      await layers({ unitsRemaining: 9, unitCost: '71.90' }); await product({ weightedAvgCostCents: 7190, costPrice: null })
    }
  })

  it('no cost known → no value (never a guessed number)', async () => {
    const layers = await inside(() => db().stockCostLayer.findMany({ where: { productId: ids.black } }))
    await inside(() => db().stockCostLayer.deleteMany({ where: { productId: ids.black } }))
    await inside(() => db().product.update({ where: { id: ids.black }, data: { weightedAvgCostCents: null } as never }))
    try {
      const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, machine))
      expect(claim).toMatchObject({ expectedCents: null, valueBasis: null })
    } finally {
      await inside(() => db().stockCostLayer.createMany({ data: layers }))
      await inside(() => db().product.update({ where: { id: ids.black }, data: { weightedAvgCostCents: 7190 } as never }))
    }
  })
})

describe('the hold (FB-14 delete and retention refuse held proof)', () => {
  it('a person cannot delete a held box photo; the retention purge skips it; RESOLVED lets it go', async () => {
    const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
    expect(await caught(() => inside(() => proofSvc.deleteProof(proof.photo5, {}, anna)))).toMatchObject({ code: 'HELD', httpStatus: 409 })
    const purge = await inside(() => proofSvc.purgeExpiredProof({ now: new Date('2029-01-01T00:00:00Z'), storage: { configured: () => true, put: vi.fn(), remove: vi.fn(async () => undefined) } }))
    expect(purge.purged).toBe(1) // only the photo of box 1, which no claim needs
    const held = await inside(() => db().fbaProofFile.findMany({ where: { heldBy: `claim:${claim.id}` } }))
    expect(held.every((r) => r.purgedAt === null && r.deletedAt === null)).toBe(true)

    await inside(() => svc.resolveClaim(claim.id, { version: 1, outcome: 'RESOLVED', reimbursedCents: 28760, resolution: 'Amazon paid' }, anna))
    expect(await inside(() => db().fbaProofFile.count({ where: { heldBy: { not: null } } }))).toBe(0)
    expect(await inside(() => proofSvc.deleteProof(proof.photo5, { reason: 'claim paid' }, anna))).toMatchObject({ deletedBy: 'anna@example.test' })
  })
})

describe('change, file, resolve', () => {
  it('change: version → 409 "Changed by someone else"; a typed amount stays through a refresh; null puts the cost back', async () => {
    const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
    const changed = await inside(() => svc.changeClaim(claim.id, { version: 1, expectedCents: 28760, deadlineAt: '2027-01-30', note: 'four jackets', amazonText: 'Our words' }, anna))
    expect(changed).toMatchObject({ version: 2, expectedCents: 28760, valueBasis: 'TYPED', deadlineAt: '2027-01-30T00:00:00.000Z', deadlineWords: null, note: 'four jackets', text: 'Our words', textEdited: true })
    const stale = await caught(() => inside(() => svc.changeClaim(claim.id, { version: 1, note: 'mine' }, anna)))
    expect(stale).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
    expect(stale!.message).toMatch(/^Changed by someone else: the claim is now at version 2/)
    expect((await inside(() => svc.draftClaim(ids.ship, {}, anna))).claim).toMatchObject({ version: 3, expectedCents: 28760, valueBasis: 'TYPED' })
    expect(await inside(() => svc.changeClaim(claim.id, { version: 3, expectedCents: null, amazonText: null }, anna))).toMatchObject({ expectedCents: 28760, valueBasis: 'COST', textEdited: false })
    expect(await caught(() => inside(() => svc.changeClaim(claim.id, { version: 4, reason: 'LOST' }, anna)))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => inside(() => svc.changeClaim(claim.id, { note: 'x' }, anna)))).toMatchObject({ code: 'REFUSED' })
  })

  it('file: a signed-in person and a case id; from DRAFT the missing proof comes back as warnings; FILED freezes the lines', async () => {
    const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
    expect(await caught(() => inside(() => svc.fileClaim(claim.id, { version: 1, caseId: '17234567890' }, machine)))).toMatchObject({ code: 'FORBIDDEN', httpStatus: 403 })
    expect(await caught(() => inside(() => svc.fileClaim(claim.id, { version: 1, caseId: 'x' }, anna)))).toMatchObject({ code: 'REFUSED' })
    const filed = await inside(() => svc.fileClaim(claim.id, { version: 1, caseId: '17234567890' }, anna, new Date('2026-12-20T09:00:00Z')))
    expect(filed.claim).toMatchObject({ status: 'FILED', caseId: '17234567890', filedBy: 'anna@example.test', filedAt: '2026-12-20T09:00:00.000Z', version: 2, actions: { refresh: false, file: false, reject: true } })
    expect(filed.warnings.length).toBeGreaterThan(0)
    expect(audit.write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'fba_claim_filed', metadata: expect.objectContaining({ warnings: filed.warnings }) }))
    expect(await caught(() => inside(() => svc.draftClaim(ids.ship, {}, anna)))).toMatchObject({ code: 'WRONG_STATE', httpStatus: 409 })
    expect(await inside(() => svc.reconcileShipment(ids.ship))).toMatchObject({ claim: { id: claim.id, status: 'FILED', caseId: '17234567890', version: 2 } })
  })

  it('resolve: REJECTED only from FILED and keeps the hold; filed again; RESOLVED ends it', async () => {
    const { claim } = await inside(() => svc.draftClaim(ids.ship, {}, anna))
    expect(await caught(() => inside(() => svc.resolveClaim(claim.id, { version: 1, outcome: 'REJECTED' }, anna)))).toMatchObject({ code: 'WRONG_STATE' })
    await inside(() => svc.fileClaim(claim.id, { version: 1, caseId: '17234567890' }, anna))
    const rejected = await inside(() => svc.resolveClaim(claim.id, { version: 2, outcome: 'REJECTED', resolution: 'Amazon says delivered short' }, anna))
    expect(rejected).toMatchObject({ status: 'REJECTED', resolution: 'Amazon says delivered short', version: 3, actions: { file: true, resolve: false } })
    expect(await inside(() => db().fbaProofFile.count({ where: { heldBy: `claim:${claim.id}` } }))).toBe(3)
    const again = await inside(() => svc.fileClaim(claim.id, { version: 3, caseId: '17299999999' }, anna))
    expect(again.claim).toMatchObject({ status: 'FILED', caseId: '17299999999', resolution: null, resolvedAt: null })
    const done = await inside(() => svc.resolveClaim(claim.id, { version: 4, outcome: 'RESOLVED', reimbursedCents: 28760 }, anna))
    expect(done).toMatchObject({ status: 'RESOLVED', reimbursedCents: 28760, actions: { change: false, file: false, resolve: false } })
    expect(await caught(() => inside(() => svc.changeClaim(claim.id, { version: 5, note: 'late' }, anna)))).toMatchObject({ code: 'WRONG_STATE' })
    expect(audit.write.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action)).toEqual([
      'fba_claim_drafted', 'fba_claim_filed', 'fba_claim_rejected', 'fba_claim_filed', 'fba_claim_resolved',
    ])
  })
})

describe('the table', () => {
  it('one claim per shipment (the CHECKs are tested on real PostgreSQL: claims-postgres.vitest.test.ts)', async () => {
    await inside(() => svc.draftClaim(ids.ship, {}, anna))
    const base = { planId: ids.plan, shipmentId: ids.ship, shipmentConfirmationId: 'FBA15K2XQ7RM', createdBy: 'x' }
    await expect(inside(() => db().fbaInboundClaim.create({ data: base }))).rejects.toThrow()
    expect(await inside(() => db().fbaInboundClaim.count())).toBe(1)
  })
})
