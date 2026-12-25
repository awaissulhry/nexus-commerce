/**
 * The one writer of sales (`PriceSale`, `PriceSaleLine`): make, change, end, end with Undo, put a price back, and what the
 * clock does (`tickSales`). Every price leaves through the price door, every eBay discount through `ebay-markdown.service`.
 *
 * A line says honestly where it stands: PLANNED (Nexus acts on the first day) · SENT (the channel has it and does the rest)
 * · ON (Nexus put the price in) · REFUSED (with the channel's words) · ENDED · NOT_BACK (over, and the old price is not back).
 *
 * ONE HAND FOR ONE LINE. "Send", its Undo, "End now" and the clock can work at the same moment, and a long "Send" takes
 * minutes. So a planned line is taken before it is sent (`take`: PLANNED with `startedAt` set), and whoever comes second leaves
 * it alone. Without it (24 December 2026) the clock started a Shopify line a second time, noted the SALE price as the old
 * price, and the end of the sale "put back" the sale price: the product stayed cheap for ever.
 */
import { Prisma, type PriceSaleLine } from '@prisma/client'
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import { endMarkdownOnEbay, pushMarkdownToEbay } from '../../ebay-markdown.service.js'
import { writeChannelPrices, type PriceWriteOutcome, type PriceWriteTarget } from '../../pim/channel-price-write.service.js'
import { storedCompareAt } from '../../pim/compare-at-price.js'
import { readSaleWindows } from '../../pim/sale-window.js'
import { noDiscount, notLowerWords } from '../prices/lowest-price.js'
import { cents } from '../prices/price-now.js'
import { forgetPrices, priceTable, readPriceTable } from '../prices/prices-read.js'
import { saleMoments, saleWhen, todayIn, type SaleWhen } from '../sale-days.js'
import { checkAsk, EBAY_OFF, ebayCuts, planSale, SaleAskError, type EbayCut, type SaleAsk, type SalePlan, type SalePlanLine } from './sale-plan.js'

const day = (d: Date) => d.toISOString().slice(0, 10)
const date = (d: string) => new Date(`${d}T00:00:00Z`)
export const OPEN = ['PLANNED', 'SENT', 'ON'] as const
export const SALE = 'PriceSale'

type Line = PriceSaleLine
type SaleDays = { id: string; firstDay: Date; lastDay: Date | null }
export const whenOf = (sale: Pick<SaleDays, 'firstDay' | 'lastDay'>, marketplace: string, now: Date): SaleWhen =>
  saleWhen({ start: day(sale.firstDay), end: sale.lastDay ? day(sale.lastDay) : '9999-12-31' }, todayIn(marketplace, now))

export interface SaleAnswer { saleId: string | null; /** Prices in the sale now. */ count: number; left: SalePlanLine[]; low: SalePlanLine[]; question?: string; refused: Array<{ sku: string; column: string; words: string }> }

/** Look first: nothing is saved or sent. `saleId`: the planned sale that is being changed; it is no other sale to itself. */
export const checkSale = async (ask: SaleAsk, now = new Date(), saleId?: string): Promise<SalePlan> => planSale(ask, await priceTable({ now }), { now, saleId })

export async function makeSale(ask: SaleAsk, opts: { by: string | null; lowToo?: boolean; now?: Date }): Promise<SaleAnswer> {
  const now = opts.now ?? new Date()
  const plan = await planSale(ask, await readPriceTable(now), { now })
  return save(ask, plan, opts, now)
}

