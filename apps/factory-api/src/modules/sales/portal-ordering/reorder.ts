import type { FastifyInstance, FastifyRequest } from 'fastify'
import { inWords, InvalidStateError, NotFoundError, said, saidInOne, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { ownDesignPlan, reorderPlan, type ReorderPlan } from '@nexus/factory-domain/sales/portal-ordering/reorder'
import { priceShown } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import { countedPrices, linesAsCounted } from '../order-price/counted'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { portalReader, type PortalReader } from '../portal-orders/access'
import { portalWriter } from './writer' // od-s s.2: the draft's reads and its 409 through the portal's writer
import { factsOf, namedStyleOf, readCatalogue, type CustomerCatalogue } from './catalogue'
import { addLinesInCommand, draftChanged, ownNumberWords, ownRequest, pricesFor, requestView, type NewLine } from './requests'
// B-CP-075: who saved the draft, and a 409 that names the colleague who changed it meanwhile.
import { staleDraftError } from './requests'
import { StaleVersionError } from '../../../core/command'
import { markEdited } from './store'
import { dayText, readRequest } from './store'
// B-TH-304: the customer's own order numbers in the catalogue door (pick A).
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { companyDay } from '../../../core/zones'

/**
 * Reorder a past order (B-W2b-190, SAL-072; design portal.customer.neworder "Reorder a past order": "Past orders (your
 * PO, date, pieces); pick one or some lines", "Notices per line", "Add selected lines to the draft").
 *
 *   GET  /portal/reorder/orders                   the party's past orders of the portal's company (not cancelled):
 *                                                 their PO first, our number, date, lines, pieces; newest first
 *   GET  /portal/reorder/orders/:orderId          its lines as they would be copied today: the sizes kept, today's
 *                                                 price beside the order's (price grain), and every difference in words
 *                                                 (factory-domain sales/portal-ordering reorderPlan), the colours to
 *                                                 choose instead of a discontinued one
 *   POST /portal/order-requests/:id/reorder       the chosen lines (all addable ones when none is named) into the draft
 *                                                 at today's prices, each naming the order line it came from; a line
 *                                                 with a discontinued colour goes in only with another colour chosen;
 *                                                 a style and colour the draft has already takes the sizes it lacked
 */

const LIST_MAX = 200

export async function pastOrders(app: FastifyInstance, request: FastifyRequest, query: { readonly q?: string | undefined }) {
  const reader = portalReader(app, request)
  const q = query.q?.trim()
  // owr-s2-9 (the portal series wall): the search finds the customer's OWN number ("12", "#12", exactly) or its PO — never the
  // office's series (a search by SO- would tell the office's count).
  const own = q ? /^#?(\d{1,9})$/.exec(q) : null
  const rows = await request.withClient((client) =>
    client.salesOrder.findMany({
      where: {
        companyId: reader.session.company.id,
        status: { not: 'CANCELLED' },
        ...(q ? { OR: [...(own ? [{ customerSeq: Number(own[1]) }] : []), { customerRef: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      select: { id: true, number: true, customerRef: true, orderDate: true, status: true, customerSeq: true /* B-TH-304 */, lines: { where: { takenOut: false }, select: { kind: true, quantity: true } } },
      orderBy: [{ orderDate: 'desc' }, { id: 'asc' }],
      take: LIST_MAX,
    }),
  )
  return {
    orders: rows.map((row) => ({
      id: row.id,
      // owr-s2-9 (the portal series wall): never the office's SO- series — the customer's own number words ("Your order 12"), else its PO.
      number: ownNumberWords(row.customerSeq, row.customerRef),
      // B-TH-304 (pick A, plan §0.5): the customer's own number ("Your order 12"): the portal draws it, never the office's series.
      yourNumber: customerNumberOf('ORDER', row.customerSeq),
      customerRef: row.customerRef,
      orderDate: dayText(row.orderDate),
      lines: row.lines.length,
      pieces: row.lines.reduce((sum, line) => sum + line.quantity, 0),
    })),
  }
}

/** owr-s2-9 (the portal series wall): ONE rule, now in ./requests.ts (owr-s2-9b: the request record reads it too); kept here by name. */
export { ownNumberWords } from './requests'

async function orderLinesOf(request: FastifyRequest, reader: PortalReader, orderId: string) {
  if (!isUuid(orderId)) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  const order = await request.withClient((client) =>
    client.salesOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        companyId: true,
        number: true,
        customerRef: true,
        orderDate: true,
        status: true,
        customerSeq: true, // B-TH-304
        lines: { where: { takenOut: false }, select: { id: true, seq: true, kind: true, styleId: true, colourwayId: true, styleRevisionId: true, unitPrice: true, priceToFollow: true, netAmount: true, description: true, sizes: { select: { size: true, quantity: true } } }, orderBy: { seq: 'asc' } },
      },
    }),
  )
  if (!order || order.companyId !== reader.session.company.id || order.status === 'CANCELLED') throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  const revisionIds = [...new Set(order.lines.flatMap((line) => (line.styleRevisionId ? [line.styleRevisionId] : [])))]
  const revisions = revisionIds.length === 0 ? new Map<string, number>() : await reader.inTenant(async (db) => new Map((await db.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true } })).map((row) => [row.id, row.revision])))
  // W2b-5 (B-W2b-280): a fee is not reordered: the past order shows its goods lines only.
  // The prices of then are the ones the customer knows: never one that our own second person has not said yes to.
  const counted = (await reader.inTenant((db) => countedPrices(db, [order.id]))).get(order.id)
  return { order: { ...order, lines: linesAsCounted(order.lines.filter(isGoodsLine), counted) }, revisions }
}

