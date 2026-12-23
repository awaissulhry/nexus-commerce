import { can } from '@nexus/factory-domain/core/permissions'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { events as depthEvents } from '@nexus/factory-domain/returns-depth/events'
import type { PartnerMessageKey } from '@nexus/factory-domain/portal/notifications/messages'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { PORTAL_RETURNS_REQUEST, PORTAL_RETURNS_VIEW } from '@nexus/factory-domain/sales/portal-returns/permissions'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { goodsHereAlready } from '../../../../modules/sales/portal-returns/goods-here'
import { goodsComeBack } from '../../../../modules/sales/portal-returns/send-task'
import type { CommandTx } from '../../../../core/command'
import type { PartnerDraft, PartnerRule } from './types'

/**
 * A customer hears what we say of their return, at once (bell and mail, topic CLAIMS), by their own number ("your return 4", never RMA-…):
 *
 *   our yes            "We approved your return 4: please send the goods back (by 30 Oct)…"; when nothing comes back: "…send nothing back"
 *   a new day          the last day for the goods moved, while they are still with the customer
 *   rows changed       our last word about sending is no longer true: "now please send the goods back", or "send nothing back any more"
 *   our no             with the words the office wrote for the customer
 *   cancelled by us    with "do not send" when they were told to send; what we never told them of, nobody hears of
 *   keep it            every piece is credited without the goods
 *   here               "your return 4 is here: we look at it now", once the minutes of the warehouse's own Undo are over (hereNoticeWaitMs)
 *   after the check    what each piece gets, in customer words: when every piece that came is decided, and again only when the answer changed
 *
 * Read from the return when the notice is made, never from the event alone: what was taken back meanwhile is not told. Never a grade, a cause, a
 * note of the office, an amount or a person. Who asks for returns is told what to do; who only sees them hears the results.
 */

const RECORD = 'ReturnAuthorisation'
const payload = <T>(list: readonly { type: string; payload: { parse(raw: unknown): unknown } }[], type: string, raw: unknown): T => list.find((event) => event.type === type)!.payload.parse(raw) as T

const ROW = {
  id: true,
  companyId: true,
  partyId: true,
  status: true,
  customerSeq: true,
  goodsDueBy: true,
  statusReason: true,
} as const

/**
 * The return under its lock: two events of it are told one after the other, so the second reads what the first told (two boxes received at the
 * same moment are one "it is here").
 */
async function returnOf(tx: CommandTx, id: string) {
  await tx.$queryRaw`SELECT id FROM "ReturnAuthorisation" WHERE id = ${id}::uuid FOR UPDATE`
  const rma = await tx.returnAuthorisation.findUnique({ where: { id }, select: ROW })
  if (!rma) return null
  const lines = await tx.returnLine.findMany({ where: { returnId: id, removedAt: null }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { outcomeWanted: true, creditWithoutReturn: true, disposition: true, exchangeSize: true, receivedQuantity: true } })
  return { ...rma, lines }
}
type Return = NonNullable<Awaited<ReturnType<typeof returnOf>>>

function told(rma: Return, messageKey: PartnerMessageKey, permission: Permission, params: PartnerDraft['params'] = {}): PartnerDraft[] {
  const place = { companyId: rma.companyId, partyId: rma.partyId }
  return [
    {
      ...place,
      record: { type: RECORD, id: rma.id, label: customerRefOf('RETURN', rma.customerSeq) ?? '—' },
      messageKey,
      params: { yourKind: 'RETURN', yourSeq: rma.customerSeq, ...params },
      anchor: null,
      forReader: (reader) => can(reader.actor, permission, place),
    },
  ]
}

/** Noon in Rome of the last day: the sentence's "(by 30 Oct)" is a day. */
const dueOf = (rma: Return): { readonly dueAt: string | null } => ({ dueAt: rma.goodsDueBy ? toUtcIso(new Date(rma.goodsDueBy.getTime() + 11 * 3_600_000)) : null })

