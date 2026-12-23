import type { CommandTx } from '../../../core/command'
import { carrierAccountIdOf } from '../../shipping/labels/store'
import type { Reader, ShipmentDetailRow } from './store'

/**
 * The packed shipments of these whose carrier label is bought here: the site or its company has a connection to a carrier (Warehouse's own rule).
 * Without one nobody here can buy a label: the carrier brings its own, and its number is typed or scanned.
 */
export async function buysLabelsOf(db: Reader, shipments: Iterable<ShipmentDetailRow>): Promise<ReadonlySet<string>> {
  const rows = [...shipments].filter((row) => row.status === 'PACKED' && row.transportBy === 'CARRIER')
  if (rows.length === 0) return new Set()
  const settings = new Map((await db.shippingSettings.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.siteId))] } }, select: { id: true, integrationAccountId: true } })).map((row) => [row.id, row.integrationAccountId]))
  const out = new Set<string>()
  for (const row of rows) if ((await carrierAccountIdOf(db as CommandTx, row, settings.get(row.siteId) ?? null)) !== null) out.add(row.id)
  return out
}
