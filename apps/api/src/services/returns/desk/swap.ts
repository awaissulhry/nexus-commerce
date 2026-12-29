/**
 * Returns — "Swap M for L". One L is kept at once, the buyer gets the way back free (Rules), and the L leaves when the M is POSTED
 * (the Owner's pick; Rules changes it to "today" or "when it is here"). No money moves.
 *
 *   KEPT      the piece is held (the holds of Stock: stock-level.service.ts) until `keptUntil`. The clock stops when the old one is on
 *             its way: a buyer who posted it in time keeps the new size, however long the carrier or our check takes
 *   SENT      its parcel is in Outbound: an order of its own (channel MANUAL, price 0, `replacesReturnId`), so the pick list, the
 *             label, the stock and the tracking are Outbound's own ways. It is no sale (services/numbers/sales.ts leaves it out)
 *             and the first order on the channel is not touched: no second tracking number goes there
 *   STOPPED   a person took it back, and the yes that went with it while nobody heard it      OVER   the buyer never posted the old one in time, or the new size came back too: then the
 *             first return waits for its money again
 *
 * While a swap stands no refund can leave (refunds/issue-refund.service.ts, SWAP_STANDS), and the other way round: when the channel
 * pays the buyer back by itself, a kept piece never leaves and the job stops the swap; one that left already is said in red. Money that went
 * back on the order without a name: the kept piece waits, and a person says if it still goes (swap-money.ts, `swapGoesOn`). Shopify's own
 * exchange (exchange items in a return) is NOT used yet: the order in Shopify keeps the old size, and the window says so.
 * A size that sells from the shared stock of another business is refused: its pieces are not ours to keep.
 */
import { SWAP_LEAVES, canOf, type Happens, type SwapLeaves, type SwapQuestion } from '@nexus/shared/returns'
import { languageName } from '@nexus/shared/message-language'
import type { Prisma, RefundChannelStatus } from '@prisma/client'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { logger } from '../../../utils/logger.js'
import { createOrderShipmentInTx } from '../../fulfillment/shipment.service.js'
import { colourOfVariant, sizeStock } from '../../messages/size-stock.js'
import { dayOf } from '../../numbers/period.js'
import { sizeKey, sizeOfVariant } from '../../reviews/review-fit.js'
import { pooledNow } from '../../stock-pool/pool-guard.js'
import { addAfter, afterOrderHoldsCommit, nothingAfter, recascadeHeldProducts, releaseReservationInTx, reserveOpenOrderInTx, reserveStockInTx, StockLevelMissingError } from '../../stock-level.service.js'
import { InsufficientStockError } from '../../stock-movement.service.js'
import { generateRmaNumber, type ReturnWho } from '../return-actions.service.js'
import { addStep, canTell, startStep, takeBack } from './channel-steps.js'
import { askLabels, labelHeld, labelPrice, labelsAreReal, labelYesOf, no, NOT_HERE, noteFor, PRICE_FIRST, type Answer } from './decide.js'
import { deskById, type Desk } from './facts.js'
import { noteState } from './note.js'
import { cash, dayWords, weAreClosed } from './steps.js'
import { GOES_ON, swapAsks, waitsWords, wentBack } from './swap-money.js'

const DAY = 86_400_000
/** The buyer has 14 days to send the old one, and the carrier needs some: the new one is kept this long (decided 2026-12-24). */
export const KEEP_DAYS = 30
/** Only `swapsTick` ends the hold, together with its swap: the sweep of old holds must not take the piece of a parcel that is on its way. */
const HOLD_MS = 365 * DAY
/** The old size left the buyer · it was looked at here. */
const POSTED: readonly string[] = ['on_the_way', 'arrived', 'graded', 'in_stock'], CHECKED: readonly string[] = ['graded', 'in_stock']
const TX = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const PRODUCT = { id: true, sku: true, parentId: true, deletedAt: true, basePrice: true, categoryAttributes: true, variantAttributes: true } as const