type OrderLines = Awaited<ReturnType<typeof orderLinesOf>>

function planOf(line: OrderLines['order']['lines'][number], revisions: OrderLines['revisions'], catalogue: CustomerCatalogue, seesPrices: boolean, colourwayId?: string): ReorderPlan {
  const past = {
    kind: line.kind,
    unitPrice: line.priceToFollow ? null : line.unitPrice.toString(),
    revision: line.styleRevisionId ? (revisions.get(line.styleRevisionId) ?? null) : null,
    sizes: line.sizes.filter((size) => size.size !== null && size.quantity > 0).map((size) => ({ size: size.size!, quantity: size.quantity })),
  }
  const own = catalogue.own.get(line.styleId) // Session 2 PR 2 (N5): the customer's own design, not offered today: copied as a described row
  if (own) {
    const colour = own.colourways.find((entry) => entry.id === (colourwayId ?? line.colourwayId))
    return ownDesignPlan(past, { name: colour?.name ?? '', active: colour?.available ?? false })
  }
  return reorderPlan(past, factsOf(catalogue, line.styleId, colourwayId ?? line.colourwayId), seesPrices)
}

export async function pastOrder(app: FastifyInstance, request: FastifyRequest, orderId: string) {
  const reader = portalReader(app, request)
  const { order, revisions } = await orderLinesOf(request, reader, orderId)
  const catalogue = await reader.inTenant(async (db) => readCatalogue(db, { companyId: order.companyId, partyId: reader.session.partyId, day: await companyDay(db, order.companyId, appClock(app).now()), styleIds: order.lines.map((line) => line.styleId), locale: reader.locale }))
  return {
    // owr-s2-9 (the portal series wall): `number` is the customer's own number words, never the office's series.
    order: { id: order.id, number: ownNumberWords(order.customerSeq, order.customerRef), yourNumber: customerNumberOf('ORDER', order.customerSeq) /* B-TH-304 */, customerRef: order.customerRef, orderDate: dayText(order.orderDate) },
    lines: order.lines.map((line) => {
      const plan = planOf(line, revisions, catalogue, reader.seesPrices)
      const facts = factsOf(catalogue, line.styleId, line.colourwayId)
      const style = namedStyleOf(catalogue, line.styleId)
      return {
        orderLineId: line.id,
        seq: line.seq,
        style: { id: line.styleId, code: catalogue.codes.get(line.styleId)?.code ?? '', name: catalogue.codes.get(line.styleId)?.name ?? '' },
        colourway: { id: line.colourwayId, code: catalogue.colourways.get(line.colourwayId)?.code ?? '', name: catalogue.colourways.get(line.colourwayId)?.name ?? '' },
        sizesOrdered: line.sizes.filter((size) => size.size !== null).map((size) => ({ size: size.size!, quantity: size.quantity })),
        sizes: [...plan.sizes],
        pieces: plan.sizes.reduce((sum, size) => sum + size.quantity, 0),
        unitPriceThen: asMoney('price', line.priceToFollow ? null : (priceShown(line.unitPrice.toString()) as string | null)),
        priceNow: asMoney('price', facts?.priceNow ? priceShown(facts.priceNow) : null),
        addable: plan.addable,
        needsColour: plan.needsColour,
        colours: plan.needsColour && style ? style.colourways.filter((entry) => entry.available).map((entry) => ({ id: entry.id, code: entry.code, name: entry.name })) : [],
        notices: [...plan.notices],
      }
    }),
    seesPrices: reader.seesPrices,
  }
}

export interface ReorderBody {
  readonly version: number
  readonly orderId: string
  /** The lines to copy (another colour for a discontinued one); none: every addable line. */
  readonly lines?: readonly { readonly orderLineId: string; readonly colourwayId?: string | undefined }[] | undefined
}

