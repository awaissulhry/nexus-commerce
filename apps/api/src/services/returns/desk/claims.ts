/**
 * Returns › Claims — money that others owe us. Nexus FINDS a claim in the returns, the money lists and the tracking, keeps its last
 * day, prepares the proof and the text, and remembers what a person did. No channel lets a tool send one: a person sends it by hand.
 *
 *   SAFET         Amazon paid our buyer in full, and what came back was worn, broken or the wrong thing. 60 days after Amazon took
 *                 the money. Before Amazon paid anybody it waits under "Too early".
 *   AMAZON_STOCK  Amazon ships: the buyer has the money, and the goods never came back (day 45 to 105), or Amazon's own report says
 *                 that Amazon or its carrier broke them (60 days). Only while Nexus really reads Amazon's returns: without that list
 *                 every refund would look like "never came back".
 *   EBAY_REPORT   "not as described", and it is as described: eBay gives the label back, €7.30 at most.
 *   CARRIER       our own label, and the parcel is lost. The last day stands in the contract: Nexus does not know it.
 *
 * Found once each (`sourceKey`). A claim that a person answered is never changed again by a finder; also not one that a person asks
 * AGAIN after a no (`resultFrom` = AGAIN while it has no new result): its last day is its own, and the old no in Amazon's list is no
 * answer to it. Only money, or a person, ends it. Money that comes is seen in
 * Amazon's returns report (SAFE-T columns) and in its list of reimbursements; for all others a person says it.
 *
 * Checked on 24 December 2026: SAFE-T columns in the returns report (Amazon's page of that report). The 60 days, the days 45 to 105
 * and eBay's €7.30 come from the research of that day (Amazon's and eBay's own help pages, read through a search tool): NOT opened.
 */
import type { Prisma, ReturnClaim } from '@prisma/client'
import { CLAIM_KINDS, CLAIM_STATES, OUR_FAULT, type ClaimDetail, type ClaimKind, type ClaimRow, type ClaimState, type ClaimsView, type Money } from '@nexus/shared/returns'
import { orderOnChannel, sellerCentral } from '@nexus/shared/channel-links'
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { logger } from '../../../utils/logger.js'
import { centsOfText } from '../../amazon-returns/report-row.js'
import { marketOf } from '../../messages/thread-rules.js'
import { dayOf, daysBetween } from '../../numbers/period.js'
import { readProducts } from '../../numbers/products.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { userNames } from '../../supply/inbound-user-names.js'
import { claimCounts, claimState, claimWhere } from './claims-count.js'
import { claimText, claimTitle, type ClaimCause, type ClaimLanguage } from './claim-texts.js'
import { carrierOf, deskContext, readDesk, type Desk, type DeskContext } from './facts.js'
import { cash, dayWords, isLost } from './steps.js'

const DAY = 86_400_000
const SAFET_DAYS = 60
const STOCK_FROM = 45
const STOCK_UNTIL = 105
const BROKEN_DAYS = 60
/** eBay gives at most this back for a label. */
const EBAY_LABEL_CENTS = 730
const after = (at: Date, days: number) => new Date(at.getTime() + days * DAY)

type Found = Omit<Prisma.ReturnClaimUncheckedCreateInput, 'id' | 'workspaceId'> & { sourceKey: string }