/** The last thing the customer was told of this return, of these keys. */
const lastTold = (tx: CommandTx, returnId: string, keys?: readonly PartnerMessageKey[]) =>
  tx.notification.findFirst({ where: { recordType: RECORD, recordId: returnId, messageKey: { startsWith: 'portal.return.', ...(keys ? { in: [...keys] } : {}) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true, params: true } })
const TOLD_TO_SEND: readonly PartnerMessageKey[] = ['portal.return.authorised', 'portal.return.now_send', 'portal.return.new_day']
const TOLD_NOTHING_BACK: readonly PartnerMessageKey[] = ['portal.return.nothing_back', 'portal.return.now_nothing', 'portal.return.keep_it']
/** Our last word about sending: true "send it", false "send nothing", null: none yet. */
async function lastWordIsSend(tx: CommandTx, returnId: string): Promise<boolean | null> {
  const last = await lastTold(tx, returnId, [...TOLD_TO_SEND, ...TOLD_NOTHING_BACK])
  return last ? (TOLD_TO_SEND as readonly string[]).includes(last.messageKey) : null
}

/** "It is here" waits until the warehouse can no longer take it back (its own Undo, minutes). */
export function hereNoticeWaitMs(event: { readonly type: string; readonly occurredAt: string }, now: Date): number {
  if (event.type !== 'return.received') return 0
  const wait = OWN_UNDO_MINUTES * 60_000 + 1_000
  const at = Date.parse(event.occurredAt)
  return Number.isFinite(at) ? Math.min(wait, Math.max(0, at + wait - now.getTime())) : wait
}

export const RETURN_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.returnAuthorised',
    events: ['return.authorised'],
    async drafts({ tx }, raw) {
      const rma = await returnOf(tx, payload<{ returnId: string }>(salesEvents, 'return.authorised', raw).returnId)
      if (rma?.status !== 'AUTHORISED') return []
      // The office made it with the parcel at its door: nobody asks them to send it. They hear when it is here (below).
      if ((await goodsHereAlready(tx, [rma.id])).has(rma.id)) return []
      return goodsComeBack(rma.lines) ? told(rma, 'portal.return.authorised', PORTAL_RETURNS_REQUEST, dueOf(rma)) : told(rma, 'portal.return.nothing_back', PORTAL_RETURNS_REQUEST)
    },
  },
  {
    name: 'portalNews.returnNewDay',
    events: ['return.changed'],
    async drafts({ tx }, raw) {
      const event = payload<{ returnId: string; fields: string[] }>(salesEvents, 'return.changed', raw)
      if (!event.fields.includes('goodsDueBy')) return []
      const rma = await returnOf(tx, event.returnId)
      if (rma?.status !== 'AUTHORISED' || !rma.goodsDueBy || !goodsComeBack(rma.lines)) return []
      const before = await lastTold(tx, rma.id, TOLD_TO_SEND)
      const due = dueOf(rma)
      // The day they know already (it was moved and moved back), or our yes is still on its way to them: nothing new.
      return before && (before.params as { dueAt?: string | null } | null)?.dueAt !== due.dueAt ? told(rma, 'portal.return.new_day', PORTAL_RETURNS_REQUEST, due) : []
    },
  },
  {
    // A row added, taken out or changed: what comes back may be another thing than our last word said. No word yet: our yes, still on its way
    // to them, reads the rows as they are.
    name: 'portalNews.returnRowsChanged',
    events: ['return.lines_changed'],
    async drafts({ tx }, raw) {
      const rma = await returnOf(tx, payload<{ returnId: string }>(salesEvents, 'return.lines_changed', raw).returnId)
      if (rma?.status !== 'AUTHORISED') return []
      const comesBack = goodsComeBack(rma.lines)
      const said = await lastWordIsSend(tx, rma.id)
      if (said === null || said === comesBack) return []
      return comesBack ? told(rma, 'portal.return.now_send', PORTAL_RETURNS_REQUEST, dueOf(rma)) : told(rma, 'portal.return.now_nothing', PORTAL_RETURNS_REQUEST)
    },
  },
  {
    name: 'portalNews.returnRefused',
    events: ['return.status_changed'],
    async drafts({ tx }, raw) {
      const event = payload<{ returnId: string; to: string }>(salesEvents, 'return.status_changed', raw)
      if (event.to !== 'REJECTED') return []
      const rma = await returnOf(tx, event.returnId)
      return rma?.status === 'REJECTED' ? told(rma, 'portal.return.refused', PORTAL_RETURNS_REQUEST, { reason: rma.statusReason }) : []
    },
  },
  {
    name: 'portalNews.returnCancelled',
    events: ['return.status_changed'],
    async drafts({ tx }, raw) {
      const event = payload<{ returnId: string; from: string; to: string }>(salesEvents, 'return.status_changed', raw)
      if (event.to !== 'CANCELLED' || event.from !== 'AUTHORISED') return []
      const rma = await returnOf(tx, event.returnId)
      const said = rma ? await lastWordIsSend(tx, rma.id) : null
      if (rma?.status !== 'CANCELLED' || said === null) return []
      // Their own cancel is no news to them.
      if (await tx.auditLog.findFirst({ where: { recordType: RECORD, recordId: rma.id, action: 'portalReturns.cancel' }, select: { id: true } })) return []
      // Who was told to send nothing waits for our next step: it does not come any more.
      return told(rma, said ? 'portal.return.cancelled' : 'portal.return.called_off', PORTAL_RETURNS_REQUEST)
    },
  },
  {
    name: 'portalNews.returnKeepIt',
    events: ['return.credited_without_return'],
    async drafts({ tx }, raw) {
      const rma = await returnOf(tx, payload<{ returnId: string }>(depthEvents, 'return.credited_without_return', raw).returnId)
      // Nothing comes back any more, and at least one piece for this reason; said once.
      if (!rma || goodsComeBack(rma.lines) || !rma.lines.some((line) => line.creditWithoutReturn)) return []
      return (await lastTold(tx, rma.id))?.messageKey === 'portal.return.keep_it' ? [] : told(rma, 'portal.return.keep_it', PORTAL_RETURNS_VIEW)
    },
  },
  {
    name: 'portalNews.returnHere',
    events: ['return.received'],
    async drafts({ tx }, raw) {
      const event = payload<{ returnId: string; receiptId: string }>(salesEvents, 'return.received', raw)
      // Said by mistake and taken back, or checked already: then its answer is the news.
      const rma = await returnOf(tx, event.returnId)
      const receipt = await tx.returnReceipt.findUnique({ where: { id: event.receiptId }, select: { back: { select: { id: true } } } })
      if (!receipt || receipt.back || rma?.status !== 'RECEIVED') return []
      // Several boxes: the first that stands tells it, once.
      return (await lastTold(tx, rma.id, ['portal.return.here'])) ? [] : told(rma, 'portal.return.here', PORTAL_RETURNS_VIEW)
    },
  },
  {
    name: 'portalNews.returnAnswered',
    events: ['return.decided'],
    async drafts({ tx }, raw) {
      const event = payload<{ returnId: string; inspected: boolean }>(salesEvents, 'return.decided', raw)
      if (!event.inspected) return []
      const rma = await returnOf(tx, event.returnId)
      if (!rma || !['INSPECTED', 'CLOSED'].includes(rma.status)) return []
      const outcomes = [...new Set(rma.lines.flatMap((line) => (line.receivedQuantity > 0 && line.disposition ? [line.disposition as string] : [])))]
      if (outcomes.length === 0) return []
      const sizes = [...new Set(rma.lines.flatMap((line) => (line.receivedQuantity > 0 && line.exchangeSize ? [line.exchangeSize] : [])))]
      const before = await lastTold(tx, rma.id, ['portal.return.answered'])
      const last = (before?.params ?? null) as { outcomes?: unknown; sizes?: unknown } | null
      if (last && JSON.stringify([last.outcomes, last.sizes ?? []]) === JSON.stringify([outcomes, sizes])) return []
      return told(rma, 'portal.return.answered', PORTAL_RETURNS_VIEW, { outcomes, sizes })
    },
    // "It is here: we look at it now" is over with the answer: it is not in tomorrow's summary.
    async settles({ tx }, raw) {
      const event = payload<{ returnId: string; inspected: boolean }>(salesEvents, 'return.decided', raw)
      if (!event.inspected) return []
      return (await tx.notification.findMany({ where: { recordType: RECORD, recordId: event.returnId, messageKey: 'portal.return.here', doneAt: null }, select: { id: true } })).map((notice) => notice.id)
    },
  },
])
