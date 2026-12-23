import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { noteMissingWords } from '@nexus/factory-domain/insights/words'
import { SHIPPING_DDT_ISSUE, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Packed goods that leave with a delivery note and have none: a packer closed the last box on the floor, and the office writes the note. One row for
 * each shipment, for whoever writes it at its site; it opens the shipment and goes with the note, or when the packing is opened again. "Pack…" in
 * the office writes the note with the same press: no row.
 */
export const notesMissing: Source = async ({ caller, viewer }) => {
  const scope = scopeWhere(viewer.actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput
  return caller.withClient(async (db) => {
    const found = await db.shipment.findMany({
      where: { AND: [scope, { status: 'PACKED', ddtRequired: true, ddts: { none: { cancellations: { none: {} } } } }] },
      orderBy: [{ packedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, number: true, companyId: true, siteId: true, partyId: true, packedAt: true, createdAt: true },
    })
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((row) => row.partyId))
    const candidates = rows.map(
      (row): AttentionCandidate => ({
        kind: 'NOTE_MISSING',
        state: 'PACKED',
        severity: 'MEDIUM',
        record: { type: 'Shipment', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId },
        ...noteMissingWords({ number: row.number, customer: names.get(row.partyId) ?? '—' }),
        due: null,
        since: row.packedAt ?? row.createdAt,
        act: [SHIPPING_DDT_ISSUE],
      }),
    )
    return { kind: 'NOTE_MISSING', candidates, complete }
  })
}
