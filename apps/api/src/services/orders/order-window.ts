/**
 * The order window: ONE read for the whole app (Needs you, All orders, Outbound, Messages, Today, Buyers). It answers what the
 * window shows when it opens: the order, why it waits, its steps, what each button may do and why not, the buyer, the parcels,
 * all sizes with their stock, the papers, the returns and the notes. The chat and the history open with their own read.
 *
 * Nothing is decided here: the reasons are order-needs.ts, the buttons are the panel's beside a chat (messages/order-panel.ts
 * `actionsOf`), the row is the list's (all-orders.ts), the money is Insights' (order-money.ts). READ ONLY.
 */
import { languageName } from '@nexus/shared/message-language'
import type { Tone } from '@nexus/shared/messages'
import { needsOf, type Need } from '@nexus/shared/order-needs'
import type { OrderWindowData, WindowActions, WindowBuyer, WindowParcel, WindowPapers, WindowReturn, WindowStep } from '@nexus/shared/orders'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { logger } from '../../utils/logger.js'
import { MissingBusinessIdentityError, requireInvoiceIdentity } from '../business-identity.service.js'
import { DEFAULT_VAT } from '../fiscal-paper.js'
import { invoiceVat, takesLineVat } from '../fiscal-place.js'
import { INVOICE_ORDER_SELECT, isCompanyOrder, whyNoInvoice } from '../invoice-refusal.js'
import { blockedBy, buyerIds } from '../customers/buyer-decision.js'
import { taxMissing } from '../customers/tax-data.js'
import { languageOf } from '../messages/automation/facts.js'
import { actionsOf, loadPanelOrder } from '../messages/order-panel.js'
import { colourOfVariant, sizeStock } from '../messages/size-stock.js'
import { ownEmail, shownName } from '../messages/thread-rules.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { paidLabelOf } from '../numbers/cancelled-labels.js'
import { lineProducts } from '../supply/inbound-line-product.js'
import { userNames } from '../supply/inbound-user-names.js'
import { amazonShipsOrder, askFirst, hasLeftOrder, type FactOrderRow, statusSeen } from './order-facts.js'
import { carrierOf, rowsOf } from './all-orders.js'
import { sizeChangeView } from './change-size/change-size.service.js'
import { paidOf } from './line-money.js'
import { linesOfOrder, verbsFor } from './needs-you.js'
import { buyerGap, keptWords, noNameWords, paperBuyerOf, streetOf } from './paper-buyer.js'
import { shipToOf } from './ship-to.js'
import { REAL_RETURN, restOfId } from '../returns/rest-of-refund.js'

const SIZES_MAX = 3
const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
const MORE = {
  ...INVOICE_ORDER_SELECT,
  paidAt: true, deliveredAtSource: true, shippedAt: true, deliveredAt: true, codiceFiscale: true,
  shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'asc' }, select: { id: true, status: true, trackingNumber: true, trackingUrl: true, trackingCarrier: true, carrierCode: true, labelPrintedAt: true, shippedAt: true, deliveredAt: true, heldReason: true, costCents: true, warehouse: { select: { code: true } }, items: { select: { quantity: true } } } },
  returns: { orderBy: { createdAt: 'desc' }, select: { id: true, rmaNumber: true, channelData: true, status: true, refundStatus: true, reason: true, createdAt: true, currencyCode: true, items: { select: { sku: true, quantity: true } }, refunds: { select: { amountCents: true, channelStatus: true, creditNote: { select: { creditNoteNumber: true, issuedAt: true, amountCents: true, currencyCode: true } } } } } },
  notes: { orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], select: { id: true, body: true, pinned: true, authorUserId: true, createdAt: true } },
  fiscalInvoice: { select: { invoiceNumber: true, issuedAt: true, words: true } }, messageRuleRuns: { where: { kind: { in: ['SIZE_CHECK', 'ADDRESS_CHECK'] }, state: 'SENT' }, orderBy: { createdAt: 'asc' }, take: 1, select: { kind: true, answeredAt: true, messages: { where: { status: 'SENT' }, take: 1, select: { sentAt: true } } } },
} satisfies Prisma.OrderSelect
type More = Prisma.OrderGetPayload<{ select: typeof MORE }>

