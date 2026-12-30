import { said, inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { refuseWhatStands } from '@nexus/factory-domain/core/take-back'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { JUST_ORDERED_MINUTES, justOrderedCheck } from '@nexus/factory-domain/purchasing/order-now/just-ordered'
import { orderChatText, orderGoesAt, orderLeftStands, whatsappDigits, type GoingHow, type OrderBack, type OrderHow } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { wholeAround } from '@nexus/factory-domain/purchasing/order-now/whole'
import { GOODS_ARE_HERE, GOODS_ARE_HERE_REASON } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { supplierLanguageOf, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_MANAGE, PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { SENT_OUTSIDE } from '@nexus/factory-domain/purchasing/send-overrides'
import type { RequestKind } from '@nexus/factory-domain/purchasing/requests/requests'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { passChecks } from '../../../platform/overrides/overrides'
import { markConverted } from '../ask-to-buy/convert'
import { namesOf } from '../ask-to-buy/store'
import { draftLineOf, draftLines, passDraftHolds, type DraftLine } from '../from-plan'
import { lineAudit, linesChanged, removeLines } from '../lines'
import { contactProblems, onOrder, orderWall } from '../orders'
import { assertEveryPartyAt } from '../plan-wall'
import { wouldAsk } from '../po-approvals/gate'
import { assertCompliant } from '../qualification/gate'
import { assertMayBuy, lockRequests, resolveRequests } from '../requests/convert'
import { productionOrderWhere } from '../sample-orders/store'
import { overridesOf, refusal } from '../send'
import { assertMay, dayOf, officeContextOf, officeOrder, quantityText, readLines, readOrder, SITE_COLUMNS, type OrderRow, type Reader } from '../store'
import { checksOf, isCancelledLine, letterheadProblems, readFacts } from '../views'
import { companyDay } from '../../../core/zones'
import { oneDay } from '../../../core/today'
import { goodsHereOf, refuseAsNewOrder } from '../price-after/goods'

/**
 * "SEND THE ORDER" in one press (factory-domain purchasing/order-now says the rules): one command makes a purchase order of the chosen
 * things of ONE supplier and site, in the numbers, units and prices the person read in the window, and lets it go.
 *
 *   orderNow   purchasing.manage (and purchasing.send unless it is saved for later) over the company, site and supplier. A NEW order, never
 *              added to a draft that lies there already (nobody read those lines now). Each thing of the list is marked bought with its line
 *              (as "Draft POs" does), a thing added by hand is a line of its own. Everything the send would refuse is refused here, so the
 *              order does not stop after the person left. The order stays a draft; purchase_order.going tells the worker, which sends it when
 *              the Undo is over (./going).
 *   goNow      a draft that waits under "Ordered" goes the same way.
 *   orderBack  the Undo: LIST the lines leave the order, what they bought is to buy again and the order is taken back; DRAFT the order stays
 *              a draft. Refused with the order's number once it left.
 *
 * A person without the cost right sends no price: the line takes the agreed, the last or the usual one by itself. A thing without any
 * price goes "as agreed" when the person says so (the send's own stop, passed with its words). A rule that wants somebody's yes is asked
 * when the order goes; the answer says so before.
 */

export interface OrderNowLine {
  readonly request?: { readonly kind: RequestKind; readonly id: string; readonly version: number } | undefined
  readonly itemId?: string | undefined
  readonly itemColourId?: string | null | undefined
  readonly quantity: string
  readonly uom: Uom
  readonly unitPrice?: string | null | undefined
}

export interface OrderNowBody {
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string
  readonly contactId?: string | null | undefined
  readonly lines: readonly OrderNowLine[]
  readonly needDate: string
  readonly note?: string | null | undefined
  readonly how: OrderHow | 'LATER'
  readonly override?: OverrideInput | undefined
}

const headOf = (order: Pick<OrderRow, 'id' | 'number' | 'status' | 'version'>) => ({ id: order.id, number: order.number, status: order.status as PurchaseOrderStatus, version: order.version })

/** The send's checks now, so a press that cannot go is refused in words; returns the stops this person passed. */
async function assertGoes(tools: CommandTools, context: OfficeContext, order: OrderRow, how: GoingHow, override: OverrideInput | undefined): Promise<string[]> {
  const { tx } = tools
  const today = await companyDay(tx, order.companyId, tools.now)
  const outside = how !== 'MAIL'
  const facts = await readFacts(tx, order, today)
  const lacks = await letterheadProblems(tx, tools.context, order.companyId)
  const checks = overridesOf(context, order, facts, checksOf(facts, today, lacks).checks, outside, how === GOODS_ARE_HERE)
  if (checks.hard.length > 0 || (!outside && !facts.contact?.email)) throw refusal(checks.checks, lacks)
  if (!outside && !(await companyMailReady(tx, order.companyId))) {
    const words = said('No mail can go from this company yet: order by WhatsApp or by phone, or save it for later.', 'Da questa società non può ancora partire una mail: ordina con WhatsApp o per telefono, o salvalo per dopo.')
    throw new DomainError('conflict', words, [{ path: 'refusal/NO_MAILBOX', message: words }])
  }
  // How it was placed is what the person pressed: it needs no second yes.
  const stops = checks.warnings.filter((check) => check.code !== SENT_OUTSIDE)
  // Goods that are here have overtaken every stop a person may pass: nothing of them is asked again.
  await passChecks(tools, stops, how === GOODS_ARE_HERE && stops.length > 0 ? { codes: stops.map((check) => check.code), reason: GOODS_ARE_HERE_REASON } : override)
  await assertCompliant(tx, order, today)
  return stops.map((check) => check.code)
}

/** Whose yes a rule wants before it goes (null: nobody's). A rule that names only the person pressing can never be answered: said now. */
async function yesFirst(tools: CommandTools, orderId: string, askerId: string): Promise<{ readonly approver: string | null } | null> {
  const asks = await wouldAsk(tools.tx, orderId, askerId, tools.now)
  if (!asks) return null
  if (asks.namesYou) {
    const words = said('A rule wants a second person to say yes to this order, and it names only you: ask somebody else to order it, or change the rule.', 'Una regola vuole il sì di una seconda persona, e dice solo il tuo nome: fallo ordinare da un altro, o cambia la regola.')
    throw new DomainError('conflict', words, [{ path: 'refusal/NO_APPROVER', message: words }])
  }
  return { approver: asks.approver?.name ?? null }
}

/** The WhatsApp text of the order as it is written now, in the supplier's language, and the chat to open. */
async function chatOf(tx: Reader, order: OrderRow) {
  const [party, contact, company, lines] = [
    await tx.party.findUniqueOrThrow({ where: { id: order.partyId }, select: { language: true } }),
    order.contactId ? await tx.partyContact.findUnique({ where: { id: order.contactId }, select: { name: true, phone: true, language: true } }) : null,
    await tx.company.findUniqueOrThrow({ where: { id: order.companyId }, select: { legalName: true, tradeName: true } }),
    (await readLines(tx, order.id)).filter((line) => !isCancelledLine(line)),
  ]
  const items = new Map((await tx.item.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const colourIds = [...new Set(lines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])))]
  const colours = new Map((colourIds.length === 0 ? [] : await tx.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const days = lines.map((line) => dayOf(line.needDate)!).sort()
  return {
    digits: whatsappDigits(contact?.phone),
    text: orderChatText({
      language: supplierLanguageOf(contact?.language, party.language),
      number: order.number,
      recipientName: contact?.name ?? null,
      companyName: company.tradeName ?? company.legalName,
      things: lines.map((line) => ({ name: items.get(line.itemId) ?? '', colour: line.itemColourId ? (colours.get(line.itemColourId) ?? null) : null, code: line.supplierArticleCode, quantity: quantityText(line.quantity), uom: line.uom })),
      needDate: dayOf(order.requestedDate) ?? days[0]!,
      note: order.note,
    }),
  }
}

/** The order is checked and announced to the worker; what the press answers. */
export async function letItGo<How extends GoingHow>(tools: CommandTools, context: OfficeContext, orderId: string, how: How, override: OverrideInput | undefined) {
  const order = (await readOrder(tools.tx, orderId))!
  const passedCodes = await assertGoes(tools, context, order, how, override)
  const waitsForYes = await yesFirst(tools, order.id, context.actorId)
  const goesAt = orderGoesAt(tools.now)
  tools.audit({ action: ORDER_GOING_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, after: { how, goesAt: toUtcIso(goesAt), orderVersion: order.version, passedCodes } })
  tools.emit({ type: 'purchase_order.going', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, orderVersion: order.version, how, askedById: context.actorId, passedCodes } })
  return { order: headOf(order), going: { how, goesAt: toUtcIso(goesAt) }, waitsForYes, chat: how === 'WHATSAPP' ? await chatOf(tools.tx, order) : null }
}

/** Of these orders, those whose last press sent them by WhatsApp. */
export async function sentByChat(db: Reader, orderIds: readonly string[]): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set()
  const rows = await db.auditLog.findMany({ where: { recordType: 'PurchaseOrder', recordId: { in: [...orderIds] }, action: ORDER_GOING_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { recordId: true, after: true } })
  const last = new Map<string, unknown>()
  for (const row of rows) if (!last.has(row.recordId)) last.set(row.recordId, (row.after as { readonly how?: unknown } | null)?.how)
  return new Set([...last].flatMap(([orderId, how]) => (how === 'WHATSAPP' ? [orderId] : [])))
}

/** GET …/chat: the text of an order that went by WhatsApp, once more: the first tab was closed before the person sent it. */
export async function orderChat(caller: CommandCaller, orderId: string) {
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  return caller.withClient(async (db) => {
    if (order.status !== 'SENT' || !(await sentByChat(db, [order.id])).has(order.id)) throw new InvalidStateError(`Order ${order.number} does not wait in a chat.`, `L’ordine ${order.number} non aspetta in una chat.`)
    return chatOf(db, order)
  })
}

/** What a colleague ordered of these things for this site just now (they are on no list, so nothing else says it); this person's own orders are no question. */
async function justOrdered(tools: CommandTools, context: OfficeContext, things: readonly { readonly siteId: string; readonly itemId: string; readonly itemColourId: string | null }[]): Promise<CheckResult[]> {
  if (things.length === 0) return []
  const since = new Date(tools.now.getTime() - JUST_ORDERED_MINUTES * 60_000)
  const lines = await tools.tx.purchaseOrderLine.findMany({
    where: {
      OR: things.map((thing) => ({ siteId: thing.siteId, itemId: thing.itemId, itemColourId: thing.itemColourId })),
      cancelledAt: null,
      createdAt: { gte: since },
      purchaseOrder: { status: { notIn: ['CANCELLED', 'DECLINED'] }, createdById: { not: context.actorId }, ...productionOrderWhere },
    },
    select: { quantity: true, uom: true, createdAt: true, itemId: true, itemColourId: true, item: { select: { name: true } }, itemColour: { select: { name: true } }, purchaseOrder: { select: { id: true, number: true, status: true, createdById: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  })
  // Which of these orders this person may open: the wall of the list "Ordered".
  const open = new Set((lines.length === 0 ? [] : await tools.tx.purchaseOrder.findMany({ where: { AND: [orderWall(actorOf(context)), { id: { in: lines.map((line) => line.purchaseOrder.id) } }] }, select: { id: true } })).map((order) => order.id))
  const names = await namesOf(tools.tx, lines.flatMap((line) => (line.purchaseOrder.createdById ? [line.purchaseOrder.createdById] : [])))
  const check = justOrderedCheck(
    lines.map((line) => ({
      key: `${line.itemId}|${line.itemColourId ?? ''}`,
      orderId: line.purchaseOrder.id,
      thing: [line.item.name, line.itemColour?.name].filter(Boolean).join(', '),
      quantity: quantityText(line.quantity),
      uom: line.uom,
      by: names.get(line.purchaseOrder.createdById ?? '') ?? null,
      number: open.has(line.purchaseOrder.id) ? line.purchaseOrder.number : null,
      draft: line.purchaseOrder.status === 'DRAFT' || line.purchaseOrder.status === 'PENDING_APPROVAL',
      minutes: Math.max(0, Math.floor((tools.now.getTime() - line.createdAt.getTime()) / 60_000)),
    })),
  )
  return check ? [check] : []
}

export async function orderNow(caller: CommandCaller, body: OrderNowBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const place = { companyId: body.companyId, siteId: body.siteId, partyId: body.supplierId }
  assertMay(context, PURCHASING_MANAGE, place, 'Supplier')
  if (body.how !== 'LATER') assertMay(context, PURCHASING_SEND, place, 'Supplier')
  const { result } = await command(caller, { name: 'purchasing.orderNow', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const today = await companyDay(tx, body.companyId, tools.now)
    if (body.needDate < today) throw new ValidationError('The day it is needed is past: pick today or later.', [{ path: 'body/needDate', ...inWords('Today or later.', 'Oggi o un giorno dopo.') }], 'Il giorno in cui serve è passato: scegli oggi o un giorno dopo.')
    const site = await tx.site.findUnique({ where: { id: body.siteId }, select: SITE_COLUMNS })
    if (!site || site.companyId !== body.companyId) throw new NotFoundError('Site not found.')
    if (site.status !== 'ACTIVE') throw new InvalidStateError('The site is archived: nothing is delivered there.', 'La sede è archiviata: lì non si consegna niente.')
    const wrongContact = await contactProblems(tools, body.supplierId, body.contactId)
    if (wrongContact.length > 0) throw new ValidationError(wrongContact[0]!.message, wrongContact)

    // ---- the things of the list, at the versions the person read ----
    const listed = body.lines.flatMap((line, index) => (line.request ? [{ ...line.request, supplierId: body.supplierId, index }] : []))
    body.lines.forEach((line, index) => {
      if (!line.request && !line.itemId) throw new ValidationError('Name the thing to order.', [{ path: `body/lines/${index}/itemId`, message: 'Required.' }], 'Scegli la cosa da ordinare.')
      const whole = wholeAround(line.quantity, line.uom)
      if (whole) throw new ValidationError('This is ordered only whole.', [{ path: `body/lines/${index}/quantity`, ...inWords(`Only whole ones: ${[whole.less, whole.more].filter((one) => one !== '0').join(' or ')}.`, `Solo numeri interi: ${[whole.less, whole.more].filter((one) => one !== '0').join(' o ')}.`) }], 'Questo si ordina solo intero.')
    })
    const byHand = body.lines.flatMap((line) => (line.request ? [] : [{ siteId: body.siteId, itemId: line.itemId!, itemColourId: line.itemColourId ?? null }]))
    await lockRequests(tools, context.tenantId, listed, byHand)
    const built = listed.length === 0 ? [] : await resolveRequests(tx, actorOf(context), { requests: listed }, oneDay(today))
    if (built.some((entry) => entry.companyId !== body.companyId || entry.siteId !== body.siteId)) throw new ValidationError('One order goes to one site: order the things of the other site from there.', [{ path: 'body/siteId', ...inWords('Not the site of every thing.', 'Non è la sede di tutte le cose.') }], 'Un ordine va a una sola sede: ordina dall’altra sede le cose che servono lì.')
    assertMayBuy(context, listed, built)
    const passed = await passDraftHolds(tools, context, built.map((entry, at) => ({ built: entry, path: `body/lines/${listed[at]!.index}` })), body.override, [], await justOrdered(tools, context, byHand))

    const lines = body.lines.map((line, index): DraftLine => {
      const at = listed.findIndex((entry) => entry.index === index)
      const entry = at < 0 ? null : built[at]!
      const own = entry ? draftLineOf(entry, `body/lines/${index}`, { requestId: entry.id, kind: entry.kind, refId: entry.refId, asked: { quantity: entry.quantity, uom: entry.uom } }, passed.passing) : null
      return {
        key: own?.key ?? `hand:${index}`,
        ...place,
        supplierId: body.supplierId,
        itemId: own?.itemId ?? line.itemId!,
        itemColourId: own ? own.itemColourId : (line.itemColourId ?? null),
        quantity: line.quantity,
        uom: line.uom,
        needDate: body.needDate,
        // Left out: the price on record (in the unit read, else the line's own default); null: none, "as agreed".
        unitPrice: line.unitPrice === null ? '0' : (line.unitPrice ?? (own && own.uom === line.uom ? own.unitPrice : null)),
        supplierArticleCode: own?.supplierArticleCode ?? null,
        supplierColourCode: own?.supplierColourCode ?? null,
        requirement: own?.requirement ?? null,
        audit: own?.audit ?? { byHand: true },
      }
    })
    const { orders, made } = await draftLines(tools, context, lines, [{ supplierId: body.supplierId, siteId: body.siteId, purchaseOrderId: null }], 'purchasing.orderNow', {
      standingPassed: passed.standingPassed,
      source: built.some((entry) => entry.kind !== 'ASKED') ? 'PLAN' : 'OFFICE',
      header: { requestedDate: body.needDate, note: body.note ?? null, ...(body.contactId === undefined ? {} : { contactId: body.contactId }) },
    })
    const order = orders[0]!
    await markConverted(tools, context, built.filter((entry) => entry.kind === 'ASKED'), made, { quiet: body.how !== 'LATER' })
    if (built.length > 0) {
      tools.emit({
        type: 'purchase_requests.converted',
        subject: order.id,
        companyId: body.companyId,
        siteId: body.siteId,
        payload: { purchaseOrderId: order.id, number: order.number, created: true, requests: built.length, fromPlan: built.filter((entry) => entry.kind === 'PLAN').length, fromReorder: built.filter((entry) => entry.kind === 'REORDER').length },
      })
    }
    if (body.how === 'LATER') return { order: headOf((await readOrder(tx, order.id))!), going: null, waitsForYes: null, chat: null }
    return letItGo(tools, context, order.id, body.how, body.override)
  })
  return result
}

/** purchasing.send: a draft that waits under "Ordered" goes, with the same seconds for an Undo. */
export async function goNow(caller: CommandCaller, orderId: string, body: { readonly version: number; readonly how: GoingHow; readonly override?: OverrideInput | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  return onOrder(caller, order, { name: 'purchasing.goNow', idempotencyKey, input: { orderId, ...body }, version: body.version }, async (tools, current) => {
    if (current.status !== 'DRAFT') throw new InvalidStateError(`${current.number} is no draft any more: read it again.`, `${current.number} non è più una bozza: rileggilo.`)
    // An order written for goods that are here goes as that and as nothing else; no other order does.
    if (body.how !== GOODS_ARE_HERE) await refuseAsNewOrder(tools.tx, current)
    else if ((await goodsHereOf(tools.tx, current.id)).length === 0) throw new InvalidStateError(`The goods of ${current.number} are not here: send it to the supplier.`, `La merce di ${current.number} non è qui: manda l’ordine al fornitore.`)
    return letItGo(tools, context, current.id, body.how, body.override)
  })
}

const BACK_REASON = 'Taken back right after the press.'

/** purchasing.manage: the Undo of an order that did not go yet (see the module comment). */
export async function orderBack(caller: CommandCaller, orderId: string, body: { readonly back: OrderBack }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await officeOrder(caller, orderId, PURCHASING_MANAGE)
  const { result } = await command(caller, { name: 'purchasing.orderBack', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    // The row and its version first: the worker sends only the version it was told, so exactly one of the two happens.
    const { count } = await tx.purchaseOrder.updateMany({ where: { id: seen.id, status: 'DRAFT' }, data: { version: { increment: 1 } } })
    if (count !== 1) refuseWhatStands([orderLeftStands(seen)])
    const order = (await readOrder(tx, seen.id))!
    let things = 0
    if (body.back === 'LIST') {
      const open = (await readLines(tx, order.id)).filter((line) => !isCancelledLine(line))
      things = open.length
      const { removed, cancelled, reopened } = await removeLines(tools, order, open.map((line) => line.id), { cancelOlder: { actorId: context.actorId } })
      if (reopened.length > 0) assertEveryPartyAt(actorOf(context), PURCHASING_MANAGE, order)
      await linesChanged(tools, order, { removed: open.length }, { action: 'purchasing.orderBack', before: { lines: [...removed, ...cancelled].map((line) => ({ lineId: line.id, line: lineAudit(line) })) }, after: { reopenedRequirementIds: reopened } })
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: BACK_REASON }, select: { id: true } })
      tools.audit({ action: 'purchasing.cancel', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, reason: BACK_REASON, before: { status: 'DRAFT' }, after: { status: 'CANCELLED', revokedLinkIds: [], reopenedRequirementIds: reopened, outboundId: null } })
      tools.emit({ type: 'purchase_order.cancelled', subject: order.id, companyId: order.companyId, siteId: order.siteId, payload: { purchaseOrderId: order.id, number: order.number, from: 'DRAFT', revokedLinkIds: [], outboundId: null } })
    }
    // The worker reads this row too: a draft that changed for another reason is said to its person, one taken back is not.
    tools.audit({ action: ORDER_BACK_ACTION, recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { status: 'DRAFT' }, after: { back: body.back, things } })
    return { order: headOf((await readOrder(tx, order.id))!), back: body.back, things }
  })
  return result
}

/** The audit rows of a press and of an Undo (./going looks for them). */
export const ORDER_GOING_ACTION = 'purchasing.orderGoing'
export const ORDER_BACK_ACTION = 'purchasing.orderTakenBack'
