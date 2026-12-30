import { SECOND_FIRST_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { priceYesOpen } from '../orders-depth/approval'
import { saidAlways, inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { AGREED_WORDS, priceText, samePrice } from '@nexus/factory-domain/pricing/agreed'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
import { PRICE_REASONS } from '@nexus/factory-domain/sales/amendments/reasons'
import type { OrderPriceKind, OrderPriceView, SetOrderPriceAnswer, SetOrderPriceBody } from '@nexus/factory-domain/sales/order-price/contracts'
import { priceBackHeld, PRICE_AGREED_ACTION, PRICE_AGREED_BACK_ACTION, PRICE_BACK_ACTION, PRICE_GIVEN_ACTION, PRICE_TAKEN_BACK, type SizePrice } from '@nexus/factory-domain/sales/order-price/rules'
import { isAnswered, type ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { applyAmendment } from '../orders/amend'
import { askAgainStep } from '../orders/ask-again'
import { prepareRevisedAsk } from '../orders/ask-revised'
import { openRevisedAsks, theirOwnPrices } from '../orders/waiting-changes'
import { lockRequest } from '../../../platform/approvals-out/store'
import { askedAnew, askPriceInCommand, heardInPortal, recordTypeOf, withdrawPriceAsks } from './ask'
import { firstPriceInCommand } from '../orders/first-price'
import { lockOrder, readOrder } from '../orders/store'
import { givenOf, lineOpen, priceFactsOf, priceRecordOf, pricesOpen, type GivenLine, type PriceFacts, type PriceLine, type PriceRecord } from './facts'
import { pricedRecord, readPrice } from './read'
import { typedPricesOf } from './with-vat'

/**
 * SET THE PRICE of one order (orders.manage with the price right), all its lines in one press, and with it the question to the customer when the
 * person ticked it — one command, everything or nothing:
 *
 *   before the Confirm   each line's own typed price (the Confirm makes it the order line's price)
 *   after it             an amendment of the order that asks the customer nothing by itself: an order never waits, and never stops, for this yes
 *   the question         ./ask.ts; an older one that still waits is taken back, for it asked another price
 *   the history          one audit row (orders.priceGiven) with each line's price before and now: what was asked, and what a take-back restores
 *
 * TAKE IT BACK, right after the press: until the customer answers or somebody types another price. Before the Confirm the lines are as they were;
 * after it a price that was there before comes back, and one that was still to come stays (the order has a price now: another one is typed).
 */
const LINE_GONE = AGREED_WORDS.gone.en
const FREE_WORDS = PRICES_WRITE_WORDS.free.en

interface Priced {
  readonly line: GivenLine
  readonly version: number
  readonly changes: boolean
}

/** The prices of one press: the window's body, or the one line of the Prices sheet (BY_ITSELF: it has no tick, the customer is asked when it can be). */
interface PricesTyped {
  readonly lines: readonly { readonly lineId: string; readonly version: number; readonly price?: string | undefined }[]
  readonly ask: boolean | 'BY_ITSELF'
  readonly freeReason?: string | undefined
}

/** The typed prices on the lines as they are now: every line named is there, at the version it was read. */
function pricedLines(facts: PriceFacts, body: Pick<PricesTyped, 'lines'>): Priced[] {
  const lines = new Map(facts.lines.map((line) => [line.lineId, line]))
  const named = new Set<string>()
  const typed = body.lines.map((entry): Priced => {
    const line = lines.get(entry.lineId)
    if (!line || named.has(entry.lineId)) throw new NotFoundError(LINE_GONE)
    named.add(entry.lineId)
    if (line.version !== entry.version) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
    // The contract leaves a price out only for who may not see it, and they never come this far.
    if (entry.price === undefined) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
    const price = priceText(entry.price)
    const changes = !samePrice(line.price, price)
    return { version: line.version, line: { lineId: line.lineId, before: line.price, byHand: line.byHand, price, bySize: changes ? null : (line.bySize ?? null), ...(changes && line.bySize ? { sizesBefore: line.bySize } : {}) }, changes }
  })
  return typed
}

/** Every line's price as the customer reads it: the typed ones, and those that stay. */
const allLines = (facts: PriceFacts, typed: readonly Priced[]): GivenLine[] =>
  facts.lines.flatMap((line) => {
    const entry = typed.find((one) => one.line.lineId === line.lineId)
    if (entry) return [entry.line]
    return line.price === null ? [] : [{ lineId: line.lineId, before: line.price, byHand: line.byHand, price: line.price, bySize: line.bySize ?? null }]
  })

/** Why it is free is the price itself in words: kept with the amounts, for who sees them. */
export function auditGiven(tools: CommandTools, record: PriceRecord, givenId: string, lines: readonly GivenLine[], approvalRequestId: string | null, freeReason: string | null, askAfterYes = false): void {
  tools.audit({
    action: PRICE_GIVEN_ACTION,
    recordType: recordTypeOf(record),
    recordId: record.id,
    companyId: record.companyId,
    after: { givenId, approvalRequestId, ...(askAfterYes ? { askAfterYes: true } : {}), ...(freeReason ? { freeReason: markMoney('price', freeReason) } : {}), lines: lines.map((line) => ({ lineId: line.lineId, before: markMoney('price', line.before), byHand: markMoney('price', line.byHand), price: markMoney('price', line.price), ...(line.bySize ? { bySize: markMoney('price', line.bySize.map((size) => ({ ...size }))) } : {}), ...(line.sizesBefore ? { sizesBefore: markMoney('price', line.sizesBefore.map((size) => ({ ...size }))) } : {}), ...(line.own ? { own: true } : {}) })) },
  })
}

/** Our typed price on the lines of a request that is still open (null: none is typed any more), each at the version it was read. */
async function writeRequestPrices(tools: CommandTools, record: PriceRecord, lines: readonly { readonly lineId: string; readonly version: number; readonly price: string | null }[]): Promise<void> {
  await tools.tx.$queryRaw`SELECT 1 FROM "PortalOrderRequest" WHERE id = ${record.id}::uuid FOR UPDATE`
  const current = await tools.tx.portalOrderRequest.findUniqueOrThrow({ where: { id: record.id }, select: { status: true } })
  if (current.status !== 'DRAFT' && current.status !== 'SENT') throw new ConflictError(PRICES_WRITE_WORDS.notOpen.en, PRICES_WRITE_WORDS.notOpen.it)
  for (const line of lines) {
    const { count } = await tools.tx.portalOrderRequestLine.updateMany({ where: { id: line.lineId, requestId: record.id, removedAt: null, version: line.version }, data: { handUnitPrice: line.price, version: { increment: 1 } } })
    if (count !== 1) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
  }
  if (lines.length > 0) tools.emit({ type: 'portal_order_request.draft_changed', subject: record.id, companyId: record.companyId, payload: { requestId: record.id, partyId: record.partyId } })
}

/** One price for the whole line takes the sizes' own prices away; a take-back gives each size its own again. */
function sizesOf(line: PriceLine, back: readonly SizePrice[] | undefined) {
  if (!line.bySize && !back) return {}
  const was = new Map((back ?? []).map((size) => [size.size, size.price]))
  return { sizes: (line.sizes ?? []).map((size) => ({ size: size.size, quantity: size.pieces, unitPrice: was.get(size.size) ?? null })) }
}

/**
 * While a changed order waits for the customer's yes, its prices are a part of that change: its newest version is asked in place of every question
 * before it, so the customer has one, and the order never waits for an answer nobody can give. The id of that question; null: the order does not
 * wait, or nothing is left to accept on it.
 */
async function askedWithTheChange(caller: CommandCaller, context: OfficeContext, record: PriceRecord): Promise<(tools: CommandTools) => Promise<string | null>> {
  const order = record.kind === 'ORDER' ? await caller.withClient((client) => readOrder(client, record.id)) : null
  if (!order || order.reapprovalNeededAt === null) return async () => null
  const again = await askAgainStep(caller, context, order, 'HERE')
  return async (tools) => {
    await again?.(tools)
    return (await openRevisedAsks(tools.tx, record.id))[0]?.id ?? null
  }
}

/** The order's lines as an amendment names them: every one, these with a new price of ours. */
async function amendPrices(caller: CommandCaller, facts: PriceFacts, prices: ReadonlyMap<string, string>, sizesBack: ReadonlyMap<string, readonly SizePrice[]>, reason: string, then: (tools: CommandTools) => Promise<void>, idempotencyKey?: string, source: 'HAND' | 'AGREED' = 'HAND', firstPricesFollow = false): Promise<void> {
  const agreed = new Map(facts.lines.map((line) => [line.lineId, line.agreed ? line.price : line.behind]))
  await applyAmendment(
    caller,
    facts.record.id,
    {
      reason,
      askCustomer: false,
      // A colleague's change since the read refuses this one: a line they added is never taken for one that is left out.
      version: facts.record.version,
      lines: facts.lines.map((line) => (prices.has(line.lineId) ? { id: line.lineId, unitPrice: prices.get(line.lineId)!, ...sizesOf(line, sizesBack.get(line.lineId)) } : { id: line.lineId })),
      linePrices: Object.fromEntries([...prices.keys()].map((lineId) => [lineId, { priceSource: source, agreedUnitPrice: source === 'AGREED' ? prices.get(lineId)! : (agreed.get(lineId) ?? null) }])),
    },
    idempotencyKey,
    { asks: async () => (tools) => then(tools), firstPricesFollow },
  )
}

/** PUT /sales/order-price/:kind/:recordId */
export async function setOrderPrice(caller: CommandCaller, kind: OrderPriceKind, id: string, body: SetOrderPriceBody, idempotencyKey?: string): Promise<SetOrderPriceAnswer> {
  // A price is typed without VAT; a private customer's order writes it with theirs.
  const { record } = await pricedRecord(caller, kind, id)
  const { typed, now } = await caller.withClient(async (client) => ({ typed: await typedPricesOf(client, record), now: record.withVat ? new Map((await client.salesOrderLine.findMany({ where: { orderId: record.id }, select: { id: true, unitPrice: true, priceToFollow: true } })).map((line) => [line.id, line.priceToFollow ? null : line.unitPrice.toString()])) : new Map<string, string | null>() }))
  return givePrices(caller, kind, id, { ...body, lines: body.lines.map((line) => (line.price === undefined ? line : { ...line, price: typed.onOrder(line.price, now.get(line.lineId)) })) }, idempotencyKey)
}

/** Whether the customer still thinks about the prices of this order: a question of ours about them is open. */
export async function priceIsAsked(caller: CommandCaller, orderId: string): Promise<boolean> {
  return caller.withClient(async (client) => {
    const record = await priceRecordOf(client, 'ORDER', orderId)
    return record !== null && (await priceFactsOf(client, record, serverClock.now(), { holds: false })).ask?.status === 'OPEN'
  })
}

/**
 * The price of ONE line of a confirmed order, typed in the Prices sheet: its first one, and every later one while the customer still thinks about
 * the prices (priceIsAsked). The same act as the window's: the order goes on, and the customer has ONE question, about the whole order as it is
 * now. The sheet has no tick, so they are asked quietly by itself once the last price is there; never about prices that are all their own, nor when
 * nobody of them could answer. `AGREED`: back to a price they agreed to, which needs no yes of its own.
 */
export async function giveLinePrice(caller: CommandCaller, orderId: string, line: { readonly lineId: string; readonly version: number; readonly price: string; /** The agreed price it is typed over; null: none. */ readonly agreed: string | null }, freeReason: string | undefined, idempotencyKey?: string, source: 'HAND' | 'AGREED' = 'HAND'): Promise<void> {
  const { agreed, ...typed } = line
  await givePrices(caller, 'ORDER', orderId, { lines: [typed], ask: 'BY_ITSELF', ...(freeReason === undefined ? {} : { freeReason }) }, idempotencyKey, agreed, source)
}

/** The lines whose price is the one the customer typed itself: that is its yes to them. */
async function theirOwn(caller: CommandCaller, record: PriceRecord, given: readonly GivenLine[]): Promise<ReadonlySet<string>> {
  if (record.kind !== 'ORDER') return new Set()
  return caller.withClient(async (client) => {
    const order = await client.salesOrder.findUnique({ where: { id: record.id }, select: { currency: true, taxMode: true, lines: { where: { id: { in: given.map((line) => line.lineId) } }, select: { id: true, quantity: true, sizes: { select: { unitPrice: true } } } } } })
    if (!order) return new Set<string>()
    const price = new Map(given.map((line) => [line.lineId, line.price]))
    return new Set(await theirOwnPrices(client, order, order.lines.map((line) => ({ ...line, unitPrice: price.get(line.id)! }))))
  })
}

async function givePrices(caller: CommandCaller, kind: OrderPriceKind, id: string, body: PricesTyped, idempotencyKey?: string, agreedNow: string | null = null, source: 'HAND' | 'AGREED' = 'HAND'): Promise<SetOrderPriceAnswer> {
  const { context, record } = await pricedRecord(caller, kind, id)
  const now = serverClock.now()
  const { facts, heard } = await caller.withClient(async (client) => ({ facts: await priceFactsOf(client, record, now), heard: await heardInPortal(client, context.tenantId, record, now) }))
  if (!pricesOpen(facts.record, facts.lines)) throw new ConflictError(record.kind === 'REQUEST' ? PRICES_WRITE_WORDS.notOpen.en : PRICES_WRITE_WORDS.frozenLine.en)
  const typed = pricedLines(facts, body)
  const typedNow = allLines(facts, typed)
  const own = await theirOwn(caller, record, typedNow)
  const given = typedNow.map((line): GivenLine => (own.has(line.lineId) ? { ...line, own: true } : line))
  const whole = given.length === facts.lines.length
  if (body.ask === true && !whole) throw new ValidationError('Type a price for every line first: the customer is asked about the whole order.', [{ path: 'body/lines', ...inWords('Type a price for every line first.', 'Prima scrivi un prezzo per ogni riga.') }], 'Prima scrivi un prezzo per ogni riga: al cliente si chiede dell’ordine intero.')
  // Back at the agreed price a line asks nothing: the customer is asked only while the price of another line still waits for them.
  const asksSomething = source !== 'AGREED' || facts.lines.some((line) => facts.holds.has(line.lineId) && !typed.some((entry) => entry.line.lineId === line.lineId))
  const prepared = body.ask === true || (body.ask === 'BY_ITSELF' && whole && asksSomething && own.size < given.length) ? await prepareRevisedAsk(caller, context, record, 'quiet') : null
  const heardAtAll = heard || (prepared !== null && prepared.to !== null)
  const ask = body.ask === true || heardAtAll ? prepared : null
  if (ask && !heardAtAll) throw new ValidationError('Nobody of this customer can answer a price in the portal or by mail: ask them yourself, and take the tick off.', [{ path: 'body/ask', ...inWords('Nobody of this customer can answer it.', 'Nessuno di questo cliente può rispondere.') }], 'Nessuno di questo cliente può rispondere a un prezzo nel portale o per e-mail: chiediglielo tu, e togli la spunta.')
  const changes = typed.filter((entry) => entry.changes)
  // Free of charge is somebody's decision: it is invoiced at 0, so its words stand in the history.
  if (changes.some((entry) => samePrice(entry.line.price, '0')) && !body.freeReason) throw new ValidationError(FREE_WORDS, [{ path: 'body/freeReason', message: FREE_WORDS }])
  const first = record.kind === 'ORDER' ? changes.filter((entry) => entry.line.before === null) : []
  const later = changes.filter((entry) => !first.includes(entry))
  if (later.some((entry) => !lineOpen(facts.record, { price: entry.line.before }))) throw new ConflictError(PRICES_WRITE_WORDS.frozenLine.en, PRICES_WRITE_WORDS.frozenLine.it)
  const givenId = newId()

  const firstPrices = new Map(first.map((entry) => [entry.line.lineId, { price: entry.line.price, agreed: facts.lines.find((line) => line.lineId === entry.line.lineId)?.behind ?? agreedNow }]))
  const askWithTheChange = await askedWithTheChange(caller, context, record)
  const askAndSay = async (tools: CommandTools) => {
    // A later price from the sheet comes this way only while they still think about the one before. Their answer may land in this very moment.
    if (body.ask === 'BY_ITSELF' && later.length > 0 && (facts.ask === null || (await lockRequest(tools.tx, facts.ask.id)).status !== 'OPEN')) throw new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
    // Inside an amendment the order is locked and moved on already.
    if (first.length > 0) await firstPriceInCommand(tools, record.id, firstPrices, later.length > 0 ? undefined : facts.record.version)
    await withdrawPriceAsks(tools, context, record, askedAnew(ask?.locale ?? 'en'))
    // A first price is no change of the order, so it is not in the version that waits: it keeps its own question.
    const withTheChange = later.length > 0 ? await askWithTheChange(tools) : null
    // A second person of the factory is asked about this price first: the customer reads the question after their yes (./after-yes). The work goes on.
    const second = withTheChange === null && ask !== null && record.kind === 'ORDER' ? await priceYesOpen(tools.tx, record.id) : null
    // They said no to this very price: the customer is never asked about it. Another price is asked there first.
    if (second === 'NO' && body.ask === true) throw new ConflictError(SECOND_FIRST_WORDS.NO.en, SECOND_FIRST_WORDS.NO.it)
    const afterYes = second !== null
    if (ask && withTheChange === null && !afterYes) await askPriceInCommand(tools, context, record, ask)
    auditGiven(tools, record, givenId, given, afterYes ? null : (withTheChange ?? ask?.requestId ?? null), body.freeReason ?? null, afterYes)
  }
  if (changes.length === 0 && !ask) return { view: await readPrice(caller, record.kind, record.id), givenId: null, undo: false }
  if (record.kind === 'ORDER' && later.length > 0) {
    await amendPrices(caller, facts, new Map(later.map((entry) => [entry.line.lineId, entry.line.price])), new Map(), PRICE_REASONS.typed, askAndSay, idempotencyKey, source, first.length > 0)
  } else {
    await command(caller, { name: PRICE_GIVEN_ACTION, idempotencyKey, input: { kind: record.kind, recordId: record.id, ...body } }, async (tools) => {
      if (record.kind === 'REQUEST') await writeRequestPrices(tools, record, changes.map((entry) => ({ lineId: entry.line.lineId, version: entry.version, price: entry.line.price })))
      await askAndSay(tools)
      return null
    })
  }
  const back = priceBackHeld({ answered: false, unchanged: true, confirmed: record.kind === 'ORDER', hadNone: changes.some((entry) => entry.line.before === null) })
  return { view: await readPrice(caller, record.kind, record.id), givenId, undo: back === null }
}

async function givenNow(caller: CommandCaller, record: PriceRecord, givenId: string) {
  return caller.withClient(async (client) => {
    const rows = await client.auditLog.findMany({ where: { action: PRICE_GIVEN_ACTION, recordType: recordTypeOf(record), recordId: record.id }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
    const given = rows.map((row) => givenOf(row.after)).find((row) => row?.givenId === givenId) ?? null
    if (!given) throw new NotFoundError('This price was not given on this order.')
    const ask = given.approvalRequestId ? await client.approvalRequest.findUnique({ where: { id: given.approvalRequestId }, select: { status: true } }) : null
    return { given, answered: ask !== null && isAnswered(ask.status as ApprovalStatus) }
  })
}

/** POST /sales/order-price/:kind/:recordId/take-back */
export async function takePriceBack(caller: CommandCaller, kind: OrderPriceKind, id: string, body: { readonly givenId: string }, idempotencyKey?: string): Promise<{ view: OrderPriceView }> {
  const { context, record } = await pricedRecord(caller, kind, id)
  const { given, answered } = await givenNow(caller, record, body.givenId)
  const facts = await caller.withClient((client) => priceFactsOf(client, record, serverClock.now()))
  const lines = new Map(facts.lines.map((line) => [line.lineId, line]))
  const moved = given.lines.filter((line) => !samePrice(line.before, line.price))
  const unchanged = moved.every((line) => samePrice(lines.get(line.lineId)?.price ?? null, line.price) && !lines.get(line.lineId)?.bySize)
  if (!pricesOpen(facts.record, facts.lines)) throw new ConflictError(PRICES_WRITE_WORDS.notOpen.en, PRICES_WRITE_WORDS.notOpen.it)
  const held = priceBackHeld({ answered, unchanged, confirmed: record.kind === 'ORDER', hadNone: moved.some((line) => line.before === null) })
  if (held) throw new ConflictError(held.en, held.it)
  const askWithTheChange = await askedWithTheChange(caller, context, record)
  const withdraw = async (tools: CommandTools, by: OfficeContext) => {
    await withdrawPriceAsks(tools, by, record, PRICE_TAKEN_BACK.en)
    tools.audit({ action: PRICE_BACK_ACTION, recordType: recordTypeOf(record), recordId: record.id, companyId: record.companyId, after: { givenId: given.givenId, approvalRequestId: given.approvalRequestId } })
    if (moved.length > 0) await askWithTheChange(tools)
  }
  if (record.kind === 'ORDER' && moved.length > 0) {
    await amendPrices(caller, facts, new Map(moved.map((line) => [line.lineId, line.before!])), new Map(moved.flatMap((line) => (line.sizesBefore ? [[line.lineId, line.sizesBefore] as const] : []))), PRICE_REASONS.typed, (tools) => withdraw(tools, context), idempotencyKey)
  } else {
    await command(caller, { name: PRICE_BACK_ACTION, idempotencyKey, input: { kind: record.kind, recordId: record.id, ...body } }, async (tools) => {
      if (record.kind === 'REQUEST') await writeRequestPrices(tools, record, moved.map((line) => ({ lineId: line.lineId, version: lines.get(line.lineId)!.version, price: line.byHand })))
      await withdraw(tools, context)
      return null
    })
  }
  return { view: await readPrice(caller, record.kind, record.id) }
}

/**
 * POST /sales/order-price/:kind/:recordId/agreed — "They said yes elsewhere" (by phone, by mail), from who sets prices: the words and the prices
 * they speak of stand on the order, the invoice waits no more. An ask that is open stays open: an answer the customer gives later wins.
 */
export async function agreePrice(caller: CommandCaller, kind: OrderPriceKind, id: string, body: { readonly reason: string }, idempotencyKey?: string): Promise<{ view: OrderPriceView; agreedId: string }> {
  const { record } = await pricedRecord(caller, kind, id)
  const facts = await caller.withClient((client) => priceFactsOf(client, record, serverClock.now()))
  if (facts.lines.some((line) => line.price === null)) throw new ConflictError(NO_PRICE_YET)
  const agreedId = newId()
  await command(caller, { name: PRICE_AGREED_ACTION, idempotencyKey, input: { kind: record.kind, recordId: record.id, ...body } }, async (tools) => {
    // The prices they said yes to are the ones that were on the page.
    if (record.kind === 'ORDER') await lockOrder(tools.tx, record.id, facts.record.version)
    tools.audit({
      action: PRICE_AGREED_ACTION,
      recordType: recordTypeOf(record),
      recordId: record.id,
      companyId: record.companyId,
      after: { agreedId, words: markMoney('price', body.reason), lines: facts.lines.map((line) => ({ lineId: line.lineId, price: markMoney('price', line.price), ...(line.bySize ? { bySize: markMoney('price', line.bySize.map((size) => ({ ...size }))) } : {}) })) },
    })
    return null
  })
  return { view: await readPrice(caller, record.kind, record.id), agreedId }
}
const NO_PRICE_YET = saidAlways('Set the price first: a line has none yet.', 'Prima metti il prezzo: una riga non ce l’ha ancora.')
const NOT_THE_LAST = saidAlways('This was changed after that: look at the order again.', 'Dopo è cambiato qualcosa: guarda di nuovo l’ordine.')

/** POST /sales/order-price/:kind/:recordId/agreed/take-back — that was wrong: the invoice waits for the customer again. */
export async function takeAgreedBack(caller: CommandCaller, kind: OrderPriceKind, id: string, body: { readonly agreedId: string }, idempotencyKey?: string): Promise<{ view: OrderPriceView }> {
  const { record } = await pricedRecord(caller, kind, id)
  await command(caller, { name: PRICE_AGREED_BACK_ACTION, idempotencyKey, input: { kind: record.kind, recordId: record.id, ...body } }, async (tools) => {
    if (record.kind === 'ORDER') await lockOrder(tools.tx, record.id)
    const facts = await priceFactsOf(tools.tx, record, tools.now)
    if (facts.byHand?.id !== body.agreedId) throw new ConflictError(NOT_THE_LAST)
    tools.audit({ action: PRICE_AGREED_BACK_ACTION, recordType: recordTypeOf(record), recordId: record.id, companyId: record.companyId, after: { agreedId: body.agreedId } })
    return null
  })
  return { view: await readPrice(caller, record.kind, record.id) }
}
