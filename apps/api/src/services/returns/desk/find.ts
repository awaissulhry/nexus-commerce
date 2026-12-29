/**
 * Returns › Scan in — what a scan means, and a parcel that belongs to nobody yet.
 *
 * One code, asked in this order; the first that knows it answers:
 *   1  the number of the return (ours or the channel's), or the tracking of the way back
 *   2  the number of the order, or the tracking of the parcel WE sent: a parcel nobody took comes back under its old number
 *   3  EAN or SKU of the product: the returns that wait for it, and the orders it may have come from
 * Nothing is made by looking. `returnFromOrder`, `parcelWithoutPaper` and `matchOrder` write.
 */
import type { Prisma } from '@prisma/client'
import type { FindAnswer } from '@nexus/shared/returns'
import prisma from '../../../db.js'
import type { RouteLog } from '../../../lib/route-answer.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { likeEscaped } from '../../../lib/like-pattern.js'
import { shipToOf } from '../../orders/ship-to.js'
import { readProducts } from '../../numbers/products.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { amazonKeepsReturn, createReturn, generateRmaNumber, type ReturnWho } from '../return-actions.service.js'
import { findReturnOrder, moreThanSold, resolveReturnLines, type ReturnLine } from '../resolve-return-lines.js'
import { REAL_RETURN } from '../rest-of-refund.js'
import { goodsWhere, statusAfterGoods } from '../return-facts.js'
import { no, NOT_HERE, type Answer } from './decide.js'
import { buyerName, deskContext, readDesk, type DeskContext } from './facts.js'
import { forViewer } from './read.js'
import { dayWords } from './steps.js'

const DAY = 86_400_000
/** So far back an order can still send something back: the law and Amazon's Christmas rule are well inside. */
const BACK_DAYS = 180
const MANY = 20
const ORDER = {
  id: true, channel: true, channelOrderId: true, marketplace: true, customerName: true, fulfillmentMethod: true, ebayMetadata: true, shippingAddress: true, shippingAddressOverride: true, deliveredAt: true, shippedAt: true, purchaseDate: true, createdAt: true, status: true, replacesReturnId: true,
  items: { orderBy: { id: 'asc' as const }, select: { id: true, sku: true, productId: true, quantity: true } },
} satisfies Prisma.OrderSelect
type FoundOrder = Prisma.OrderGetPayload<{ select: typeof ORDER }>

/** What a scanner sends: no spaces around, no sign of the bar code type, a web address of our own paper cut to its number. */
export function cleanCode(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim().slice(0, 200) : ''
  return text.replace(/^\][A-Za-z]\d/, '').replace(/^#/, '').trim()
}

async function productsOf(code: string): Promise<string[]> {
  const digits = code.replace(/\s/g, '')
  // A 12-digit UPC is the EAN with a 0 before it.
  const codes = [...new Set([digits, ...(/^\d{12}$/.test(digits) ? [`0${digits}`] : /^0\d{12}$/.test(digits) ? [digits.slice(1)] : [])])]
  const [direct, alias] = await Promise.all([
    prisma.product.findMany({ where: { deletedAt: null, OR: [{ sku: { equals: likeEscaped(code), mode: 'insensitive' } }, { ean: { in: codes } }, { gtin: { in: codes } }, { upc: { in: codes } }] }, select: { id: true }, take: 5 }),
    prisma.skuAlias.findFirst({ where: { alias: code.toLowerCase() }, select: { productId: true } }),
  ])
  return [...new Set([...direct.map((p) => p.id), ...(alias?.productId ? [alias.productId] : [])])]
}

