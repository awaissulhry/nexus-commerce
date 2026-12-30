/** What a line under a campaign says beside its numbers: ad groups, keywords, searches and ads. One query a fact, for the page's lines. */
import { createHash } from 'node:crypto'
import type { AdsManagerAdLine, AdsManagerGroupLine, AdsManagerKeywordLine, AdsManagerKind, AdsManagerLow, AdsManagerSearchLine, AdsManagerSet, AdsManagerStatus } from '@nexus/shared/ads-manager'
import prisma from '../../../db.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { EBAY_MARKETPLACE_SHORT } from '../../ads-core/ebay-marketplace.js'
import { ebayListingLinks } from '../../marketing/ebay-ad-listing-links.service.js'
import { brainOwnedCampaignIds } from '../bid-brain/live.js'
import { labelFor } from '../bid-grid.service.js'
import { refusedBids } from '../low-bid-memory.js'
import { isStopped, type StopMark } from '../normal-bid.js'
import { refusalWithoutAmounts, withoutAmounts } from '../one/history.js'
import { amazonSays } from '../refused-bid-words.js'
import { readProductStock } from '../ads-stock-risk.service.js'
import { dateOf } from '../places/source.js'
import { groupBid, keywordBid } from './bid-shown.js'
import { lineOf } from './campaigns.js'
import type { SqlLine } from './line-sql.js'
import { LIMIT_COLUMNS, storedLimit } from '../../ads-core/ebay-margin.js'
import { openTax } from '../../ads-core/market-tax.js'
import { losesOver } from './profit.js'
import type { ManagerScope } from './scope.js'
import { lowOf, setByOfCampaigns, setByOfGroups, setByOfKeywords, STOP, stopOf, type LowMark } from './setters.js'
import { ordersOf, round2 } from './words.js'

const by = <T, K>(rows: T[], key: (t: T) => K) => new Map(rows.map((r) => [key(r), r]))
const ids = (rows: SqlLine[], channel: string) => rows.filter((r) => r.ch === channel).map((r) => r.id)
const campaignsOf = (rows: SqlLine[], channel: string) => [...new Set(rows.filter((r) => r.ch === channel).map((r) => r.cid!))]
const below = (r: SqlLine) => ({
  status: r.st as AdsManagerStatus, campaignStatus: r.cst as AdsManagerStatus, kind: r.kind as AdsManagerKind, campaign: { id: r.cid!, name: r.cname ?? r.cid! },
})
/** The bid limits of the campaign above; a line without them says nothing. */
const limitsOf = (c: { minBidCents: number | null; maxBidCents: number | null } | undefined) => (c && (c.minBidCents != null || c.maxBidCents != null) ? { bidLimits: { minBidCents: c.minBidCents, maxBidCents: c.maxBidCents } } : {})
/** The stops above each line whose end a person's new bid waits for. On a campaign that the Brain runs it goes at once: the Brain keeps it; for Sponsored Brands and Display too: a stop does not lower those. */
async function stopsAbove(lines: ReadonlyArray<{ id: string; campaignId: string; marks: StopMark[]; kind: string | null }>): Promise<Map<string, StopMark[]>> {
  const on = lines.filter((l) => l.kind?.startsWith('sp') && l.marks.some(isStopped)), brain = on.length ? await brainOwnedCampaignIds([...new Set(on.map((l) => l.campaignId))]) : new Set<string>()
  return new Map(on.filter((l) => !brain.has(l.campaignId)).map((l) => [l.id, l.marks]))
}
/** Keywords held low with no stop above them, in force or over (one the brain stopped, one Amazon refuses for good): since the write that set the bid it has now. */
async function lowAlone(targets: ReadonlyArray<{ id: string; bidCents: number; updatedAt: Date }>): Promise<LowMark[]> {
  if (!targets.length) return []
  const writes = await prisma.adMutation.findMany({
    where: { entityType: 'AD_TARGET', field: 'bid', state: { notIn: ['SUPERSEDED', 'CANCELLED'] }, OR: targets.map((t) => ({ entityId: t.id, intendedValue: String(t.bidCents) })) },
    orderBy: { createdAt: 'desc' }, distinct: ['entityId'], select: { entityId: true, createdAt: true, actor: true },
  })
  const write = by(writes, (w) => w.entityId)
  return targets.map((t) => ({ id: t.id, at: write.get(t.id)?.createdAt ?? t.updatedAt, by: write.get(t.id)?.actor ?? null, floorCents: t.bidCents }))
}

