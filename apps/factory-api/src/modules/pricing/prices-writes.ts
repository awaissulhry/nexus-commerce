import type { FastifyInstance, FastifyRequest } from 'fastify'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { AGREED_WORDS, priceText, samePrice } from '@nexus/factory-domain/pricing/agreed'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
import type { OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import type { BackBody, OfficeLinePriceBody, OwnPriceBody, PriceLineView, TakeFactoryBody } from '@nexus/factory-domain/pricing/contracts'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { isGoodsLine, priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../core/command'
import { NothingChanged } from '../../core/nothing-changed'
import { actorOf } from '../../core/context'
import { serverClock } from '../../core/time'
import { appClock, commandOn } from '../../platform/portal/tasks/clock'
import { NOT_A_PRICE_HOLDER } from '../sales/brand-prices/store'
import { savePortalBrandPrices } from '../sales/brand-prices/portal'
import { assertSees, officeContextOf } from '../sales/orders/access'
import { setsPrices } from '../sales/order-price/read'
import type { TypedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import { typedPricesOf } from '../sales/order-price/with-vat'
import { giveLinePrice, priceIsAsked } from '../sales/order-price/write'
import { applyAmendment } from '../sales/orders/amend'
import { askAgainStep } from '../sales/orders/ask-again' // s2-lines-tabs
import { officeOrder } from '../sales/orders/moves'
import { orderPriceChain } from '../sales/orders/pricing'
import { theirOwnPrices } from '../sales/orders/waiting-changes'
import { changeLine } from '../sales/portal-ordering/requests'
import { portalWriter } from '../sales/portal-ordering/writer'
import { portalReader } from '../sales/portal-orders/access'
import { agreedOrListPrices, orderLineLeathers } from './agreed-or-list'
import { agreedOnBasis } from './on-basis'
import { builtLineOf, buildPriceOrders, ownPriceProblem, portalPricesScope, type BuiltLine, type BuiltOrder, type PricesScope } from './prices'
import { companyDay } from '../../core/zones'
import { groupToday } from '../../core/today'

/**
 * owr-s4-2 steps 2.3–2.4 — THE PRICES SHEET'S WRITES. Each act goes through TODAY'S writer of what it changes, imported, never copied:
 *
 *   POST /portal/pricing/prices/take-factory   "Take the factory price" (one line or many): the factory price of each line becomes the
 *                                              customer's own — DRAFT: the draft line's own writer (portal-ordering requests.ts
 *                                              changeLine, `brandUnitPrice`); SENT: step 2.4 below; ORDER: the customer's price writer
 *                                              (brand-prices portal.ts savePortalBrandPrices). A line with no factory price, or whose
 *                                              own price is it already, is skipped; answers how many were taken.
 *   PUT  /portal/pricing/prices/own            D6 (BASE wave 2, owr-b-8, on main): the customer's own price on a SENT request line —
 *                                              ONLY `brandUnitPrice` (the database lets the partner change that one column while the
 *                                              request is SENT). A draft keeps its own path (the draft's line write); an order keeps
 *                                              savePortalBrandPrices. A refusal of the database is a 409 in today's words ("This
 *                                              request is no longer a draft.").
 *   PUT  /pricing/prices/lines/:lineId         the office types OUR price on an ORDER line: an amendment (orders amend.ts
 *                                              applyAmendment, its after-Confirm rules: a total that goes up asks the customer again),
 *                                              the line's `priceSource` HAND with the agreed price it knew. owb-of-wf4 (walk fix, the
 *                                              Owner 2026-11-30 "Follow the design": prototype sheet.js:110 fprice and rec.js:328
 *                                              lineMay, the office with the price right types our price on a line of ANY life): on a
 *                                              DRAFT or SENT request line it is the line's `handUnitPrice` (ONE office command, the
 *                                              line at the version read, only the line's version moves; the database lets the office
 *                                              change that one column of a SENT line, …_owb_wf4_hand_price_guards). The customer reads
 *                                              it as the factory's price ("special") before Confirm; the Confirm makes it the order
 *                                              line's price (portal-ordering office.ts acceptInCommand: HAND).
 *   POST /pricing/prices/lines/:lineId/back    "Back to the agreed price": the LIVE agreed price now (the one price function, on the
 *                                              order's basis; S4 lead answer 3), `priceSource` AGREED — an amendment when the price
 *                                              moves, else the source alone (audited). owb-of-wf4: on a request line, our price typed
 *                                              by hand goes (`handUnitPrice` null): the line follows the live price again (core.js
 *                                              priceBack → repriceLine).
 *
 * A confirmed line's price moves only by these two office acts (and the amendments of the order page). The office needs orders.manage
 * over the order (the manifest; the amendment checks it again; owb-of-wf4: on a request access.ts assertSees, the confirmed order's
 * right exactly — out of reach "not found", the brand wall) AND the price grain; the portal the price grain and, per act, the right
 * the writer asks (portal.orderDrafts.edit on a draft, portal.salesOrders.ask on a sent request or an order).
 */

export { PRICES_WRITE_WORDS }

/** The orders whose lines may still change (an amendment's states): later, a line keeps its price. */
const LINES_CHANGE: ReadonlySet<string> = new Set(['CONFIRMED', 'IN_PRODUCTION', 'READY'])

/** A refusal of the database's rules (a guard's check_violation), as the API's error mapping reads it. */
function isRuleRefusal(error: unknown): boolean {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  return cause?.originalCode === '23514'
}


// ---- the portal --------------------------------------------------------------------------------------------------------------

/** The customer's own price of SENT request lines (D6): ONE partner command, only `brandUnitPrice`, at each line's version. */
async function writeSentOwnPrices(app: FastifyInstance, request: FastifyRequest, requestId: string, prices: readonly { readonly lineId: string; readonly version: number; readonly price: string | null }[], locale: 'it' | 'en', idempotencyKey?: string): Promise<number> {
  const reader = portalReader(app, request)
  let changed = 0
  try {
    const outcome = await commandOn(app, request, { name: 'portalPricing.ownPrice', idempotencyKey, input: { requestId, prices } }, async (tools) => {
      const { tx } = tools
      // The partner scope: the customer's own request only (another customer's is as unknown as a wrong id).
      const row = await tx.portalOrderRequest.findFirst({ where: { id: requestId, companyId: reader.session.company.id }, select: { id: true, status: true, companyId: true } })
      if (!row) throw new NotFoundError(locale === 'it' ? 'Richiesta non trovata.' : 'Request not found.', 'Richiesta non trovata.')
      if (row.status === 'DRAFT') throw new ConflictError(PRICES_WRITE_WORDS.draftHere[locale])
      if (row.status !== 'SENT') throw new ConflictError(PRICES_WRITE_WORDS.notSent[locale])
      let count = 0
      for (const entry of prices) {
        const line = await tx.portalOrderRequestLine.findFirst({ where: { id: entry.lineId, requestId, removedAt: null }, select: { id: true, version: true, brandUnitPrice: true } })
        if (!line) throw new NotFoundError(AGREED_WORDS.gone[locale])
        if (line.version !== entry.version) throw new ConflictError(AGREED_WORDS.stale[locale])
        const before = line.brandUnitPrice === null ? null : priceText(line.brandUnitPrice.toString())
        const after = entry.price === null ? null : priceText(entry.price)
        if (before === after) continue
        const { count: written } = await tx.portalOrderRequestLine.updateMany({ where: { id: line.id, version: line.version }, data: { brandUnitPrice: after, version: { increment: 1 } } })
        if (written !== 1) throw new ConflictError(AGREED_WORDS.stale[locale])
        tools.audit({ action: 'portalPricing.ownPrice', recordType: 'PortalOrderRequest', recordId: requestId, companyId: row.companyId, before: { lineId: line.id, brandUnitPrice: markMoney('price', before) }, after: { lineId: line.id, brandUnitPrice: markMoney('price', after) } })
        count++
      }
      if (count === 0) throw new NothingChanged()
      return count
    })
    changed = outcome.result
  } catch (error) {
    if (error instanceof NothingChanged) return 0
    // Before BASE's wave 2 (owr-b-8, D6) the database froze the whole line after Send: today's words, a 409, never a 500.
    if (isRuleRefusal(error)) throw new ConflictError(PRICES_WRITE_WORDS.frozen[locale])
    throw error
  }
  return changed
}

/** PUT /portal/pricing/prices/own (see the module's head). */
export async function setOwnPrice(app: FastifyInstance, request: FastifyRequest, body: OwnPriceBody, idempotencyKey?: string): Promise<{ line: PriceLineView }> {
  const reader = portalReader(app, request)
  const scope = portalPricesScope(reader)
  const price = body.price === undefined ? null : body.price
  const problem = ownPriceProblem(price, scope.locale)
  if (problem) throw problem
  if (!can(reader.actor, PORTAL_SALES_ORDERS_ASK, { companyId: scope.companyId, partyId: scope.partyId })) throw new ForbiddenError(AGREED_WORDS.readsOnlyPortal[scope.locale])
  await writeSentOwnPrices(app, request, body.requestId, [{ lineId: body.lineId, version: body.version, price: price === null ? null : price.trim() }], scope.locale, idempotencyKey)
  const { line } = await reader.inTenant(async (client) => builtLineOf(client, scope, await groupToday(client, appClock(app).now()), body.requestId, body.lineId))
  return { line: line.view }
}

/** POST /portal/pricing/prices/take-factory (see the module's head). */
export async function takeFactoryPrices(app: FastifyInstance, request: FastifyRequest, body: TakeFactoryBody): Promise<{ taken: number }> {
  const reader = portalReader(app, request)
  const scope = portalPricesScope(reader)
  const { locale } = scope
  const built = await reader.inTenant(async (client) => buildPriceOrders(client, scope, await groupToday(client, appClock(app).now())))
  const picked: { order: BuiltOrder; line: BuiltLine; version: number | null; factory: string }[] = []
  const seen = new Set<string>()
  for (const entry of body.lines) {
    if (seen.has(entry.lineId)) continue
    seen.add(entry.lineId)
    const order = built.find((candidate) => candidate.id === entry.orderId && candidate.kind === entry.kind)
    const line = order?.lines.find((candidate) => candidate.view.lineId === entry.lineId)
    if (!order || !line) throw new NotFoundError(AGREED_WORDS.gone[locale])
    const factory = line.compare.factory
    // Nothing to take: no factory price yet, or the customer's price is it already (prototype bulkFactoryPrice skips those).
    if (factory === null || samePrice(line.compare.own, factory)) continue
    if (!line.view.own.editable) throw new ForbiddenError(line.view.own.why ?? AGREED_WORDS.readsOnlyPortal[locale])
    if ((line.view.own.version ?? null) !== (entry.version ?? null)) throw new ConflictError(AGREED_WORDS.stale[locale])
    picked.push({ order, line, version: entry.version, factory })
  }
  let taken = 0
  // DRAFT: the draft line's own writer, one line at a time, at the draft's version now (each write moves it on).
  const writer = picked.some((entry) => entry.order.kind === 'DRAFT') ? portalWriter(app, request) : null
  for (const entry of picked.filter((candidate) => candidate.order.kind === 'DRAFT')) {
    const current = await request.withClient((client) => client.portalOrderRequest.findFirst({ where: { id: entry.order.id }, select: { version: true } }))
    if (!current) throw new NotFoundError(AGREED_WORDS.gone[locale])
    await changeLine(writer!, entry.order.id, entry.line.view.lineId, { version: current.version, brandUnitPrice: entry.factory })
    taken++
  }
  // SENT: D6, one command per request.
  for (const orderId of [...new Set(picked.filter((candidate) => candidate.order.kind === 'SENT').map((candidate) => candidate.order.id))]) {
    const lines = picked.filter((candidate) => candidate.order.id === orderId)
    taken += await writeSentOwnPrices(app, request, orderId, lines.map((candidate) => ({ lineId: candidate.line.view.lineId, version: candidate.version ?? 0, price: candidate.factory })), locale)
  }
  // ORDER: the customer's price writer, one call per order (its own command, its audit rows and events). The customer's own note
  // on its row stays (the writer takes the row as sent: its note is sent again).
  for (const orderId of [...new Set(picked.filter((candidate) => candidate.order.kind === 'ORDER').map((candidate) => candidate.order.id))]) {
    const lines = picked.filter((candidate) => candidate.order.id === orderId)
    const notes = new Map(
      (await request.withClient((client) => client.orderBrandPrice.findMany({ where: { salesOrderId: orderId, salesOrderLineId: { in: lines.map((candidate) => candidate.line.view.lineId) } }, select: { salesOrderLineId: true, source: true, note: true } }))).map((row) => [row.salesOrderLineId, row.source === 'PORTAL' ? row.note : null]),
    )
    await savePortalBrandPrices(app, request, orderId, { rows: lines.map((candidate) => ({ lineId: candidate.line.view.lineId, unitPrice: candidate.factory, note: notes.get(candidate.line.view.lineId) ?? null, ...(candidate.version === null ? {} : { version: candidate.version }) })) })
    taken += lines.length
  }
  return { taken }
}

// ---- the office --------------------------------------------------------------------------------------------------------------

/** The office person of the Prices sheet: pricelists.view (its door) and the price grain (else 403 "Shown to people who see prices."). */
function officePriceHolder(caller: CommandCaller) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, PRICE_LISTS_VIEW) || !holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return { context, actor }
}

// ---- owb-of-wf4: OUR price on a DRAFT or SENT request line (its `handUnitPrice`) -------------------------------------------------

type RequestLineFound = { readonly request: { readonly id: string; readonly companyId: string; readonly partyId: string }; readonly line: { readonly id: string; readonly version: number; readonly handUnitPrice: { toString(): string } | null } }

/**
 * The request a line of the Prices sheet is on, when `orderId` names a request (null: it names an order). The right is the confirmed
 * order's exactly (access.ts assertSees with orders.manage: out of reach "Order request not found.", the brand wall; seen without
 * orders.manage 403); then the request still a DRAFT or SENT (else 409) and the line on it (not taken out; else "gone").
 */
async function requestLineFor(caller: CommandCaller, orderId: string, lineId: string): Promise<RequestLineFound | null> {
  const request = await caller.withClient((client) => client.portalOrderRequest.findFirst({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true, status: true } }))
  if (!request) return null
  const { context } = officePriceHolder(caller)
  await caller.withClient((client) => assertSees(client, context, ORDERS_MANAGE, { companyId: request.companyId, partyId: request.partyId }, { requestId: request.id }, 'Order request'))
  if (!setsPrices(request)(actorOf(context))) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  if (request.status !== 'DRAFT' && request.status !== 'SENT') throw new ConflictError(PRICES_WRITE_WORDS.notOpen.en, PRICES_WRITE_WORDS.notOpen.it)
  const line = isUuid(lineId) ? await caller.withClient((client) => client.portalOrderRequestLine.findFirst({ where: { id: lineId, requestId: request.id, removedAt: null }, select: { id: true, version: true, handUnitPrice: true } })) : null
  if (!line) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
  return { request: { id: request.id, companyId: request.companyId, partyId: request.partyId }, line }
}

