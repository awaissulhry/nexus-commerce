import { can } from '@nexus/factory-domain/core/permissions'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { PORTAL_RETURNS_VIEW } from '@nexus/factory-domain/sales/portal-returns/permissions'
import { isLaterAct } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { garmentToldAs, type RepairDone } from '@nexus/factory-domain/sales/repairs-depth/told'
import type { CommandTx } from '../../../../core/command'
import { garmentWords } from '../../../../modules/sales/repairs-depth/views'
import type { PartnerRule } from './types'

/**
 * A customer hears that their garment is on its way back, at once (bell and mail, topic SHIPPED), by the garment's name in their language and their own number of the return
 * or complaint it came with, never REP-…: repaired, altered, or as it was; with the carrier the transport paper names. It has no tracking: a repair
 * goes on its own paper, not in a shipment. Handed over to them, or to their own courier: said so, nothing is "on its way".
 *
 * It waits for the Undo of "Send back" (undo-wait.ts). Taken back later, whoever was told hears that it has not left yet; nobody else hears a thing.
 *
 * Read from the repair when the notice is made, never from the event alone. Never why it came back, a cause, a note of the office or an amount.
 */

const RECORD = 'RepairOrder'

/** The customer's own number of what the repair was made from. */
async function madeFrom(tx: CommandTx, repair: { readonly returnLineId: string | null; readonly complaintId: string | null }) {
  if (repair.returnLineId) {
    const line = await tx.returnLine.findUnique({ where: { id: repair.returnLineId }, select: { rma: { select: { customerSeq: true } } } })
    return { kind: 'RETURN' as const, seq: line?.rma.customerSeq ?? null }
  }
  if (repair.complaintId) return { kind: 'COMPLAINT' as const, seq: (await tx.complaint.findUnique({ where: { id: repair.complaintId }, select: { customerSeq: true } }))?.customerSeq ?? null }
  return null
}

/** Who was told that it left, and nothing after it. */
async function toldItLeft(tx: CommandTx, repairId: string): Promise<ReadonlySet<string>> {
  const rows = await tx.notification.findMany({
    where: { recordType: RECORD, recordId: repairId, messageKey: { in: ['portal.repair.sent_back', 'portal.repair.not_sent'] } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, messageKey: true },
  })
  const last = new Map(rows.map((row) => [row.userId, row.messageKey]))
  return new Set([...last].flatMap(([userId, key]) => (key === 'portal.repair.sent_back' ? [userId] : [])))
}

export const REPAIR_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.repairSentBack',
    events: ['repair.stage_changed'],
    async drafts({ tx, event: envelope }, raw) {
      const event = salesEvents.find((entry) => entry.type === 'repair.stage_changed')!.payload.parse(raw) as { repairId: string; from: string; to: string; ddtId: string | null }
      const left = event.to === 'SHIPPED'
      if (!left && event.from !== 'SHIPPED') return []
      const repair = await tx.repairOrder.findUnique({ where: { id: event.repairId }, select: { id: true, companyId: true, partyId: true, stage: true, kind: true, repairedAt: true, shippedAt: true, styleId: true, colourwayId: true, returnLineId: true, complaintId: true } })
      // Taken back in time it is never told; sent again since, the later sending tells it.
      if (!repair || (repair.stage === 'SHIPPED') !== left || (left && isLaterAct(repair.shippedAt, envelope))) return []
      const paper = event.ddtId ? await tx.ddt.findUnique({ where: { id: event.ddtId }, select: { transportBy: true, carrier: true } }) : null
      const carrier = paper?.transportBy === 'CARRIER' ? ((paper.carrier as { name?: unknown } | null)?.name ?? null) : null
      const done: RepairDone = repair.repairedAt === null ? 'AS_IT_WAS' : repair.kind === 'ALTERATION' ? 'ALTERED' : 'REPAIRED'
      const [en, it] = [(await garmentWords(tx, [repair], repair.partyId, 'en'))(repair).style, (await garmentWords(tx, [repair], repair.partyId, 'it'))(repair).style]
      const labels = garmentToldAs({ style: en && it ? { en: en.name, it: it.name } : null, of: await madeFrom(tx, repair) })
      const place = { companyId: repair.companyId, partyId: repair.partyId }
      const draft = { ...place, record: { type: RECORD, id: repair.id, label: labels.en }, labels, anchor: null }
      if (!left) {
        const told = await toldItLeft(tx, repair.id)
        return [{ ...draft, messageKey: 'portal.repair.not_sent' as const, params: {}, forReader: (reader) => told.has(reader.personId) && can(reader.actor, PORTAL_RETURNS_VIEW, place) }]
      }
      return [
        {
          ...draft,
          messageKey: 'portal.repair.sent_back' as const,
          params: { done, fetched: paper?.transportBy === 'RECIPIENT', carrier: typeof carrier === 'string' ? carrier : null },
          forReader: (reader) => can(reader.actor, PORTAL_RETURNS_VIEW, place),
        },
      ]
    },
  },
])
