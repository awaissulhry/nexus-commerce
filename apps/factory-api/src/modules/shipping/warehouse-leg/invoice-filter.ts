import type { Prisma } from '@nexus/factory-db'
import { PART_SOURCE } from '@nexus/factory-domain/shipping/warehouse-leg/parts'

/**
 * What deferred invoicing and the invoice candidates may bill (owb- order workflow, S3 ss1 step 1.3; settle L5): never the TRANSFER
 * DDT of goods sent to our own warehouse (the goods stay ours: nothing is sold), and nothing of a shipment whose leg through our
 * warehouse was not sent on yet — the sale DDT of Send on bills the goods once they went on to the customer. A shipment straight to
 * the customer (no leg) is billed as before. Pieces that left the warehouse on their own (../warehouse-parts) are billed by their own note
 * at once, the others still wait there.
 *
 * Never negate it: a note of a shipment has no source, and SQL answers neither yes nor no to "not (source = …)". Ask for these and take the rest. One Prisma fragment, added to modules/invoicing/from-shipment/{queue,deferred,candidates}.ts.
 */
export const BILLABLE_DDT: Prisma.DdtWhereInput = {
  reason: { not: 'TRANSFER' },
  OR: [{ shipment: { OR: [{ warehouseLeg: { is: null } }, { warehouseLeg: { is: { forwardedAt: { not: null } } } }] } }, { sourceType: PART_SOURCE }],
}