const PARCEL_WORDS: Record<string, { words: string; tone: Tone }> = {
  DRAFT: { words: 'Not packed', tone: 'neutral' }, READY_TO_PICK: { words: 'To pick', tone: 'neutral' }, PICKED: { words: 'Picked', tone: 'neutral' }, PACKED: { words: 'Packed', tone: 'info' }, LABEL_PRINTED: { words: 'Label printed', tone: 'info' }, ON_HOLD: { words: 'On hold', tone: 'warning' },
  SHIPPED: { words: 'Has left', tone: 'info' }, IN_TRANSIT: { words: 'On the way', tone: 'info' }, DELIVERED: { words: 'Delivered', tone: 'success' }, RETURNED: { words: 'Came back', tone: 'warning' },
}
const RETURN_WORDS: Record<string, { words: string; tone: Tone }> = {
  REQUESTED: { words: 'Asked', tone: 'warning' }, AUTHORIZED: { words: 'Agreed', tone: 'info' }, IN_TRANSIT: { words: 'On the way back', tone: 'info' }, RECEIVED: { words: 'Here, to check', tone: 'warning' }, INSPECTING: { words: 'Being checked', tone: 'info' }, RESTOCKED: { words: 'Back in stock', tone: 'success' }, REFUNDED: { words: 'Paid back', tone: 'success' }, REJECTED: { words: 'Refused', tone: 'neutral' }, SCRAPPED: { words: 'Thrown away', tone: 'neutral' },
}
const iso = (at: Date | null | undefined) => at?.toISOString() ?? null

/** The size the buyer asked for, while that question stands open. */
const wantedSize = (needs: readonly Need[]): string | null => needs.find((need) => need.kind === 'WANTS_SIZE')?.verbs.find((verb) => verb.id === 'change_size')?.about ?? null