/**
 * Our price on a request line (null: back to the live price): ONE office command — the request still DRAFT or SENT inside it, the line
 * at the version read (else 409), only the line's version moves, audited with the price grain; `portal_order_request.draft_changed`
 * (ids only) tells the customer's live pages to read again. A refusal of the database (the request decided meanwhile) is a 409 in words.
 */
async function writeRequestLinePrice(caller: CommandCaller, found: RequestLineFound, input: { readonly version: number; readonly price: string | null; readonly freeReason?: string }, idempotencyKey?: string): Promise<void> {
  const { request, line } = found
  const before = line.handUnitPrice === null ? null : priceText(line.handUnitPrice.toString())
  try {
    await command(caller, { name: 'pricing.requestLinePrice', idempotencyKey, input: { requestId: request.id, lineId: line.id, ...input } }, async (tools) => {
      const current = await tools.tx.portalOrderRequest.findFirst({ where: { id: request.id }, select: { status: true } })
      if (!current || (current.status !== 'DRAFT' && current.status !== 'SENT')) throw new ConflictError(PRICES_WRITE_WORDS.notOpen.en, PRICES_WRITE_WORDS.notOpen.it)
      const { count } = await tools.tx.portalOrderRequestLine.updateMany({ where: { id: line.id, requestId: request.id, removedAt: null, version: input.version }, data: { handUnitPrice: input.price, version: { increment: 1 } } })
      if (count !== 1) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
      tools.audit({
        action: 'pricing.requestLinePrice',
        recordType: 'PortalOrderRequest',
        recordId: request.id,
        companyId: request.companyId,
        before: { lineId: line.id, handUnitPrice: markMoney('price', before) },
        after: { lineId: line.id, handUnitPrice: markMoney('price', input.price), status: current.status, ...(input.freeReason ? { freeReason: markMoney('price', input.freeReason) } : {}) },
      })
      tools.emit({ type: 'portal_order_request.draft_changed', subject: request.id, companyId: request.companyId, payload: { requestId: request.id, partyId: request.partyId } })
      return null
    })
  } catch (error) {
    if (isRuleRefusal(error)) throw new ConflictError(PRICES_WRITE_WORDS.notOpen.en, PRICES_WRITE_WORDS.notOpen.it)
    throw error
  }
}
// ---- end owb-of-wf4

