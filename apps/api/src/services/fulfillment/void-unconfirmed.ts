/**
 * Outbound v2 — a label void whose outcome is not known (VOID_STATE_UNKNOWN: the carrier timed out, answered 5xx, or
 * Amazon's cancel was not definite). The label may be cancelled at the carrier while Nexus still shows it, so nothing
 * may ship it or void it again until a person checked it at the carrier and said what they found.
 *
 * No column (no migration): the audit trail is the record. voidShipmentLabel writes 'void-label-unknown' with the
 * label's stamp (its carrier and carrier ids); POST /fulfillment/shipments/:id/void-checked writes 'void-checked' for
 * the same stamp. The shipment is held while the latest of the two for its CURRENT label is the unknown one. A new
 * label has another stamp, so an old unknown never holds it.
 *
 * Every writer that ships or voids reads it here — shipShipmentInTx (single and bulk Mark shipped, the Orders bulk,
 * Claude's confirm-shipment) and voidShipmentLabel (single, bulk, Claude's void-shipping-label) — never a route.
 * A carrier scan is not held: it proves the parcel travels.
 */
export const VOID_UNKNOWN_ACTION = 'void-label-unknown'
export const VOID_CHECKED_ACTION = 'void-checked'
export const VOID_UNCONFIRMED_WORDS = 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.'

export interface LabelFields {
  carrierCode?: string | null
  sendcloudParcelId?: string | null
  carrierShipmentId?: string | null
}

/**
 * The label a void was about: its carrier and carrier ids (a new label never has the same). Not the tracking number: a
 * tracking fill-in on the same label must never drop a hold.
 */
export function labelStamp(s: LabelFields): string {
  return [s.carrierCode ?? '', s.sendcloudParcelId ?? '', s.carrierShipmentId ?? ''].join('|')
}

export function voidUnconfirmedRefusal() {
  return { error: VOID_UNCONFIRMED_WORDS, code: 'VOID_UNCONFIRMED' as const }
}

type AuditReader = {
  auditLog: {
    findMany: (args: unknown) => Promise<Array<{ entityId: string; action: string; metadata: unknown }>>
  }
}

const stampOf = (metadata: unknown): string | null => {
  const v = metadata && typeof metadata === 'object' ? (metadata as { labelStamp?: unknown }).labelStamp : null
  if (typeof v !== 'string') return null
  // Rows written earlier on this branch carried a 4th part (the tracking number): compared by the first three.
  return v.split('|').slice(0, 3).join('|')
}

/** The ids, of the shipments given, whose current label has an unknown void nobody confirmed yet. */
export async function voidUnconfirmedIds(client: AuditReader, shipments: ReadonlyArray<LabelFields & { id: string; status?: string | null }>): Promise<Set<string>> {
  const out = new Set<string>()
  const labelled = shipments.filter((s) => !s.status || s.status === 'LABEL_PRINTED')
  if (labelled.length === 0) return out
  const rows = await client.auditLog.findMany({
    where: { entityType: 'Shipment', entityId: { in: labelled.map((s) => s.id) }, action: { in: [VOID_UNKNOWN_ACTION, VOID_CHECKED_ACTION] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { entityId: true, action: true, metadata: true },
    take: 2000,
  })
  for (const s of labelled) {
    const stamp = labelStamp(s)
    // The latest answer about THIS label decides; answers about an older label do not count.
    const latest = rows.find((r) => r.entityId === s.id && stampOf(r.metadata) === stamp)
    if (latest?.action === VOID_UNKNOWN_ACTION) out.add(s.id)
  }
  return out
}

export async function isVoidUnconfirmed(client: AuditReader, shipment: LabelFields & { id: string; status?: string | null }): Promise<boolean> {
  return (await voidUnconfirmedIds(client, [shipment])).has(shipment.id)
}