/** Ordered → (paid) → (asked → answer) → label → shipped → delivered; what a person has to do now is `current`. Pure. */
export function stepsOf(order: Pick<FactOrderRow, 'status' | 'purchaseDate' | 'createdAt' | 'cancelledAt' | 'channel' | 'fulfillmentMethod' | 'mcfShipments' | 'shipments'>, more: Pick<More, 'paidAt' | 'shippedAt' | 'deliveredAt' | 'deliveredAtSource' | 'shipments' | 'messageRuleRuns'>, wants: string | null = null, notPaid = order.status === 'AWAITING_PAYMENT'): WindowStep[] {
  const step = (id: string, label: string, at: Date | null | undefined, done: boolean, note?: string): WindowStep => ({ id, label, state: done ? 'done' : 'todo', at: iso(at), ...(note ? { note } : {}) })
  const first = step('placed', 'Ordered', order.purchaseDate ?? order.createdAt, true)
  if (order.status === 'CANCELLED') return [first, step('cancelled', 'Cancelled', order.cancelledAt, true)]
  const left = hasLeftOrder(order as FactOrderRow)
  const run = more.messageRuleRuns[0]
  const shippedAt = more.shipments.map((s) => s.shippedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? more.shippedAt
  const labelAt = more.shipments.map((s) => s.labelPrintedAt).find(Boolean)
  // A delivery date Nexus guessed is no fact.
  const deliveredAt = more.deliveredAtSource === 'HEURISTIC_FBA_3D' ? null : more.deliveredAt
  const steps = [
    first, ...(notPaid ? [step('paid', 'Paid', null, false)] : []),
    ...(run ? [step('asked', run.kind === 'SIZE_CHECK' ? 'Size asked' : 'Address asked', run.messages[0]?.sentAt, true), wants && !left ? step('answer', `Wants ${wants}`, run.answeredAt, false) : step('answer', 'Answer', run.answeredAt, !!run.answeredAt || left)] : []),
    // Amazon packs it, or it left without a label of ours: there was no such step.
    ...(amazonShipsOrder(order as FactOrderRow) || (left && !labelAt) ? [] : [step('label', 'Label', labelAt, !!labelAt || left)]),
    step('shipped', 'Shipped', shippedAt, left), step('delivered', 'Delivered', deliveredAt, statusSeen({ ...order, deliveredAt: more.deliveredAt }) === 'DELIVERED' || !!deliveredAt),
  ]
  const now = steps.find((s) => s.state === 'todo')
  if (now) now.state = 'current'
  return steps
}

/** What each button may do for this person, and why it is grey. */
function buttons(input: { panel: ReturnType<typeof actionsOf>; order: FactOrderRow; needs: readonly Need[]; viewer: Viewer; papers: WindowPapers; hasSize: boolean; sizeHeld: string | null }): WindowActions {
  const { panel, order, viewer, papers } = input
  const free = { held: null as string | null }
  const right = (name: string, state: { held: string | null }) => (viewer.can(name) ? state : { held: NO_RIGHT })
  const left = hasLeftOrder(order)
  const amazon = amazonShipsOrder(order)
  const blocked = input.needs.some((n) => n.kind === 'BLOCKED_BUYER')
  return {
    hold: right('outbound.manage', panel.hold), release: right('outbound.manage', panel.release), ship_anyway: right('outbound.manage', blocked ? free : { held: 'Nobody blocked this buyer.' }),
    // An order that is over says so first; the switch of the server is the last reason.
    change_size: right('orders.edit', amazon ? { held: 'Amazon ships this order: nobody can change it.' } : left ? { held: 'The parcel has left.' } : order.status === 'CANCELLED' ? { held: 'This order is cancelled.' } : { held: input.hasSize ? input.sizeHeld : 'Nothing in this order has a size.' }),
    address: right('orders.edit', panel.address), cancel: right('orders.cancel', panel.cancel), refund: right('orders.refund', panel.refund), return: right('returns.process', panel.return), invoice: papers.invoice ? free : right('orders.edit', { held: papers.invoiceHeld }),
    write: right('messages.send', free),
  }
}

/** The lines say 200, the total 195: what the buyer got off, and what they paid for shipping. */
function betweenOf(more: More): OrderWindowData['between'] {
  const { discount, shipping, other, notes } = paidOf(more)
  return notes.includes('NO_TOTAL') ? null : { discount, shipping, other }
}

/** In the trash nothing can be done with it, only "Put back". */
function trashed(inTrash: boolean, input: Parameters<typeof buttons>[0]): WindowActions {
  const all = buttons(input)
  return inTrash ? Object.fromEntries(Object.keys(all).map((id) => [id, { held: 'This order is in the trash. Put it back first.' }])) as WindowActions : all
}

async function buyerOf(order: FactOrderRow, more: More): Promise<WindowBuyer> {
  const to = shipToOf(order)
  // Amazon hides who its buyers are: two of its orders can never be called "the same buyer".
  const known = order.channel !== 'AMAZON' && !!order.customer
  const root = order.customer?.joinedInto ?? order.customer
  const ids = known ? await buyerIds(root!.id) : []
  // The parcel of a swap is no order of its own.
  const others: Prisma.OrderWhereInput = { customerId: { in: ids }, id: { not: order.id }, deletedAt: null, channel: { not: 'AMAZON' }, replacesReturnId: null }
  const [otherOrders, otherReturns, blocks] = await Promise.all([known ? prisma.order.count({ where: others }) : null, known ? prisma.return.count({ where: { order: others, ...REAL_RETURN } }) : null, root?.manualReviewState === 'REJECTED' ? blockedBy([root.id]) : null])
  const block = root && blocks?.get(root.id)
  const company = isCompanyOrder(order)
  const tax = { partitaIva: order.partitaIva ?? order.customer?.partitaIva ?? null, codiceFiscale: more.codiceFiscale ?? order.customer?.codiceFiscale ?? null, codiceDestinatario: order.codiceDestinatario ?? order.customer?.codiceDestinatario ?? null, pecEmail: order.pecEmail ?? order.customer?.pecEmail ?? null }
  return {
    id: known ? root!.id : null, name: to.name ?? shownName(order.customerName), email: order.channel === 'AMAZON' ? null : ownEmail(order.customerEmail), phone: to.phone, country: to.countryCode, addressChanged: to.edited, language: languageName(languageOf(order)), otherOrders, otherReturns, company,
    address: [to.company, to.line1, to.line2, [to.postalCode, to.city, to.state].filter(Boolean).join(' ')].filter((x): x is string => !!x),
    decision: block ? { id: 'BLOCKED', words: block.words, tone: 'danger' } : root?.manualReviewState === 'REJECTED' ? { id: 'OLD_MARK', words: 'Marked Rejected in the past. Nobody noted by whom', tone: 'warning' } : root?.manualReviewState === 'PENDING' ? { id: 'CHECK', words: 'Check before you ship', tone: 'warning' } : root?.manualReviewState === 'APPROVED' ? { id: 'SAFE', words: 'Safe', tone: 'success' } : null,
    // The invoice reads the order, not the buyer: what only the buyer has is shown, and still waits to be saved on the order. The parcel of a swap has no invoice: nothing is missing.
    tax: { ...tax, missing: order.replacesReturnId ? [] : taxMissing(more, company) },
  }
}

const parcelOf = (s: More['shipments'][number], seesMoney: boolean): WindowParcel => ({
  id: s.id, ...(PARCEL_WORDS[s.status] ?? { words: s.status.toLowerCase().replace(/_/g, ' '), tone: 'neutral' as Tone }), carrier: carrierOf(s), tracking: s.trackingNumber, trackingUrl: s.trackingUrl, warehouse: s.warehouse?.code ?? null,
  pieces: s.items.reduce((n, i) => n + i.quantity, 0), labelAt: iso(s.labelPrintedAt), shippedAt: iso(s.shippedAt), deliveredAt: iso(s.deliveredAt), heldReason: s.status === 'ON_HOLD' ? s.heldReason ?? 'No reason written' : null, ...(seesMoney ? { costCents: s.costCents } : {}),
})
/** `all` = every row of the order: the rest of a refund is no second return, its money stands on the return it belongs to. */
const returnOf = (r: More['returns'][number], all: More['returns']): WindowReturn => {
  const paid = [r, ...all.filter((x) => restOfId(x) === r.id)].flatMap((x) => x.refunds).filter((f) => f.channelStatus === 'POSTED').reduce((sum, f) => sum + f.amountCents, 0)
  return { id: r.id, number: r.rmaNumber, ...(RETURN_WORDS[r.status] ?? { words: r.status.toLowerCase(), tone: 'neutral' as Tone }), at: r.createdAt.toISOString(), reason: r.reason, paidBackCents: paid || null, currency: r.currencyCode, items: r.items.map((i) => ({ sku: i.sku, quantity: i.quantity })) }
}

/** The buyer on the invoice as it would be now, for the person who types what is missing. */
function invoiceBuyerOf(more: More): WindowPapers['buyer'] {
  const buyer = paperBuyerOf(more)
  return { start: { name: buyer.name ?? '', street: streetOf(buyer), postalCode: buyer.postalCode ?? '', city: buyer.city ?? '', country: buyer.country ?? '' }, typed: more.invoiceBuyer !== null, missing: buyerGap(more) !== null, hint: buyer.name ? null : noNameWords(more.channel) }
}

async function papersOf(order: FactOrderRow, more: More, viewer: Viewer): Promise<WindowPapers> {
  const creditNotes = more.returns.flatMap((r) => r.refunds.flatMap((f) => (f.creditNote ? [{ number: f.creditNote.creditNoteNumber, at: f.creditNote.issuedAt.toISOString(), amountCents: f.creditNote.amountCents, currency: f.creditNote.currencyCode }] : [])))
  const made = more.fiscalInvoice
  const vat = await invoiceVat({ ...more, items: [{}] })
  // An invoice of a marked buyer from before says 22 % where no line has a rate, wherever the parcel went (fiscal-pdf.service.ts).
  const lineVat = takesLineVat(more) ? { usual: vat.why && !(made && vat.kind === 'FISCAL') ? null : DEFAULT_VAT } : null
  if (made) {
    const country = keptWords(made.words)?.buyer.country
    return { invoice: { number: made.invoiceNumber, issuedAt: made.issuedAt.toISOString() }, invoiceHeld: null, lineVat, xml: more.fiscalKind === 'B2B' ? !!more.partitaIva : !!country && country !== 'IT', buyer: null, creditNotes }
  }
  const identity = await requireInvoiceIdentity('the invoice').then(() => null, (error: unknown) => { if (error instanceof MissingBusinessIdentityError) return error.message; throw error })
  return { invoice: null, invoiceHeld: whyNoInvoice(more, await invoiceVat(more)) ?? identity, lineVat, xml: false, buyer: viewer.can('customers.view') ? invoiceBuyerOf(more) : null, creditNotes }
}

/**
 * Another size the buyer asked for in a chat that somebody put aside for some hours: no list waits for it, but the ship queue tells it, and this
 * window must not say "Nothing stops this order" meanwhile. The other reasons of `askFirst` stand in the needs already.
 */
async function wishOf(orderId: string, needs: readonly Need[], by: string | null, now: Date): Promise<Need[]> {
  const told: ReadonlyArray<Need['kind']> = ['WANTS_SIZE', 'BUYER_CANCELS', 'CANCEL_ASKED', 'CANCEL_NOT_SURE', 'CHANGE_NOT_SURE', 'RISKY_BUYER', 'LABEL_PROBLEM']
  if (needs.some((need) => told.includes(need.kind))) return []
  const title = (await askFirst([orderId], now)).get(orderId)
  return title ? [{ kind: 'WANTS_SIZE', chip: 'size', turn: 'YOU', tone: 'warning', title, short: 'Do not ship it yet: the chat was put aside, and nobody answered the buyer', verbs: [], by }] : []
}

/** GET /api/orders/:id/window; null = no such order here. */
export async function orderWindow(orderId: string, viewer: Viewer, now = new Date()): Promise<OrderWindowData | null> {
  const notRead: string[] = []
  const part = <T>(name: string, other: T, work: Promise<T>): Promise<T> => work.catch((error: unknown) => {
    logger.error(`order window: ${name} could not be read`, { orderId, error: error instanceof Error ? error.message : String(error) })
    notRead.push(name)
    return other
  })
  const [found, more, panelOrder] = await Promise.all([rowsOf([orderId], viewer, { now, money: viewer.seesMoney }), prisma.order.findUnique({ where: { id: orderId }, select: MORE }), loadPanelOrder(orderId)])
  const [row, fact] = [found.rows[0], found.facts[0]]
  if (!row || !fact || !more || !panelOrder) return null
  const { order } = fact
  const needs = needsOf(fact.facts, now, found.timeZone).map((need) => ({ ...need, verbs: verbsFor(need.verbs, viewer) }))
  const sized = order.items.filter((i) => i.product && sizeOfVariant(i.product))
  const open = !hasLeftOrder(order) && order.status !== 'CANCELLED'
  // One table per product and colour: two sizes of one jacket are one table with both marked.
  const tables = [...new Map(sized.map((i) => [`${i.product!.parentId ?? i.product!.id} ${colourOfVariant(i.product!) ?? ''}`, i.productId!])).values()].slice(0, SIZES_MAX)
  const want = fact.facts.chat?.wants?.size ?? null
  const [change, buyer, sizes, photos, names] = await Promise.all([
    sizeChangeView(orderId),
    buyerOf(order, more), open && tables.length ? part('the stock of the sizes', [], Promise.all(tables.map((productId) => sizeStock({ productId, orderId, orderedProductIds: order.items.flatMap((i) => i.productId ?? []), wanted: want }))).then((all) => all.flatMap((view) => view ?? []))) : [],
    lineProducts(order.items.map((i) => i.productId)), userNames(more.notes.map((n) => n.authorUserId)),
  ])
  const papers = await papersOf(order, more, viewer)
  const wish = open ? await part('what the buyer asked for', [], wishOf(orderId, needs, row.shipBy?.at ?? null, now)) : []
  const paidLabel = order.status === 'CANCELLED' && viewer.seesMoney ? await part('the label of the cancelled order', null, paidLabelOf(orderId)) : undefined
  return {
    readAt: now.toISOString(), row, lines: linesOfOrder(order, photos), between: betweenOf(more), needs: more.deletedAt ? [] : [...wish, ...needs], inTrash: !!more.deletedAt, steps: stepsOf(order, more, wantedSize(needs), row.payment === 'NOT_PAID'), actions: trashed(!!more.deletedAt, { panel: actionsOf(panelOrder, now), order, needs, viewer, papers, hasSize: sized.length > 0, sizeHeld: change!.held }), buyer,
    chats: viewer.can('messages.view') ? order.buyerThreads.map((t) => ({ id: t.id, ...(t.hasFailed ? { words: 'An answer did not go out', tone: 'danger' as Tone } : t.state === 'TO_ANSWER' ? { words: 'To answer', tone: 'warning' as Tone } : t.state === 'WAITING' ? { words: 'We wait for the buyer', tone: 'neutral' as Tone } : { words: 'Done', tone: 'neutral' as Tone }), lastAt: t.lastAt.toISOString() })) : null,
    parcels: more.shipments.map((s) => parcelOf(s, viewer.seesMoney)), ...(paidLabel === undefined ? {} : { paidLabel }), sizes, sizeChange: change!, papers, returns: more.returns.filter((r) => !restOfId(r)).map((r) => returnOf(r, more.returns)),
    notes: more.notes.map((n) => ({ id: n.id, text: n.body, pinned: n.pinned, by: (n.authorUserId && names.get(n.authorUserId)) || null, at: n.createdAt.toISOString() })), notRead: [...found.notRead, ...notRead],
  }
}
