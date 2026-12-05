import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * owr-buildc-ce (the lead's point 4): THE one "CE part" rule — the materials a certificate covers as a part. An item is a CE part when an
 * ACTIVE item coverage (compliance.prisma CertificateCoverage.itemId: a protector, a tested material) names it and that coverage's
 * certificate counts (neither DRAFT nor WITHDRAWN). One rule for every reader: the BOM line view's `certifiedPart` (product/bom store
 * loadBom), the tech pack's BOM lines and its "Parts of the certificate" (product/techpack facts). A yes / no per item only: never the
 * certificate, its number or its body. The CE re-check warning (factory-web bom/materials-model ceRecheckOf) keeps its own broader rule.
 */
export async function certifiedItemIds(db: FactoryClient | CommandTx, itemIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(itemIds)]
  if (ids.length === 0) return new Set()
  const rows = await db.certificateCoverage.findMany({
    where: { itemId: { in: ids }, status: 'ACTIVE', certificate: { status: { notIn: ['DRAFT', 'WITHDRAWN'] } } },
    select: { itemId: true },
  })
  return new Set(rows.flatMap((row) => (row.itemId === null ? [] : [row.itemId])))
}