/** The goods lines of an order as an amendment keeps them. */
async function orderLineFor(caller: CommandCaller, orderId: string, lineId: string) {
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  // The price right over THIS customer, as the order's own price window asks it.
  if (!setsPrices(order)(actorOf(officeContextOf(caller)))) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const lines = await caller.withClient((client) => client.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id }, select: { id: true, kind: true, styleId: true, colourwayId: true, quantity: true, unitPrice: true, priceSource: true, agreedUnitPrice: true, priceToFollow: true /* owr-s4-ov4c */, version: true, sizes: { select: { unitPrice: true } } /* s2-lines-tabs */ }, orderBy: { seq: 'asc' } }))
  const goods = lines.filter(isGoodsLine)
  const line = goods.find((entry) => entry.id === lineId)
  if (!line) throw new NotFoundError('Sales order line not found.')
  return { order, goods, line }
}

/** The line is at the version the Prices sheet read (`factory.version`), else 409: somebody changed it just now. */
function assertLineVersion(found: Awaited<ReturnType<typeof orderLineFor>>, version: number): void {
  if (found.line.version !== version) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
}

/** The customer's agreed price of an order line now, on the order's basis, or our offer they have not said yes to (`offer`); null: none. */
async function liveAgreedOf(caller: CommandCaller, found: Awaited<ReturnType<typeof orderLineFor>>): Promise<{ readonly price: string; readonly offer: boolean } | null> {
  const { order, goods, line } = found
  return caller.withClient(async (client) => {
    const now = serverClock.now()
    const { party, chain } = await orderPriceChain(client, order, now, [...new Set(goods.map((entry) => entry.styleId))])
    const leathers = await orderLineLeathers(client, goods.map((entry) => entry.id))
    const answers = await agreedOrListPrices(client, { companyId: order.companyId, partyId: order.partyId, day: await companyDay(client, order.companyId, now), chain: chain.levels, lines: goods.map((entry) => ({ id: entry.id, styleId: entry.styleId, colourwayId: entry.colourwayId, materialValueId: leathers.get(entry.id) ?? null, pieces: entry.quantity })) })
    const answer = answers.get(line.id) ?? null
    return answer && answer.source !== 'LIST' ? { price: agreedOnBasis(answer.unitPrice, order.taxMode, party), offer: answer.source === 'OFFER' } : null
  })
}

