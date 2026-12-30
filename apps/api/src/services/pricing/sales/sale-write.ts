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
 *
 * NO ANSWER IS NO "NO". When the line to eBay breaks, nobody knows if the discount runs. The line stays PLANNED with its discount written
 * down, and the clock (or "End now") looks at eBay first: `pickUp`. Until 27 December 2026 it was called refused and forgotten, so a
 * discount could run that nobody saw, and "Send" once more made a second one.
 *
 * ONE SALE AT A TIME ON ONE SHOPIFY PRICE. The shop holds one price. While another sale has it, a new one waits, and the clock
 * first ends what is over and only then begins what comes: else the second sale takes the price of the first for the old one.
 */
import { Prisma, type PriceSaleLine } from '@prisma/client'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { auditLogService } from '../../audit-log.service.js'
import { endMarkdownOnEbay, pushMarkdownToEbay, settleMarkdown } from '../../ebay-markdown.service.js'
import { NO_CLEAR_ANSWER } from '../../ebay-offer-once.js'
import { masterCurrency } from '../../fx-rate.service.js'
import { computeListingPrice } from '../../pim/follower-price.js'
import { writeChannelPrices, type PriceWriteOutcome, type PriceWriteTarget } from '../../pim/channel-price-write.service.js'
import { WRITE_IT } from '../../pim/floor-today.js'
import { readSaleWindows } from '../../pim/sale-window.js'
import { lowestBefore, noDiscount, notLowerWords } from '../prices/lowest-price.js'
import { askMany } from '../prices/price-change.js'
import { cents } from '../prices/price-now.js'
import { forgetPrices, priceTable, readPriceTable } from '../prices/prices-read.js'
import { dayWords } from '../days-words.js'
import { money } from '../money-words.js'
import { saleMoments, savedEnd, saleWhen, todayIn, type SaleWhen } from '../sale-days.js'
import { crossedOutBefore, NOT_SEEN } from './shop-now.js'
import { checkAsk, EBAY_OFF, ebayCuts, inOther, otherSales, planSale, SaleAskError, salePriceOf, notBeforeToday, type EbayCut, type SaleAsk, type SalePlan, type SalePlanLine } from './sale-plan.js'

export const day = (d: Date) => d.toISOString().slice(0, 10)
const date = (d: string) => new Date(`${d}T00:00:00Z`)
export const OPEN = ['PLANNED', 'SENT', 'ON'] as const
export const SALE = 'PriceSale'

type Line = PriceSaleLine
type SaleDays = { id: string; firstDay: Date; lastDay: Date | null }
export const whenOf = (sale: Pick<SaleDays, 'firstDay' | 'lastDay'>, marketplace: string, now: Date): SaleWhen =>
  saleWhen({ start: day(sale.firstDay), end: sale.lastDay ? day(sale.lastDay) : '9999-12-31' }, todayIn(marketplace, now))

export interface SaleAnswer { saleId: string | null; /** Prices in the sale now. */ count: number; left: SalePlanLine[]; low: SalePlanLine[]; question?: string; refused: Array<{ sku: string; column: string; words: string }> }

/** Look first: nothing is saved or sent. `saleId`: the planned sale that is being changed; it is no other sale to itself. */
export const checkSale = async (ask: SaleAsk, now = new Date(), saleId?: string): Promise<SalePlan> => { notBeforeToday(ask, now); return planSale(ask, await priceTable({ now }), { now, saleId }) }

/** Who asked for it: a person in Pricing, or Claude (a person said yes to it). The clock treats both the same. */
type MadeBy = 'PERSON' | 'CLAUDE'
export async function makeSale(ask: SaleAsk, opts: { by: string | null; lowToo?: boolean; now?: Date; source?: MadeBy }): Promise<SaleAnswer> {
  const now = opts.now ?? new Date()
  notBeforeToday(ask, now)
  const plan = await planSale(ask, await readPriceTable(now), { now })
  return save(ask, plan, opts, now)
}