/** Orders as choices: what is left to come back, and why one cannot. */
async function choicesOf(orders: readonly FoundOrder[], context: DeskContext, productIds: readonly string[] = []): Promise<FindAnswer['orders']> {
  if (!orders.length) return []
  const [back, products] = await Promise.all([
    prisma.returnItem.groupBy({ by: ['orderItemId'], where: { orderItemId: { in: orders.flatMap((o) => o.items.map((i) => i.id)) }, return: { status: { not: 'REJECTED' } } }, _sum: { quantity: true } }),
    readProducts(orders.flatMap((o) => o.items.flatMap((i) => i.productId ?? []))),
  ])
  const taken = new Map(back.map((b) => [b.orderItemId, b._sum.quantity ?? 0]))
  const { timeZone } = context.ctx.place
  return orders.map((o) => {
    const mine = productIds.length ? o.items.filter((i) => i.productId && productIds.includes(i.productId)) : o.items
    const left = mine.reduce((n, i) => n + Math.max(0, i.quantity - (taken.get(i.id) ?? 0)), 0)
    const at = o.deliveredAt ?? o.shippedAt
    const first = products.get(mine[0]?.productId ?? '')
    const fba = /^(FBA|AFN)$/i.test(o.fulfillmentMethod?.trim() ?? '')
    return {
      id: o.id, number: o.channelOrderId, channel: o.channel, channelName: channelLabel(o.channel), buyer: buyerName(o as never), city: shipToOf(o)?.city ?? null, image: first?.photo ?? null,
      words: [`${o.deliveredAt ? 'delivered' : o.shippedAt ? 'sent' : 'ordered'} ${dayWords(at ?? o.purchaseDate ?? o.createdAt, timeZone)}`, first ? `${first.name}${first.size ? ` ${first.size}` : ''}` : null, mine.length > 1 ? `and ${mine.length - 1} more` : null, o.replacesReturnId ? 'the new size of a swap' : null].filter(Boolean).join(' · '),
      held: fba ? 'Amazon ships this order. Its returns go to Amazon.' : o.status === 'CANCELLED' ? 'This order was cancelled.' : left ? null : 'All its pieces are in a return already.',
    }
  })
}

/** GET /api/returns/desk/find?code= */
export async function findByCode(raw: unknown, viewer: Viewer, now = new Date()): Promise<FindAnswer> {
  const code = cleanCode(raw)
  const answer: FindAnswer = { code, returns: [], orders: [], product: null, words: '' }
  if (code.length < 3) return { ...answer, words: 'Scan or type a number: of the return, the order, the tracking, the EAN or the SKU.' }
  const context = await deskContext(now)
  // Prisma asks with ILIKE here, so "_" and "%" of a code must stand for themselves: ZZ_1 is not ZZ-1.
  const same = { equals: likeEscaped(code), mode: 'insensitive' as const }
  // The rest of a refund (rest-of-refund.ts) is money, no return: nobody can check it in.
  const rows = async (where: Prisma.ReturnWhereInput, take = MANY) => (await readDesk({ AND: [where, REAL_RETURN] }, { context, take })).desks.map((d) => forViewer(d.row, viewer))
  /** Not finished first, then the newest. */
  const sorted = (list: FindAnswer['returns']) => list.sort((a, b) => Number(a.step === 'done') - Number(b.step === 'done') || b.askedAt.localeCompare(a.askedAt))

  const direct = await rows({ OR: [{ rmaNumber: same }, { id: code }, { channelReturnId: same }, { returnTrackingNumber: same }, ...(code.length >= 10 ? [{ returnTrackingNumber: { contains: likeEscaped(code), mode: 'insensitive' as const } }] : [])] })
  if (direct.length) return { ...answer, returns: sorted(direct), words: direct.length === 1 ? 'Found.' : `${direct.length} returns have this number. Choose one.` }

  const sent = code.length >= 8 ? await prisma.shipment.findMany({ where: { trackingNumber: same }, select: { orderId: true }, take: 5 }) : []
  const orders = await prisma.order.findMany({ where: { deletedAt: null, OR: [{ channelOrderId: same }, { id: { in: [code, ...sent.flatMap((s) => s.orderId ?? [])] } }] }, select: ORDER, take: 5 })
  if (orders.length) {
    const returns = sorted(await rows({ orderId: { in: orders.map((o) => o.id) } }))
    const choices = await choicesOf(orders, context)
    const open = returns.filter((r) => r.step !== 'done')
    return { ...answer, returns, orders: choices, words: open.length ? (open.length === 1 ? 'Found by its order.' : `This order has ${open.length} returns. Choose one.`) : sent.length ? 'This is the parcel we sent: nobody took it. Make a return from its order.' : returns.length ? 'Its return is finished. Make a new one, if another piece came.' : 'The buyer asked for no return. Make one from this order.' }
  }

  const productIds = await productsOf(code)
  if (productIds.length) {
    const [products, waiting, from] = await Promise.all([
      readProducts(productIds),
      rows({ AND: [goodsWhere('requested', 'approved', 'on_the_way', 'arrived'), { isFbaReturn: false, closedAt: null, items: { some: { productId: { in: productIds } } } }] }),
      prisma.order.findMany({ where: { deletedAt: null, status: { in: ['SHIPPED', 'DELIVERED', 'PARTIALLY_SHIPPED'] as never }, items: { some: { productId: { in: productIds } } }, OR: [{ purchaseDate: { gte: new Date(now.getTime() - BACK_DAYS * DAY) } }, { purchaseDate: null, createdAt: { gte: new Date(now.getTime() - BACK_DAYS * DAY) } }] }, orderBy: [{ purchaseDate: 'desc' }, { id: 'desc' }], select: ORDER, take: 60 }),
    ])
    const p = products.get(productIds[0])
    const choices = (await choicesOf(from, context, productIds)).filter((o) => !o.held).slice(0, MANY)
    return { ...answer, returns: sorted(waiting), orders: choices, product: p ? { id: p.id, name: p.name, size: p.size, colour: p.colour, sku: p.sku, image: p.photo } : null, words: waiting.length ? (waiting.length === 1 ? 'One return waits for this product. Look at the name on the parcel.' : `${waiting.length} returns wait for this product. Choose the name on the parcel.`) : choices.length ? 'No return waits for it. Choose the order it came from, or note a parcel without a paper.' : 'No return and no order fits. Note a parcel without a paper.' }
  }
  return { ...answer, words: `Nexus knows no return, order, parcel or product with ${code}. Type the name of the buyer in All returns, or note a parcel without a paper.` }
}