/** The line as the office's Prices read shows it now. */
async function officeLineView(caller: CommandCaller, orderId: string, lineId: string): Promise<PriceLineView> {
  const { actor } = officePriceHolder(caller)
  const scope: PricesScope = { door: 'office', actor }
  const { line } = await caller.withClient(async (client) => builtLineOf(client, scope, await groupToday(client, serverClock.now()), orderId, lineId))
  return line.view
}

/**
 * Our price on an order line through an amendment (its rules), with where the price came from.
 * s2-lines-tabs (session 2 PR 3): a price that raises the total leaves the order waiting for the customer's yes, and this sheet has no
 * window that asks for it: the customer is asked in the same command (orders/ask-revised.ts; nothing to ask: nothing is written), so no
 * order waits for a yes nobody was asked for. Quietly: prices are typed one after the other, and the customer gets ONE mail for them.
 * The price the customer gave for the line itself (its own price in the portal) is its yes already: nobody is asked for that.
 */
async function amendLinePrice(caller: CommandCaller, found: Awaited<ReturnType<typeof orderLineFor>>, input: { readonly price: string; readonly priceSource: 'AGREED' | 'HAND'; readonly agreedUnitPrice: string | null; readonly reason: string; readonly freeReason?: string | undefined; readonly undo?: true | undefined }, idempotencyKey?: string): Promise<void> {
  const { order, goods, line } = found
  if (!LINES_CHANGE.has(order.status)) throw new ConflictError(PRICES_WRITE_WORDS.frozenLine.en, PRICES_WRITE_WORDS.frozenLine.it)
  const customerSaidYes = (await caller.withClient((client) => theirOwnPrices(client, order, [{ ...line, unitPrice: input.price }]))).has(line.id)
  const undone = input.undo === true && (await stoodBefore(caller, order.id, line.id, input.price))
  await applyAmendment(
    caller,
    order.id,
    {
      ...(undone ? { askCustomer: false } : {}),
      // The line's version was checked (`factory.version`); the order's own too: a line added since is never taken for one left out.
      version: order.version,
      reason: input.reason,
      // Every goods line is named (a line left out would be removed); only this one gets a new price.
      lines: goods.map((entry) => (entry.id === line.id ? { id: entry.id, unitPrice: input.price } : { id: entry.id })),
      linePrices: { [line.id]: { priceSource: input.priceSource, agreedUnitPrice: input.agreedUnitPrice } },
    },
    idempotencyKey,
    {
      customerSaidYes,
      asksItself: true,
      asks: async (context, read) => {
        const ask = undone ? null : await askAgainStep(caller, context, read, 'HERE')
        const why = input.freeReason
        if (!why) return ask
        return async (tools: CommandTools) => {
          tools.audit({ action: FREE_LINE_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { lineId: line.id, freeReason: markMoney('price', why) } })
          await ask?.(tools)
        }
      },
    },
  )
}