async function save(ask: SaleAsk, plan: SalePlan, opts: { by: string | null; lowToo?: boolean; source?: MadeBy }, now: Date, saleId?: string): Promise<SaleAnswer> {
  const low = opts.lowToo ? [] : plan.lines.filter((l) => l.ok && l.ask)
  const wanted = plan.lines.filter((l) => l.ok && (opts.lowToo || !l.ask))
  const left = plan.lines.filter((l) => !l.ok)
  if (!wanted.length) return { saleId: saleId ?? null, count: 0, left, low, refused: [], ...(low.length ? { question: askSale(low) } : {}) }
  const facts = { name: ask.name.trim().slice(0, 120), how: ask.how, value: ask.how === 'PERCENT' ? ask.value : ask.value / 100, currency: ask.how === 'PERCENT' ? null : ask.currency!.toUpperCase(), endsIn90: !!ask.endsIn90, firstDay: date(ask.firstDay), lastDay: date(ask.lastDay) }
  const linesOf = (go: readonly SalePlanLine[]) => go.map((l) => ({
    channelListingId: l.listingId, productId: l.productId, sku: l.sku, channel: l.column.split(':')[0], marketplace: l.column.split(':')[1], currency: l.currency, way: l.way,
    wasPrice: l.nowCents! / 100, salePrice: l.saleCents! / 100, lowestBefore: l.oldCents === null ? null : l.oldCents / 100,
  }))
  // Two sales on one price at one moment (two presses, two approvals): the second one looks once more, alone, and leaves out what the first one took.
  const { sale, go } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`price-sale:${workspaceIdForQuery()}`}, 0))`
    const others = await otherSales(wanted.map((l) => l.listingId), saleId, tx)
    const go = wanted.filter((l) => { const words = inOther(others.get(l.listingId) ?? [], ask); if (words) left.push({ ...l, ok: false, no: 'OTHER_SALE', words }); return !words })
    if (!go.length) {
      // A change took its old lines back before it came here: it is over.
      if (saleId) await tx.priceSale.update({ where: { id: saleId }, data: { endedAt: now, endedBy: opts.by } })
      return { sale: null, go }
    }
    const lines = linesOf(go)
    return { go, sale: saleId
      ? await tx.priceSale.update({ where: { id: saleId }, data: { ...facts, lines: { deleteMany: {}, create: lines } }, include: { lines: true } })
      : await tx.priceSale.create({ data: { ...facts, createdBy: opts.by, ...(opts.source ? { source: opts.source } : {}), lines: { create: lines } }, include: { lines: true } }) }
  }, { timeout: 60_000, maxWait: 60_000 })
  if (!sale) return { saleId: saleId ?? null, count: 0, left, low, refused: [] }
  const cuts = new Map(go.flatMap((l) => { const c = ebayCuts.get(l); return c ? [[l.listingId, c] as const] : [] }))
  const refused = await begin(sale, sale.lines, now, cuts)
  await auditLogService.write({ userId: opts.by, entityType: SALE, entityId: sale.id, action: saleId ? 'change' : 'make', before: null, after: { name: facts.name, first: ask.firstDay, last: ask.lastDay, prices: go.length }, metadata: opts.lowToo && go.some((l) => l.ask) ? { saidYesTo: go.filter((l) => l.ask).map((l) => ({ sku: l.sku, column: l.column, words: l.ask })) } : null } as never)
  forgetPrices()
  return { saleId: sale.id, count: go.length - refused.length, left, low, refused }
}

/** The question about the low prices of a sale. `sees`: this person may read what a price leaves. */
export const askSale = (low: readonly SalePlanLine[], sees = true): string => (low.length === 1 ? `${sees ? low[0].ask : low[0].plain ?? low[0].ask} ${low[0].limitsAsk ? WRITE_IT : 'Send it?'}` : askMany(low, sees))
const actorOf = (saleId: string) => `sale:${saleId}`
const answersOf = (results: readonly PriceWriteOutcome[]) => new Map(results.map((r) => [r.listingId, r]))
const landed = (r: PriceWriteOutcome | undefined) => r?.outcome === 'applied' || r?.outcome === 'noop'
/** So often a price is looked at anew when something else was written on its listing in the same second. */
const TRIES = 3
const says = (r: PriceWriteOutcome | undefined) => r?.reason ?? 'The price was not changed.'

/** What can be done now for these lines: tell Amazon and eBay, and put the price in at Shopify when the sale runs today. */
async function begin(sale: SaleDays, lines: readonly Line[], now: Date, cuts?: ReadonlyMap<string, EbayCut>, tries = 1): Promise<SaleAnswer['refused']> {
  const refused: SaleAnswer['refused'] = []
  const refuse = async (line: Line, words: string) => { refused.push({ sku: line.sku, column: `${line.channel}:${line.marketplace}`, words }); await mark(line.id, { state: 'REFUSED', words, startedAt: null }) }
  const listing = (l: Line) => l.channelListingId!
  // An eBay line that still names its discount waits for a look at eBay (`pickUp`): it never goes out a second time.
  const mine = lines.filter((l) => l.channelListingId && l.state === 'PLANNED' && !(l.way === 'EBAY' && l.markdownId))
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
        targets: free.map((l): PriceWriteTarget => ({ listingId: listing(l), sale: { value: Number(l.salePrice), start: day(sale.firstDay), end: day(sale.lastDay!) }, unguardedReason: 'price-sale' })), actor, source: 'MANUAL_OVERRIDE', reason: 'Sale', nameBroken: true,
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
      originalPrice: first.wasPrice, markdownPrice: first.salePrice, currency: first.currency, status: 'DRAFT', startDate: moments.from > now ? moments.from : new Date(now.getTime() + 60_000), endDate: savedEnd(moments.to),
    } })
    // Written down before it goes: a server that stops now finds it again (`pickUp`).
    await prisma.priceSaleLine.updateMany({ where: { id: { in: own.map((l) => l.id) } }, data: { markdownId: markdown.id } })
    const pushed = await pushMarkdownToEbay(prisma as never, markdown.id)
    if (pushed.unknown) {
      for (const l of own) { refused.push({ sku: l.sku, column: `${l.channel}:${l.marketplace}`, words: NO_CLEAR_ANSWER }); await mark(l.id, { words: NO_CLEAR_ANSWER }) }
      continue
    }
    for (const l of own) {
      if (pushed.ok && pushed.liveMode) await mark(l.id, { state: 'SENT', markdownId: markdown.id, startedAt: markdown.startDate, words: null })
      else await refuse(l, pushed.error ?? EBAY_OFF)
    }
    if (!pushed.ok || !pushed.liveMode) { await prisma.priceSaleLine.updateMany({ where: { markdownId: markdown.id }, data: { markdownId: null } }); await prisma.ebayMarkdown.delete({ where: { id: markdown.id } }) }
  }

  const today = mine.filter((x) => x.way === 'SHOPIFY' && whenOf(sale, x.marketplace, now) === 'RUNNING')
  const busy = await otherSaleHas(today, sale.id)
  const got = await take(await stillLower(today.filter((l) => !busy.has(listing(l)))))
  // Asked again with the line in the hand: two sales that begin at one moment both let go, and the clock takes them one by one.
  const both = await otherSaleHas(got, sale.id)
  if (both.size) await prisma.priceSaleLine.updateMany({ where: { id: { in: got.filter((l) => both.has(listing(l))).map((l) => l.id) }, state: 'PLANNED' }, data: { startedAt: null } })
  const shops = got.filter((l) => !both.has(listing(l)))
  if (shops.length) {
    const before = new Map((await prisma.channelListing.findMany({ where: { id: { in: shops.map(listing) } }, select: { id: true, version: true, productId: true, channel: true, marketplace: true, price: true, priceOverride: true, followMasterPrice: true, platformAttributes: true, channelConnectionId: true } })).map((l) => [l.id, l]))
    for (const l of shops) if (!before.has(listing(l))) await refuse(l, 'The listing is not there any more.')
    const here = shops.filter((l) => before.has(listing(l)))
    // The old price is written down before the sale price goes in: a server that stops in between can still put it back.
    // When the shop has the sale price already, the note from before is the true one: the sale price is never "the old price".
    const normalOf = (at: { price: unknown; priceOverride: unknown; followMasterPrice: boolean }) => cents(at.followMasterPrice ? at.price : at.priceOverride ?? at.price)
    // The crossed-out price of the store itself goes back too, also one that Nexus never heard of.
    const crossed = await crossedOutBefore([...before.values()].map((at) => ({ ...at, normalCents: normalOf(at) })))
    const backOf = (l: Line) => {
      const at = before.get(listing(l))!
      const priceCents = normalOf(at)
      return l.putBack && !at.followMasterPrice && priceCents === cents(l.salePrice) ? l.putBack : { follow: at.followMasterPrice, priceCents, compareAt: crossed.get(at.id)!.compareAt }
    }
    const backs = new Map(here.map((l) => [l.id, backOf(l) as { follow: boolean; priceCents: number | null; compareAt: number | null }]))
    const wasOf = (l: Line) => backs.get(l.id)!.priceCents ?? cents(l.wasPrice)!
    // The normal price can have fallen since "Send" (a new master price at midnight of the first day): a sale never puts the price up.
    const there: Line[] = []
    for (const l of here) if (cents(l.salePrice)! < wasOf(l)) there.push(l); else await refuse(l, `${money(cents(l.salePrice)!, l.currency)} is not below the price ${money(wasOf(l), l.currency)}`)
    // The struck-through price is what a buyer could pay before: the lowest of the 30 days (EU rule), looked at on the day itself.
    const lowest = await lowestBefore(there.map((l) => { const at = before.get(listing(l))!; return { listingId: at.id, productId: at.productId, channel: at.channel, marketplace: at.marketplace, normalCents: wasOf(l) } }), day(sale.firstDay), 30, sale.id)
    const oldOf = (l: Line) => Math.min(wasOf(l), lowest.get(listing(l)) ?? wasOf(l))
    for (const l of there) await mark(l.id, { putBack: backs.get(l.id)! as Prisma.InputJsonValue, wasPrice: wasOf(l) / 100, lowestBefore: oldOf(l) / 100 })
    const { results } = await writeChannelPrices({ targets: there.map((l): PriceWriteTarget => ({ listingId: listing(l), price: Number(l.salePrice), compareAt: oldOf(l) / 100, unguardedReason: 'price-sale', onlyAtVersion: before.get(listing(l))!.version })), actor, source: 'MANUAL_OVERRIDE', reason: 'Sale', nameBroken: true })
    const answers = answersOf(results)
    const moved: Line[] = []
    for (const l of there) {
      const r = answers.get(listing(l))
      // Something else was written on the listing in this second: the old price is looked at anew. After three times the clock takes it.
      if (r?.outcome === 'conflict') { moved.push(await mark(l.id, { startedAt: null, words: null })); continue }
      if (landed(r)) await mark(l.id, { state: 'ON', startedAt: now, words: r!.notSent ?? (crossed.get(listing(l))!.sure ? null : NOT_SEEN) })
      else await refuse(l, says(r))
    }
    if (moved.length && tries < TRIES) refused.push(...await begin(sale, moved, now, undefined, tries + 1))
  }
  return refused
}
const mark = (id: string, data: Prisma.PriceSaleLineUncheckedUpdateInput) => prisma.priceSaleLine.update({ where: { id }, data })

/** The Shopify listings whose price another sale has now: it runs, it is on its way, or its old price could not be put back in Nexus. */
async function otherSaleHas(lines: readonly Line[], saleId: string): Promise<Set<string>> {
  const ids = lines.flatMap((l) => l.channelListingId ?? [])
  if (!ids.length) return new Set()
  const others = await prisma.priceSaleLine.findMany({ where: { saleId: { not: saleId }, way: 'SHOPIFY', channelListingId: { in: ids }, OR: [{ state: { in: ['ON', 'NOT_BACK'] } }, { state: 'PLANNED', startedAt: { gt: letGo() } }] }, select: { channelListingId: true, state: true, salePrice: true, channelListing: { select: { price: true, priceOverride: true, followMasterPrice: true } } } })
  // "Not back" is also a price that Nexus has and the shop refused: that one is free for the next sale.
  return new Set(others.filter((o) => { const at = o.channelListing; return o.state !== 'NOT_BACK' || (!!at && !at.followMasterPrice && cents(at.priceOverride ?? at.price) === cents(o.salePrice)) }).map((o) => o.channelListingId!))
}

/** The sale that has the price of these Shopify listings now. `on: false`: it takes it at this very moment. One that is over itself holds nothing. */
export async function holdersOf(listingIds: readonly string[], saleId: string): Promise<Map<string, { name: string; on: boolean }>> {
  if (!listingIds.length) return new Map()
  const lines = await prisma.priceSaleLine.findMany({ where: { saleId: { not: saleId }, way: 'SHOPIFY', channelListingId: { in: [...listingIds] }, OR: [{ state: 'ON' }, { state: 'PLANNED', startedAt: { gt: letGo() } }] }, orderBy: { state: 'desc' }, select: { channelListingId: true, state: true, sale: { select: { name: true } } } })
  return new Map(lines.map((l) => [l.channelListingId!, { name: l.sale.name, on: l.state === 'ON' }]))
}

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
    prisma.ebayMarkdown.findMany({ where: { id: { in: planned.flatMap((l) => l.markdownId ?? []) } } }),
  ])
  // Those whose answer was lost: found on eBay, not there, or nobody knows yet. The last ones stay as they are.
  const unsure = new Set<string>()
  for (const m of markdowns) { const seen = await settleMarkdown(prisma as never, m); if (seen.state === 'FOUND') m.externalPromotionId = seen.promotionId; if (seen.state === 'WAIT') unsure.add(m.id) }
  const found = new Map<string, Prisma.PriceSaleLineUncheckedUpdateInput>()
  for (const l of planned) {
    const at = listings.find((x) => x.id === l.channelListingId), markdown = markdowns.find((m) => m.id === l.markdownId)
    if (l.way === 'AMAZON' && at && cents(at.salePrice) === cents(l.salePrice) && windows.get(at.id)?.start === day(sale.firstDay)) found.set(l.id, { state: 'SENT', startedAt: saleMoments({ start: day(sale.firstDay), end: null }, l.marketplace).from })
    if (l.way === 'EBAY' && markdown?.externalPromotionId) found.set(l.id, { state: 'SENT', startedAt: markdown.startDate, words: null })
    if (l.way === 'SHOPIFY' && at && !at.followMasterPrice && cents(at.priceOverride ?? at.price) === cents(l.salePrice)) found.set(l.id, { state: 'ON', startedAt: l.updatedAt })
  }
  for (const [id, data] of found) await mark(id, data)
  // A discount that was written down and never reached eBay: it goes again as a new one.
  const never = markdowns.filter((m) => !m.externalPromotionId && !unsure.has(m.id)).map((m) => m.id)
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
async function finish(sale: SaleDays, before: readonly Line[], now: Date, tries = 1): Promise<Array<{ sku: string; column: string; words: string }>> {
  const lines = [...await pickUp(sale, before.filter((l) => !onItsWay(l))), ...before.filter(onItsWay)]
  const failed: Array<{ sku: string; column: string; words: string }> = []
  const fail = async (l: Line, words: string) => { failed.push({ sku: l.sku, column: `${l.channel}:${l.marketplace}`, words }); await mark(l.id, { words }) }
  const done = (l: Line, words: string | null = null) => mark(l.id, { state: 'ENDED', endedAt: now, words })
  const actor = actorOf(sale.id)
  const open = lines.filter((l) => (OPEN as readonly string[]).includes(l.state) || l.state === 'NOT_BACK')
  /** eBay's words when it did not end it, else null. */
  const markdowns = new Map<string, string | null>()
  const own = open.flatMap((l) => (l.channelListingId && l.state !== 'PLANNED' && (l.way === 'AMAZON' || l.way === 'SHOPIFY') ? [l.channelListingId] : []))
  const listings = new Map((await prisma.channelListing.findMany({ where: { id: { in: own } }, select: { id: true, version: true, price: true, priceOverride: true, salePrice: true, followMasterPrice: true, pricingRule: true, priceAdjustmentPercent: true, product: { select: { basePrice: true } } } })).map((l) => [l.id, l]))
  // Asked after the versions were read: a sale that takes the price from here on moves the version, and nothing is written over it.
  const [windows, holders, master] = await Promise.all([readSaleWindows(prisma as never, own), holdersOf(open.flatMap((l) => (l.way === 'SHOPIFY' && l.state === 'NOT_BACK' ? l.channelListingId ?? [] : [])), sale.id), masterCurrency()])
  /** `first`: written before `target`: the price itself, where following the master does not bring it back. */
  const writes: Array<{ line: Line; first?: PriceWriteTarget; target: PriceWriteTarget; words: string | null }> = []
  for (const l of open) {
    // It left for eBay, and nobody knows yet if it runs (`pickUp` has just looked): nobody can say that it is over.
    if (l.state === 'PLANNED' && l.way === 'EBAY' && l.markdownId && !onItsWay(l)) { await fail(l, NO_CLEAR_ANSWER); continue }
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
      if (l.state === 'NOT_BACK' && !ours && listing.salePrice === null) {
        if (await askAgain(l.channelListingId)) await done(l)
        else { const words = `Amazon still has this sale. End it in Seller Central${sale.lastDay ? `, or wait: it ends by itself after ${dayWords(day(sale.lastDay))}` : ''}.`; failed.push({ sku: l.sku, column: `AMAZON:${l.marketplace}`, words }); await mark(l.id, { words }) }
        continue
      }
      if (!ours) { await done(l, listing.salePrice === null ? null : 'Somebody set another sale on this listing. It stays.'); continue }
      writes.push({ line: l, target: { listingId: l.channelListingId, sale: { value: null, start: null, end: null }, unguardedReason: 'price-sale' }, words: null })
      continue
    }
    const holder = l.state === 'NOT_BACK' ? holders.get(l.channelListingId) : undefined
    // It is over, and the price belongs to another sale now, which noted the old one: writing it here would end that sale for the buyers.
    if (holder?.on) { await done(l, `Another sale, “${holder.name}”, has this price now. It puts the old one back when it ends.`); continue }
    if (holder) { await fail(l, ON_ITS_WAY); continue }
    const back = (l.putBack ?? {}) as { follow?: boolean; priceCents?: number | null; compareAt?: number | null }
    // Somebody typed another price during the sale: that price stays, only the struck-through one goes away.
    const changed = listing.followMasterPrice || cents(listing.priceOverride ?? listing.price) !== cents(l.salePrice)
    // An "End" that a stopped server left in the middle: the old price is back already, and only the line did not hear of it.
    const isBack = back.follow ? listing.followMasterPrice : !listing.followMasterPrice && cents(listing.priceOverride ?? listing.price) === (back.priceCents ?? cents(l.wasPrice))
    const to = { listingId: l.channelListingId, compareAt: back.compareAt ?? null, unguardedReason: 'price-sale' as const }, seen = l.state === 'NOT_BACK' ? { onlyAtVersion: listing.version } : {}
    const oldPrice = (back.priceCents ?? cents(l.wasPrice)!) / 100, base = listing.product?.basePrice == null ? null : Number(listing.product.basePrice)
    // In other money than the master's (or without a master price) a listing that "follows" keeps the price it holds, and that is the sale price.
    const keepsItsOwn = l.currency !== master || base === null || computeListingPrice(base, listing.pricingRule, true, listing.priceAdjustmentPercent === null ? null : Number(listing.priceAdjustmentPercent)) === null
    // It holds the old price already, and only does not follow yet: the same "End", stopped between its two writes.
    const halfBack = changed && !isBack && back.follow === true && keepsItsOwn && cents(listing.priceOverride ?? listing.price) === cents(oldPrice)
    writes.push({
      line: l, words: changed && !isBack && !halfBack ? 'The price was changed during the sale. It stays.' : null,
      ...(halfBack ? { target: { ...to, ...seen, follow: true } } : changed ? { target: { ...to, ...seen } } : !back.follow ? { target: { ...to, ...seen, price: oldPrice } } : keepsItsOwn ? { first: { ...to, ...seen, price: oldPrice }, target: { ...to, follow: true } } : { target: { ...to, ...seen, follow: true } }),
    })
  }
  if (writes.length) {
    const write = async (targets: PriceWriteTarget[]) => (targets.length ? answersOf((await writeChannelPrices({ targets, actor, source: 'MANUAL_OVERRIDE', reason: 'Sale ended', nameBroken: true })).results) : new Map<string, PriceWriteOutcome>())
    const early = await write(writes.flatMap((w) => w.first ?? []))
    const stopped = new Map([...early].filter(([, r]) => !landed(r)))
    const answers = new Map([...await write(writes.flatMap((w) => (stopped.has(w.line.channelListingId!) ? [] : [w.target]))), ...stopped])
    const moved: Line[] = []
    for (const { line, words } of writes) {
      const r = answers.get(line.channelListingId!)
      // Something else was written on the listing in this second: looked at anew, also who has the price now.
      if (r?.outcome === 'conflict' && tries < TRIES) { moved.push(line); continue }
      if (landed(r)) await done(line, words ?? r!.notSent ?? null)
      else if (line.way === 'AMAZON') await fail(line, says(r))
      else { failed.push({ sku: line.sku, column: `${line.channel}:${line.marketplace}`, words: says(r) }); await mark(line.id, { state: 'NOT_BACK', words: says(r) }) }
    }
    if (moved.length) failed.push(...await finish(sale, moved, now, tries + 1))
  }
  forgetPrices()
  return failed
}

/** The end of a sale that Amazon refused: the same row once more, when nothing newer went out since. */
async function askAgain(listingId: string): Promise<boolean> {
  const [row] = await prisma.outboundSyncQueue.findMany({ where: { channelListingId: listingId, syncType: 'PRICE_UPDATE', payload: { path: ['saleRemoved'], equals: true } }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } })
  if (!row) return false
  const { retryQueueRows } = await import('../../sync-logs/queue-retry.service.js')
  return (await retryQueueRows({ ids: [row.id] })).count === 1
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
  // Another sale has a price of it on these days by now: starting again would put the price in two sales.
  const others = await otherSales(again.map((l) => l.channelListingId!), id), days = { firstDay: day(sale.firstDay), lastDay: sale.lastDay ? day(sale.lastDay) : '9999-12-31' }
  const taken = again.find((l) => inOther(others.get(l.channelListingId!) ?? [], days))
  if (taken) throw new SaleAskError(`${taken.sku}: ${inOther(others.get(taken.channelListingId!)!, days)}. Make a new sale for the others.`)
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

/** The mark of a sale as it stands: another one = somebody changed it since. */
export const markOf = (sale: { updatedAt: Date }) => sale.updatedAt.toISOString()
const CHANGED = 'Somebody changed this sale after you opened it. Nothing was saved. Close this window, open it again and look.'
type SaleWithLines = Prisma.PriceSaleGetPayload<{ include: { lines: true } }>
/**
 * What a change would do, looked at and nothing more: what stands against it is thrown in words. `plan`: the lines of a sale that has not begun;
 * null for one that runs, which moves only its last day and its name.
 */
export async function checkChange(id: string, ask: SaleAsk, opts: { now?: Date; seen?: string } = {}): Promise<{ sale: SaleWithLines; plan: SalePlan | null } | null> {
  const now = opts.now ?? new Date()
  checkAsk(ask)
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: true } })
  if (!sale) return null
  if (sale.endedAt) throw new SaleAskError('This sale has ended. Make it again.')
  if (opts.seen !== undefined && opts.seen !== markOf(sale)) throw new SaleAskError(CHANGED)
  if (!hasBegun(sale, now)) { notBeforeToday(ask, now); return { sale, plan: await planSale(ask, await readPriceTable(now), { now, saleId: id }) } }
  if (ask.firstDay !== day(sale.firstDay) || ask.how !== sale.how || (ask.how === 'PERCENT' ? ask.value : ask.value / 100) !== Number(sale.value)) throw new SaleAskError('This sale runs. Its last day and its name can change. For another price: end it and make a new one.')
  if (saleWhen({ start: ask.firstDay, end: ask.lastDay }, todayIn(sale.lines[0].marketplace, now)) === 'ENDED') throw new SaleAskError('That last day is over already. Press End now.')
  const others = await planSale({ ...ask, productIds: [...new Set(sale.lines.map((l) => l.productId ?? ''))], where: [...new Set(sale.lines.map((l) => `${l.channel}:${l.marketplace}`))] }, await readPriceTable(now), { now, saleId: id })
  const clash = others.lines.find((l) => l.no === 'OTHER_SALE' && sale.lines.some((own) => own.channelListingId === l.listingId))
  if (clash) throw new SaleAskError(`${clash.sku}: ${clash.words}.`)
  // A sale of before this rule that is no discount: it can end earlier, it cannot run longer.
  const lines = sale.lines.filter((l) => l.channelListingId && (OPEN as readonly string[]).includes(l.state))
  const high = sale.lastDay && ask.lastDay > day(sale.lastDay) ? await noDiscount(lines.map((l) => ({ listingId: l.channelListingId!, saleCents: cents(l.salePrice)!, firstDay: ask.firstDay })), id) : null
  const dear = high && lines.find((l) => high.has(l.channelListingId!))
  if (dear) throw new SaleAskError(`This sale cannot run longer. ${dear.sku}: ${notLowerWords(high.get(dear.channelListingId!)!, dear.currency)}. By the EU rule it is no discount.`)
  return { sale, plan: null }
}
/** On one of its markets the first day is here. */
export const hasBegun = (sale: SaleDays & { lines: readonly Pick<Line, 'marketplace'>[] }, now: Date): boolean => sale.lines.some((l) => whenOf(sale, l.marketplace, now) !== 'PLANNED')

/**
 * Change a sale. One that has not begun can change in everything: it is taken back and made again under the same name. One
 * that runs keeps its prices and its first day: only its name and its last day change.
 */
export async function changeSale(id: string, ask: SaleAsk, opts: { by: string | null; lowToo?: boolean; now?: Date; /** The mark of the sale (`seen` of the list) that the window was opened with. */ seen?: string }): Promise<SaleAnswer | null> {
  const now = opts.now ?? new Date()
  const checked = await checkChange(id, ask, { now, seen: opts.seen })
  if (!checked) return null
  const { sale, plan } = checked
  // Looked at before anything is taken away: a change that would leave nothing changes nothing.
  if (plan && !plan.lines.some((l) => l.ok && (opts.lowToo || !l.ask))) return save(ask, plan, opts, now, id)
  // The window writes the whole sale, so it is taken as it was read: of two that save at one moment the second one hears it.
  const updatedAt = new Date(Math.max(Date.now(), sale.updatedAt.getTime() + 1))
  const { count: mine } = await prisma.priceSale.updateMany({ where: { id, endedAt: null, updatedAt: sale.updatedAt }, data: { updatedAt } })
  if (!mine) throw new SaleAskError(CHANGED)
  const failed = plan ? await finish(sale, sale.lines, now) : await newLastDay(sale, sale.lines, ask.lastDay, now)
  if (failed.length) {
    // Nothing was changed: the open window may try it again.
    await prisma.priceSale.updateMany({ where: { id, endedAt: null, updatedAt }, data: { updatedAt: sale.updatedAt } })
    return { saleId: id, count: 0, left: [], low: [], refused: failed }
  }
  if (plan) return save(ask, plan, opts, now, id)
  await prisma.priceSale.update({ where: { id }, data: { name: ask.name.trim().slice(0, 120), lastDay: date(ask.lastDay) } })
  await auditLogService.write({ userId: opts.by, entityType: SALE, entityId: id, action: 'change', before: { last: sale.lastDay && day(sale.lastDay) }, after: { last: ask.lastDay } } as never)
  forgetPrices()
  return { saleId: id, count: sale.lines.length, left: [], low: [], refused: [] }
}

/**
 * The same sale on other days: the same lines, each at the price it has. A percent is not worked out again: a price that a person
 * typed for one line stays, and a line that was left out stays out. A sale that runs moves only its last day.
 */
export async function moveSale(id: string, days: { firstDay: string; lastDay: string }, opts: { by: string | null; now?: Date; seen?: string }): Promise<SaleAnswer | null> {
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: true } })
  if (!sale) return null
  // They stood in the sale with these prices already: the yes to them was given then.
  return changeSale(id, movedAsk(sale, days), { ...opts, lowToo: true })
}
/** The ask of the same sale on other days: its own lines, each at the price it has. */
export function movedAsk(sale: Pick<SaleWithLines, 'name' | 'how' | 'value' | 'currency' | 'endsIn90' | 'lines'>, days: { firstDay: string; lastDay: string }): SaleAsk {
  return {
    name: sale.name, how: sale.how as SaleAsk['how'], value: sale.how === 'PERCENT' ? Number(sale.value) : cents(sale.value)!, currency: sale.currency, endsIn90: sale.endsIn90, ...days, productIds: [...new Set(sale.lines.flatMap((l) => l.productId ?? []))],
    where: [...new Set(sale.lines.map((l) => `${l.channel}:${l.marketplace}`))], own: Object.fromEntries(sale.lines.flatMap((l) => (l.channelListingId ? [[l.channelListingId, cents(l.salePrice)!]] : []))), only: sale.lines.flatMap((l) => l.channelListingId ?? []),
  }
}
/** The prices of a planned sale that its percent, amount or price does not make: a person typed them. */
export const typedPrices = (sale: { how: string; value: unknown; endsIn90: boolean; lines: ReadonlyArray<Pick<Line, 'channelListingId' | 'way' | 'wasPrice' | 'salePrice'>> }): Record<string, number> => {
  const ask = { how: sale.how as SaleAsk['how'], value: sale.how === 'PERCENT' ? Number(sale.value) : cents(sale.value)!, endsIn90: sale.endsIn90 }
  // eBay makes its own price out of one discount for the listing: that is nobody's typing.
  return Object.fromEntries(sale.lines.flatMap((l) => (l.channelListingId && l.way !== 'EBAY' && salePriceOf(cents(l.wasPrice)!, ask) !== cents(l.salePrice) ? [[l.channelListingId, cents(l.salePrice)!]] : [])))
}

async function newLastDay(sale: SaleDays, lines: readonly Line[], last: string, now: Date) {
  const failed: Array<{ sku: string; column: string; words: string }> = []
  const amazon = lines.filter((l) => l.way === 'AMAZON' && l.state === 'SENT' && l.channelListingId)
  if (amazon.length) {
    const { results } = await writeChannelPrices({ targets: amazon.map((l) => ({ listingId: l.channelListingId!, sale: { value: Number(l.salePrice), start: day(sale.firstDay), end: last }, unguardedReason: 'price-sale' as const })), actor: actorOf(sale.id), source: 'MANUAL_OVERRIDE', reason: 'Sale: new last day', nameBroken: true })
    const answers = answersOf(results)
    for (const l of amazon) { const r = answers.get(l.channelListingId!); if (!landed(r)) failed.push({ sku: l.sku, column: `AMAZON:${l.marketplace}`, words: says(r) }) }
  }
  const { moveMarkdownEnd } = await import('../../ebay-markdown.service.js')
  for (const id of new Set(lines.filter((l) => l.way === 'EBAY' && l.state === 'SENT' && l.markdownId).map((l) => l.markdownId!))) {
    const line = lines.find((l) => l.markdownId === id)!
    const r = await moveMarkdownEnd(prisma as never, id, savedEnd(saleMoments({ start: last, end: last }, line.marketplace).to)!, now)
    if (r.ok === false) failed.push({ sku: line.sku, column: `EBAY:${line.marketplace}`, words: r.error })
  }
  return failed
}

/** "Put it back": the old price goes out once more for the lines that did not come back. */
export async function putBack(id: string, by: string | null, now = new Date()): Promise<EndAnswer | null> {
  const sale = await prisma.priceSale.findUnique({ where: { id }, include: { lines: { where: { state: 'NOT_BACK' } } } })
  if (!sale) return null
  const failed = await finish(sale, sale.lines, now)
  // A sale whose last price came back here is over: until now only "End" and the clock wrote that down.
  await prisma.priceSale.updateMany({ where: { id, endedAt: null, lines: { none: { state: { in: [...OPEN, 'NOT_BACK'] } } } }, data: { endedAt: now, endedBy: by } })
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
  // First everything that is over, then what begins: a sale that starts the day after another one finds the old price, not the sale's.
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
    // A line that could not be taken off stays open, and the clock tries it again: the sale is over when no line is.
    if (over.length) await prisma.priceSale.updateMany({ where: { id: sale.id, endedAt: null, lines: { none: { state: { in: [...OPEN] } } } }, data: { endedAt: now } })
  }
  for (const sale of sales) {
    // An eBay discount goes out with "Send". One that still waits after ten minutes: the server stopped in the middle.
    const stuck = now.getTime() - sale.updatedAt.getTime() > 600_000
    const waiting = sale.lines.filter((l) => l.state === 'PLANNED' && whenOf(sale, l.marketplace, now) !== 'ENDED' && !onItsWay(l) && (l.way === 'AMAZON' || l.way === 'SHOPIFY' || (l.way === 'EBAY' && stuck)))
    if (waiting.length) { await begin(sale, await pickUp(sale, waiting), now); answer.begun += waiting.length }
  }
  answer.notBack = await lookAfterTheEnd(now)
  if (answer.ended || answer.begun) forgetPrices()
  return answer
}

/**
 * The end was sent, and the channel refused it: buyers still get the sale price, and the line says so. Shopify until the old price
 * is back; Amazon when a person ended a sale before its last day (after that day Amazon ends it by itself, whatever it said).
 * Only until a price was taken after the end: what is refused later is no matter of the sale. A new price that took the place of the end before it
 * left (a new master price at midnight) speaks for it: it carries the end along (`pim/newest-price.ts`).
 */
async function lookAfterTheEnd(now: Date): Promise<number> {
  const lines = await prisma.priceSaleLine.findMany({ where: { way: { in: ['SHOPIFY', 'AMAZON'] }, channelListingId: { not: null }, OR: [{ state: 'ENDED', endedAt: { gte: new Date(now.getTime() - 3 * 86_400_000) } }, { state: 'NOT_BACK' }] }, select: { id: true, way: true, state: true, marketplace: true, channelListingId: true, salePrice: true, wasPrice: true, lowestBefore: true, endedAt: true, updatedAt: true, sale: { select: { id: true, firstDay: true, lastDay: true } } } })
  let count = 0
  for (const l of lines) {
    if (l.way === 'AMAZON') {
      const runs = whenOf(l.sale, l.marketplace, now) === 'RUNNING'
      if (l.state === 'NOT_BACK') { if (!runs) await mark(l.id, { state: 'ENDED', words: null }); continue }
      if (!runs || l.endedAt! < saleMoments({ start: day(l.sale.firstDay), end: null }, l.marketplace).from) continue
    }
    const since = l.state === 'NOT_BACK' ? l.updatedAt : new Date(l.endedAt!.getTime() - 60_000)
    const rows = await prisma.outboundSyncQueue.findMany({ where: { channelListingId: l.channelListingId!, syncType: 'PRICE_UPDATE', syncStatus: { not: 'CANCELLED' }, updatedAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 50, select: { syncStatus: true, errorMessage: true, nextRetryAt: true, isDead: true, payload: true } })
    // The channel took a price after the end: not the one of the sale itself, and on Shopify one that says what is crossed out.
    const over = rows.some((r) => {
      const p = (r.payload ?? {}) as { price?: unknown; salePrice?: unknown; compareAtPrice?: unknown }
      if (r.syncStatus !== 'SUCCESS') return false
      return l.way === 'AMAZON' ? cents(p.salePrice) !== cents(l.salePrice) : 'compareAtPrice' in p && !(cents(p.price) === cents(l.salePrice) && cents(p.compareAtPrice) === cents(l.lowestBefore ?? l.wasPrice))
    })
    if (l.state === 'NOT_BACK') { if (over) await mark(l.id, { state: 'ENDED', endedAt: l.endedAt ?? now, words: null }); continue }
    const [row] = rows
    if (!over && row?.syncStatus === 'FAILED' && (row.isDead || !row.nextRetryAt)) { await mark(l.id, { state: 'NOT_BACK', words: row.errorMessage ?? (l.way === 'AMAZON' ? 'Amazon did not end the sale.' : 'The shop did not take the old price.') }); count++ }
  }
  return count
}