async function save(ask: SaleAsk, plan: SalePlan, opts: { by: string | null; lowToo?: boolean }, now: Date, saleId?: string): Promise<SaleAnswer> {
  const low = opts.lowToo ? [] : plan.lines.filter((l) => l.ok && l.ask)
  const go = plan.lines.filter((l) => l.ok && (opts.lowToo || !l.ask))
  const left = plan.lines.filter((l) => !l.ok)
  if (!go.length) return { saleId: saleId ?? null, count: 0, left, low, refused: [], ...(low.length ? { question: low.length === 1 ? `${low[0].ask} Send it?` : `${low.length} prices leave less than 15 %. Send them?` } : {}) }
  const facts = { name: ask.name.trim().slice(0, 120), how: ask.how, value: ask.how === 'PERCENT' ? ask.value : ask.value / 100, currency: ask.how === 'PERCENT' ? null : ask.currency!.toUpperCase(), endsIn90: !!ask.endsIn90, firstDay: date(ask.firstDay), lastDay: date(ask.lastDay) }
  const lines = go.map((l) => ({
    channelListingId: l.listingId, productId: l.productId, sku: l.sku, channel: l.column.split(':')[0], marketplace: l.column.split(':')[1], currency: l.currency, way: l.way,
    wasPrice: l.nowCents! / 100, salePrice: l.saleCents! / 100, lowestBefore: l.oldCents === null ? null : l.oldCents / 100,
  }))
  const sale = saleId
    ? await prisma.priceSale.update({ where: { id: saleId }, data: { ...facts, lines: { deleteMany: {}, create: lines } }, include: { lines: true } })
    : await prisma.priceSale.create({ data: { ...facts, createdBy: opts.by, lines: { create: lines } }, include: { lines: true } })
  const cuts = new Map(go.flatMap((l) => { const c = ebayCuts.get(l); return c ? [[l.listingId, c] as const] : [] }))
  const refused = await begin(sale, sale.lines, now, cuts)
  await auditLogService.write({ userId: opts.by, entityType: SALE, entityId: sale.id, action: saleId ? 'change' : 'make', before: null, after: { name: facts.name, first: ask.firstDay, last: ask.lastDay, prices: go.length }, metadata: opts.lowToo && go.some((l) => l.ask) ? { saidYesTo: go.filter((l) => l.ask).map((l) => ({ sku: l.sku, column: l.column, words: l.ask })) } : null } as never)
  forgetPrices()
  return { saleId: sale.id, count: go.length - refused.length, left, low, refused }
}

const actorOf = (saleId: string) => `sale:${saleId}`
const answersOf = (results: readonly PriceWriteOutcome[]) => new Map(results.map((r) => [r.listingId, r]))
const landed = (r: PriceWriteOutcome | undefined) => r?.outcome === 'applied' || r?.outcome === 'noop'
const says = (r: PriceWriteOutcome | undefined) => r?.reason ?? 'The price was not changed.'