/** How long after a change its Undo is one: the message with the button is gone long before. */
const UNDO_MS = 15 * 60_000

/**
 * Whether this very price stood on the line until this person changed it a moment ago, with the customer's yes, and since then nothing moved but prices
 * and nobody asked the customer anything. Only that makes an Undo: a price that goes up in any other way asks the customer. A yes that came since was given
 * to the order with the lower price. Read from the order's newest changes back, as long as they are this person's own.
 */
async function stoodBefore(caller: CommandCaller, orderId: string, lineId: string, price: string): Promise<boolean> {
  const { actorId } = officeContextOf(caller)
  const since = serverClock.now().getTime() - UNDO_MS
  return caller.withClient(async (client) => {
    const changes = await client.salesOrderAmendment.findMany({ where: { orderId }, orderBy: { revision: 'desc' }, take: 100, select: { id: true, revision: true, createdAt: true, createdById: true, reacceptanceNeeded: true, before: true, after: true } })
    const piecesIn = (snapshot: unknown): string => JSON.stringify((snapshot as OrderSnapshot).lines.map((line) => [line.id, line.quantity, line.closedShortQuantity]).sort())
    const priceIn = (snapshot: unknown): string | null => (snapshot as OrderSnapshot).lines.find((line) => line.id === lineId)?.unitPrice ?? null
    let first: (typeof changes)[number] | null = null
    for (const change of changes) {
      if (change.createdById !== actorId || change.createdAt.getTime() < since) break
      if (!samePrice(priceIn(change.before), priceIn(change.after))) first = change
    }
    if (first === null || !samePrice(priceIn(first.before), price)) return false
    const from = first
    const later = changes.filter((change) => change.revision >= from.revision)
    if (later.some((change) => change.reacceptanceNeeded) || piecesIn(from.before) !== piecesIn(changes[0]!.after)) return false
    const questions = [{ recordType: 'SalesOrderAmendment', recordId: { in: later.map((change) => change.id) } }, { recordType: 'SalesOrder', recordId: orderId, createdAt: { gte: from.createdAt } }]
    if ((await client.approvalRequest.count({ where: { OR: questions } })) > 0) return false
    const asked = await client.salesOrderAmendment.findFirst({ where: { orderId, revision: { lt: first.revision }, reacceptanceNeeded: true }, orderBy: { revision: 'desc' }, select: { id: true } })
    return asked === null || (await client.approvalRequest.count({ where: { recordType: 'SalesOrderAmendment', recordId: asked.id, status: 'APPROVED' } })) > 0
  })
}

