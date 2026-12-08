import { DefectKind, ReplacementKind, ReplacementStatus, ScanKind, Uom } from '../src/generated/prisma/enums'
import { seedHappened } from '../src/seed-calendar' // owr-b-89: what happened stays as written, never after the run day
import { seedUuid, type SeedContext } from '../src/seeding'
import { seed as seedProduction } from './production'

/**
 * The floor scrap report with its open recut (BASE follow-up of 2026-12-06, the lead's S5 look: the seed had no scrap row, and
 * its open recut — the schedule seed's — names no scan, so no row of Production › Scrap & rework offered a recut to make). Per
 * tenant of seed/_core.ts, written as the app writes it: the cut, the bundle and the report in plant A1's floor scope by the
 * operator on the cutting tablet (as seed/production.ts does), the recut request in the office scope.
 *
 *   cut       a second cut of hide SEED-HIDE-0001 (issued whole to SEED-WO-0001; the hide stays PARTLY_CUT): the two sleeve
 *             panels of BLK 54's one jacket, 7 ft².
 *   bundle    SEED-BN-0003, BLK 54, 1 garment, its sleeves, from that cut.
 *   report    at "Sew and assemble the body" the bundle comes out 0 good, 1 scrapped: a sleeve tore at the seam (scrap reason
 *             TEAR). Under the site's scrap limit (A1 has none), so no team leader's approval waits: it posts at once.
 *   recut     one OPEN RECUT of that report: 1 set of the cell's leather, "Outer shell" (the part the BOM names, the one the
 *             office's Replace… window offers), no recut ticket yet. So the office's Scrap & rework lists the scrap row with
 *             "Recut 1 · open" and its "Make the recut ticket" (from the bundle's own lot SEED-LOT-LEA-01), the tile "Recuts to
 *             cut" counts it, and the cutting table cuts it: a recut is done only by a cut made for it (owr-s5-gh-counts, S5-08),
 *             so this cut, made before the request, never closes it.
 *
 * Every time happened (seedHappened: as written, 2-3 December 2026, never after the run day). Nothing moves in stock (the hide
 * left stock when it was issued), no work order changes. Only a database seeded with EVERY seed file (the CLI, and the suites that
 * seed all files) gains it; a suite that imports seed/production or seed/schedule alone keeps its counts. Every name, number and
 * value is invented. Idempotent: written once, skipped when the cut exists (the floor's ledgers are append-only).
 */

const T = {
  cut: seedHappened('2026-12-02T08:30:00.000Z'),
  bundled: seedHappened('2026-12-02T08:40:00.000Z'),
  scanned: seedHappened('2026-12-03T09:15:00.000Z'),
  asked: seedHappened('2026-12-03T10:00:00.000Z'),
} as const

export interface ScrapSeed {
  readonly cutLogId: string
  readonly bundleId: string
  readonly scanId: string
  readonly replacementRequestId: string
}

export async function seed(context: SeedContext): Promise<ScrapSeed> {
  const { db, namespace } = context
  // The work order, its cells and operations, the issued hide, the operator (with the worker notice acknowledged) and the
  // cutting tablet, and the scrap reasons come from the production seed (idempotent).
  const production = await seedProduction(context)
  const id = (key: string): string => seedUuid(namespace, key)
  const tenantId = id('tenant')
  const actorId = id('actor')
  const companyA = id('company:A')
  const siteA = id('site:A1')
  const { workOrderId, cellIds, operationIds, operatorId, deviceId } = production
  const [hide1] = production.inventory.hideIds
  const cellId = cellIds['BLK-54']

  const cutLogId = id('scrap:cut:H1:2')
  const bundleId = id('scrap:bundle:WO-0001:3')
  const scanId = id('scrap:scan:WO-0001:BN-0003:sew')
  const replacementRequestId = id('scrap:replacement:WO-0001:BN-0003')
  const signedIn = { audience: 'floor' as const, tenantId, actorId: operatorId, siteId: siteA }
  const onDevice = { workerId: operatorId, deviceId }

  await db.withScope(signedIn, (client) =>
    client.$transaction(async (tx) => {
      if (await tx.cutLog.findUnique({ where: { id: cutLogId }, select: { id: true } })) return
      await tx.cutLog.create({
        data: {
          id: cutLogId,
          siteId: siteA,
          workOrderId,
          lotId: production.inventory.leatherLotId,
          hideId: hide1,
          uom: Uom.FT2,
          areaUsed: '7.0000',
          baseAreaUsed: '7.0000',
          note: 'The sleeves of the size 54 jacket.',
          ...onDevice,
          clientEventId: 'seed-scrap-cut-H1-2',
          deviceTime: T.cut,
          serverTime: T.cut,
          createdById: operatorId,
        },
        select: { id: true },
      })
      await tx.cutLogPiece.create({
        data: { id: id('scrap:cut:H1:2:BLK-54'), siteId: siteA, workOrderId, cutLogId, workOrderSizeId: cellId, part: 'sleeve', pieces: 2, serverTime: T.cut, createdById: operatorId },
        select: { id: true },
      })
      await tx.bundle.create({
        data: {
          id: bundleId,
          siteId: siteA,
          workOrderId,
          workOrderSizeId: cellId,
          code: 'SEED-BN-0003',
          quantity: 1,
          part: 'SLEEVES',
          cutLogIds: [cutLogId],
          deviceId,
          createdAt: T.bundled,
          updatedAt: T.bundled,
          createdById: operatorId,
        },
        select: { id: true },
      })
      await tx.operationScan.create({
        data: {
          id: scanId,
          siteId: siteA,
          workOrderId,
          workOrderOperationId: operationIds.sew,
          bundleId,
          kind: ScanKind.REPORT,
          goodQuantity: 0,
          scrapQuantity: 1,
          scrapReason: 'TEAR',
          ...onDevice,
          clientScanId: 'seed-scrap-scan-1',
          deviceTime: T.scanned,
          serverTime: T.scanned,
          createdById: operatorId,
        },
        select: { id: true },
      })
      await tx.operationScanDefect.create({
        data: { id: id('scrap:scan-line:WO-0001:BN-0003:sew'), siteId: siteA, scanId, kind: DefectKind.SCRAP, reasonCode: 'TEAR', quantity: 1, serverTime: T.scanned, createdById: operatorId },
        select: { id: true },
      })
    }),
  )

  await db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      if (await tx.replacementRequest.findUnique({ where: { id: replacementRequestId }, select: { id: true } })) return
      await tx.replacementRequest.create({
        data: {
          id: replacementRequestId,
          companyId: companyA,
          siteId: siteA,
          workOrderId,
          workOrderSizeId: cellId,
          kind: ReplacementKind.RECUT,
          quantity: 1,
          part: 'Outer shell',
          sourceScanId: scanId,
          reason: 'A sleeve tore at the seam while sewing: cut the sleeve panels again (made up).',
          status: ReplacementStatus.OPEN,
          createdAt: T.asked,
          updatedAt: T.asked,
          createdById: actorId,
        },
        select: { id: true },
      })
    }),
  )

  return { cutLogId, bundleId, scanId, replacementRequestId }
}