const many = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`
const JUDGED = { graded: 'checked', in_stock: 'in stock', written_off: 'written off' } as const
/** Why this return cannot be swapped now; null = it can. */
export function swapHeld(desk: Desk): string | null {
  const { facts, row } = desk
  if (row.ships === 'AMAZON') return 'Amazon does this return.'
  const can = canOf(row.channel).swap
  if (can !== true) return can
  if (!row.order) return 'Nobody knows whose parcel this is. Find the order first.'
  if (facts.closed) return 'This return is closed.'
  if (facts.swap) return facts.swap.state === 'SENT' ? `Size ${facts.swap.toSize} is ${facts.swap.gone ? 'on its way' : 'in Outbound'} already.` : `Size ${facts.swap.toSize} is kept already.`
  if (facts.money === 'paid') return 'The money went back already.'
  if (facts.money === 'to_be_paid' || facts.money === 'unknown') return 'A payment is open. Finish it first.'
  if (facts.money === 'none') return 'This return is over.'
  if (row.pieces.every((p) => !p.size)) return 'This product has no size.'
  if (row.pieces.some((p) => p.odd)) return 'Another item was in the parcel. Look at that first.'
  // The stock and a claim name this return: its things cannot go into two returns any more.
  if (row.pieces.length > 1 && facts.goods in JUDGED) return `The things of this return are ${JUDGED[facts.goods as keyof typeof JUDGED]} already, so they stay together. Pay the money back; the buyer can order the other size.`
  return null
}
const pieceOf = (desk: Desk, itemId?: string | null) => desk.row.pieces.find((p) => p.id === itemId) ?? desk.row.pieces.find((p) => p.size) ?? desk.row.pieces[0]

export async function swapQuestion(id: string, q: { itemId?: string; toProductId?: string; leaves?: string }, viewer: Viewer): Promise<SwapQuestion | null> {
  const read = await deskById(id)
  if (!read) return null
  const { desk, context } = read
  const { row } = desk
  const { timeZone } = context.ctx.place
  const piece = pieceOf(desk, q.itemId)
  const sizes = piece.productId ? await sizeStock({ productId: piece.productId, orderedProductIds: [piece.productId], wanted: row.wants }) : null
  const target = sizes?.cells.find((c) => c.productId === q.toProductId) ?? sizes?.cells.find((c) => c.wanted) ?? null
  const picked = target && target.productId !== piece.productId ? target : null
  const leaves = q.leaves && q.leaves in SWAP_LEAVES ? q.leaves as SwapLeaves : desk.rule.swapLeaves
  const until = new Date(context.now.getTime() + KEEP_DAYS * DAY)
  const [note, quote, usual, prices] = await Promise.all([noteState(desk), askLabels([desk]).then((found) => found.get(id) ?? null), labelHeld(desk) === null ? labelPrice(desk) : null, picked ? prisma.product.findMany({ where: { id: { in: [picked.productId, piece.productId!] } }, select: { id: true, basePrice: true } }) : []])
  const held = !viewer.can('returns.process') ? 'You need the right: work on returns.' : swapHeld(desk) ?? (!picked ? 'Pick the size the buyer wants.' : picked.here < piece.quantity ? `Size ${picked.size}: ${picked.here === 0 ? '0 pieces are here' : `only ${many(picked.here)} here`}, this return needs ${piece.quantity}.` : null)
  const noLabel = labelHeld(desk) ?? quote?.no ?? null, price = quote?.cents ?? usual
  const [a, b] = [prices.find((p) => p.id === picked?.productId), prices.find((p) => p.id === piece.productId)]
  const more = a && b ? Math.round((Number(a.basePrice) - Number(b.basePrice)) * 100) : 0
  const name = row.buyer?.split(' ')[0] ?? 'The buyer'
  const [old, size] = [piece.size ?? 'the old one', picked?.size ?? '']
  const others = row.pieces.filter((p) => p.id !== piece.id)
  const there = desk.left?.nameless(new Date(new Date(row.askedAt).getTime() - DAY)) ?? 0
  const happens: Happens[] = picked ? [
    ...(others.length ? [{ icon: 'open' as const, words: `The other ${others.length === 1 ? 'thing gets a return' : `${others.length} things get a return`} of ${others.length === 1 ? 'its' : 'their'} own`, sub: 'so its money can go back while this size is swapped' }] : []),
    { icon: 'stock', words: `${piece.quantity} of ${size} is kept now`, sub: `${picked.here} here, ${Math.max(0, picked.here - piece.quantity)} left to sell. Kept until ${dayWords(until, timeZone)}, longer when ${old} is on its way by then` },
    ...(noLabel !== null ? [{ icon: 'label' as const, words: 'No label from Nexus', sub: noLabel }] : !labelsAreReal() ? [{ icon: 'label' as const, words: 'Test label: no carrier takes it', sub: 'the carrier is switched off here' }] : [{ icon: 'label' as const, words: desk.rule.swapFree ? 'A free label goes to the buyer' : 'A label goes to the buyer', sub: `${price === null ? 'the price is not known yet' : `${quote?.cents ? 'it costs' : 'about'} ${cash({ cents: price, currency: 'EUR' })}`}, ${desk.rule.swapFree ? 'we pay' : 'the buyer pays'}` }]),
    { icon: 'truck', words: `A new parcel with ${size}`, sub: leaves === 'NOW' ? 'it goes to Outbound now' : leaves === 'HERE' ? `it goes to Outbound when ${old} is here and checked` : `it goes to Outbound when the carrier scans the ${old}` },
    { icon: 'mail', words: note.mode === 'SEND' ? `${name} gets one message` : note.mode === 'COPY' ? 'Copy the message' : 'No message from Nexus', sub: note.mode === 'SEND' ? `in ${languageName(note.language)}` : note.words },
    ...(there > 0 ? [{ icon: 'money' as const, words: `${wentBack({ cents: there, currency: row.paid?.currency ?? desk.ret.currencyCode })} already`, sub: `so ${size} waits until a person says that it still goes out` }] : []),
    ...(row.channel === 'EBAY' ? [{ icon: 'money' as const, words: 'eBay does not know of the swap', sub: `when ${old} is here, eBay can pay ${name} back by itself, and then ${name} has both` }] : []),
    ...(row.channel === 'SHOPIFY' || row.channel === 'EBAY' ? [{ icon: 'open' as const, words: `The order on ${row.channelName} keeps size ${old}`, sub: 'Nexus sends the other one as a parcel of its own' }] : []),
  ] : []
  return { returnId: id, held, piece, sizes, picked: picked && { productId: picked.productId, size: picked.size }, leaves, keptUntil: until.toISOString(), free: desk.rule.swapFree, labelCents: quote?.cents ?? null, happens, price: !picked || more === 0 ? 'Same price: nobody pays anything.' : `${size} costs ${cash({ cents: Math.abs(more), currency: 'EUR' })} ${more > 0 ? 'more' : 'less'}. Nobody pays it.` }
}

/** Money of this return went back, or may have: nothing else goes to the buyer. */
const MONEY_WENT: RefundChannelStatus[] = ['PENDING', 'POSTED', 'MANUAL_REQUIRED', 'UNKNOWN']
const lockReturn = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
class SwapNo extends Error { constructor(readonly code: string, readonly words: string) { super(words) } }

/**
 * One thing of a return is swapped, and the money of the others goes back: two answers need two returns. The others move into a return of
 * their own, with the same days and the same parcel. The yes, the label and the note stay with the first one: the buyer hears one answer.
 */
async function takeApart(tx: Prisma.TransactionClient, { ret, row }: Desk, keep: string, authorizedAt: Date | null, checked: boolean): Promise<{ returnId: string; number: string } | null> {
  const others = row.pieces.filter((p) => p.id !== keep).map((p) => p.id)
  if (!others.length) return null
  if (checked) throw new SwapNo('CHANGED', 'Somebody checked this return a moment ago. Look again.')
  const now = await tx.return.findUniqueOrThrow({ where: { id: ret.id }, select: { orderId: true, channel: true, marketplace: true, status: true, reason: true, reasonId: true, returnType: true, warrantyStatus: true, defectReportedAt: true, currencyCode: true, requestedAt: true, createdAt: true, inTransitAt: true, receivedAt: true, arrivalFrom: true, lastScanAt: true, buyerComment: true, buyerCommentEn: true, returnTrackingNumber: true, returnLabelCarrier: true } })
  const { createdAt, requestedAt, status, ...same } = now
  const number = generateRmaNumber()
  const made = await tx.return.create({ data: { ...same, status: status === 'REQUESTED' && authorizedAt ? 'AUTHORIZED' : status, requestedAt: requestedAt ?? createdAt, authorizedAt, rmaNumber: number }, select: { id: true } })
  const { count } = await tx.returnItem.updateMany({ where: { id: { in: others }, returnId: ret.id }, data: { returnId: made.id } })
  if (count !== others.length) throw new SwapNo('CHANGED', 'Somebody changed this return a moment ago. Look again.')
  await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: made.id, action: 'create', metadata: { source: 'swap', from: ret.id, number: row.number } } })
  return { returnId: made.id, number }
}

/** Nobody heard the yes: the buyer asked once, so it is one return again. Only while nobody worked on the other one. */
async function putTogether(tx: Prisma.TransactionClient, id: string, otherId: string | undefined): Promise<void> {
  const none = { none: {} }
  const other = otherId ? await tx.return.findFirst({ where: { id: otherId, version: 1, status: 'AUTHORIZED', inTransitAt: null, receivedAt: null, refunds: none, claims: none, swaps: none, channelSteps: none, teamNotes: none }, select: { id: true } }) : null
  if (!other) return
  await tx.returnItem.updateMany({ where: { returnId: other.id }, data: { returnId: id } })
  await tx.return.delete({ where: { id: other.id } })
}

/** POST /api/returns/desk/:id/swap */
export async function makeSwap(id: string, body: { itemId?: string; toProductId?: string; leaves?: string; label?: boolean; /** The price of the label that the question named. */ labelCents?: number; note?: boolean }, who: ReturnWho): Promise<Answer> {
  const read = await deskById(id)
  if (!read) return NOT_HERE
  const { desk, context } = read
  const held = swapHeld(desk)
  if (held) return no('HELD', held)
  const piece = pieceOf(desk, body.itemId)
  if (!piece.productId) return no('NO_PRODUCT', `${piece.sku} is not linked to a product in Nexus.`)
  const [from, to] = await Promise.all([prisma.product.findFirst({ where: { id: piece.productId }, select: PRODUCT }), body.toProductId ? prisma.product.findFirst({ where: { id: body.toProductId, deletedAt: null }, select: PRODUCT }) : null])
  const size = to && sizeOfVariant(to)
  if (!from || !to || !size || !from.parentId || to.parentId !== from.parentId || (colourOfVariant(to) ?? '') !== (colourOfVariant(from) ?? '')) return no('NOT_A_SIZE', 'This is not another size of the same product and colour.', 400)
  if (sizeKey(size) === sizeKey(piece.size ?? '')) return no('SAME_SIZE', `Size ${size} is what the buyer has.`, 400)
  const leaves = body.leaves && body.leaves in SWAP_LEAVES ? body.leaves as SwapLeaves : desk.rule.swapLeaves
  const { row, ret } = desk
  const now = new Date()
  const keptUntil = new Date(now.getTime() + KEEP_DAYS * DAY)
  const asked = desk.facts.goods === 'requested'
  const tell = asked ? canTell({ channel: row.channel, channelReturnId: ret.channelReturnId, orderKnown: true }, 'YES') : null
  const canLabel = body.label !== false && labelHeld(desk) === null, labelYes = labelYesOf(body)
  if (canLabel && body.label === true && !labelYes) return PRICE_FIRST
  const wantsLabel = canLabel && !!labelYes
  // What the buyer reads is what happens now: a jacket that is on its way back, or here, is not asked for again.
  const posted = POSTED.includes(desk.facts.goods), checked = CHECKED.includes(desk.facts.goods)
  const goesNow = leaves === 'NOW' || (leaves === 'POSTED' && posted) || (leaves === 'HERE' && checked)
  const noteLeaves = goesNow ? 'NOW' as const : desk.facts.goods === 'arrived' ? null : leaves
  const note = body.note === false ? null : await noteFor(desk, context, 'swap', { size, leaves: noteLeaves, pays: desk.rule.swapFree ? 'US' : 'BUYER', posted }, wantsLabel)
  let made: { swapId: string; step: Awaited<ReturnType<typeof addStep>> }
  try {
    made = await prisma.$transaction(async (tx) => {
      await lockReturn(tx, id)
      const fresh = await tx.return.findUniqueOrThrow({ where: { id }, select: { inspectedAt: true, closedAt: true, status: true, authorizedAt: true, refunds: { where: { channelStatus: { in: MONEY_WENT } }, select: { id: true } } } })
      if (fresh.closedAt || fresh.refunds.length || fresh.status === 'REJECTED') throw new SwapNo('CHANGED', 'Somebody changed this return a moment ago. Look again.')
      const apart = await takeApart(tx, desk, piece.id, asked ? now : fresh.authorizedAt, !!fresh.inspectedAt)
      if ((await pooledNow(tx, [to.id])).has(to.id)) throw new SwapNo('SHARED_STOCK', 'This size sells from the stock you share with another business. Nexus cannot keep a piece of it.')
      // Where the most are free; our own warehouses only, never Amazon's.
      const level = await tx.stockLevel.findFirst({ where: { productId: to.id, variationId: null, available: { gte: piece.quantity }, location: { type: 'WAREHOUSE', isActive: true } }, orderBy: [{ available: 'desc' }, { id: 'asc' }], select: { locationId: true } })
      if (!level) throw new SwapNo('NOT_FREE', `Size ${size}: no warehouse has ${many(piece.quantity)} free.`)
      const swap = await tx.returnSwap.create({ data: { returnId: id, openReturnId: id, returnItemId: piece.id, fromProductId: from.id, fromSku: piece.sku, fromSize: piece.size, toProductId: to.id, toSku: to.sku, toSize: size, quantity: piece.quantity, leaves, keptUntil, askedBy: who.userId }, select: { id: true } })
      const hold = await reserveStockInTx(tx, { productId: to.id, locationId: level.locationId, quantity: piece.quantity, reason: 'PENDING_ORDER', ttlMs: HOLD_MS, actor: who.userId ?? 'system', note: `Kept for the swap of return ${row.number}`, reference: { type: 'ReturnSwap', id: swap.id } })
      await tx.returnSwap.update({ where: { id: swap.id }, data: { reservationId: hold.id } })
      await tx.return.update({ where: { id }, data: { ...(asked ? { status: 'AUTHORIZED', authorizedAt: now } : {}), labelPaidBy: desk.rule.swapFree ? 'US' : 'BUYER', version: { increment: 1 } } })
      const step = await addStep(tx, { returnId: id, channel: row.channel, kind: 'YES', tell, payload: { label: wantsLabel, ...(wantsLabel && labelYes ? { labelYes } : {}), labelPaidBy: desk.rule.swapFree ? 'US' : 'BUYER', note }, actor: who.userId, now })
      // `agreed` and `stepId`: what "Stop the swap" takes back with it.
      await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'swap', after: { swapId: swap.id, from: piece.size, to: size, quantity: piece.quantity, leaves, keptUntil: keptUntil.toISOString(), agreed: asked, stepId: step?.id ?? null, ...(apart ? { apart } : {}) } } })
      return { swapId: swap.id, step }
    }, TX)
  } catch (error) {
    if (error instanceof SwapNo) return no(error.code, error.words)
    if (error instanceof InsufficientStockError || error instanceof StockLevelMissingError) return no('NOT_FREE', `Size ${size}: somebody took the last piece a moment ago.`)
    if ((error as { code?: string }).code === 'P2002') return no('CHANGED', 'This return is swapped already. Look again.')
    throw error
  }
  // One piece less can be sold: the channels hear it.
  recascadeHeldProducts([to.id], { reason: 'MANUAL_ADJUSTMENT', referenceId: made.swapId, actor: who.userId ?? undefined })
  startStep(made.step)
  const sent = goesNow ? await sendSwap(made.swapId, who.userId) : null
  return { ok: true, body: { id, swapId: made.swapId, undoUntil: made.step?.undoUntil ?? null, order: sent?.order ?? null, words: sent?.words ?? `One ${size} is kept until ${dayWords(keptUntil, context.ctx.place.timeZone)}.` } }
}

/** The next day somebody is here, 17:00. */
function shipBy(now: Date, timeZone: string): Date {
  let at = new Date(now.getTime() + DAY)
  while (weAreClosed(at, timeZone)) at = new Date(at.getTime() + DAY)
  const [y, m, d] = dayOf(at, timeZone).split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 17)
  const shown = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(guess)))
  return new Date(guess - (shown - 17) * 3_600_000)
}

/** KEPT → SENT: the held piece becomes an order of its own in Outbound, in one transaction. Whoever comes second gets nothing. */
export async function sendSwap(swapId: string, actor: string | null): Promise<{ ok: boolean; words: string; order: { id: string; number: string } | null }> {
  const timeZone = 'Europe/Rome'
  const after = nothingAfter()
  try {
    const out = await prisma.$transaction(async (tx) => {
      const { returnId } = await tx.returnSwap.findUniqueOrThrow({ where: { id: swapId }, select: { returnId: true } })
      // The return first, as in "stop" and in every refund: money that is written down at this moment counts.
      await lockReturn(tx, returnId)
      await tx.$queryRaw`SELECT id FROM "ReturnSwap" WHERE id = ${swapId} FOR UPDATE`
      const swap = await tx.returnSwap.findUniqueOrThrow({ where: { id: swapId } })
      if (swap.state !== 'KEPT') return null
      if (await tx.refund.count({ where: { returnId, channelStatus: { in: MONEY_WENT } } })) throw new SwapNo('PAID', `The money of this return went back, so the ${swap.toSize ?? swap.toSku} stays here.`)
      // Money that went back on the order, and nobody says for what: a person decides, never Nexus.
      const ask = (await swapAsks([returnId], tx)).get(returnId)
      if (ask) throw new SwapNo('ASKS', waitsWords(swap.toSize ?? swap.toSku, ask))
      const ret = await tx.return.findUniqueOrThrow({ where: { id: returnId }, select: { rmaNumber: true, order: { select: { channelOrderId: true, currencyCode: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true } } } })
      if (!ret.order) throw new SwapNo('NO_ORDER', 'The order of this return is not here any more.')
      const hold = swap.reservationId ? await tx.stockReservation.findFirst({ where: { id: swap.reservationId, releasedAt: null, consumedAt: null }, select: { id: true, stockLevel: { select: { locationId: true, location: { select: { warehouseId: true } } } } } }) : null
      if (!hold) throw new SwapNo('NOT_FREE', `The ${swap.toSize ?? swap.toSku} is not kept any more.`)
      const now = new Date()
      const number = `SWAP-${ret.rmaNumber ?? swap.id.slice(-8)}-${swap.toSize ?? swap.toSku}`.replace(/\s+/g, '').slice(0, 60)
      const used = await tx.order.count({ where: { channel: 'MANUAL', channelOrderId: { startsWith: number } } })
      const order = await tx.order.create({
        data: {
          channel: 'MANUAL', channelOrderId: used ? `${number}-${used + 1}` : number, status: 'PROCESSING', totalPrice: 0, currencyCode: ret.order.currencyCode ?? 'EUR', customerName: ret.order.customerName, customerEmail: ret.order.customerEmail,
          // Where the first order really went: the address a person corrected, else the channel's (orders/ship-to.ts reads both spellings).
          shippingAddress: (ret.order.shippingAddressOverride ?? ret.order.shippingAddress) as Prisma.InputJsonValue, purchaseDate: now, paidAt: now, shipByDate: shipBy(now, timeZone), fulfillmentMethod: 'FBM', replacesReturnId: returnId,
          items: { create: [{ sku: swap.toSku, productId: swap.toProductId, quantity: swap.quantity, price: 0 }] },
        },
        include: { items: true },
      })
      // The same piece, on the same shelf, is held for the order now.
      await releaseReservationInTx(tx, hold.id, { actor: actor ?? 'system', reason: 'The parcel of the swap is made' })
      const held = await reserveOpenOrderInTx(tx, { orderId: order.id, productId: swap.toProductId, locationId: hold.stockLevel.locationId, quantity: swap.quantity, actor: actor ?? 'system', change: true })
      if (held.via === 'refused') throw new SwapNo('SHARED_STOCK', held.refusal.error)
      addAfter(after, held.after)
      const parcel = await createOrderShipmentInTx(tx as never, { order, warehouseId: hold.stockLevel.location.warehouseId, source: 'outbound' })
      if (parcel.ok === false) throw new SwapNo('NO_PARCEL', parcel.refusal.body.error)
      await tx.returnSwap.update({ where: { id: swapId }, data: { state: 'SENT', sentAt: now, newOrderId: order.id, reservationId: null } })
      await tx.auditLog.create({ data: { userId: actor, entityType: 'Return', entityId: returnId, action: 'swap-sent', after: { swapId, orderId: order.id, number: order.channelOrderId, size: swap.toSize } } })
      return { order: { id: order.id, number: order.channelOrderId }, size: swap.toSize ?? swap.toSku }
    }, TX)
    if (!out) return { ok: false, words: 'The new parcel is made already.', order: null }
    await afterOrderHoldsCommit(after).catch((error: unknown) => logger.warn('returns: the listings were not told of a swap', { swapId, error: error instanceof Error ? error.message : String(error) }))
    return { ok: true, words: `Size ${out.size} is in Outbound now.`, order: out.order }
  } catch (error) {
    // A swap that waits for a person is no error, and the job asks every minute.
    if (!(error instanceof SwapNo && error.code === 'ASKS')) logger.error('returns: the parcel of a swap could not be made', { swapId, error: error instanceof Error ? error.message : String(error) })
    return { ok: false, words: error instanceof SwapNo ? error.words : 'The new parcel could not be made. It is kept, and Nexus tries again.', order: null }
  }
}

/** The goods moved: does a kept piece leave now? Called by every door that moves them, and by the job. */
export async function swapMoves(returnId: string, actor: string | null): Promise<{ ok: boolean; words: string; order: { id: string; number: string } | null } | null> {
  const swap = await prisma.returnSwap.findFirst({ where: { returnId, state: 'KEPT' }, select: { id: true, leaves: true, return: { select: { inTransitAt: true, receivedAt: true, inspectedAt: true, closedAt: true, refunds: { where: { channelStatus: { in: MONEY_WENT } }, select: { id: true } }, items: { select: { oddKind: true } } } } } })
  if (!swap || swap.return.closedAt) return null
  const { inTransitAt, receivedAt, inspectedAt, items } = swap.return
  // The channel paid the buyer back (eBay does so by itself): the money OR the new size, never both. The job stops the swap.
  if (swap.return.refunds.length) return null
  // The wrong thing came back: nothing leaves by itself any more.
  if (items.some((i) => i.oddKind)) return null
  return swap.leaves === 'NOW' || (swap.leaves === 'POSTED' && (inTransitAt || receivedAt || inspectedAt)) || (swap.leaves === 'HERE' && inspectedAt) ? sendSwap(swap.id, actor) : null
}

/**
 * POST /api/returns/desk/:id/swap/go-on: money went back on the order, and the new size goes all the same. The yes counts for the sum that
 * the person saw (`cents`). The rule of the swap stays: what is due goes to Outbound now, the rest when the old size is posted or here.
 */
export async function swapGoesOn(id: string, body: { cents?: unknown }, who: ReturnWho): Promise<Answer> {
  const said = await prisma.$transaction(async (tx): Promise<{ no: Answer } | { size: string; words: string }> => {
    await lockReturn(tx, id)
    const swap = await tx.returnSwap.findFirst({ where: { returnId: id, state: 'KEPT' }, include: { return: { select: { items: { select: { oddKind: true } } } } } })
    const ask = swap && (await swapAsks([id], tx)).get(id)
    if (!swap || !ask) return { no: no('CHANGED', 'Nothing waits for this answer any more. Look again.') }
    if (body.cents !== ask.cents) return { no: no('CHANGED', `${wentBack(ask)} now, another sum than you saw. Look again.`) }
    const size = swap.toSize ?? swap.toSku
    await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: GOES_ON, after: { swapId: swap.id, size, amountCents: ask.cents, currencyCode: ask.currency } } })
    await tx.return.update({ where: { id }, data: { version: { increment: 1 } } })
    return { size, words: swap.return.items.some((i) => i.oddKind) ? `It is noted. ${size} stays here all the same: the wrong thing came back.` : `The swap goes on. ${size} leaves when ${swap.fromSize ?? 'the old one'} is ${swap.leaves === 'HERE' ? 'here' : 'posted'}.` }
  }, TX)
  if ('no' in said) return said.no
  const sent = await swapMoves(id, who.userId)
  return { ok: true, body: { id, order: sent?.order ?? null, words: sent?.words ?? said.words } }
}

const madeOf = async (db: Prisma.TransactionClient | typeof prisma, returnId: string, swapId: string) =>
  (await db.auditLog.findMany({ where: { entityType: 'Return', entityId: returnId, action: 'swap' }, orderBy: { createdAt: 'desc' }, take: 20, select: { after: true } }))
    .map((a) => a.after as { swapId?: string; agreed?: boolean; stepId?: string | null; apart?: { returnId: string } } | null).find((a) => a?.swapId === swapId) ?? null
/** The Undo beside the yes of a swap takes the whole swap back. null = no swap stands, or this is the Undo of another answer. */
export async function undoSwapStep(returnId: string, stepId: string | null, who: ReturnWho): Promise<Answer | null> {
  const swap = stepId ? await prisma.returnSwap.findFirst({ where: { returnId, state: { in: ['KEPT', 'SENT'] } }, select: { id: true } }) : null
  return swap && (await madeOf(prisma, returnId, swap.id))?.stepId === stepId ? stopSwap(returnId, who) : null
}
/**
 * The yes that went with a swap. It goes back with it while nobody heard it: no yes, no label and no note about the new size leave
 * any more, and the question of the buyer is open again. When the channel, the buyer or a person's own word was faster, the yes stays.
 */
async function takeYesBack(tx: Prisma.TransactionClient, returnId: string, swapId: string): Promise<'open' | 'stays' | 'none'> {
  const made = await madeOf(tx, returnId, swapId)
  if (!made) return 'none'
  const unheard = made.stepId ? await takeBack(tx, made.stepId) : true
  // A person said yes on the channel's page while the label and the note still waited: the yes stays, these two go nowhere.
  if (!unheard) await tx.returnChannelStep.updateMany({ where: { id: made.stepId!, state: 'WAITS' }, data: { state: 'DONE' } })
  if (!made.agreed) return 'none'
  if (!unheard) return 'stays'
  const { count } = await tx.return.updateMany({ where: { id: returnId, status: 'AUTHORIZED', inTransitAt: null, receivedAt: null, returnLabelUrl: null, refunds: { none: {} } }, data: { status: 'REQUESTED', authorizedAt: null } })
  return count ? 'open' : 'stays'
}

/** Stops a swap: the kept piece can be sold again, and money may go back. */
export async function stopSwap(id: string, who: ReturnWho, why = 'A person stopped it'): Promise<Answer> {
  const released: string[] = []
  const answer = await prisma.$transaction(async (tx): Promise<Answer> => {
    await lockReturn(tx, id)
    const swap = await tx.returnSwap.findFirst({ where: { returnId: id, state: { in: ['KEPT', 'SENT'] } } })
    if (!swap) return no('CHANGED', 'There is no swap to stop.')
    if (swap.state === 'SENT') {
      const order = swap.newOrderId ? await tx.order.findUnique({ where: { id: swap.newOrderId }, select: { status: true, channelOrderId: true } }) : null
      if (order && order.status !== 'CANCELLED') return no('HELD', `Its parcel is in Outbound. Cancel the order ${order.channelOrderId} first, then stop the swap.`)
    }
    // Its parcel was cancelled: the piece never left.
    if (swap.reservationId) { const open = await tx.stockReservation.count({ where: { id: swap.reservationId, releasedAt: null, consumedAt: null } }); if (open) { await releaseReservationInTx(tx, swap.reservationId, { actor: who.userId ?? 'system', reason: 'The swap was stopped' }); released.push(swap.toProductId) } }
    await tx.returnSwap.update({ where: { id: swap.id }, data: { state: 'STOPPED', openReturnId: null, reservationId: null, sentAt: null, endedAt: new Date(), endedWhy: why } })
    // The free way back belonged to the swap. A label that is with the buyer already stays ours.
    const { returnLabelGeneratedAt } = await tx.return.findUniqueOrThrow({ where: { id }, select: { returnLabelGeneratedAt: true } })
    await tx.return.update({ where: { id }, data: { ...(returnLabelGeneratedAt ? {} : { labelPaidBy: null }), version: { increment: 1 } } })
    const yes = await takeYesBack(tx, id, swap.id)
    if (yes === 'open') await putTogether(tx, id, (await madeOf(tx, id, swap.id))?.apart?.returnId)
    await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'swap-stop', after: { swapId: swap.id, size: swap.toSize, yes, why } } })
    return { ok: true, body: { id, words: `Size ${swap.toSize ?? swap.toSku} can be sold again.${yes === 'open' ? ' The buyer waits for your answer again.' : yes === 'stays' ? ' The yes stays: it went out already.' : ''}` } }
  }, TX)
  if (released.length) recascadeHeldProducts(released, { reason: 'MANUAL_ADJUSTMENT', referenceId: id, actor: who.userId ?? undefined })
  return answer
}

/** The new size came back too, and was checked: the swap is over, and the first return waits for its money. A person pays it. */
export async function newSizeCameBack(firstReturnId: string, who: ReturnWho): Promise<boolean> {
  const { count } = await prisma.returnSwap.updateMany({ where: { returnId: firstReturnId, state: 'SENT' }, data: { state: 'OVER', openReturnId: null, endedAt: new Date(), endedWhy: 'The new size came back too' } })
  if (count) {
    await prisma.return.update({ where: { id: firstReturnId }, data: { version: { increment: 1 } } })
    await prisma.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: firstReturnId, action: 'swap-back', after: {} } })
  }
  return count > 0
}

/** The job: kept pieces whose old size moved, and those whose time is over. */
export async function swapsTick(now = new Date()): Promise<{ sent: number; over: number; stopped: number }> {
  const sum = { sent: 0, over: 0, stopped: 0 }
  // The parcel of the new size was cancelled in Outbound: it never leaves, and the first return waits for its money again.
  const cancelled = await prisma.order.findMany({ where: { replacesReturnId: { not: null }, status: 'CANCELLED' }, select: { id: true } })
  const dead = cancelled.length ? await prisma.returnSwap.findMany({ where: { state: 'SENT', newOrderId: { in: cancelled.map((o) => o.id) } }, select: { id: true, returnId: true } }) : []
  for (const swap of dead) {
    try { if ((await stopSwap(swap.returnId, { userId: null, ip: null }, 'Its parcel was cancelled')).ok) sum.stopped++ } catch (error) { logger.error('returns: a swap whose parcel was cancelled could not be stopped', { swapId: swap.id, error: error instanceof Error ? error.message : String(error) }) }
  }
  const kept = await prisma.returnSwap.findMany({ where: { state: 'KEPT' }, orderBy: { updatedAt: 'asc' }, take: 200, select: { id: true, returnId: true, keptUntil: true, toProductId: true, reservationId: true, toSize: true, return: { select: { refunds: { where: { channelStatus: 'POSTED' }, select: { id: true } } } } } })
  for (const swap of kept) {
    try {
      if (swap.return.refunds.length) { if ((await stopSwap(swap.returnId, { userId: null, ip: null }, 'The channel paid the buyer back')).ok) sum.stopped++; continue }
      const moved = await swapMoves(swap.returnId, null)
      if (moved?.ok) { sum.sent++; continue }
      if (swap.keptUntil > now) continue
      const over = await prisma.$transaction(async (tx) => {
        // On its way, here, or checked: the clock stands still. A scan that comes at this moment counts too.
        const { count } = await tx.returnSwap.updateMany({ where: { id: swap.id, state: 'KEPT', return: { OR: [{ inTransitAt: null, receivedAt: null, inspectedAt: null }, { closedAt: { not: null } }] } }, data: { state: 'OVER', openReturnId: null, reservationId: null, endedAt: now, endedWhy: 'The old size was not posted in time' } })
        if (!count) return false
        if (swap.reservationId && await tx.stockReservation.count({ where: { id: swap.reservationId, releasedAt: null, consumedAt: null } })) await releaseReservationInTx(tx, swap.reservationId, { actor: 'system', reason: 'The swap ran out of time' })
        await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: swap.returnId, action: 'swap-over', after: { swapId: swap.id, size: swap.toSize } } })
        return true
      }, TX)
      if (!over) continue
      sum.over++
      recascadeHeldProducts([swap.toProductId], { reason: 'MANUAL_ADJUSTMENT', referenceId: swap.id })
    } catch (error) { logger.error('returns: a swap could not go on', { swapId: swap.id, error: error instanceof Error ? error.message : String(error) }) }
  }
  return sum
}