/** An Undo names the price as the page showed it, without VAT: the one that stood on the line before, to the last digit; null: none of them reads like it. */
async function tookBack(caller: CommandCaller, orderId: string, lineId: string, typed: TypedPrices, shown: string): Promise<string | null> {
  if (typed.vatOnTop === null) return null
  const changes = await caller.withClient((client) => client.salesOrderAmendment.findMany({ where: { orderId, createdAt: { gte: new Date(serverClock.now().getTime() - UNDO_MS) } }, orderBy: { revision: 'desc' }, take: 100, select: { before: true } }))
  return changes.flatMap((change) => (change.before as unknown as OrderSnapshot).lines.filter((line) => line.id === lineId).map((line) => line.unitPrice)).find((price) => samePrice(typed.shown(price), shown)) ?? null
}

/** The history row of a line that is free from now on, with its words. */
const FREE_LINE_ACTION = 'pricing.freeLine'

/** PUT /pricing/prices/lines/:lineId (see the module's head). */
export async function setOfficeLinePrice(caller: CommandCaller, lineId: string, body: OfficeLinePriceBody, idempotencyKey?: string): Promise<{ line: PriceLineView }> {
  officePriceHolder(caller)
  const typed = body.price === undefined ? '' : body.price.trim()
  if (!/^\d+(\.\d{1,6})?$/.test(typed) || new Dec(typed).greaterThan('999999')) throw new ValidationError(AGREED_WORDS.price.en, [{ path: 'body/price', ...inWords(AGREED_WORDS.price.en, AGREED_WORDS.price.it) }], AGREED_WORDS.price.it)
  const typedPrice = priceText(typed)
  /** Free of charge wants its words, unless the line is free already. */
  const wantsWords = (before: string | null): void => {
    if (samePrice(typedPrice, '0') && !samePrice(before, '0') && !body.freeReason) throw new ValidationError(PRICES_WRITE_WORDS.free.en, [{ path: 'body/freeReason', ...inWords(PRICES_WRITE_WORDS.free.en, PRICES_WRITE_WORDS.free.it) }], PRICES_WRITE_WORDS.free.it)
  }
  // owb-of-wf4: a DRAFT or SENT request line takes our price as its own column (typed again the same: nothing changes).
  const onRequest = await requestLineFor(caller, body.orderId, lineId)
  if (onRequest) {
    if (onRequest.line.version !== body.version) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
    const before = onRequest.line.handUnitPrice?.toString() ?? null
    wantsWords(before)
    if (!samePrice(before, typedPrice)) await writeRequestLinePrice(caller, onRequest, { version: body.version, price: typedPrice, ...(body.freeReason ? { freeReason: body.freeReason } : {}) }, idempotencyKey)
    return { line: await officeLineView(caller, body.orderId, lineId) }
  }
  const found = await orderLineFor(caller, body.orderId, lineId)
  assertLineVersion(found, body.version)
  // Typed without VAT, as the sheet shows it; a private customer's order writes it with theirs.
  const typedAs = await caller.withClient((client) => typedPricesOf(client, { id: found.order.id, withVat: priceBasisOf(found.order.taxMode) === 'GROSS' }))
  const price = (body.undo ? await tookBack(caller, found.order.id, lineId, typedAs, typedPrice) : null) ?? typedAs.onOrder(typedPrice, found.line.priceToFollow ? null : found.line.unitPrice.toString())
  // owr-s4-ov4c (A19): a line with its price to follow takes the typed price through the amendment, even 0 (the mark goes).
  const same = !found.line.priceToFollow && samePrice(found.line.unitPrice.toString(), price)
  wantsWords(found.line.priceToFollow ? null : found.line.unitPrice.toString())
  if (same && found.line.priceSource === 'HAND') return { line: await officeLineView(caller, body.orderId, lineId) }
  // HAND keeps the agreed price it knew: the line's own, else the customer's agreed price now (if any).
  const agreed = found.line.agreedUnitPrice === null ? ((await liveAgreedOf(caller, found))?.price ?? null) : priceText(found.line.agreedUnitPrice.toString())
  if (same) await setLineSource(caller, found, { version: body.version, priceSource: 'HAND', agreedUnitPrice: agreed }, idempotencyKey)
  // Its first price is no change of the order: it may come after the goods left too, and the customer is asked with the last one (sales/order-price).
  // The same while they still think about it: another price is asked in place of the one before, so they never have two questions about it.
  else if (found.line.priceToFollow || (await priceIsAsked(caller, found.order.id))) await giveLinePrice(caller, found.order.id, { lineId: found.line.id, version: body.version, price, agreed }, body.freeReason, idempotencyKey)
  else await amendLinePrice(caller, found, { price, priceSource: 'HAND', agreedUnitPrice: agreed, reason: PRICES_WRITE_WORDS.typed, freeReason: body.freeReason, undo: body.undo }, idempotencyKey)
  return { line: await officeLineView(caller, body.orderId, lineId) }
}

