/**
 * Did a person choose the carrier and the service of a parcel? What a person chose, no rule changes by itself (shipping-rules/rerun).
 *
 * No column: the audit trail is the record, as for a void that is not sure (void-unconfirmed.ts). PATCH /shipments/:id/service writes
 * 'service-chosen' with what was chosen, and it counts for as long as the parcel still carries exactly that: a void or a new address
 * empties the service, and the choice is over with it.
 *
 * Chosen before this was written down: a rate that a person picked carries its name (`serviceName`; a rule never writes one), and a parcel
 * that goes with our own courier (MANUAL) has a number typed by hand or waits for one. Both count as chosen by a person.
 */
export const SERVICE_CHOSEN_ACTION = 'service-chosen'

export interface ServiceFields { id: string; carrierCode: string | null; serviceCode: string | null; serviceName: string | null }

/** Our own courier: said apart, because no service was picked there. */
export const isOwnCourier = (s: Pick<ServiceFields, 'carrierCode'>): boolean => s.carrierCode === 'MANUAL'

interface AuditReader { auditLog: { findMany: (args: any) => Promise<Array<{ entityId: string; after: unknown }>> } }

export const chosenService = (s: Pick<ServiceFields, 'carrierCode' | 'serviceCode'>) => ({ carrierCode: s.carrierCode ?? null, serviceCode: s.serviceCode ?? null })

/** The ids, of the parcels given, whose carrier and service a person chose. */
export async function servicesByHand(client: AuditReader, shipments: readonly ServiceFields[]): Promise<Set<string>> {
  const out = new Set(shipments.filter((s) => isOwnCourier(s) || !!s.serviceName).map((s) => s.id))
  const open = shipments.filter((s) => !out.has(s.id))
  if (open.length === 0) return out
  const rows = await client.auditLog.findMany({
    where: { entityType: 'Shipment', entityId: { in: open.map((s) => s.id) }, action: SERVICE_CHOSEN_ACTION },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { entityId: true, after: true },
  })
  for (const s of open) {
    const latest = rows.find((r) => r.entityId === s.id)?.after as { carrierCode?: unknown; serviceCode?: unknown } | null | undefined
    if (latest && (latest.carrierCode ?? null) === (s.carrierCode ?? null) && (latest.serviceCode ?? null) === (s.serviceCode ?? null)) out.add(s.id)
  }
  return out
}
