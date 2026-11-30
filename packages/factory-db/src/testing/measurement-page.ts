import { seedFile } from '../seed-files'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * owr-s3-11 (for owr-s3-6's table, …_owr_s3_measurement_placement_schema/_guards/_policies; no CLI seed change): the rows the
 * generated isolation test (isolation.pg.vitest.test.ts) needs of MeasurementPagePlacement, which no seed writes, in each tenant,
 * as testing/order-structures.ts does for ScanCodePlacement. Per tenant of seed/_core.ts, on P1's SEED-SO-0002 (its BLK line,
 * company A) and the seed's actor (the owner, an active office person):
 *
 *   StoredFile                "Seed measurement sheet.pdf", a PDF of category MEASUREMENTS filed on the BLK line (office only:
 *                             body data, never shared with a floor or a portal): the line's measurement page
 *   MeasurementPagePlacement  the scan code on page 1 of that sheet (an A4 page, 210 × 297 mm), 12 mm from the left and the top,
 *                             25 mm wide, at version 1 (the first row)
 *
 * Written as the app does (apps/factory-api modules/production/prints/placements.ts), in the office scope by the seed's actor; the
 * guard factory_measurement_page_placement_guard checks the line is of its own order and the file the line's own measurement
 * sheet. The first row (an id that starts with eight zeros) is the plain one a generated copy may repeat (its page moves a million
 * pages on: the unique key line + file + page); the file starts with eight f's. Every word is made up. Idempotent: rows are
 * inserted once (skipped when they exist). Needs the production and files seeds of the same namespace first (the isolation test
 * runs them earlier).
 */

/** A fixed instant, before the day the table was built (history: it never moves). */
const AT = new Date('2026-11-29T10:00:00.000Z')

export interface MeasurementPageFixture {
  readonly tenantId: string
  readonly companyId: string
  readonly partyId: string
  /** SEED-SO-0002 and its BLK line. */
  readonly orderId: string
  readonly orderLineId: string
  readonly ownerId: string
  readonly ids: { readonly file: string; readonly placement: string }
}

export async function seedMeasurementPage(context: SeedContext): Promise<MeasurementPageFixture> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `measurement-page:${key}`)
  const made: MeasurementPageFixture = {
    tenantId: base('tenant'),
    companyId: base('company:A'),
    partyId: base('party:P1'),
    orderId: base('production:sales-order:SO-0002'),
    orderLineId: base('production:sales-order:SO-0002:10'),
    ownerId: base('actor'),
    ids: { file: `ffffffff${id('file:SO-0002:10:sheet').slice(8)}`, placement: `00000000${id('placement:SO-0002:10:page-1').slice(8)}` },
  }
  const office = { audience: 'office', tenantId: made.tenantId, actorId: made.ownerId } as const

  await db.withScope(office, (client) =>
    client.$transaction(async (tx) => {
      const line = await tx.salesOrderLine.findUnique({ where: { id: made.orderLineId }, select: { id: true } })
      if (!line) throw new Error('measurement-page fixture: needs SEED-SO-0002 and its BLK line (seed/production.ts) of the same namespace')
      await tx.storedFile.createMany({
        data: [
          seedFile(made.tenantId, {
            id: made.ids.file,
            companyId: made.companyId,
            recordType: 'SalesOrderLine',
            recordId: made.orderLineId,
            kind: 'DOCUMENT',
            category: 'MEASUREMENTS',
            originalName: 'Seed measurement sheet.pdf',
            contentType: 'application/pdf',
            sizeBytes: 2048,
            storageKey: `t/${made.tenantId}/c/${made.companyId}/2026/${id('file:key')}`,
            visibility: ['OFFICE'],
            status: 'AVAILABLE',
            availableAt: AT,
            storeAccountId: base('files:account:r2'),
            createdAt: AT,
            updatedAt: AT,
            createdById: made.ownerId,
          }),
        ],
        skipDuplicates: true,
      })
      await tx.measurementPagePlacement.createMany({
        data: [
          {
            id: made.ids.placement,
            companyId: made.companyId,
            partyId: made.partyId,
            salesOrderId: made.orderId,
            salesOrderLineId: made.orderLineId,
            fileId: made.ids.file,
            page: 1,
            pageWidthMm: '210.00',
            pageHeightMm: '297.00',
            xMm: '12.00',
            yMm: '12.00',
            sizeMm: '25.00',
            placedAt: AT,
            placedById: made.ownerId,
          },
        ],
        skipDuplicates: true,
      })
    }),
  )
  return made
}