/** What can be done now for these lines: tell Amazon and eBay, and put the price in at Shopify when the sale runs today. */
async function begin(sale: SaleDays, lines: readonly Line[], now: Date, cuts?: ReadonlyMap<string, EbayCut>): Promise<SaleAnswer['refused']> {
  const refused: SaleAnswer['refused'] = []
  const refuse = async (line: Line, words: string) => { refused.push({ sku: line.sku, column: `${line.channel}:${line.marketplace}`, words }); await mark(line.id, { state: 'REFUSED', words, startedAt: null }) }
  const listing = (l: Line) => l.channelListingId!
  const mine = lines.filter((l) => l.channelListingId && l.state === 'PLANNED')
  /** Prices change between "Send" and the first day: one that is no discount any more does not go out. */
  const stillLower = async (go: Line[]) => {
    const high = await noDiscount(go.map((l) => ({ listingId: listing(l), saleCents: cents(l.salePrice)!, firstDay: day(sale.firstDay) })), sale.id)
    for (const l of go) if (high.has(listing(l))) await refuse(l, notLowerWords(high.get(listing(l))!, l.currency))
    return go.filter((l) => !high.has(listing(l)))
  }
  const actor = actorOf(sale.id)

  // Amazon holds one sale for a listing. While another one is not over, this one waits here and goes out after it.
  const amazon = mine.filter((l) => l.way === 'AMAZON')
  if (amazon.length && sale.lastDay) {
    const [held, windows] = await Promise.all([
      prisma.channelListing.findMany({ where: { id: { in: amazon.map(listing) }, salePrice: { not: null } }, select: { id: true, marketplace: true, salePrice: true } }),
      readSaleWindows(prisma as never, amazon.map(listing)),
    ])
    const busy = new Set(held.filter((h) => { const w = windows.get(h.id); return w?.start && w.end && saleWhen(w, todayIn(h.marketplace, now)) !== 'ENDED' }).map((h) => h.id))
    const free = await take(await stillLower(amazon.filter((l) => !busy.has(listing(l)))))
    if (free.length) {
      const { results } = await writeChannelPrices({
        targets: free.map((l): PriceWriteTarget => ({ listingId: listing(l), sale: { value: Number(l.salePrice), start: day(sale.firstDay), end: day(sale.lastDay!) }, unguardedReason: 'price-sale' })), actor, source: 'MANUAL_OVERRIDE', reason: 'Sale',
      })
      const answers = answersOf(results)
      for (const l of free) {
        const r = answers.get(listing(l))
        if (landed(r)) await mark(l.id, { state: 'SENT', words: r!.notSent ?? null, startedAt: saleMoments({ start: day(sale.firstDay), end: null }, l.marketplace).from })
        else await refuse(l, says(r))
      }
    }
  }

  const byItem = new Map<string, { cut: EbayCut; lines: Line[] }>()
  for (const l of await stillLower(mine.filter((x) => x.way === 'EBAY'))) {
    const cut = cuts?.get(listing(l)) ?? (await cutAgain(l))
    if (!cut) { await refuse(l, 'eBay takes no such discount.'); continue }
    const group = byItem.get(cut.item)
    if (group) group.lines.push(l); else byItem.set(cut.item, { cut, lines: [l] })
  }
  for (const { cut, lines: wanted } of byItem.values()) {
    const own = await take(wanted)
    if (!own.length) continue
    const [first] = own
    const moments = saleMoments({ start: day(sale.firstDay), end: sale.lastDay ? day(sale.lastDay) : null }, first.marketplace)
    const markdown = await prisma.ebayMarkdown.create({ data: {
      channelListingId: listing(first), discountType: cut.type === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_PRICE', discountValue: cut.type === 'PERCENTAGE' ? cut.value : Number(first.salePrice),
      originalPrice: first.wasPrice, markdownPrice: first.salePrice, currency: first.currency, status: 'DRAFT', startDate: moments.from > now ? moments.from : new Date(now.getTime() + 60_000), endDate: moments.to,
    } })
    // Written down before it goes: a server that stops now finds it again (`pickUp`).
    await prisma.priceSaleLine.updateMany({ where: { id: { in: own.map((l) => l.id) } }, data: { markdownId: markdown.id } })
    const pushed = await pushMarkdownToEbay(prisma as never, markdown.id)
    for (const l of own) {
      if (pushed.ok && pushed.liveMode) await mark(l.id, { state: 'SENT', markdownId: markdown.id, startedAt: markdown.startDate, words: null })
      else await refuse(l, pushed.error ?? EBAY_OFF)
    }
    if (!pushed.ok || !pushed.liveMode) { await prisma.priceSaleLine.updateMany({ where: { markdownId: markdown.id }, data: { markdownId: null } }); await prisma.ebayMarkdown.delete({ where: { id: markdown.id } }) }
  }

  const shops = await take(await stillLower(mine.filter((x) => x.way === 'SHOPIFY' && whenOf(sale, x.marketplace, now) === 'RUNNING')))
  if (shops.length) {
    const before = new Map((await prisma.channelListing.findMany({ where: { id: { in: shops.map(listing) } }, select: { id: true, price: true, priceOverride: true, followMasterPrice: true, platformAttributes: true } })).map((l) => [l.id, l]))
    for (const l of shops) if (!before.has(listing(l))) await refuse(l, 'The listing is not there any more.')
    const there = shops.filter((l) => before.has(listing(l)))
    // The old price is written down before the sale price goes in: a server that stops in between can still put it back.
    // When the shop has the sale price already, the note from before is the true one: the sale price is never "the old price".
    const backOf = (l: Line) => {
      const at = before.get(listing(l))!
      const priceCents = cents(at.followMasterPrice ? at.price : at.priceOverride ?? at.price)
      return l.putBack && !at.followMasterPrice && priceCents === cents(l.salePrice) ? l.putBack : { follow: at.followMasterPrice, priceCents, compareAt: storedCompareAt(at.platformAttributes).value }
    }
    for (const l of there) await mark(l.id, { putBack: backOf(l) })
    const { results } = await writeChannelPrices({ targets: there.map((l): PriceWriteTarget => ({ listingId: listing(l), price: Number(l.salePrice), compareAt: Number(l.wasPrice), unguardedReason: 'price-sale' })), actor, source: 'MANUAL_OVERRIDE', reason: 'Sale' })
    const answers = answersOf(results)
    for (const l of there) {
      const r = answers.get(listing(l))
      if (landed(r)) await mark(l.id, { state: 'ON', startedAt: now, words: r!.notSent ?? null })
      else await refuse(l, says(r))
    }
  }
  return refused
}
const mark = (id: string, data: Prisma.PriceSaleLineUncheckedUpdateInput) => prisma.priceSaleLine.update({ where: { id }, data })

