/**
 * The Explorer of Reporting: every campaign of the chosen places as a tree, by product, portfolio, market or channel, down to what is
 * inside one campaign. Every line adds up to the line over it; what the shop does not tell has its own grey line. Pure (`tree.vitest.test.ts`).
 */
import type { AdsManagerAdLine, AdsManagerCampaignLine, AdsManagerKeywordLine, AdsManagerNumbers, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'

export const KEYS = ['product', 'portfolio', 'market', 'channel'] as const
export type Key = (typeof KEYS)[number]
export const KEY_NAME: Readonly<Record<Key, string>> = { product: 'Product', portfolio: 'Portfolio', market: 'Market', channel: 'Channel' }
export const KEY_MANY: Readonly<Record<Key, string>> = { product: 'products', portfolio: 'portfolios', market: 'markets', channel: 'channels' }
/** What opens under what. */
export const PATHS: Readonly<Record<Key, readonly Key[]>> = { product: ['product', 'channel', 'market'], portfolio: ['portfolio', 'channel', 'market'], market: ['market', 'channel', 'portfolio'], channel: ['channel', 'market', 'product'] }
export const keyOf = (raw: string | null): Key => ((KEYS as readonly string[]).includes(raw ?? '') ? (raw as Key) : 'product')
export type Inside = 'products' | 'keywords'
export const insideOf = (raw: string | null): Inside => (raw === 'keywords' ? 'keywords' : 'products')

/** Money by currency: two of them are never one number. `earned` null: the product cost of some of it is not known. */
export interface Sum { money: Array<{ currency: string; spend: number; sales: number; earned: number | null }>; orders: number; clicks: number; views: number }
const ONE: AdsManagerNumbers = { spendCents: null, salesCents: null, acos: null, roas: null, orders: null, clicks: null, views: null, cpcCents: null, ctr: null, cvr: null, cpaCents: null, aovCents: null }
/** `loses`: the part of a sale the ads may cost before it loses money. What its ads earned is that part of its sales, less the ads. */
export function sumOf(lines: ReadonlyArray<{ currency: string | null; numbers: AdsManagerNumbers; loses?: number | null }>): Sum {
  const by = new Map<string, Sum['money'][number]>(), out = { orders: 0, clicks: 0, views: 0 }
  for (const l of lines) {
    const n = l.numbers ?? ONE
    out.orders += n.orders ?? 0; out.clicks += n.clicks ?? 0; out.views += n.views ?? 0
    // Hidden from this person: no money at all in the sum, so that a line says "–" and never 0.
    if (n.spendCents === undefined && n.salesCents === undefined) continue
    const currency = l.currency ?? 'EUR', at = by.get(currency) ?? { currency, spend: 0, sales: 0, earned: 0 }, spend = n.spendCents ?? 0, sales = n.salesCents ?? 0
    const earned = !spend && !sales ? 0 : l.loses == null ? null : (sales * l.loses) / 100 - spend
    by.set(currency, { currency, spend: at.spend + spend, sales: at.sales + sales, earned: at.earned === null || earned === null ? null : at.earned + earned })
  }
  return { money: [...by.values()].sort((a, b) => b.spend - a.spend), ...out }
}
/** Percent points; null without a sale, or when the money is in two currencies. */
export const acosOf = (s: Sum): number | null => (s.money.length === 1 && s.money[0]!.sales > 0 ? (s.money[0]!.spend / s.money[0]!.sales) * 100 : null)

export interface Leaf { id: string; name: string; sub: string; currency: string | null; numbers: AdsManagerNumbers; loses?: number | null; img?: string | null }
export type Held = { state: 'reading' } | { state: 'failed'; words: string } | { state: 'read'; leaves: Leaf[]; more: number }
export interface Node {
  id: string; level: number; kind: 'group' | 'campaign' | 'leaf' | 'rest' | 'say'
  name: string; sub: string; sum: Sum
  /** Part of all the ads money of the main currency, in percent points. */
  share: number | null
  /** More than one channel: each counts a sale in its own way. */
  mixed: boolean
  open: boolean | null
  campaign?: AdsManagerCampaignLine; img?: string | null; product?: string | null; channel?: string; filter?: Record<string, string>
}
type Group = { key: string; name: string; product?: string | null }
export const MANY = '~many', NO_NAME = '~none'
export function groupOf(l: AdsManagerCampaignLine, k: Key): Group {
  if (k === 'channel') return { key: l.channel, name: channelLabel(l.channel) }
  if (k === 'market') return l.market ? { key: l.market, name: adsMarketName(l.market) } : { key: NO_NAME, name: 'All markets together' }
  if (k === 'portfolio') return l.portfolio ? { key: l.portfolio.id, name: l.portfolio.name } : { key: NO_NAME, name: 'No portfolio' }
  // A campaign with several products is not cut up: nobody told how much of it is whose. Open it, there each product has its own line.
  return l.products.count > 1 ? { key: MANY, name: 'More than one product' } : l.products.first[0] ? { key: l.products.first[0].id, name: l.products.first[0].name, product: l.products.first[0].id } : { key: NO_NAME, name: 'Product not known' }
}

export interface Products { loses: ReadonlyMap<string, number | null>; img: ReadonlyMap<string, string | null>; /** The server took the profit out: this person may not see margins. */ hides: boolean }
/** Of each product: what an ad may cost of a sale, in the currency of the line (`id|EUR`), and its picture. */
export function productsOf(lines: readonly AdsManagerProductLine[]): Products {
  return { hides: lines.some((p) => p.profit === undefined), loses: new Map(lines.flatMap((p) => (p.profit ?? []).map((x) => [`${p.id}|${x.currency}`, x.losesOverPct ?? null] as const))), img: new Map(lines.map((p) => [p.id, p.imageUrl])) }
}
const losesOf = (l: AdsManagerCampaignLine, p: Products): number | null => (l.products.count === 1 && l.products.first[0] ? p.loses.get(`${l.products.first[0].id}|${l.currency ?? 'EUR'}`) ?? null : null)
/** The filter of the Ad Manager that shows the same campaigns. */
function filterOf(k: Key, key: string): Record<string, string> | null {
  if (key === MANY || key === NO_NAME) return k === 'portfolio' && key === NO_NAME ? { portfolio: 'none' } : null
  return k === 'product' ? { product: key } : k === 'portfolio' ? { portfolio: key } : k === 'market' ? { mks: key } : { chs: key.toLowerCase() }
}

const bySpend = (a: { numbers: AdsManagerNumbers }, b: typeof a) => (b.numbers.spendCents ?? 0) - (a.numbers.spendCents ?? 0)
const plural = (n: number) => (n === 1 ? '1 campaign' : `${n} campaigns`)
/** The campaigns a person looks for: by their own name, their portfolio or their products. */
export const foundOf = (lines: readonly AdsManagerCampaignLine[], word: string): AdsManagerCampaignLine[] => lines.filter((l) => [l.name, l.portfolio?.name, ...l.products.first.map((p) => p.name)].some((x) => x?.toLowerCase().includes(word)))
/** `by` null: the campaigns in a plain list. `whole`: all campaigns, when `lines` are only some of them. */
export function treeOf({ lines, by, open, inside, products, all, whole: every = lines }: { lines: readonly AdsManagerCampaignLine[]; whole?: readonly AdsManagerCampaignLine[]; by: Key | null; open: ReadonlySet<string>; inside: ReadonlyMap<string, Held>; products: Products; /** The currency the parts are counted in. */ all: string }): Node[] {
  const out: Node[] = [], whole = sumOf(every).money.find((m) => m.currency === all)?.spend ?? 0, part = (s: Sum) => { const m = s.money.find((x) => x.currency === all); return whole && m ? (m.spend / whole) * 100 : null }
  const campaign = (l: AdsManagerCampaignLine, level: number, path: string) => {
    const id = `${path}/${l.key}`, isOpen = open.has(id), sum = sumOf([{ ...l, loses: losesOf(l, products) }])
    out.push({ id, level, kind: 'campaign', name: l.name, sub: by ? 'Campaign' : [l.products.first[0]?.name, `${channelLabel(l.channel)}${l.market ? ` ${adsMarketName(l.market)}` : ''}`].filter(Boolean).join(' · '), sum, share: part(sum), mixed: false, open: isOpen, campaign: l, channel: l.channel })
    if (!isOpen) return
    const held = inside.get(l.key), none = sumOf([]), say = (name: string) => out.push({ id: `${id}/say`, level: level + 1, kind: 'say', name, sub: '', sum: none, share: null, mixed: false, open: null })
    if (!held || held.state === 'reading') { say('Reading…'); return }
    if (held.state === 'failed') { say(`Not read: ${held.words}`); return }
    for (const x of [...held.leaves].sort(bySpend)) { const s = sumOf([x]); out.push({ id: `${id}/${x.id}`, level: level + 1, kind: 'leaf', name: x.name, sub: x.sub, sum: s, share: part(s), mixed: false, open: null, img: x.img }) }
    const rest = restOf(l, held.leaves)
    if (rest) { const s = sumOf([rest]); out.push({ id: `${id}/rest`, level: level + 1, kind: 'rest', name: held.more ? `${held.more} more lines, and what ${channelLabel(l.channel)} does not tell` : `Not told by ${channelLabel(l.channel)}`, sub: 'Part of the campaign that no line names', sum: s, share: part(s), mixed: false, open: null }) }
    else if (!held.leaves.length) say('Nothing in it had a number in these days')
  }
  const walk = (list: readonly AdsManagerCampaignLine[], keys: readonly Key[], level: number, path: string, filter: Record<string, string> | null) => {
    if (!keys.length) { for (const l of [...list].sort(bySpend)) campaign(l, level, path); return }
    const [k, ...rest] = keys, groups = new Map<string, { g: Group; lines: AdsManagerCampaignLine[] }>()
    for (const l of list) { const g = groupOf(l, k!), at = groups.get(g.key); if (at) at.lines.push(l); else groups.set(g.key, { g, lines: [l] }) }
    const drawn = [...groups.values()].map((x) => ({ ...x, sum: sumOf(x.lines.map((l) => ({ ...l, loses: losesOf(l, products) }))) }))
    for (const { g, lines: own, sum } of drawn.sort((a, b) => (part(b.sum) ?? -1) - (part(a.sum) ?? -1) || a.g.name.localeCompare(b.g.name))) {
      const id = path ? `${path}/${k}:${g.key}` : `${k}:${g.key}`, isOpen = open.has(id), next = filterOf(k!, g.key), f = filter && next ? { ...filter, ...next } : null
      out.push({ id, level, kind: 'group', name: g.name, sub: plural(own.length), sum, share: part(sum), mixed: new Set(own.map((l) => l.channel)).size > 1, open: isOpen, product: g.product, img: g.product ? products.img.get(g.product) : undefined, ...(k === 'channel' ? { channel: g.key } : {}), ...(f ? { filter: f } : {}) })
      if (isOpen) walk(own, rest, level + 1, id, f)
    }
  }
  walk(lines, by ? PATHS[by] : [], 0, by ? '' : 'found', {})
  return out
}
/** What a campaign cost and sold more than its lines say; null when they say all of it (a cent of rounding is nothing). */
export function restOf(l: AdsManagerCampaignLine, leaves: readonly Leaf[]): Leaf | null {
  const left = (k: 'spendCents' | 'salesCents' | 'orders' | 'clicks' | 'views') => { const all = l.numbers[k]; return all == null ? null : Math.max(0, Math.round((all - leaves.reduce((n, x) => n + (x.numbers[k] ?? 0), 0)) * 100) / 100) }
  const spendCents = left('spendCents'), clicks = left('clicks'), sales = left('salesCents')
  if ((spendCents ?? 0) < 2 && (clicks ?? 0) < 1 && (sales ?? 0) < 2) return null
  return { id: 'rest', name: '', sub: '', currency: l.currency, numbers: { ...ONE, spendCents, salesCents: sales, orders: left('orders'), clicks, views: left('views') } }
}
const MATCH: Readonly<Record<string, string>> = { exact: 'Exact keyword', phrase: 'Phrase keyword', broad: 'Broad keyword', product: 'Product target', auto: 'Found by Amazon', audience: 'Group of people', other: 'Target' }
export function leavesOf(lines: ReadonlyArray<AdsManagerAdLine | AdsManagerKeywordLine>): Leaf[] {
  const by = new Map<string, Leaf>()
  for (const l of lines) {
    if (l.notRead || (!l.numbers.spendCents && !l.numbers.clicks && !l.numbers.salesCents)) continue
    // One product can have an ad in more than one ad group: it is one line here.
    const x: Leaf = l.level === 'ads' ? { id: l.product?.id ?? l.key, name: l.product?.name ?? l.name, sub: l.sku ?? l.shopItem ?? '', currency: l.currency, numbers: l.numbers, loses: l.losesOverPct, img: l.product?.imageUrl } : { id: l.key, name: l.name, sub: `${MATCH[l.match] ?? 'Target'} · ${l.group.name}`, currency: l.currency, numbers: l.numbers }
    const had = by.get(x.id), add = (k: 'spendCents' | 'salesCents' | 'orders' | 'clicks' | 'views') => (had!.numbers[k] == null && x.numbers[k] == null ? null : (had!.numbers[k] ?? 0) + (x.numbers[k] ?? 0))
    by.set(x.id, had ? { ...had, numbers: { ...ONE, spendCents: add('spendCents'), salesCents: add('salesCents'), orders: add('orders'), clicks: add('clicks'), views: add('views') } } : x)
  }
  return [...by.values()]
}
