import { purchaseOrderDocumentNumber } from '@nexus/factory-domain/purchasing/document'
import { answerSummary } from '@nexus/factory-domain/purchasing/confirm/answer'
import { buyerNote, type BuyerNoteFacts, type NoteLanguage } from '@nexus/factory-domain/purchasing/confirm/notes'
import { events as purchasingEvents } from '@nexus/factory-domain/purchasing/events'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'
import { readLines, readOrder, type Reader } from '../store'
import { PROPOSAL_ORDER_COLUMNS } from './decide'
import { PORTAL_ANSWER_COMMANDS, proposalWordsOf } from '../portal-orders/words'

/**
 * The worker's handler that writes the answer down (B-W1-31; design plan-buy-pay "the answer lands on the PO at once"): a link
 * session writes no thread message (the partner role reads threads only), so the supplier's answer reaches the order's
 * thread here, as an internal note of the system in the company's language. It names nobody: who sent the order is told by the
 * notice of the answer (./notices.ts), once and in their own language:
 *
 *   purchase_order.confirmed (link or portal)     who confirmed, their reference, "all 3 lines as asked", their note
 *   purchase_order.declined                       the reasons in words, and what to do next
 *   purchase_order.changes_proposed               the summary, every changed line in words (asked → proposed, the
 *                                                 reason), their note, and that the buyer accepts or refuses them
 *
 * The note is made from what the order keeps (its answer is set once), in ONE command keyed by the event, so a repeated
 * job answers from its receipt and writes nothing twice.
 */

export const TELL_BUYER_HANDLER = 'purchasing.tellBuyer'

const payloadOf = (type: string) => purchasingEvents.find((event) => event.type === type)!.payload

/** The note's facts from the order as it is kept, or null when there is nothing to tell. */
async function noteFacts(db: Reader, type: string, orderId: string, linkId: string | null, via: 'LINK' | 'PORTAL' = 'LINK'): Promise<(BuyerNoteFacts & { readonly companyId: string; readonly sentById: string | null }) | null> {
  const order = await readOrder(db, orderId)
  if (!order) return null
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { legalName: true, tradeName: true } })
  const { sentById } = await db.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { sentById: true } })
  const known = { companyId: order.companyId, sentById, supplier: party ? (party.tradeName ?? party.legalName) : null, via }
  const documentNumber = purchaseOrderDocumentNumber(order.number, order.revision)
  if (type === 'purchase_order.confirmed') {
    if (!order.confirmedAt) return null
    // B-W2a-52: the open lines (a cancelled one was not answered).
    const lines = (await readLines(db, order.id)).filter((line) => line.cancelledAt === null && line.closedShortAt === null).length
    return { documentNumber, outcome: 'CONFIRMED', byName: order.confirmedByName, supplierRef: order.supplierRef, note: order.confirmNote, summary: answerSummary({ lines, asAsked: lines, laterDate: 0, earlierDate: 0, otherQuantity: 0, split: 0, cannotDeliver: 0 }), ...known }
  }
  if (type === 'purchase_order.changes_proposed') {
    const proposal = await db.purchaseOrder.findUnique({ where: { id: orderId }, select: PROPOSAL_ORDER_COLUMNS })
    if (!proposal?.proposedAt) return null
    // B-W2b-174: the lines in words with a substitute or a change in words (a link's proposal reads as before).
    const words = await proposalWordsOf(db, orderId)
    return {
      documentNumber,
      outcome: 'PROPOSED',
      byName: proposal.proposedByName,
      supplierRef: proposal.proposalSupplierRef,
      note: proposal.proposalNote,
      summary: words.summary,
      lines: words.lines,
      ...known,
    }
  }
  if (type === 'purchase_order.declined') {
    if (!order.declinedAt) return null
    const evidence = linkId ? await db.linkEvidence.findFirst({ where: { linkId, action: 'DECLINED' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { typedName: true } }) : null
    return { documentNumber, outcome: 'DECLINED', byName: evidence?.typedName ?? null, supplierRef: null, note: null, summary: null, declineReason: order.declineReason, ...known }
  }
  return null
}

/** Inside the command: the internal note on the order's thread, in the company's language. */
export async function writeBuyerNote(tools: CommandTools, order: { readonly id: string; readonly companyId: string; /** Who hears it from the notice of the answer: not once more as a follower of the order. */ readonly toldId?: string | null }, text: (language: NoteLanguage) => string): Promise<{ messageId: string }> {
  const { thread } = await ensureThread(tools, { type: 'PurchaseOrder', id: order.id }, null)
  const company = await tools.tx.company.findUnique({ where: { id: order.companyId }, select: { locale: true } })
  const message = await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: cleanBody(text(company?.locale === 'en' ? 'en' : 'it')), alreadyTold: order.toldId ? [order.toldId] : [] })
  return { messageId: message.id }
}

/** The note for one event (also called by tests with the system caller). */
export async function tellBuyer(caller: CommandCaller, event: { readonly eventId: string; readonly type: string; readonly payload: unknown; readonly source?: string }): Promise<void> {
  const payload = payloadOf(event.type).parse(event.payload) as { purchaseOrderId: string; channel?: string; linkId: string | null; proposalAccepted?: boolean }
  if (event.type === 'purchase_order.confirmed' && (payload.channel === 'OFFICE' || payload.proposalAccepted)) return
  // B-W2b-174: an answer given in the supplier's portal (its channel, or the command that emitted the event) says so.
  const via = payload.channel === 'PORTAL' || (event.source !== undefined && PORTAL_ANSWER_COMMANDS.includes(event.source)) ? 'PORTAL' : 'LINK'
  const facts = await caller.withClient((client) => noteFacts(client, event.type, payload.purchaseOrderId, payload.linkId ?? null, via))
  if (!facts) return
  await command(caller, { name: 'purchasing.tellBuyer', idempotencyKey: `tell-buyer-${event.eventId}`, input: { eventId: event.eventId, purchaseOrderId: payload.purchaseOrderId } }, (tools) => writeBuyerNote(tools, { id: payload.purchaseOrderId, companyId: facts.companyId, toldId: facts.sentById }, (language) => buyerNote(facts, language)))
}

export function tellBuyerHandler(): EventHandler {
  return defineHandler({
    name: TELL_BUYER_HANDLER,
    events: ['purchase_order.confirmed', 'purchase_order.declined', 'purchase_order.changes_proposed'],
    async handle(event, tools) {
      await tellBuyer(tools.caller, event)
    },
  })
}