/** Of these, the ones whose old bid Amazon refused for good, twice: its reason. Asking for the same bid again does not help: a person sets another one. */
async function refusedAlone(targets: ReadonlyArray<{ id: string; bidCents: number; suppressedFromBidCents: number | null }>, seesSpend: boolean): Promise<Map<string, string>> {
  if (!targets.length) return new Map()
  const no = await refusedBids(targets.map((t) => ({ entity: 'AD_TARGET', id: t.id, name: '', bidCents: t.bidCents, wantCents: t.suppressedFromBidCents ?? t.bidCents })))
  return new Map(no.map((r) => { const why = amazonSays(r.why); return [r.id, seesSpend ? why : refusalWithoutAmounts(withoutAmounts(why))] }))
}
const lowSaid = (low: AdsManagerLow | undefined, refused: string | undefined): AdsManagerLow | null => (!low ? null : refused ? { ...low, refused } : low)

export async function groupLines(rows: SqlLine[], scope: ManagerScope): Promise<AdsManagerGroupLine[]> {
  const [a, e] = [ids(rows, 'AMAZON'), ids(rows, 'EBAY')]
  const [groups, targets, ads, ebayWords, ebayAds, setBy, ebaySetBy] = await Promise.all([
    a.length ? prisma.adGroup.findMany({ where: { id: { in: a } }, select: { id: true, externalAdGroupId: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, ...STOP, campaign: { select: { ...STOP, id: true, minBidCents: true, maxBidCents: true } } } }) : [],
    a.length ? prisma.adTarget.groupBy({ by: ['adGroupId'], where: { adGroupId: { in: a }, isNegative: false, status: { not: 'ARCHIVED' } }, _count: { _all: true } }) : [],
    a.length ? prisma.adProductAd.groupBy({ by: ['adGroupId'], where: { adGroupId: { in: a }, status: { not: 'ARCHIVED' } }, _count: { _all: true } }) : [],
    e.length ? prisma.ebayKeyword.groupBy({ by: ['adGroupId'], where: { adGroupId: { in: e }, status: { notIn: ['ARCHIVED', 'DELETED', 'STALE'] } }, _count: { _all: true } }) : [],
    e.length ? prisma.ebayAd.groupBy({ by: ['adGroupId'], where: { adGroupId: { in: e }, status: { notIn: ['ARCHIVED', 'STALE'] } }, _count: { _all: true } }) : [],
    setByOfGroups(a), setByOfCampaigns({ amazon: [], ebay: campaignsOf(rows, 'EBAY') }),
  ])
  const group = by(groups, (g) => g.id)
  const count = (list: Array<{ adGroupId: string | null; _count: { _all: number } }>) => new Map(list.map((x) => [x.adGroupId, x._count._all]))
  const [words, products] = [count([...targets, ...ebayWords]), count([...ads, ...ebayAds])]
  const isLow = new Set(rows.filter((r) => r.low).map((r) => r.id))
  const low = await lowOf(groups.filter((g) => isLow.has(g.id)).flatMap((g) => stopOf(g.id, groupBid(g).lowNowCents ?? null, g, g.campaign)))
  const kindOf = new Map(rows.map((r) => [r.id, r.kind])), waits = await stopsAbove(groups.flatMap((g) => (g.campaign ? [{ id: g.id, campaignId: g.campaign.id, marks: [g, g.campaign], kind: kindOf.get(g.id) ?? null }] : [])))
  return rows.map((r) => {
    const g = group.get(r.id)
    return {
      level: 'groups', ...lineOf(r, scope), ...below(r), setBy: setBy.get(r.id) ?? ebaySetBy.get(r.cid!) ?? null, low: low.get(r.id) ?? null,
      shopId: g?.externalAdGroupId ?? null, startBid: g ? groupBid(g, waits.get(g.id)) : r.bid == null ? null : { bidCents: r.bid }, ...limitsOf(g?.campaign), keywords: words.get(r.id) ?? 0, products: products.get(r.id) ?? 0, made: r.made as AdsManagerGroupLine['made'],
    }
  })
}