/** POST /pricing/prices/lines/:lineId/back (see the module's head). */
export async function backToAgreedPrice(caller: CommandCaller, lineId: string, body: BackBody, idempotencyKey?: string): Promise<{ line: PriceLineView }> {
  officePriceHolder(caller)
  // owb-of-wf4: on a request line our price typed by hand goes; the line follows the live price again (none typed: nothing changes).
  const onRequest = await requestLineFor(caller, body.orderId, lineId)
  if (onRequest) {
    if (onRequest.line.version !== body.version) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
    if (onRequest.line.handUnitPrice !== null) await writeRequestLinePrice(caller, onRequest, { version: body.version, price: null }, idempotencyKey)
    return { line: await officeLineView(caller, body.orderId, lineId) }
  }
  const found = await orderLineFor(caller, body.orderId, lineId)
  assertLineVersion(found, body.version)
  const live = await liveAgreedOf(caller, found)
  if (live === null) throw new ConflictError(PRICES_WRITE_WORDS.noAgreed.en, PRICES_WRITE_WORDS.noAgreed.it)
  const agreed = live.price
  if (samePrice(found.line.unitPrice.toString(), agreed)) {
    // Our offer is no price they agreed to: the line does not say so.
    if (live.offer) return { line: await officeLineView(caller, body.orderId, lineId) }
    if (found.line.priceSource !== 'AGREED' || !samePrice(found.line.agreedUnitPrice?.toString() ?? null, agreed)) await setLineSource(caller, found, { version: body.version, priceSource: 'AGREED', agreedUnitPrice: agreed }, idempotencyKey)
  } else if (await priceIsAsked(caller, found.order.id)) await giveLinePrice(caller, found.order.id, { lineId: found.line.id, version: body.version, price: agreed, agreed }, undefined, idempotencyKey, live.offer ? 'HAND' : 'AGREED')
  else await amendLinePrice(caller, found, { price: agreed, priceSource: live.offer ? 'HAND' : 'AGREED', agreedUnitPrice: agreed, reason: PRICES_WRITE_WORDS.back, undo: body.undo }, idempotencyKey)
  return { line: await officeLineView(caller, body.orderId, lineId) }
}