/** The right orders for a parcel without a paper: those that sent this product. */
export async function ordersFor(returnId: string, search: string, now = new Date()): Promise<{ orders: FindAnswer['orders'] } | null> {
  const ret = await prisma.return.findUnique({ where: { id: returnId }, select: { items: { select: { productId: true } } } })
  if (!ret) return null
  const context = await deskContext(now)
  const productIds = ret.items.flatMap((i) => i.productId ?? [])
  const text = search.trim().replace(/^#/, '').slice(0, 100)
  if (!text && !productIds.length) return { orders: [] }
  const like = { contains: likeEscaped(text), mode: 'insensitive' as const }
  const from = new Date(now.getTime() - BACK_DAYS * DAY)
  const orders = await prisma.order.findMany({
    where: { deletedAt: null, AND: [{ OR: [{ purchaseDate: { gte: from } }, { purchaseDate: null, createdAt: { gte: from } }] }, text ? { OR: [{ channelOrderId: like }, { customerName: like }, { shipments: { some: { trackingNumber: like } } }] } : { items: { some: { productId: { in: productIds } } }, status: { in: ['SHIPPED', 'DELIVERED', 'PARTIALLY_SHIPPED'] as never } }] },
    orderBy: [{ purchaseDate: 'desc' }, { id: 'desc' }], select: ORDER, take: 60,
  })
  // A product that is in none of these orders is no reason to hide them: the wrong thing may have come back.
  return { orders: (await choicesOf(orders, context, text ? [] : productIds)).slice(0, MANY) }
}

/** POST /api/returns/desk/from-order: a return of this order. `here` = the goods lie on the table. */
export async function returnFromOrder(body: { orderId?: string; items?: Array<{ orderItemId: string; quantity: number }>; reasonId?: string; here?: boolean; requestedAt?: string; note?: string }, key: string | null, who: ReturnWho, log: RouteLog): Promise<Answer> {
  if (!body.orderId) return no('BAD_INPUT', 'Choose the order first.', 400)
  const lines = (Array.isArray(body.items) ? body.items : []).filter((i) => i && typeof i.orderItemId === 'string')
  if (!lines.length) return no('BAD_INPUT', 'Tick what comes back.', 400)
  const order = await prisma.order.findFirst({ where: { id: body.orderId }, select: { channel: true } })
  const answer = await createReturn({ orderId: body.orderId, channel: order?.channel ?? '', ...(body.requestedAt ? { requestedAt: body.requestedAt } : {}), items: lines.map((l) => ({ orderItemId: l.orderItemId, sku: '', quantity: l.quantity })) }, key, who, log)
  const made = answer.body as { id?: string; error?: string; code?: string; isFbaReturn?: boolean; receivedAt?: Date | null }
  if (!answer.ok || !made.id) return no(made.code ?? 'NOT_MADE', made.error ?? 'The return could not be made.', answer.status)
  const { REASONS } = await import('@nexus/shared/returns')
  const now = new Date()
  const here = body.here === true && !made.isFbaReturn && !made.receivedAt
  // Made by us: that is our yes already.
  await prisma.return.update({ where: { id: made.id }, data: { ...(body.reasonId && body.reasonId in REASONS ? { reasonId: body.reasonId } : {}), ...(made.isFbaReturn ? {} : { authorizedAt: now, status: here ? 'RECEIVED' : 'AUTHORIZED' }), ...(here ? { receivedAt: now, arrivalFrom: 'US' } : {}), version: { increment: 1 } } })
  if (body.note?.trim()) await prisma.returnNote.create({ data: { returnId: made.id, body: body.note.trim().slice(0, 2_000), authorUserId: who.userId } })
  return { ok: true, body: { id: made.id } }
}

/** POST /api/returns/desk/parcel: goods that are here, and nobody knows whose. They wait under "Needs a look". */
export async function parcelWithoutPaper(body: { productId?: string | null; words?: string; quantity?: number; note?: string }, key: string | null, who: ReturnWho): Promise<Answer> {
  const quantity = body.quantity ?? 1
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) return no('BAD_QUANTITY', 'Say how many pieces.', 400)
  if (key) { const twin = await prisma.return.findFirst({ where: { idempotencyKey: key }, select: { id: true } }); if (twin) return { ok: true, body: { id: twin.id } } }
  const product = body.productId ? await prisma.product.findFirst({ where: { id: body.productId, deletedAt: null }, select: { id: true, sku: true } }) : null
  if (body.productId && !product) return no('PRODUCT_NOT_FOUND', 'This product is not in Nexus any more.', 400)
  const words = body.words?.trim().slice(0, 80)
  if (!product && !words) return no('BAD_INPUT', 'Say what is in the parcel, or scan the product.', 400)
  const now = new Date()
  try {
    const ret = await prisma.return.create({
      data: { channel: 'UNKNOWN', rmaNumber: generateRmaNumber(), status: 'RECEIVED', requestedAt: now, receivedAt: now, arrivalFrom: 'US', idempotencyKey: key, items: { create: [{ sku: product?.sku ?? words!, productId: product?.id ?? null, quantity }] }, ...(body.note?.trim() ? { teamNotes: { create: [{ body: body.note.trim().slice(0, 2_000), authorUserId: who.userId }] } } : {}) },
      select: { id: true, rmaNumber: true },
    })
    await prisma.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: ret.id, action: 'create', after: { source: 'parcel-without-paper', quantity, sku: product?.sku ?? words } } })
    return { ok: true, body: { id: ret.id, number: ret.rmaNumber } }
  } catch (error) {
    const twin = key && (error as { code?: string }).code === 'P2002' ? await prisma.return.findFirst({ where: { idempotencyKey: key }, select: { id: true } }) : null
    if (twin) return { ok: true, body: { id: twin.id } }
    throw error
  }
}