/** A server that stops in the middle of "Send" lets its lines go after this. */
const LET_GO_MS = 600_000
const letGo = () => new Date(Date.now() - LET_GO_MS)
/** Somebody sends this planned line right now. */
const onItsWay = (l: Line) => l.state === 'PLANNED' && l.startedAt !== null && l.startedAt > letGo()
const ON_ITS_WAY = 'This price is on its way to the channel at this moment. Try again in a minute.'
/** Nobody has this planned line: it was never sent, or the hand that had it stopped. */
const nobodys = (ids: string[]): Prisma.PriceSaleLineWhereInput => ({ id: { in: ids }, state: 'PLANNED', OR: [{ startedAt: null }, { startedAt: { lte: letGo() } }] })
/** Takes these lines for this hand; answers the ones it got, as they stand in the database now. */
const take = async (lines: readonly Line[]): Promise<Line[]> => {
  const got = new Map((await prisma.priceSaleLine.updateManyAndReturn({ where: nobodys(lines.map((l) => l.id)), data: { startedAt: new Date() } })).map((l) => [l.id, l]))
  return lines.flatMap((l) => got.get(l.id) ?? [])
}

/**
 * A server that stops in the middle of "Send" (a release) leaves lines that say PLANNED while the channel has the sale.
 * Here they get their true state, so that the clock does not send a second one and "End now" does not forget one.
 */
async function pickUp(sale: SaleDays, lines: readonly Line[]): Promise<Line[]> {
  const planned = lines.filter((l) => l.channelListingId && l.state === 'PLANNED' && (l.way === 'AMAZON' || l.markdownId || l.putBack))
  if (!planned.length) return [...lines]
  const ids = planned.map((l) => l.channelListingId!)
  const [listings, windows, markdowns] = await Promise.all([
    prisma.channelListing.findMany({ where: { id: { in: ids } }, select: { id: true, price: true, priceOverride: true, salePrice: true, followMasterPrice: true } }), readSaleWindows(prisma as never, ids),
    prisma.ebayMarkdown.findMany({ where: { id: { in: planned.flatMap((l) => l.markdownId ?? []) } }, select: { id: true, externalPromotionId: true, startDate: true } }),
  ])
  const found = new Map<string, Prisma.PriceSaleLineUncheckedUpdateInput>()
  for (const l of planned) {
    const at = listings.find((x) => x.id === l.channelListingId), markdown = markdowns.find((m) => m.id === l.markdownId)
    if (l.way === 'AMAZON' && at && cents(at.salePrice) === cents(l.salePrice) && windows.get(at.id)?.start === day(sale.firstDay)) found.set(l.id, { state: 'SENT', startedAt: saleMoments({ start: day(sale.firstDay), end: null }, l.marketplace).from })
    if (l.way === 'EBAY' && markdown?.externalPromotionId) found.set(l.id, { state: 'SENT', startedAt: markdown.startDate })
    if (l.way === 'SHOPIFY' && at && !at.followMasterPrice && cents(at.priceOverride ?? at.price) === cents(l.salePrice)) found.set(l.id, { state: 'ON', startedAt: l.updatedAt })
  }
  for (const [id, data] of found) await mark(id, data)
  // A discount that was written down and never reached eBay: it goes again as a new one.
  const never = markdowns.filter((m) => !m.externalPromotionId).map((m) => m.id)
  if (never.length) { await prisma.priceSaleLine.updateMany({ where: { markdownId: { in: never } }, data: { markdownId: null } }); await prisma.ebayMarkdown.deleteMany({ where: { id: { in: never } } }) }
  return lines.map((l) => (found.has(l.id) ? { ...l, ...found.get(l.id) } as Line : l.markdownId && never.includes(l.markdownId) ? { ...l, markdownId: null } : l))
}

/** The eBay discount of a line that was saved before: from its two prices. */
async function cutAgain(l: Line): Promise<EbayCut | null> {
  const { ebayCut } = await import('./sale-plan.js')
  const item = (await prisma.channelListing.findUnique({ where: { id: l.channelListingId! }, select: { externalListingId: true } }))?.externalListingId
  const cut = ebayCut([{ nowCents: cents(l.wasPrice), saleCents: cents(l.salePrice), currency: l.currency }])
  return item && cut ? { ...cut, item } : null
}