/**
 * owr-s2-2 P4 ("Remake of order N" in the draft's subject; ../../../../../../packages/factory-domain sales/portal-ordering/remake.ts):
 * POST /portal/order-requests/:requestId/remake { version, yourNumber } — the customer's OWN order with that number (the partner read:
 * row-level security by party, the portal's company; a cancelled order is not one) copied into the draft with today's past-order copy
 * (`reorderInto`, every line), which links it (the copied lines name their order lines: the request's `remakeOf`). Another customer's
 * order, or a number the customer has no order for: "Order not found." (the words of an unknown id).
 */
export async function remakeInto(app: FastifyInstance, request: FastifyRequest, requestId: string, body: { readonly version: number; readonly yourNumber: number }, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const order = await request.withClient((client) => client.salesOrder.findFirst({ where: { companyId: reader.session.company.id, customerSeq: body.yourNumber, status: { not: 'CANCELLED' } }, select: { id: true } }))
  if (!order) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  return reorderInto(app, request, requestId, { version: body.version, orderId: order.id }, idempotencyKey)
}

export async function reorderInto(app: FastifyInstance, request: FastifyRequest, requestId: string, body: ReorderBody, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const writer = portalWriter(app, request)
  const row = await ownRequest(writer, requestId)
  if (row.status !== 'DRAFT') throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
  const { order, revisions } = await orderLinesOf(request, reader, body.orderId)
  const catalogue = await reader.inTenant(async (db) => readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day: await companyDay(db, row.companyId, appClock(app).now()), styleIds: order.lines.map((line) => line.styleId), locale: reader.locale }))
  const issues: Issue[] = []
  const chosen = body.lines ?? order.lines.map((line) => ({ orderLineId: line.id, colourwayId: undefined }))
  const lines: NewLine[] = []
  const skipped: { orderLineId: string; seq: number; notices: ReorderPlan['notices'] }[] = []
  for (const [index, pick] of chosen.entries()) {
    const line = order.lines.find((entry) => entry.id === pick.orderLineId)
    if (!line) {
      issues.push({ path: `body/lines/${index}/orderLineId`, ...inWords('Not a line of this order.', 'Questa riga non è di questo ordine.') })
      continue
    }
    const colour = pick.colourwayId && pick.colourwayId !== line.colourwayId ? pick.colourwayId : undefined
    if (colour && catalogue.colourways.get(colour)?.styleId !== line.styleId) {
      issues.push({ path: `body/lines/${index}/colourwayId`, ...inWords('Not a colour of this style.', 'Questo modello non ha questo colore.') })
      continue
    }
    const plan = planOf(line, revisions, catalogue, reader.seesPrices, colour)
    if (!plan.addable) {
      if (body.lines) issues.push({ path: `body/lines/${index}`, message: saidInOne(plan.notices.map((notice) => said(notice.words.en, notice.words.it))) })
      else skipped.push({ orderLineId: line.id, seq: line.seq, notices: plan.notices })
      continue
    }
    lines.push({ styleId: line.styleId, colourwayId: colour ?? line.colourwayId, sizes: plan.sizes, note: null, sourceOrderLineId: line.id, ...(catalogue.own.has(line.styleId) ? { ownDesign: true } : {}) })
  }
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  if (lines.length === 0) throw new ValidationError('No line of this order can be copied today.', skipped.flatMap((entry) => entry.notices.map((notice) => ({ path: `lines/${entry.seq}`, ...inWords(notice.words.en, notice.words.it) }))))
  const prices = pricesFor(lines, catalogue, reader.seesPrices)
  const { result } = await commandOn(app, request, { name: 'portalOrdering.reorder', idempotencyKey, input: { requestId, ...body }, record: { type: 'PortalOrderRequest', id: row.id, expectedVersion: body.version } }, async (tools) => {
    const current = await readRequest(tools.tx, row.id)
    if (current?.status !== 'DRAFT') throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
    const outcome = await addLinesInCommand(tools, row, lines, prices, reader.session.userId, true)
    await markEdited(tools.tx, row.id, reader.session.userId, tools.now) // B-CP-075
    tools.audit({
      recordType: 'PortalOrderRequest',
      recordId: row.id,
      companyId: row.companyId,
      after: { reorderOf: order.id, added: outcome.added, merged: outcome.merged, kept: outcome.kept, lines: lines.map((line) => ({ sourceOrderLineId: line.sourceOrderLineId, colourwayId: line.colourwayId, sizes: line.sizes, unitPriceShown: markMoney('price', prices.get(`${line.styleId}|${line.colourwayId}`) ?? null) })) },
    })
    draftChanged(tools, row) // B-CP-071
    return outcome
  }).catch(async (error: unknown) => {
    throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error // B-CP-075
  })
  return { ...(await requestView(writer, await ownRequest(writer, requestId))), added: result.added.length, merged: [...result.merged], kept: [...result.kept], skipped: skipped.map((entry) => ({ ...entry, notices: [...entry.notices] })) }
}