/** What a checked return of ours gives. `drop`: a claim that was only waiting has no ground any more. */
export function claimOfReturn(desk: Desk, now: Date): Found | null {
  const { ret, facts, row } = desk
  if (row.ships === 'AMAZON') {
    if (!/^(WAREHOUSE|DISTRIBUTOR|CARRIER)_DAMAGED$/i.test(ret.channelDisposition ?? '')) return null
    const at = ret.receivedAt ?? ret.createdAt
    return { ...base(desk), sourceKey: `BROKEN:${ret.id}`, kind: 'AMAZON_STOCK', cause: 'BROKEN_AT_AMAZON', takenAt: at, lastDay: after(at, BROKEN_DAYS), amountCents: null }
  }
  const odd = row.pieces.find((p) => p.odd)?.odd
  const bad = row.pieces.some((p) => p.grade === 'DAMAGED' || p.grade === 'UNUSABLE')
  if (row.channel === 'AMAZON' && (odd || bad) && row.order) {
    // Paid by us with less money: the wear is taken off already. Paid by Amazon: that is the claim.
    const byAmazon = facts.money === 'paid' && facts.refund?.how === 'AMAZON'
    if (!byAmazon && !['open', 'to_be_paid'].includes(facts.money)) return null
    const cause: ClaimCause = !odd ? 'WORN' : odd === 'NOTHING' || odd === 'PART_MISSING' ? 'NOTHING_INSIDE' : 'WRONG_ITEM'
    const takenAt = byAmazon ? facts.refund!.paidAt : null
    return { ...base(desk), sourceKey: `SAFET:${ret.id}`, kind: 'SAFET', cause, takenAt, lastDay: takenAt && after(takenAt, SAFET_DAYS), amountCents: (byAmazon ? facts.refund!.amount?.cents : null) ?? row.paid?.cents ?? null }
  }
  if (isLost(facts, now) && facts.labelOurs) return { ...base(desk), sourceKey: `LOST:${ret.id}`, kind: 'CARRIER', cause: 'LOST', carrier: carrierOf(ret), takenAt: ret.lastScanAt ?? ret.inTransitAt, lastDay: null, amountCents: row.paid?.cents ?? null }
  const fine = row.pieces.length > 0 && row.pieces.every((p) => !p.odd && (p.grade === 'NEW' || p.grade === 'LIKE_NEW'))
  if (row.channel === 'EBAY' && fine && OUR_FAULT.includes(desk.reason) && desk.reason !== 'wrong' && ret.labelPaidBy === 'US') return { ...base(desk), sourceKey: `EBAY:${ret.id}`, kind: 'EBAY_REPORT', cause: 'AS_DESCRIBED', takenAt: facts.refund?.paidAt ?? null, lastDay: null, amountCents: Math.min(EBAY_LABEL_CENTS, ret.labelCostCents ?? EBAY_LABEL_CENTS), currencyCode: 'EUR' }
  return null
}
const base = ({ ret, row }: Desk) => ({ returnId: ret.id, orderId: row.order?.id ?? null, productId: row.pieces[0]?.productId ?? null, sku: row.pieces[0]?.sku ?? null, quantity: row.count || 1, channel: row.channel, marketplace: row.market, currencyCode: row.paid?.currency ?? 'EUR' })

/** Asked again after a no, and not answered since. */
const AGAIN = 'AGAIN'
const NOT_AGAIN = { OR: [{ resultFrom: null }, { resultFrom: { not: AGAIN } }] } satisfies Prisma.ReturnClaimWhereInput