/** Take the sale off these lines, at the channel too. A line whose channel says no stays open and says why. */
async function finish(sale: SaleDays, before: readonly Line[], now: Date): Promise<Array<{ sku: string; column: string; words: string }>> {
  const lines = [...await pickUp(sale, before.filter((l) => !onItsWay(l))), ...before.filter(onItsWay)]
  const failed: Array<{ sku: string; column: string; words: string }> = []
  const fail = async (l: Line, words: string) => { failed.push({ sku: l.sku, column: `${l.channel}:${l.marketplace}`, words }); await mark(l.id, { words }) }
  const done = (l: Line, words: string | null = null) => mark(l.id, { state: 'ENDED', endedAt: now, words })
  const actor = actorOf(sale.id)
  const open = lines.filter((l) => (OPEN as readonly string[]).includes(l.state) || l.state === 'NOT_BACK')
  /** eBay's words when it did not end it, else null. */
  const markdowns = new Map<string, string | null>()
  const own = open.flatMap((l) => (l.channelListingId && l.state !== 'PLANNED' && (l.way === 'AMAZON' || l.way === 'SHOPIFY') ? [l.channelListingId] : []))
  const listings = new Map((await prisma.channelListing.findMany({ where: { id: { in: own } }, select: { id: true, price: true, priceOverride: true, salePrice: true, followMasterPrice: true } })).map((l) => [l.id, l]))
  const windows = await readSaleWindows(prisma as never, own)
  const writes: Array<{ line: Line; target: PriceWriteTarget; words: string | null }> = []
  for (const l of open) {
    if (l.state === 'PLANNED' && l.way !== 'BY_HAND') {
      // Asked again in the write itself: a line that somebody sends at this moment is not "ended" behind their back.
      const { count } = await prisma.priceSaleLine.updateMany({ where: nobodys([l.id]), data: { state: 'ENDED', endedAt: now, startedAt: null, words: null } })
      if (!count) failed.push({ sku: l.sku, column: `${l.channel}:${l.marketplace}`, words: ON_ITS_WAY })
      continue
    }
    if (!l.channelListingId || l.way === 'BY_HAND') { await done(l); continue }
    if (l.way === 'EBAY') {
      if (l.markdownId && !markdowns.has(l.markdownId)) { const r = await endMarkdownOnEbay(prisma as never, l.markdownId, 'ENDED', now); markdowns.set(l.markdownId, r.ok === false ? r.error : null) }
      const words = l.markdownId ? markdowns.get(l.markdownId)! : null
      if (words === null) await done(l); else await fail(l, words)
      continue
    }
    const listing = listings.get(l.channelListingId)
    if (!listing) { await done(l, 'The listing is not there any more.'); continue }
    if (l.way === 'AMAZON') {
      // Only the sale this line set: one that a person typed since stays.
      const ours = cents(listing.salePrice) === cents(l.salePrice) && windows.get(l.channelListingId)?.start === day(sale.firstDay)
      if (!ours) { await done(l, listing.salePrice === null ? null : 'Somebody set another sale on this listing. It stays.'); continue }
      writes.push({ line: l, target: { listingId: l.channelListingId, sale: { value: null, start: null, end: null }, unguardedReason: 'price-sale' }, words: null })
      continue
    }
    const back = (l.putBack ?? {}) as { follow?: boolean; priceCents?: number | null; compareAt?: number | null }
    // Somebody typed another price during the sale: that price stays, only the struck-through one goes away.
    const changed = listing.followMasterPrice || cents(listing.priceOverride ?? listing.price) !== cents(l.salePrice)
    writes.push({
      line: l, words: changed ? 'The price was changed during the sale. It stays.' : null,
      target: { listingId: l.channelListingId, compareAt: back.compareAt ?? null, unguardedReason: 'price-sale', ...(changed ? {} : back.follow ? { follow: true } : { price: (back.priceCents ?? cents(l.wasPrice)!) / 100 }) },
    })
  }
  if (writes.length) {
    const { results } = await writeChannelPrices({ targets: writes.map((w) => w.target), actor, source: 'MANUAL_OVERRIDE', reason: 'Sale ended' })
    const answers = answersOf(results)
    for (const { line, words } of writes) {
      const r = answers.get(line.channelListingId!)
      if (landed(r)) await done(line, words ?? r!.notSent ?? null)
      else if (line.way === 'AMAZON') await fail(line, says(r))
      else { failed.push({ sku: line.sku, column: `${line.channel}:${line.marketplace}`, words: says(r) }); await mark(line.id, { state: 'NOT_BACK', words: says(r) }) }
    }
  }
  forgetPrices()
  return failed
}

