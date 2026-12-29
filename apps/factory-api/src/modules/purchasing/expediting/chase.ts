import { said, inWords, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { purchaseOrderDocumentNumber } from '@nexus/factory-domain/purchasing/document'
import { chaseMail, chaseProblem, MAX_CHASE_MESSAGE, type ChaseLine } from '@nexus/factory-domain/purchasing/expediting/worklist'
import { supplierLanguageOf, supplierLineWord } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { sendEmail } from '../../../platform/email-out/outbound'
import { detailInCommand, onOrder } from '../orders'
import { officeContextOf, officeOrder, readOrder, senderOf, type OrderRow, type Reader } from '../store'
import { namesOf, workLinesOf, type WorkLine } from './lines'
// B-W2b-377: a chase is a CHASE reminder of the order's revision.
import { recordChase } from '../reminders/chase'
import { groupToday } from '../../../core/today'

/**
 * Chase a supplier (B-W2b-305; SCM-068; design purchasing.orders pop "Chase Conceria Alfa": "Lines late or unconfirmed;
 * e-mail in their language (preview)"; W2a-52: "its chase is Remind until W2b's Chase"): a mail on the order's thread to
 * its ACTIVE contact, in the supplier's language, naming the lines on the expediting worklist (late, not confirmed in
 * time, confirmed later than needed) with their days; no link (a bearer token kept nowhere) and no price. The worker sends
 * it (email out; FAKE in local and test).
 *
 *   GET  /purchasing/orders/:purchaseOrderId/chase?language    purchasing.view: the preview (or why there is nothing to chase)
 *   POST /purchasing/orders/:purchaseOrderId/chase {version, lineIds?, message?}    purchasing.send: ONE command on the order
 */

export async function chaseFacts(db: Reader, order: OrderRow, now: Date) {
  const read = await workLinesOf(db, [{ id: order.id }], await groupToday(db, now), now)
  // In the order's own order (line number), as the supplier reads its order.
  const chased = read.lines.filter((line) => line.reasons.length > 0).sort((a, b) => a.seq - b.seq)
  const lines = await db.purchaseOrderLine.findMany({ where: { id: { in: chased.map((line) => line.lineId) } }, select: { id: true, supplierArticleCode: true } })
  const codes = new Map(lines.map((line) => [line.id, line.supplierArticleCode]))
  const names = await namesOf(db, chased, [order.partyId])
  const contact = order.contactId ? await db.partyContact.findUnique({ where: { id: order.contactId }, select: { id: true, name: true, email: true, language: true, status: true } }) : null
  const party = await db.party.findUniqueOrThrow({ where: { id: order.partyId }, select: { language: true } })
  // What the line is, without its number: the window and the mail say the number in their own language.
  const labelOf = (line: WorkLine): string => {
    const item = names.items.get(line.itemId)
    const colour = line.itemColourId ? names.colours.get(line.itemColourId) : undefined
    return [codes.get(line.lineId) ?? item?.code, item?.name, colour?.name].filter(Boolean).join(' ')
  }
  return { chased, contact, language: supplierLanguageOf(contact?.language, party.language), labelOf }
}

const chaseLineOf = (line: WorkLine, label: string, language: 'it' | 'en'): ChaseLine => ({ label: `${supplierLineWord(language, line.seq)} · ${label}`, needDate: line.nextDelivery?.needDate ?? line.needDate, confirmedDate: line.nextDelivery?.confirmedDate ?? line.confirmedDate, reasons: line.reasons })

/** GET …/chase: the lines it would chase and the mail as it would go. */
export async function chasePreview(caller: CommandCaller, orderId: string, language?: 'it' | 'en') {
  const order = await officeOrder(caller, orderId)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const facts = await chaseFacts(client, order, now)
    const mailLanguage = language ?? facts.language
    const lines = facts.chased.map((line) => ({ lineId: line.lineId, seq: line.seq, label: facts.labelOf(line), needDate: line.needDate, confirmedDate: line.confirmedDate, expectedDate: line.expectedDate, daysLate: line.daysLate, confirmedLaterBy: line.confirmedLaterBy, reasons: line.reasons }))
    const problem = chaseProblem(order.status, lines.length) ?? (!facts.contact?.email || facts.contact.status !== 'ACTIVE' ? said('Choose an active contact with an e-mail: the chase goes to them.', 'Scegli un contatto attivo con una e-mail: il sollecito va a lui.') : null)
    const mail = chaseMail({ language: mailLanguage, number: purchaseOrderDocumentNumber(order.number, order.revision), recipientName: facts.contact?.name ?? null, lines: facts.chased.map((line) => chaseLineOf(line, facts.labelOf(line), mailLanguage)), message: null })
    return {
      chase: {
        orderId: order.id,
        version: order.version,
        allowed: problem === null,
        why: problem,
        lines,
        recipient: facts.contact ? { contactId: facts.contact.id, name: facts.contact.name, email: facts.contact.email } : null,
        language: mailLanguage,
        subject: mail.subject,
        body: mail.body,
      },
    }
  })
}