/** The claims of one return are made one after the other: the finder, and every press of "Make a claim". */
const lockReturn = (tx: Prisma.TransactionClient, returnId: string) => tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${returnId} FOR UPDATE`

async function keep(found: Found): Promise<'new' | 'changed' | 'same'> {
  const old = await prisma.returnClaim.findFirst({ where: { sourceKey: found.sourceKey } })
  if (!old) {
    try {
      return await prisma.$transaction(async (tx) => {
        // A person made this claim by hand already: the finder never asks for the same goods a second time. Only "Do not claim this" leaves them free.
        if (found.returnId) {
          await lockReturn(tx, found.returnId)
          if (await tx.returnClaim.findFirst({ where: { returnId: found.returnId, kind: found.kind, cause: 'BY_HAND', OR: [{ result: null }, { result: { not: 'LEFT' } }] }, select: { id: true } })) return 'same' as const
        }
        await tx.returnClaim.create({ data: found })
        return 'new' as const
      })
    } catch (error) { if ((error as { code?: string }).code === 'P2002') return 'same'; throw error }
  }
  if (old.sentAt || old.result || old.resultFrom === AGAIN) return 'same'
  const time = (d: unknown) => (d ? new Date(d as string).getTime() : null)
  if (old.amountCents === (found.amountCents ?? null) && time(old.takenAt) === time(found.takenAt) && time(old.lastDay) === time(found.lastDay) && old.cause === found.cause) return 'same'
  await prisma.returnClaim.updateMany({ where: { id: old.id, sentAt: null, result: null, ...NOT_AGAIN }, data: { amountCents: found.amountCents ?? null, takenAt: found.takenAt ?? null, lastDay: found.lastDay ?? null, cause: found.cause, quantity: found.quantity } })
  return 'changed'
}

/** The ground is gone (graded again, or paid with less): what nobody sent goes too. */
const dropGroundless = async (returnIds: readonly string[]) => (returnIds.length ? (await prisma.returnClaim.deleteMany({ where: { returnId: { in: [...returnIds] }, sentAt: null, result: null, cause: { not: 'BY_HAND' }, sourceKey: { startsWith: 'SAFET:' }, ...NOT_AGAIN } })).count : 0)

/** After a check, a payment or a scan: the claims of one return. Never throws. */
export async function claimForReturn(returnId: string, context?: DeskContext): Promise<{ found: boolean; words: string | null }> {
  try {
    const { desks, context: ctx } = await readDesk({ id: returnId }, { context })
    const desk = desks[0]
    if (!desk) return { found: false, words: null }
    const claim = claimOfReturn(desk, ctx.now)
    if (claim) { const kept = await keep(claim); return { found: true, words: kept === 'new' ? `A claim is made ready: ${claimTitle(claim.cause).toLowerCase()}.` : null } }
    await dropGroundless([returnId])
    return { found: false, words: null }
  } catch (error) {
    logger.error('returns: the claims of a return could not be looked for', { returnId, error: error instanceof Error ? error.message : String(error) })
    return { found: false, words: null }
  }
}

/** Amazon ships it, the buyer has the money, and nothing came back. */
async function neverCame(context: DeskContext): Promise<Found[]> {
  const { now } = context
  const [reads, refunds] = await Promise.all([
    prisma.return.count({ where: { isFbaReturn: true, createdAt: { gte: after(now, -STOCK_UNTIL) } } }),
    prisma.financialTransaction.findMany({ where: { transactionType: 'Refund', transactionDate: { gte: after(now, -STOCK_UNTIL), lte: now }, order: { channel: 'AMAZON', fulfillmentMethod: { in: ['FBA', 'AFN'] }, deletedAt: null } }, orderBy: { transactionDate: 'asc' }, select: { orderId: true, transactionDate: true, currencyCode: true, order: { select: { channelOrderId: true, marketplace: true, returns: { select: { id: true } }, items: { select: { productId: true, sku: true, quantity: true } } } } }, take: 2_000 }),
  ])
  if (!reads || !refunds.length) return []
  const open = refunds.filter((r) => r.order.returns.length === 0)
  const paid = new Set((await prisma.fbaReimbursement.findMany({ where: { amazonOrderId: { in: open.map((r) => r.order.channelOrderId) } }, select: { amazonOrderId: true } })).map((r) => r.amazonOrderId))
  const products = await readProducts(open.flatMap((r) => r.order.items.flatMap((i) => i.productId ?? [])))
  const seen = new Set<string>()
  return open.flatMap((r): Found[] => {
    if (seen.has(r.orderId) || paid.has(r.order.channelOrderId)) return []
    seen.add(r.orderId)
    const costs = r.order.items.map((i) => (i.productId ? products.get(i.productId)?.costCents ?? null : null))
    // Amazon pays what the goods cost us, not the price.
    const amountCents = costs.some((c) => c === null) ? null : r.order.items.reduce((n, i, k) => n + costs[k]! * i.quantity, 0)
    return [{ sourceKey: `NEVER:${r.orderId}`, kind: 'AMAZON_STOCK', cause: 'NEVER_CAME', orderId: r.orderId, productId: r.order.items[0]?.productId ?? null, sku: r.order.items[0]?.sku ?? null, quantity: r.order.items.reduce((n, i) => n + i.quantity, 0) || 1, channel: 'AMAZON', marketplace: marketOf(r.order.marketplace), takenAt: r.transactionDate, opensAt: after(r.transactionDate, STOCK_FROM), lastDay: after(r.transactionDate, STOCK_UNTIL), amountCents, currencyCode: 'EUR' }]
  })
}

/** Money that came, or a no, as Amazon's own lists say it. */
async function seeAnswers(now: Date): Promise<number> {
  const open = await prisma.returnClaim.findMany({ where: { result: null, kind: { in: ['SAFET', 'AMAZON_STOCK'] } }, select: { id: true, kind: true, orderId: true, amountCents: true, sentAt: true, resultFrom: true, return: { select: { channelData: true } } }, take: 2_000 })
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: open.flatMap((c) => c.orderId ?? []) } }, select: { id: true, channelOrderId: true } })).map((o) => [o.id, o.channelOrderId]))
  const back = await prisma.fbaReimbursement.findMany({ where: { amazonOrderId: { in: [...orders.values()] } }, select: { amazonOrderId: true, totalAmountCents: true, approvalDate: true } })
  let seen = 0
  for (const claim of open) {
    if (claim.kind === 'AMAZON_STOCK') {
      const rows = back.filter((b) => b.amazonOrderId === orders.get(claim.orderId ?? ''))
      const cents = rows.reduce((n, r) => n + r.totalAmountCents, 0)
      if (cents <= 0) continue
      seen += (await prisma.returnClaim.updateMany({ where: { id: claim.id, result: null }, data: { result: claim.amountCents !== null && cents < claim.amountCents ? 'PART' : 'PAID', resultCents: cents, resultAt: rows[0].approvalDate, resultFrom: 'CHANNEL' } })).count
      continue
    }
    const data = (claim.return?.channelData ?? {}) as Record<string, unknown>
    const cents = centsOfText(data.safeTReimbursement == null ? null : String(data.safeTReimbursement))
    const state = String(data.safeTClaimState ?? '')
    if (cents) seen += (await prisma.returnClaim.updateMany({ where: { id: claim.id, result: null }, data: { result: claim.amountCents !== null && cents < claim.amountCents ? 'PART' : 'PAID', resultCents: cents, resultAt: now, resultFrom: 'CHANNEL', caseNumber: String(data.safeTClaimId ?? '') || null } })).count
    // The list still holds the no from before, and the number of the old case.
    else if (claim.resultFrom === AGAIN) continue
    else if (/den(?:ied|y)|reject|declin/i.test(state)) seen += (await prisma.returnClaim.updateMany({ where: { id: claim.id, result: null }, data: { result: 'NO', resultAt: now, resultFrom: 'CHANNEL', resultWhy: String(data.safeTReason ?? '') || 'Amazon said no', caseNumber: String(data.safeTClaimId ?? '') || null } })).count
    else if (data.safeTClaimId && !claim.sentAt) await prisma.returnClaim.updateMany({ where: { id: claim.id, sentAt: null }, data: { sentAt: now, caseNumber: String(data.safeTClaimId) } })
  }
  return seen
}

/** The daily look, and "Refresh" on the page. Reads only what Nexus holds; calls nobody. */
export async function findClaims(now = new Date()): Promise<{ looked: number; new: number; changed: number; answered: number; over: number }> {
  const context = await deskContext(now)
  const recent = after(now, -STOCK_UNTIL)
  const { desks } = await readDesk({
    OR: [
      { isFbaReturn: false, channel: 'AMAZON', inspectedAt: { gte: recent } }, { isFbaReturn: true, channelDisposition: { in: ['WAREHOUSE_DAMAGED', 'DISTRIBUTOR_DAMAGED', 'CARRIER_DAMAGED'] }, createdAt: { gte: after(now, -BROKEN_DAYS) } },
      { isFbaReturn: false, inTransitAt: { gte: recent }, receivedAt: null, closedAt: null }, { channel: 'EBAY', inspectedAt: { gte: recent } },
    ],
  }, { context, take: 3_000 })
  const products = await readProducts(desks.flatMap((d) => d.row.pieces.flatMap((p) => p.productId ?? [])))
  const found = desks.flatMap((d): Found[] => {
    const claim = claimOfReturn(d, now)
    if (!claim) return []
    if (claim.cause === 'BROKEN_AT_AMAZON') { const cost = d.row.pieces.map((p) => (p.productId ? products.get(p.productId)?.costCents ?? null : null)); return [{ ...claim, currencyCode: 'EUR', amountCents: cost.some((c) => c === null) ? null : d.row.pieces.reduce((n, p, i) => n + cost[i]! * p.quantity, 0) }] }
    return [claim]
  })
  // A payment on the channel, or in Nexus, took the ground away since the last look.
  const standing = new Set(found.flatMap((f) => f.returnId ?? []))
  await dropGroundless(desks.flatMap((d) => (d.row.channel === 'AMAZON' && d.row.ships === 'US' && !standing.has(d.ret.id) ? [d.ret.id] : [])))
  found.push(...(await neverCame(context)))
  const sum = { looked: desks.length, new: 0, changed: 0, answered: 0, over: 0 }
  for (const claim of found) { const kept = await keep(claim); if (kept === 'new') sum.new++; else if (kept === 'changed') sum.changed++ }
  sum.answered = await seeAnswers(now)
  sum.over = (await prisma.returnClaim.updateMany({ where: { result: null, sentAt: null, lastDay: { lt: now } }, data: { result: 'LEFT', resultAt: now, resultFrom: 'CHANNEL', resultWhy: 'The last day went by' } })).count
  return sum
}

// ── What the page shows ─────────────────────────────────────────────

const INCLUDE = { return: { select: { id: true, rmaNumber: true, returnTrackingNumber: true, returnLabelCarrier: true, channelData: true, receivedAt: true, inspectedAt: true, checkedBy: true, lastScanAt: true, inTransitAt: true, items: { select: { conditionGrade: true, notes: true, photoUrls: true, oddKind: true } } } } } satisfies Prisma.ReturnClaimInclude
type ClaimRowRead = Prisma.ReturnClaimGetPayload<{ include: typeof INCLUDE }>

/** Amazon pays what the goods cost us: the sum of such a claim IS our cost. Only a person who may see money reads it (25 December 2026). */
const isOurCost = (c: { kind: string }) => c.kind === 'AMAZON_STOCK'
/** The claim as this person may read it: without the right to see money no sum that tells our cost, nowhere. */
export const forEyes = <C extends { kind: string; amountCents: number | null; resultCents: number | null }>(c: C, seesMoney: boolean): C => (seesMoney || !isOurCost(c) ? c : { ...c, amountCents: null, resultCents: null })

function whenOf(c: ClaimRowRead, state: ClaimState, now: Date, timeZone: string): Pick<ClaimRow, 'when' | 'whenSub' | 'tone'> {
  const left = (at: Date) => daysBetween(dayOf(now, timeZone), dayOf(at, timeZone))
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
  switch (state) {
    case 'send': {
      if (!c.lastDay) return { when: 'Not known', whenSub: 'soon is better', tone: 'neutral' }
      const n = left(c.lastDay)
      return { when: `Last day ${dayWords(c.lastDay, timeZone)}`, whenSub: n <= 0 ? 'today' : `${days(n)} left`, tone: n <= 4 ? 'danger' : n <= 7 ? 'warning' : 'neutral' }
    }
    case 'early': return c.opensAt && c.opensAt > now ? { when: `From ${dayWords(c.opensAt, timeZone)}`, whenSub: `day ${c.takenAt ? -left(c.takenAt) : '–'} of ${STOCK_FROM}`, tone: 'neutral' } : { when: 'Waits', whenSub: 'Amazon did not pay yet', tone: 'neutral' }
    case 'sent': { const n = -left(c.sentAt!); return { when: `Sent ${dayWords(c.sentAt!, timeZone)}`, whenSub: n >= 7 ? `${days(n)}, no answer` : n <= 0 ? 'today' : days(n), tone: n >= 7 ? 'warning' : 'neutral' } }
    case 'paid': return { when: `Came ${c.resultAt ? dayWords(c.resultAt, timeZone) : ''}`.trim(), whenSub: c.result !== 'PART' ? 'all of it' : c.resultCents !== null && c.amountCents !== null ? `${cash({ cents: c.resultCents, currency: c.currencyCode })} of ${cash({ cents: c.amountCents, currency: c.currencyCode })}` : 'only a part', tone: 'neutral' }
    case 'no': return { when: `No${c.resultAt ? ` on ${dayWords(c.resultAt, timeZone)}` : ''}`, whenSub: c.resultWhy ?? 'no reason noted', tone: 'neutral' }
  }
}
const whoOf = (c: ClaimRowRead) => (c.kind === 'CARRIER' ? c.carrier ?? 'The carrier' : `${channelLabel(c.channel)}${c.marketplace ? ` ${c.marketplace}` : ''}`)

async function rowsOf(all: readonly ClaimRowRead[], now: Date, timeZone: string, seesMoney: boolean): Promise<ClaimRow[]> {
  const claims = all.map((c) => forEyes(c, seesMoney))
  const [products, orders] = await Promise.all([readProducts(claims.flatMap((c) => c.productId ?? [])), prisma.order.findMany({ where: { id: { in: claims.flatMap((c) => c.orderId ?? []) } }, select: { id: true, channelOrderId: true } })])
  return claims.flatMap((c, i): ClaimRow[] => {
    const state = claimState(c, now)
    if (!state) return []
    const product = c.productId ? products.get(c.productId) : undefined
    const order = orders.find((o) => o.id === c.orderId)
    const amount: Money | null = (state === 'paid' ? c.resultCents ?? c.amountCents : c.amountCents) === null ? null : { cents: (state === 'paid' ? c.resultCents ?? c.amountCents : c.amountCents)!, currency: c.currencyCode }
    return [{ id: c.id, kind: c.kind as ClaimKind, state, title: claimTitle(c.cause), who: whoOf(c), channel: c.channel, market: c.marketplace, product: product ? { name: product.name, size: product.size, colour: product.colour, image: product.photo, sku: c.sku } : c.sku ? { name: c.sku, size: null, colour: null, image: null, sku: c.sku } : null, quantity: c.quantity, order: order ? { id: order.id, number: order.channelOrderId } : null, returnId: c.returnId, amount, ...(c === all[i] || (all[i].amountCents === null && all[i].resultCents === null) ? {} : { amountHidden: true }), lastDay: c.lastDay?.toISOString() ?? null, ...whenOf(c, state, now, timeZone) }]
  })
}

/** GET /api/returns/desk/claims */
export async function claimsView(q: { state?: string }, viewer: Pick<Viewer, 'seesMoney'>, now = new Date()): Promise<Omit<ClaimsView, 'tabs'>> {
  const context = await deskContext(now)
  const { timeZone } = context.ctx.place
  const state: ClaimState = q.state && q.state in CLAIM_STATES ? q.state as ClaimState : 'send'
  const [counts, claims, money] = await Promise.all([
    claimCounts(now), prisma.returnClaim.findMany({ where: claimWhere(state, now), include: INCLUDE, orderBy: state === 'send' ? [{ lastDay: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] : state === 'early' ? [{ opensAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] : [{ updatedAt: 'desc' }], take: 500 }),
    prisma.returnClaim.findMany({ where: { OR: [claimWhere('send', now), claimWhere('sent', now), { AND: [claimWhere('paid', now), { resultAt: { gte: after(now, -90) } }] }] }, select: { result: true, sentAt: true, opensAt: true, lastDay: true, kind: true, takenAt: true, amountCents: true, resultCents: true, currencyCode: true } }),
  ])
  const today = dayOf(now, timeZone)
  const eur = (cents: number | null, currency: string) => { const rate = context.ctx.perEuro(currency, today); return cents === null || !rate ? 0 : Math.round(cents / rate) }
  const sum = (wanted: ClaimState, test: (c: (typeof money)[number]) => boolean = () => true) => money.filter((c) => (viewer.seesMoney || !isOurCost(c)) && claimState(c, now) === wanted && test(c)).reduce((n, c) => n + eur(wanted === 'paid' ? c.resultCents ?? c.amountCents : c.amountCents, c.currencyCode), 0)
  return { readAt: now.toISOString(), state, counts, sums: { endsIn7Days: sum('send', (c) => !!c.lastDay && c.lastDay < after(now, 7)), toAsk: sum('send'), sent: sum('sent'), came90Days: sum('paid') }, sumsHidden: !viewer.seesMoney && money.some(isOurCost), rows: await rowsOf(claims, now, timeZone, viewer.seesMoney) }
}

const LANGUAGES: readonly string[] = ['it', 'de', 'fr', 'es', 'en']
/** GET /api/returns/desk/claims/:id */
export async function claimDetail(id: string, viewer: Viewer, now = new Date()): Promise<ClaimDetail | null> {
  const stored = await prisma.returnClaim.findFirst({ where: { id }, include: INCLUDE })
  if (!stored) return null
  const claim = forEyes(stored, viewer.seesMoney)
  const { ctx } = await deskContext(now)
  const { timeZone } = ctx.place
  const [row] = await rowsOf([stored], now, timeZone, viewer.seesMoney)
  const back = claim.return
  const [order, names] = await Promise.all([
    claim.orderId ? prisma.order.findFirst({ where: { id: claim.orderId }, select: { channelOrderId: true, marketplace: true, channel: true, deliveredAt: true, shipments: { where: { status: { not: 'CANCELLED' }, deletedAt: null }, take: 1, orderBy: { createdAt: 'desc' }, select: { trackingCarrier: true, carrierCode: true, trackingNumber: true, deliveredAt: true } } } }) : null,
    userNames([claim.sentBy, back?.checkedBy ?? null]),
  ])
  const photos = back?.items.flatMap((i) => i.photoUrls) ?? []
  const note = back?.items.find((i) => i.notes?.trim())?.notes ?? (claim.cause === 'BY_HAND' ? claim.resultWhy : null)
  const grade = back?.items.find((i) => i.conditionGrade)?.conditionGrade
  const parcel = order?.shipments[0]
  const deliveredAt = parcel?.deliveredAt ?? order?.deliveredAt ?? null
  const on = (at: Date | null | undefined) => (at ? dayWords(at, timeZone) : null)
  const proof: ClaimDetail['proof'] = [
    { words: 'Photo when we packed', sub: 'Nexus keeps no photo of the packing yet', ok: false, photo: null },
    ...(claim.kind === 'AMAZON_STOCK' ? [] : photos.length ? photos.slice(0, 3).map((photo, i) => ({ words: i === 0 ? 'Photo when it came back' : `Photo ${i + 1}`, sub: [on(back?.inspectedAt), i === 0 ? note : null].filter(Boolean).join(' · '), ok: true, photo })) : [{ words: 'Photo when it came back', sub: 'There is no photo', ok: false, photo: null }]),
    { words: 'Delivered to the buyer', sub: [parcel?.trackingCarrier, on(deliveredAt)].filter(Boolean).join(' · ') || 'Not known', ok: !!deliveredAt, photo: null },
    ...(back?.inspectedAt ? [{ words: 'Checked by us', sub: [on(back.inspectedAt), grade ? `“${grade.toLowerCase().replace(/_/g, ' ')}”` : null, back.checkedBy ? names.get(back.checkedBy) : null].filter(Boolean).join(' · '), ok: true, photo: null }] : []),
    ...(claim.kind === 'SAFET' || claim.kind === 'AMAZON_STOCK' ? [{ words: 'Money taken by Amazon', sub: claim.takenAt ? on(claim.takenAt)! : 'Not yet', ok: !!claim.takenAt, photo: null }] : []),
  ]
  const wanted = languageOfPlace(claim.marketplace, claim.marketplace)
  const language = (LANGUAGES.includes(wanted ?? '') ? wanted : 'en') as ClaimLanguage
  const product = row?.product
  const facts = {
    order: order?.channelOrderId ?? '–', sku: claim.sku ?? '–', product: [product?.name, product?.size].filter(Boolean).join(' ') || claim.sku || '–', quantity: claim.quantity, came: null, note, photos: photos.length, tracking: back?.returnTrackingNumber ?? null, scan: null, money: null,
  }
  const say = (lang: ClaimLanguage) => {
    const date = (at: Date | null | undefined) => (at ? new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(at) : null)
    const money = claim.amountCents === null ? null : new Intl.NumberFormat(lang === 'en' ? 'en-IE' : lang, { style: 'currency', currency: claim.currencyCode }).format(claim.amountCents / 100)
    return claimText(claim.cause as ClaimCause, lang, { ...facts, came: date(claim.cause === 'AS_DESCRIBED' ? back?.inspectedAt : back?.receivedAt), scan: date(back?.lastScanAt ?? back?.inTransitAt), money })
  }
  const state = claimState(claim, now)
  const right = viewer.can('returns.process') ? null : 'You need the right: work on returns.'
  const page = claim.kind === 'SAFET' ? { words: 'Open Seller Central', url: `${sellerCentral(claim.marketplace)}/safet-claims` } : claim.kind === 'AMAZON_STOCK' ? { words: 'Open Seller Central', url: `${sellerCentral(claim.marketplace)}/cu/case-dashboard` } : claim.kind === 'EBAY_REPORT' && order ? orderOnChannel({ channel: 'EBAY', marketplace: claim.marketplace, number: order.channelOrderId }) : null
  const at = row?.amount ? cash(row.amount) : null
  return {
    row: row ?? { ...(await rowsOf([{ ...stored, result: null, sentAt: null, lastDay: null, opensAt: null, takenAt: claim.takenAt ?? now }], now, timeZone, viewer.seesMoney))[0] },
    most: claim.kind === 'SAFET' ? `${at ?? 'What Amazon took'} at most, Amazon decides.` : claim.kind === 'AMAZON_STOCK' ? 'Amazon pays what the goods cost us, not the price.' : claim.kind === 'EBAY_REPORT' ? 'The label, €7.30 at most.' : 'The carrier pays by its contract.',
    rule: CLAIM_KINDS[claim.kind as ClaimKind].rule, proof, text: { own: say(language), en: say('en'), language: languageName(language) }, page,
    sent: claim.sentAt ? { at: claim.sentAt.toISOString(), by: (claim.sentBy && names.get(claim.sentBy)) || null, caseNumber: claim.caseNumber } : null,
    result: claim.result ? { words: claim.result === 'PAID' ? 'The money came.' : claim.result === 'PART' ? 'Only a part came.' : claim.result === 'NO' ? `They said no${claim.resultWhy ? `: ${claim.resultWhy}` : ''}.` : `Left: ${claim.resultWhy ?? 'you do not claim this'}.`, at: (claim.resultAt ?? claim.updatedAt).toISOString() } : null,
    acts: { sent: right ?? (state === 'send' ? null : state === 'early' ? 'It is too early.' : 'It is sent already.'), result: right ?? (state === 'sent' ? null : 'Send it first.'), leave: right ?? (state === 'send' || state === 'early' ? null : 'It is sent already.'), again: right ?? (state === 'no' ? null : 'Only after a no.') },
  }
}

export type ClaimAnswer = { ok: true; undo: { claimId: string; before: Record<string, unknown> } } | { ok: false; status: number; code: string; error: string }
const no = (code: string, error: string, status = 409): ClaimAnswer => ({ ok: false, status, code, error })

/** "I have sent it", "Yes, it came", "Only a part", "They said no", "Do not claim this", "Ask again". A person says it; Nexus sends nothing. */
export async function answerClaim(id: string, body: { act?: string; caseNumber?: string | null; cents?: number; why?: string | null }, actor: string | null, now = new Date()): Promise<ClaimAnswer> {
  const claim = await prisma.returnClaim.findFirst({ where: { id } })
  if (!claim) return no('NOT_FOUND', 'This claim is not here.', 404)
  const state = claimState(claim, now)
  const caseNumber = body.caseNumber?.trim().slice(0, 80) || claim.caseNumber
  const why = body.why?.trim().slice(0, 300) || null
  let data: Prisma.ReturnClaimUncheckedUpdateManyInput
  switch (body.act) {
    case 'sent': if (state !== 'send') return no('WRONG_STATE', state === 'early' ? 'It is too early for this claim.' : 'This claim is sent already. Look again.'); data = { sentAt: now, sentBy: actor, caseNumber }; break
    case 'paid': case 'part': {
      if (state !== 'sent') return no('WRONG_STATE', 'Send the claim first, then say what came.')
      const cents = body.act === 'paid' ? body.cents ?? claim.amountCents : body.cents
      if (cents !== null && (!Number.isInteger(cents) || cents! <= 0)) return no('BAD_AMOUNT', 'Type how much came.', 400)
      data = { result: body.act === 'paid' ? 'PAID' : 'PART', resultCents: cents, resultAt: now, resultFrom: 'PERSON', resultBy: actor }; break
    }
    case 'no': if (state !== 'sent') return no('WRONG_STATE', 'Send the claim first.'); data = { result: 'NO', resultAt: now, resultFrom: 'PERSON', resultBy: actor, resultWhy: why }; break
    case 'leave': if (state !== 'send' && state !== 'early') return no('WRONG_STATE', 'This claim is sent already.'); data = { result: 'LEFT', resultAt: now, resultFrom: 'PERSON', resultBy: actor, resultWhy: why ?? 'You do not claim this' }; break
    case 'again': if (state !== 'no') return no('WRONG_STATE', 'Only a claim that got a no can be asked again.'); data = { result: null, resultAt: null, resultFrom: AGAIN, resultBy: null, resultWhy: null, resultCents: null, sentAt: null, sentBy: null, lastDay: claim.resultAt ? after(claim.resultAt, 90) : null }; break
    default: return no('BAD_INPUT', 'Say what happened with the claim.', 400)
  }
  const [saved] = await prisma.returnClaim.updateManyAndReturn({ where: { id, updatedAt: claim.updatedAt }, data, select: { updatedAt: true } })
  if (!saved) return no('CHANGED', 'Somebody changed this claim a moment ago. Look again.')
  const { sentAt, sentBy, caseNumber: oldCase, result, resultCents, resultAt, resultFrom, resultBy, resultWhy, lastDay } = claim
  await prisma.auditLog.create({ data: { userId: actor, entityType: claim.returnId ? 'Return' : 'ReturnClaim', entityId: claim.returnId ?? claim.id, action: `claim-${body.act}`, before: { claimId: id, state }, after: { claimId: id, title: claimTitle(claim.cause), ...(data.resultCents ? { cents: data.resultCents as number } : {}), ...(caseNumber ? { caseNumber } : {}) } } })
  return { ok: true, undo: { claimId: id, before: { sentAt, sentBy, caseNumber: oldCase, result, resultCents, resultAt, resultFrom, resultBy, resultWhy, lastDay, saved: saved.updatedAt } } }
}
/** Undo of the last press: only these columns, only of this claim, and only while nobody (and no list of Amazon) answered after it. */
export async function undoClaim(id: string, before: Record<string, unknown>, actor: string | null): Promise<ClaimAnswer> {
  const claim = await prisma.returnClaim.findFirst({ where: { id }, select: { id: true, returnId: true } })
  if (!claim) return no('NOT_FOUND', 'This claim is not here.', 404)
  const date = (v: unknown) => { const at = typeof v === 'string' ? new Date(v) : null; return at && !Number.isNaN(at.getTime()) ? at : null }
  const word = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : null)
  const result = ['PAID', 'PART', 'NO', 'LEFT'].includes(before.result as string) ? before.result as string : null
  const saved = date(before.saved)
  const { count } = await prisma.returnClaim.updateMany({ where: { id, ...(saved ? { updatedAt: saved } : {}) }, data: { sentAt: date(before.sentAt), sentBy: word(before.sentBy), caseNumber: word(before.caseNumber), result, resultCents: Number.isInteger(before.resultCents) ? before.resultCents as number : null, resultAt: date(before.resultAt), resultFrom: word(before.resultFrom), resultBy: word(before.resultBy), resultWhy: word(before.resultWhy), lastDay: date(before.lastDay) } })
  if (!count) return no('CHANGED', 'Somebody changed this claim after you. Look again.')
  await prisma.auditLog.create({ data: { userId: actor, entityType: claim.returnId ? 'Return' : 'ReturnClaim', entityId: claim.returnId ?? id, action: 'claim-undo', after: { claimId: id } } })
  return { ok: true, undo: { claimId: id, before: {} } }
}

/** "Make a claim" in the return window: a person knows more than the finder. */
export async function makeClaim(returnId: string, body: { kind?: string; why?: string }, actor: string | null, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; status: number; code: string; error: string }> {
  const kind = (Object.keys(CLAIM_KINDS) as ClaimKind[]).find((k) => k === body.kind)
  if (!kind) return { ok: false, status: 400, code: 'BAD_INPUT', error: 'Say who owes the money: Amazon, eBay or the carrier.' }
  const { desks } = await readDesk({ id: returnId }, { context: await deskContext(now) })
  const desk = desks[0]
  if (!desk) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'This return is not here.' }
  const takenAt = desk.facts.refund?.paidAt ?? null
  const { row, made } = await prisma.$transaction(async (tx) => {
    await lockReturn(tx, returnId)
    const open = await tx.returnClaim.findFirst({ where: { returnId, kind, result: null }, select: { id: true } })
    if (open) return { row: open, made: false }
    const claim = await tx.returnClaim.create({ data: { ...base(desk), sourceKey: `HAND:${returnId}:${kind}:${now.getTime()}`, kind, cause: 'BY_HAND', carrier: kind === 'CARRIER' ? carrierOf(desk.ret) : null, takenAt: kind === 'SAFET' ? takenAt ?? now : takenAt, lastDay: kind === 'SAFET' && takenAt ? after(takenAt, SAFET_DAYS) : null, amountCents: desk.row.paid?.cents ?? null, resultWhy: body.why?.trim().slice(0, 300) || null }, select: { id: true } })
    return { row: claim, made: true }
  })
  if (made) await prisma.auditLog.create({ data: { userId: actor, entityType: 'Return', entityId: returnId, action: 'claim-made', after: { claimId: row.id, kind } } })
  return { ok: true, id: row.id }
}