export interface EndAnswer { ended: boolean; /** The id for Undo (`/undo-end`); null = it cannot be started again. */ undoId?: string | null; /** Lines whose channel did not end it, in its words: they still run. */ failed: Array<{ sku: string; column: string; words: string }> }
const eventAction = async (madeFrom: string | null, isActive: boolean) => { if (madeFrom?.startsWith('action:')) await prisma.retailEventPriceAction.updateMany({ where: { id: madeFrom.slice(7) }, data: { isActive } }) }

/** "End now": also takes back a sale that has not begun. `undoEnd` makes it again. */
export async function endSale(id: string, by: string | null, now = new Date()): Promise<EndAnswer | null> {
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: true } })
  if (!sale) return null
  if (sale.endedAt) return { ended: true, undoId: null, failed: [] }
  // A sale of an event: the event must not put it in again.
  await eventAction(sale.madeFrom, false)
  const failed = await finish(sale, sale.lines, now)
  if (!failed.length) await prisma.priceSale.update({ where: { id }, data: { endedAt: now, endedBy: by } })
  await auditLogService.write({ userId: by, entityType: SALE, entityId: id, action: 'end', before: null, after: { failed: failed.length } } as never)
  return { ended: !failed.length, undoId: failed.length ? null : id, failed }
}

/** Undo of "End now": the same prices and days once more, when the last day is not over. */
export async function undoEnd(id: string, by: string | null, now = new Date()): Promise<SaleAnswer | null> {
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: true } })
  if (!sale) return null
  if (!sale.endedAt) return { saleId: id, count: sale.lines.length, left: [], low: [], refused: [] }
  const again = sale.lines.filter((l) => l.state === 'ENDED' && l.channelListingId && whenOf(sale, l.marketplace, now) !== 'ENDED')
  if (!again.length) throw new SaleAskError('The last day of this sale is over. Make it again with new days.')
  // Two presses at one moment: one of them starts it. The price to put back is noted anew: it can be another one than before.
  const mine = await prisma.$transaction(async (tx) => {
    const { count } = await tx.priceSale.updateMany({ where: { id, endedAt: { not: null } }, data: { endedAt: null, endedBy: null } })
    if (count) await tx.priceSaleLine.updateMany({ where: { id: { in: again.map((l) => l.id) }, state: 'ENDED' }, data: { state: 'PLANNED', endedAt: null, startedAt: null, words: null, markdownId: null, putBack: Prisma.DbNull } })
    return count > 0
  })
  if (!mine) return { saleId: id, count: again.length, left: [], low: [], refused: [] }
  await eventAction(sale.madeFrom, true)
  const refused = await begin(sale, again.map((l) => ({ ...l, state: 'PLANNED', startedAt: null, markdownId: null, putBack: null })), now)
  await auditLogService.write({ userId: by, entityType: SALE, entityId: id, action: 'undo-end', before: null, after: { count: again.length } } as never)
  forgetPrices()
  return { saleId: id, count: again.length - refused.length, left: [], low: [], refused }
}

/**
 * Change a sale. One that has not begun can change in everything: it is taken back and made again under the same name. One
 * that runs keeps its prices and its first day: only its name and its last day change.
 */
