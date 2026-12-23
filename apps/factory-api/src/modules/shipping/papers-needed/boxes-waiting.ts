import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { shipByLookup } from '../queue/promise'
import { lawPapersMissing, type MissingPaper } from './full-box'

/**
 * The packed boxes on the floor that wait for nothing but a paper of the law, for Today of who makes it (compliance/add-paper/waiting.ts). In a
 * file of its own: the packing phone reads ./full-box.ts and needs no promise dates.
 */

/** A packed box that stands on the floor for nothing but a paper. */
export interface BoxForPaper {
  readonly shipmentId: string
  readonly number: string
  readonly customer: string
  readonly pieces: number
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
  /** When its last piece went in. */
  readonly since: Date
  /** The day it leaves, or null. */
  readonly leaves: BusinessDate | null
  readonly missing: readonly MissingPaper[]
}

/** Shipments looked at in one read: more than a packing table ever has open. */
const OPEN_AT_ONCE = 300
/** After every day. */
const NO_DAY = '~'

/** The full boxes that wait for a paper of the law, the one that leaves first before the others, then the oldest (Today of who makes it: compliance/add-paper/waiting.ts). As the tenant's system. */
export async function boxesForPaper(db: CommandTx): Promise<readonly BoxForPaper[]> {
  const open = await db.shipment.findMany({
    where: { status: 'DRAFT', parcels: { some: {} } },
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, packageId: true, lines: { select: { quantity: true, size: true, salesOrderLineId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: OPEN_AT_ONCE,
  })
  if (open.length === 0) return []
  const scans = new Map((await db.parcelLine.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: open.map((shipment) => shipment.id) } }, _sum: { quantity: true }, _max: { updatedAt: true } })).map((row) => [row.shipmentId, row]))
  // The day as the packing table says it (../packing-phone/read.ts): a customer's package leaves on the day agreed for it, any other box on the first day promised.
  const agreed = new Map((await db.package.findMany({ where: { id: { in: open.flatMap((shipment) => shipment.packageId ?? []) } }, select: { id: true, leavesOn: true } })).map((pack) => [pack.id, pack.leavesOn?.toISOString().slice(0, 10) ?? null]))
  const out: BoxForPaper[] = []
  for (const { id, lines, packageId, ...shipment } of open) {
    const pieces = lines.reduce((sum, line) => sum + line.quantity, 0)
    const scan = scans.get(id)
    if (pieces === 0 || !scan || (scan._sum.quantity ?? 0) < pieces) continue
    const missing = await lawPapersMissing(db, id)
    if (missing.length === 0) continue
    const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { tradeName: true, legalName: true } })
    const promised = await shipByLookup(db, packageId ? [] : lines)
    const leaves = packageId ? (agreed.get(packageId) ?? null) : (lines.flatMap((line) => promised(line.salesOrderLineId, line.size) ?? []).sort()[0] ?? null)
    out.push({ ...shipment, leaves, shipmentId: id, customer: party?.tradeName?.trim() || party?.legalName || '', pieces, since: scan._max.updatedAt ?? new Date(0), missing })
  }
  return out.sort((a, b) => (a.leaves ?? NO_DAY).localeCompare(b.leaves ?? NO_DAY) || a.since.getTime() - b.since.getTime())
}