/** `seesSpend`: this person may see what the ads cost. Amazon writes the bid into its reason; for the others its amounts go. */
export async function keywordLines(rows: SqlLine[], scope: ManagerScope, sets: readonly AdsManagerSet[], seesSpend: boolean): Promise<AdsManagerKeywordLine[]> {
  const a = ids(rows, 'AMAZON')
  const [targets, setBy, ebaySetBy] = await Promise.all([
    a.length ? prisma.adTarget.findMany({
      where: { id: { in: a } },
      select: {
        id: true, kind: true, expressionType: true, expressionValue: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, updatedAt: true, keptPausedAt: true, keptPausedUntil: true, keptPausedReason: true,
        adGroup: { select: { ...STOP, campaign: { select: { ...STOP, id: true, dynamicBidding: true, minBidCents: true, maxBidCents: true } } } },
      },
    }) : [],
    setByOfKeywords(a), setByOfCampaigns({ amazon: [], ebay: campaignsOf(rows, 'EBAY') }),
  ])
  const target = by(targets, (t) => t.id)
  const isLow = new Set(rows.filter((r) => r.low).map((r) => r.id))
  const held = targets.filter((t) => isLow.has(t.id)).map((t) => ({ t, marks: stopOf(t.id, t.bidCents, t.adGroup, t.adGroup.campaign) }))
  const alone = held.filter((h) => !h.marks.length).map((h) => h.t), low = await lowOf([...held.flatMap((h) => h.marks), ...(await lowAlone(alone))]), refused = await refusedAlone(alone, seesSpend)
  const now = new Date(), kindOf = new Map(rows.map((r) => [r.id, r.kind])), waits = await stopsAbove(targets.map((t) => ({ id: t.id, campaignId: t.adGroup.campaign.id, marks: [t.adGroup, t.adGroup.campaign], kind: kindOf.get(t.id) ?? null })))
  return rows.map((r) => {
    const t = target.get(r.id)
    const goal = (t?.adGroup.campaign.dynamicBidding as { targetAcos?: unknown } | null)?.targetAcos
    const held = t?.keptPausedAt && (!t.keptPausedUntil || t.keptPausedUntil > now) ? { since: t.keptPausedAt.toISOString(), until: t.keptPausedUntil?.toISOString() ?? null, why: t.keptPausedReason } : null
    return {
      level: 'keywords', ...lineOf(r, scope), ...below(r), name: t ? labelFor(t.expressionValue, t.kind, t.expressionType).label : r.name ?? r.id, group: { id: r.gid!, name: r.gname ?? r.gid! },
      setBy: setBy.get(r.id) ?? ebaySetBy.get(r.cid!) ?? null, low: lowSaid(low.get(r.id), refused.get(r.id)), match: r.match ?? 'other', bid: t ? keywordBid(t, waits.get(t.id)) : r.bid == null ? null : { bidCents: r.bid }, ...limitsOf(t?.adGroup.campaign),
      keptOff: held, targetAcosPct: typeof goal === 'number' ? round2(goal * 100) : null, ...(sets.includes('orders') ? { orders: ordersOf(r) } : {}),
    }
  })
}

/** The short key of a search: it has no id of its own (line-sql.ts SEARCH_ID). eBay's rows have one. */
export const searchKey = (id: string) => (id.includes('|') ? createHash('md5').update(id).digest('hex') : id)