export async function changeSale(id: string, ask: SaleAsk, opts: { by: string | null; lowToo?: boolean; now?: Date }): Promise<SaleAnswer | null> {
  const now = opts.now ?? new Date()
  checkAsk(ask)
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: true } })
  if (!sale) return null
  if (sale.endedAt) throw new SaleAskError('This sale has ended. Make it again.')
  const begun = sale.lines.some((l) => whenOf(sale, l.marketplace, now) !== 'PLANNED')
  if (begun && (ask.firstDay !== day(sale.firstDay) || ask.how !== sale.how || (ask.how === 'PERCENT' ? ask.value : ask.value / 100) !== Number(sale.value))) throw new SaleAskError('This sale runs. Its last day and its name can change. For another price: end it and make a new one.')
  const plan = begun ? null : await planSale(ask, await readPriceTable(now), { now, saleId: id })
  // Looked at before anything is taken away: a change that would leave nothing changes nothing.
  if (plan && !plan.lines.some((l) => l.ok && (opts.lowToo || !l.ask))) return save(ask, plan, opts, now, id)
  if (begun && saleWhen({ start: ask.firstDay, end: ask.lastDay }, todayIn(sale.lines[0].marketplace, now)) === 'ENDED') throw new SaleAskError('That last day is over already. Press End now.')
  if (begun) {
    const others = await planSale({ ...ask, productIds: [...new Set(sale.lines.map((l) => l.productId ?? ''))], where: [...new Set(sale.lines.map((l) => `${l.channel}:${l.marketplace}`))] }, await readPriceTable(now), { now, saleId: id })
    const clash = others.lines.find((l) => l.no === 'OTHER_SALE' && sale.lines.some((own) => own.channelListingId === l.listingId))
    if (clash) throw new SaleAskError(`${clash.sku}: ${clash.words}.`)
    // A sale of before this rule that is no discount: it can end earlier, it cannot run longer.
    const lines = sale.lines.filter((l) => l.channelListingId && (OPEN as readonly string[]).includes(l.state))
    const high = sale.lastDay && ask.lastDay > day(sale.lastDay) ? await noDiscount(lines.map((l) => ({ listingId: l.channelListingId!, saleCents: cents(l.salePrice)!, firstDay: ask.firstDay })), id) : null
    const dear = high && lines.find((l) => high.has(l.channelListingId!))
    if (dear) throw new SaleAskError(`This sale cannot run longer. ${dear.sku}: ${notLowerWords(high.get(dear.channelListingId!)!, dear.currency)}. By the EU rule it is no discount.`)
  }
  const failed = plan ? await finish(sale, sale.lines, now) : await newLastDay(sale, sale.lines, ask.lastDay, now)
  if (failed.length) return { saleId: id, count: 0, left: [], low: [], refused: failed }
  if (plan) return save(ask, plan, opts, now, id)
  await prisma.priceSale.update({ where: { id }, data: { name: ask.name.trim().slice(0, 120), lastDay: date(ask.lastDay) } })
  await auditLogService.write({ userId: opts.by, entityType: SALE, entityId: id, action: 'change', before: { last: sale.lastDay && day(sale.lastDay) }, after: { last: ask.lastDay } } as never)
  forgetPrices()
  return { saleId: id, count: sale.lines.length, left: [], low: [], refused: [] }
}

async function newLastDay(sale: SaleDays, lines: readonly Line[], last: string, now: Date) {
  const failed: Array<{ sku: string; column: string; words: string }> = []
  const amazon = lines.filter((l) => l.way === 'AMAZON' && l.state === 'SENT' && l.channelListingId)
  if (amazon.length) {
    const { results } = await writeChannelPrices({ targets: amazon.map((l) => ({ listingId: l.channelListingId!, sale: { value: Number(l.salePrice), start: day(sale.firstDay), end: last }, unguardedReason: 'price-sale' as const })), actor: actorOf(sale.id), source: 'MANUAL_OVERRIDE', reason: 'Sale: new last day' })
    const answers = answersOf(results)
    for (const l of amazon) { const r = answers.get(l.channelListingId!); if (!landed(r)) failed.push({ sku: l.sku, column: `AMAZON:${l.marketplace}`, words: says(r) }) }
  }
  const { moveMarkdownEnd } = await import('../../ebay-markdown.service.js')
  for (const id of new Set(lines.filter((l) => l.way === 'EBAY' && l.state === 'SENT' && l.markdownId).map((l) => l.markdownId!))) {
    const line = lines.find((l) => l.markdownId === id)!
    const r = await moveMarkdownEnd(prisma as never, id, saleMoments({ start: last, end: last }, line.marketplace).to!, now)
    if (r.ok === false) failed.push({ sku: line.sku, column: `EBAY:${line.marketplace}`, words: r.error })
  }
  return failed
}

/** "Put it back": the old price goes out once more for the lines that did not come back. */
export async function putBack(id: string, by: string | null, now = new Date()): Promise<EndAnswer | null> {
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: { where: { state: 'NOT_BACK' } } } })
  if (!sale) return null
  const failed = await finish(sale, sale.lines, now)
  await auditLogService.write({ userId: by, entityType: SALE, entityId: id, action: 'put-back', before: null, after: { lines: sale.lines.length, failed: failed.length } } as never)
  return { ended: !failed.length, failed }
}