/**
 * POST /api/returns/desk/:id/order: "it belongs to this order". The order may have a return already that waits for exactly these
 * goods: then that one is the right one, and this parcel is only its arrival.
 */
export async function matchOrder(id: string, orderId: unknown, who: ReturnWho): Promise<Answer> {
  if (typeof orderId !== 'string' || !orderId) return no('BAD_INPUT', 'Choose the order first.', 400)
  const ret = await prisma.return.findUnique({ where: { id }, include: { items: true } })
  if (!ret) return NOT_HERE
  if (ret.orderId) return no('CHANGED', 'This parcel has its order already.')
  const found = await findReturnOrder(orderId)
  if ('refusal' in found) return no(found.refusal.code, found.refusal.error.replace(/ No return was made\.$/, ''))
  const { order } = found
  if (await amazonKeepsReturn({ isFbaReturn: false, orderId: order.id, channel: order.channel, channelReturnId: null })) return no('AMAZON', 'Amazon ships this order. Its returns go to Amazon.')
  const productIds = ret.items.flatMap((i) => i.productId ?? [])
  const waiting = productIds.length ? await prisma.return.findFirst({ where: { AND: [{ orderId: order.id, id: { not: id }, closedAt: null, isFbaReturn: false }, goodsWhere('requested', 'approved', 'on_the_way'), { items: { some: { productId: { in: productIds } } } }] }, select: { id: true, status: true, authorizedAt: true, rmaNumber: true } }) : null
  if (waiting) {
    await prisma.$transaction(async (tx) => {
      // REJECTED: its pieces came back once, on the other return, and no number counts them two times.
      await tx.return.update({ where: { id: waiting.id }, data: { status: statusAfterGoods(waiting.status, 'RECEIVED'), receivedAt: ret.receivedAt ?? new Date(), authorizedAt: waiting.authorizedAt ?? new Date(), arrivalFrom: 'US', version: { increment: 1 } } })
      await tx.return.update({ where: { id }, data: { status: 'REJECTED', closedAt: new Date(), closedBy: who.userId, closedWhy: `It is the parcel of ${waiting.rmaNumber}.`, version: { increment: 1 } } })
      await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: waiting.id, action: 'receive', after: { fromParcel: id } } })
      await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'close', after: { why: 'It is the parcel of another return', returnId: waiting.id } } })
    })
    return { ok: true, body: { id: waiting.id, words: `The buyer asked for it: this is the parcel of ${waiting.rmaNumber}.` } }
  }
  // Its lines, where they are in the order. A piece that is not in it stays: somebody sent another thing.
  const lines = new Map<string, ReturnLine>()
  for (const item of ret.items) {
    const hit = await resolveReturnLines([{ productId: item.productId, sku: item.sku, quantity: item.quantity }], order, order.channel)
    if ('lines' in hit) lines.set(item.id, hit.lines[0])
  }
  await prisma.$transaction(async (tx) => {
    // Two parcels tied to one order at the same moment: a piece that the other one took a moment ago is not counted twice.
    const tied: ReturnLine[] = []
    for (const [itemId, line] of [...lines]) if (await moreThanSold(tx, order, [...tied, line])) lines.delete(itemId); else tied.push(line)
    for (const [itemId, line] of lines) await tx.returnItem.update({ where: { id: itemId }, data: { orderItemId: line.orderItemId, ...(line.productId ? { productId: line.productId } : {}) } })
    const { count } = await tx.return.updateMany({ where: { id, orderId: null }, data: { orderId: order.id, channel: order.channel, marketplace: order.marketplace, authorizedAt: new Date(), ...(order.currencyCode ? { currencyCode: order.currencyCode } : {}), version: { increment: 1 } } })
    if (count) await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'match-order', after: { orderId: order.id, number: order.channelOrderId } } })
  })
  return { ok: true, body: { id, words: lines.size === ret.items.length ? 'Found. Check the goods now.' : 'The order is noted, but these goods are not in it: check them as “Wrong item”.' } }
}