export async function searchLines(rows: SqlLine[], scope: ManagerScope): Promise<AdsManagerSearchLine[]> {
  const parts = new Map(rows.filter((r) => r.ch === 'AMAZON').map((r) => { const [, group = ''] = r.id.split('|'); return [r, group] }))
  const words = [...new Set(rows.map((r) => (r.name ?? '').toLowerCase()))]
  const [a, e] = [campaignsOf(rows, 'AMAZON'), campaignsOf(rows, 'EBAY')]
  // A word is "a keyword" when the account bids on exactly these words in the market; "blocked" when this campaign does not show for them.
  const [groups, known, ebayWords, ebayBlocked] = await Promise.all([
    a.length ? prisma.adGroup.findMany({ where: { campaignId: { in: a }, externalAdGroupId: { in: [...new Set(parts.values())] } }, select: { id: true, name: true, externalAdGroupId: true, campaignId: true } }) : [],
    a.length ? prisma.$queryRaw<Array<{ word: string; negative: boolean; cid: string; gid: string | null; market: string | null }>>`
      SELECT DISTINCT LOWER(t."expressionValue") AS word, t."isNegative" AS negative, g."campaignId" AS cid, CASE WHEN t."negativeLevel" = 'CAMPAIGN' THEN NULL ELSE g.id END AS gid, c.marketplace AS market
        FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId"
       WHERE LOWER(t."expressionValue") = ANY(${words}::text[]) AND t.status <> 'ARCHIVED' AND c.status <> 'ARCHIVED'
         AND ((NOT t."isNegative" AND t.kind = 'KEYWORD') OR (t."isNegative" AND t."expressionType" LIKE '%EXACT%' AND g."campaignId" = ANY(${a}::text[])))` : [],
    e.length ? prisma.ebayKeyword.findMany({ where: { campaignId: { in: e }, status: { not: 'ARCHIVED' } }, select: { text: true, campaignId: true } }) : [],
    e.length ? prisma.ebayNegativeKeyword.findMany({ where: { campaignId: { in: e }, matchType: 'EXACT', status: { not: 'ARCHIVED' } }, select: { text: true, campaignId: true } }) : [],
  ])
  const group = by(groups, (g) => `${g.campaignId}|${g.externalAdGroupId}`)
  const placeOfRaw = new Map(scope.places.flatMap((p) => p.raws.map((raw) => [`${p.channel}|${raw}`, p.id])))
  const keywords = new Set(known.filter((k) => !k.negative).map((k) => `${placeOfRaw.get(`AMAZON|${k.market}`)}|${k.word}`))
  const blocked = known.filter((k) => k.negative)
  const inCampaign = (list: Array<{ text: string; campaignId: string }>) => new Set(list.map((k) => `${k.campaignId}|${k.text.toLowerCase()}`))
  const [ebayKnown, ebayOff] = [inCampaign(ebayWords), inCampaign(ebayBlocked)]
  return rows.map((r) => {
    const word = (r.name ?? '').toLowerCase()
    const g = parts.has(r) ? group.get(`${r.cid}|${parts.get(r)}`) : undefined
    const state = r.ch === 'EBAY'
      ? ebayOff.has(`${r.cid}|${word}`) ? 'blocked' as const : ebayKnown.has(`${r.cid}|${word}`) ? 'keyword' as const : 'new' as const
      : blocked.some((k) => k.word === word && k.cid === r.cid && (k.gid == null || k.gid === g?.id)) ? 'blocked' as const : keywords.has(`${r.place}|${word}`) ? 'keyword' as const : 'new' as const
    return {
      level: 'searches', ...lineOf({ ...r, id: searchKey(r.id) }, scope), campaign: r.cid ? { id: r.cid, name: r.cname ?? r.cid } : null, group: g ? { id: g.id, name: g.name } : null, via: r.match ?? 'other', state,
    }
  })
}

const cents = (v: unknown): number | null => (v == null ? null : Math.round(Number(v) * 100))

