/**
 * `POST /api/pricing/bulk-override`: one price, one % off, or "back to the master price" for the ticked rows of the old
 * Pricing list. The write is the ONE price door's.
 *
 * Repaired 24 December 2026: a typed number is in one currency (it went to € and £ markets alike); a price that was not
 * changed is answered with its reason (only `updated: N` was said); % off is taken from the normal price of the listing
 * (it was the price of the moment, so 10 % off a running sale became the new normal price).
 */
import prisma from '../../db.js'
import { masterCurrency } from '../fx-rate.service.js'
import { listingMarketCurrency, listingSendPrice } from '../pim/follower-price.js'
import { roundCents } from '@nexus/shared/listing-price'
import { writeChannelPrices } from '../pim/channel-price-write.service.js'
import { refreshSnapshotsForSkus } from '../pricing-snapshot.service.js'

export type BulkMode = 'SET_FIXED' | 'SET_PERCENT_DISCOUNT' | 'CLEAR'
export interface NotChanged { sku: string; channel: string; marketplace: string; reason: string }
export type BulkAnswer = { ok: true; updated: number; snapshotsRefreshed: number; refused: NotChanged[] } | { ok: false; error: string }

export async function bulkOverride(input: { snapshotIds: string[]; mode: BulkMode; value?: number; currency?: string; actor?: string | null }): Promise<BulkAnswer> {
  const snapshots = await prisma.pricingSnapshot.findMany({ where: { id: { in: input.snapshotIds } } })
  const skus = [...new Set(snapshots.map((s) => s.sku))]
  const [variants, products, currencyRows] = await Promise.all([
    prisma.productVariation.findMany({ where: { sku: { in: skus } }, select: { sku: true, productId: true } }),
    prisma.product.findMany({ where: { sku: { in: skus } }, select: { sku: true, id: true, basePrice: true } }),
    prisma.marketplace.findMany({ select: { channel: true, code: true, currency: true } }),
  ])
  const productIdBySku = new Map<string, string>([...variants.map((v) => [v.sku, v.productId] as const), ...products.map((p) => [p.sku, p.id] as const)])
  const masterOf = new Map(products.map((p) => [p.id, p.basePrice]))
  const listings = await prisma.channelListing.findMany({
    where: { productId: { in: [...new Set(productIdBySku.values())] }, aliasKey: '' },
    select: { id: true, productId: true, channel: true, marketplace: true, price: true, priceOverride: true, followMasterPrice: true, pricingRule: true, priceAdjustmentPercent: true },
  })
  const currencyOf = (l: { channel: string; marketplace: string }) => listingMarketCurrency(l, currencyRows)

  if (input.mode === 'SET_FIXED' && !input.currency) {
    const money = [...new Set(snapshots.map((s) => currencyOf(s) ?? s.currency))].sort()
    if (money.length > 1) return { ok: false, error: `These prices are in ${money.join(' and ')}. One number cannot be both. Tick the prices of one currency.` }
  }

  const refused: NotChanged[] = []
  const targets: Array<{ listingId: string; price: number | null; sku: string }> = []
  // A listing can have a row for FBA and one for its default: it is written once.
  for (const snap of new Map(snapshots.map((s) => [`${s.sku}|${s.channel}|${s.marketplace}`, s])).values()) {
    const where = { sku: snap.sku, channel: snap.channel, marketplace: snap.marketplace }
    const mine = listings.filter((l) => l.productId === productIdBySku.get(snap.sku) && l.channel === snap.channel && l.marketplace === snap.marketplace)
    if (mine.length !== 1) { refused.push({ ...where, reason: mine.length ? 'This product is on several accounts there. Change the price on its own page.' : 'It is not listed there any more.' }); continue }
    const [l] = mine
    if (input.mode === 'CLEAR') { targets.push({ listingId: l.id, price: null, sku: snap.sku }); continue }
    const currency = currencyOf(l)
    if (input.mode === 'SET_FIXED') {
      if (input.currency && currency !== input.currency.toUpperCase()) { refused.push({ ...where, reason: `This market sells in ${currency ?? 'a currency Nexus does not know'}, not in ${input.currency.toUpperCase()}.` }); continue }
      targets.push({ listingId: l.id, price: roundCents(Number(input.value)), sku: snap.sku })
      continue
    }
    const normal = listingSendPrice(l, { masterPrice: masterOf.get(l.productId), marketCurrency: currency, masterCurrency: masterCurrency() })
    if (normal.price === null || !(normal.price > 0)) { refused.push({ ...where, reason: normal.price === null ? normal.reason : 'It has no price yet.' }); continue }
    targets.push({ listingId: l.id, price: roundCents(normal.price * (1 - Number(input.value) / 100)), sku: snap.sku })
  }

  // No version was shown to the person (the list is made of snapshots), so there is none to compare with; the door is told.
  const written = await writeChannelPrices({
    targets: targets.map(({ listingId, price }) => ({ listingId, price, unguardedReason: 'bulk-override-snapshot' as const })),
    actor: input.actor ?? 'bulk-override', source: 'BULK_OVERRIDE',
    reason: input.mode === 'CLEAR' ? 'bulk-override CLEAR' : input.mode === 'SET_FIXED' ? `bulk-override SET_FIXED ${Number(input.value).toFixed(2)}` : `bulk-override SET_PERCENT_DISCOUNT ${input.value}%`,
  })
  const touched = new Set<string>()
  for (const [i, o] of written.results.entries()) {
    const sku = targets[i]!.sku
    if (o.outcome === 'applied') touched.add(sku)
    else if (o.outcome !== 'noop') refused.push({ sku, channel: o.channel ?? '', marketplace: o.marketplace ?? '', reason: o.reason ?? 'The price was not changed.' })
  }
  const snapshotsRefreshed = touched.size ? (await refreshSnapshotsForSkus(prisma, [...touched])).rowsRefreshed : 0
  return { ok: true, updated: written.applied, snapshotsRefreshed, refused }
}