/** Where a line's price came from, alone (its price stays): ONE command on the order, the line at the version read, audited. */
async function setLineSource(caller: CommandCaller, found: Awaited<ReturnType<typeof orderLineFor>>, input: { readonly version: number; readonly priceSource: 'AGREED' | 'HAND'; readonly agreedUnitPrice: string | null }, idempotencyKey?: string): Promise<void> {
  const { order, line } = found
  if (!LINES_CHANGE.has(order.status)) throw new ConflictError(PRICES_WRITE_WORDS.frozenLine.en, PRICES_WRITE_WORDS.frozenLine.it)
  await command(caller, { name: 'pricing.lineSource', idempotencyKey, input: { orderId: order.id, lineId: line.id, ...input }, record: { type: 'SalesOrder', id: order.id } }, async (tools) => {
    const { count } = await tools.tx.salesOrderLine.updateMany({ where: { id: line.id, orderId: order.id, version: input.version }, data: { priceSource: input.priceSource, agreedUnitPrice: input.agreedUnitPrice, updatedAt: tools.now, version: { increment: 1 } } })
    if (count !== 1) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
    tools.audit({
      action: 'pricing.lineSource',
      recordType: 'SalesOrder',
      recordId: order.id,
      companyId: order.companyId,
      before: { lineId: line.id, priceSource: markMoney('price', line.priceSource), agreedUnitPrice: markMoney('price', line.agreedUnitPrice === null ? null : priceText(line.agreedUnitPrice.toString())), unitPrice: markMoney('price', priceText(line.unitPrice.toString())) },
      after: { lineId: line.id, priceSource: markMoney('price', input.priceSource), agreedUnitPrice: markMoney('price', input.agreedUnitPrice), unitPrice: markMoney('price', priceText(line.unitPrice.toString())) },
    })
    return null
  })
}

/** For tests and the walls: the words of these writes by key. */
export const pricesWriteWords = (key: Exclude<keyof typeof PRICES_WRITE_WORDS, 'typed' | 'back'>, locale: 'it' | 'en' = 'en'): string => PRICES_WRITE_WORDS[key][locale]