export async function adLines(rows: SqlLine[], scope: ManagerScope): Promise<AdsManagerAdLine[]> {
  const [a, e] = [ids(rows, 'AMAZON'), ids(rows, 'EBAY')]
  const product = { select: { id: true, name: true, sku: true, parent: { select: { id: true, name: true } } } } as const
  const [ads, listings, setBy] = await Promise.all([
    a.length ? prisma.adProductAd.findMany({ where: { id: { in: a } }, select: { id: true, asin: true, sku: true, product, adGroup: { select: { ...STOP, campaign: { select: STOP } } } } }) : [],
    e.length ? prisma.ebayAd.findMany({ where: { id: { in: e } }, select: { id: true, listingId: true, inventoryReference: true, productId: true, marketplace: true, bidPercentage: true, hiddenReason: true, status: true, campaign: { select: { bidPercentage: true } } } }) : [],
    setByOfCampaigns({ amazon: campaignsOf(rows, 'AMAZON'), ebay: campaignsOf(rows, 'EBAY') }),
  ])
  const isLow = new Set(rows.filter((r) => r.low).map((r) => r.id))
  const items = [...new Set(listings.flatMap((l) => (l.listingId ? [l.listingId] : [])))]
  const [tax, linkOf, own, index, economics, low] = await Promise.all([
    openTax('EBAY'),
    ebayListingLinks(listings),
    prisma.product.findMany({ where: { id: { in: [...new Set(listings.flatMap((l) => (l.productId ? [l.productId] : [])))] } }, ...product }),
    items.length ? prisma.ebayListingIndex.findMany({ where: { itemId: { in: items } }, select: { itemId: true, marketplace: true, price: true, quantity: true, endedAt: true } }) : [],
    items.length ? prisma.ebayListingEconomics.findMany({ where: { itemId: { in: items } }, select: { itemId: true, ...LIMIT_COLUMNS, dataStatus: true } }) : [],
    lowOf(ads.filter((x) => isLow.has(x.id)).flatMap((x) => stopOf(x.id, null, x.adGroup, x.adGroup.campaign))),
  ])
  const [ad, listing, ownProduct] = [by(ads, (x) => x.id), by(listings, (x) => x.id), by(own, (p) => p.id)]
  const at = (marketplace: string, item: string | null) => `${EBAY_MARKETPLACE_SHORT[marketplace] ?? marketplace.replace(/^EBAY_/, '')}|${item}`
  const [stand, economy] = [by(index, (i) => `${i.marketplace}|${i.itemId}`), by(economics, (i) => `${i.marketplace}|${i.itemId}`)]
  const variations = ads.flatMap((x) => (x.product ? [x.product.id] : []))
  // A variation without a picture of its own shows the one of its product.
  const face = { images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } } as const
  const shown = [...new Set([...variations, ...own.map((p) => p.id), ...listings.flatMap((l) => { const link = linkOf(l.marketplace, l.listingId); return link.linked && link.productId ? [link.productId] : [] })])]
  const [faces, prices] = await Promise.all([
    shown.length ? prisma.product.findMany({ where: { id: { in: shown } }, select: { id: true, ...face, parent: { select: face } } }) : [],
    variations.length ? prisma.channelListing.findMany({ where: { channel: 'AMAZON', productId: { in: [...new Set(variations)] } }, select: { productId: true, marketplace: true, price: true } }) : [],
  ])
  const imageOf = new Map(faces.map((p) => [p.id, pickFaceImage(p.images) ?? (p.parent && pickFaceImage(p.parent.images)) ?? null] as const))
  const priceOf = new Map<string, number | null>(prices.map((p) => [`${p.productId}|amazon-${adsMarketCode(p.marketplace)}`, cents(p.price)] as const))
  const [stock, loses] = await Promise.all([readProductStock(variations), losesOver(variations, scope.places.filter((p) => p.channel === 'AMAZON'), dateOf(scope.window.from), dateOf(scope.window.to))])
  const productOf = (p: { id: string; name: string; sku: string; parent: { id: string; name: string } | null } | null | undefined) =>
    (p ? { id: p.id, name: p.name, sku: p.sku, familyId: p.parent?.id ?? p.id, familyName: p.parent?.name ?? p.name, imageUrl: imageOf.get(p.id) ?? null } : null)
  return rows.map((r) => {
    const base = { level: 'ads' as const, ...lineOf(r, scope), ...below(r), group: r.gid ? { id: r.gid, name: r.gname ?? r.gid } : null, setBy: setBy.get(r.cid!) ?? null, low: low.get(r.id) ?? null, made: r.made as AdsManagerAdLine['made'] }
    const l = listing.get(r.id)
    if (l) {
      const link = linkOf(l.marketplace, l.listingId)
      const i = stand.get(at(l.marketplace, l.listingId)), limit = storedLimit(economy.get(at(l.marketplace, l.listingId)), tax)
      return {
        ...base, sku: link.linked ? link.sku : null, shopItem: l.listingId ?? l.inventoryReference,
        product: link.linked ? { id: link.productId, name: link.name, sku: link.sku, familyId: link.productId, familyName: link.name, imageUrl: imageOf.get(link.productId) ?? null } : productOf(l.productId ? ownProduct.get(l.productId) : null),
        listing: {
          label: link.label, aliasId: link.linked ? link.aliasId : null, linked: link.linked, ratePct: r.kind === 'ebay_general' ? Number(l.bidPercentage ?? l.campaign.bidPercentage ?? NaN) || null : null,
          hidden: l.hiddenReason, gone: l.status === 'STALE' || i?.endedAt != null,
        },
        stock: i?.quantity ?? null, priceCents: cents(i?.price), losesOverPct: limit.pct == null ? null : round2(limit.pct), ...(limit.tax ? { losesOverTax: limit.tax } : {}), ...(economy.get(at(l.marketplace, l.listingId))?.dataStatus === 'MISSING_RATE' ? { noRate: true as const } : {}),
      }
    }
    const x = ad.get(r.id), over = x?.product ? loses(x.product.id, r.place) : null
    return {
      ...base, product: productOf(x?.product), sku: x?.sku ?? x?.product?.sku ?? null, shopItem: x?.asin ?? null, listing: null,
      stock: x?.product ? stock.get(x.product.id)?.units ?? null : null, priceCents: x?.product ? priceOf.get(`${x.product.id}|${r.place}`) ?? null : null, losesOverPct: over?.pct ?? null, ...(over?.tax ? { losesOverTax: over.tax } : {}),
    }
  })
}