export interface ChaseBody {
  readonly version: number
  /** Some of the lines it would chase; none: all of them. */
  readonly lineIds?: readonly string[] | undefined
  readonly message?: string | null | undefined
}

/**
 * The chase inside a command on the order (its version compared and set): the lines named (none: every line it would chase),
 * the mail on the order's thread, and (B-W2b-377) its PurchaseOrderReminder of kind CHASE. `sentById` null: the daily run.
 */
export async function chaseInCommand(tools: CommandTools, current: OrderRow, input: { readonly sender: { readonly userId: string; readonly name: string; readonly email: string | null }; readonly sentById: string | null; readonly lineIds: readonly string[] | null; readonly message: string | null }) {
  const facts = await chaseFacts(tools.tx, current, tools.now)
  const named = input.lineIds ? [...input.lineIds] : null
  if (named) {
    const unknown = named.findIndex((id) => !facts.chased.some((line) => line.lineId === id))
    if (unknown >= 0) throw new ValidationError('Not a line of this order to chase: it is not late, unconfirmed or confirmed later than needed.', [{ path: `body/lineIds/${unknown}`, ...inWords('Not a line to chase.', 'Questa riga non ha bisogno di un sollecito.') }], 'Questa riga non ha bisogno di un sollecito: non è in ritardo, è confermata e arriva in tempo.')
  }
  const chosen = named ? facts.chased.filter((line) => named.includes(line.lineId)) : facts.chased
  const problem = chaseProblem(current.status, chosen.length)
  if (problem) throw new InvalidStateError(problem)
  if (!facts.contact?.email || facts.contact.status !== 'ACTIVE') throw new InvalidStateError('Choose an active contact with an e-mail: the chase goes to them.', 'Scegli un contatto attivo con una e-mail: il sollecito va a lui.')
  const mail = chaseMail({ language: facts.language, number: purchaseOrderDocumentNumber(current.number, current.revision), recipientName: facts.contact.name, lines: chosen.map((line) => chaseLineOf(line, facts.labelOf(line), facts.language)), message: input.message })
  const sent = await sendEmail(tools, { record: { type: 'PurchaseOrder', id: current.id }, sender: input.sender, to: [facts.contact.email], subject: mail.subject, body: mail.body, locale: facts.language })
  const lineIds = chosen.map((line) => line.lineId)
  // B-W2b-377: every chase is a reminder of the order's current revision (record › Sends "Reminders sent").
  const reminderId = await recordChase(tools, current, { sentById: input.sentById, to: facts.contact.email, outboundId: sent.outbound.id, note: input.message })
  tools.audit({ action: input.sentById === null ? 'purchasing.chaseAutomatic' : 'purchasing.chase', recordType: 'PurchaseOrder', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { lineIds, reasons: chosen.map((line) => ({ lineId: line.lineId, reasons: line.reasons })), to: facts.contact.email, outboundId: sent.outbound.id, language: facts.language, reminderId } })
  tools.emit({ type: 'purchase_order.chased', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { purchaseOrderId: current.id, number: current.number, lineIds, outboundId: sent.outbound.id } })
  return { lineIds, to: facts.contact.email, emailId: sent.outbound.id, sentAt: toUtcIso(tools.now), language: facts.language, reminderId }
}

/** POST …/chase: the mail to the supplier, in ONE command on the order (its version guards it). */
export async function chaseSupplier(caller: CommandCaller, orderId: string, body: ChaseBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  const message = body.message?.trim() ? body.message.trim() : null
  if (message !== null && message.length > MAX_CHASE_MESSAGE) throw new ValidationError('The message is too long.', [{ path: 'body/message', ...inWords(`At most ${MAX_CHASE_MESSAGE} characters.`, `Al massimo ${MAX_CHASE_MESSAGE} caratteri.`) }], 'Il messaggio è troppo lungo.')
  return onOrder(caller, order, { name: 'purchasing.chase', idempotencyKey, input: { orderId, ...body }, version: body.version }, async (tools, current) => {
    const sent = await chaseInCommand(tools, (await readOrder(tools.tx, current.id))!, { sender: await senderOf(tools.tx, context), sentById: context.actorId, lineIds: body.lineIds ?? null, message })
    return { ...(await detailInCommand(tools, current.id)), chase: { lineIds: sent.lineIds, to: sent.to, emailId: sent.emailId, sentAt: sent.sentAt, language: sent.language } }
  })
}