export interface TickAnswer { begun: number; ended: number; notBack: number }
/**
 * What the clock does, every few minutes: the first day of a Shopify sale, the end of every sale, an Amazon sale that
 * waited for another one, and a look at the channel after the end. It only does what a person asked for with "Send" in
 * Pricing: an event ends in its own timer (`promotion-scheduler.service.ts`), and a discount from before this page is only
 * shown (`leftovers.ts`). Nothing that existed before is ever touched (`after-a-release.vitest.test.ts`).
 */
const MADE_HERE = ['PERSON', 'CLAUDE']
export async function tickSales(now = new Date()): Promise<TickAnswer> {
  const sales = await prisma.priceSale.findMany({ where: { endedAt: null, source: { in: MADE_HERE }, lines: { some: { state: { in: [...OPEN] } } } }, include: { lines: { where: { state: { in: [...OPEN] } } } } })
  const answer: TickAnswer = { begun: 0, ended: 0, notBack: 0 }
  for (const sale of sales) {
    const over = sale.lines.filter((l) => whenOf(sale, l.marketplace, now) === 'ENDED' && !onItsWay(l))
    // eBay ended it by itself: Nexus only writes it down. Amazon did too, but Nexus still holds the sale price of the listing
    // and would send it with the next price, so it is cleared. Shopify gets the old price back.
    const byThemselves = over.filter((l) => l.way === 'EBAY' || l.way === 'BY_HAND')
    for (const l of byThemselves) await mark(l.id, { state: 'ENDED', endedAt: now, words: null })
    if (byThemselves.some((l) => l.markdownId)) await prisma.ebayMarkdown.updateMany({ where: { id: { in: byThemselves.flatMap((l) => l.markdownId ?? []) }, status: { in: ['ACTIVE', 'SCHEDULED'] } }, data: { status: 'ENDED' } })
    const ours = over.filter((l) => l.way === 'AMAZON' || l.way === 'SHOPIFY')
    const failed = ours.length ? await finish(sale, ours, now) : []
    answer.ended += over.length - failed.length
    // An eBay discount goes out with "Send". One that still waits after ten minutes: the server stopped in the middle.
    const stuck = now.getTime() - sale.updatedAt.getTime() > 600_000
    const waiting = sale.lines.filter((l) => l.state === 'PLANNED' && !over.includes(l) && !onItsWay(l) && (l.way === 'AMAZON' || l.way === 'SHOPIFY' || (l.way === 'EBAY' && stuck)))
    if (waiting.length) { await begin(sale, await pickUp(sale, waiting), now); answer.begun += waiting.length }
    // A line that could not be taken off stays open, and the clock tries it again: the sale is over when no line is.
    if (over.length) await prisma.priceSale.updateMany({ where: { id: sale.id, endedAt: null, lines: { none: { state: { in: [...OPEN] } } } }, data: { endedAt: now } })
  }
  answer.notBack = await lookAfterTheEnd(now)
  if (answer.ended || answer.begun) forgetPrices()
  return answer
}

/** Shopify: the old price was sent, and the shop refused it. The line says so until it is back. */
async function lookAfterTheEnd(now: Date): Promise<number> {
  const lines = await prisma.priceSaleLine.findMany({ where: { state: 'ENDED', way: 'SHOPIFY', endedAt: { gte: new Date(now.getTime() - 3 * 86_400_000) }, channelListingId: { not: null } }, select: { id: true, channelListingId: true, endedAt: true } })
  let count = 0
  for (const l of lines) {
    const row = await prisma.outboundSyncQueue.findFirst({ where: { channelListingId: l.channelListingId!, syncType: 'PRICE_UPDATE', syncStatus: { not: 'CANCELLED' }, createdAt: { gte: new Date(l.endedAt!.getTime() - 60_000) } }, orderBy: { createdAt: 'desc' }, select: { syncStatus: true, errorMessage: true, nextRetryAt: true, isDead: true } })
    if (row?.syncStatus === 'FAILED' && (row.isDead || !row.nextRetryAt)) { await mark(l.id, { state: 'NOT_BACK', words: row.errorMessage ?? 'The shop did not take the old price.' }); count++ }
  }
  return count
}
