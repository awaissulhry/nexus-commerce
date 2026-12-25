/**
 * The columns of the Ad Manager as data: every column of the old list has its new name here, its group, and the ready sets.
 * A set says which part of the answer it needs (`sets`), so the page never asks for numbers it does not draw. Pure
 * (`manager.vitest.test.ts`); `campaignColumns.tsx` draws them.
 */
import type { AdsManagerSet, AdsManagerSort } from '@nexus/shared/ads-manager'

export type SetId = 'money' | 'delivery' | 'auto' | 'new' | 'all'
export interface ColumnFact { id: string; label: string; group: string; width: number; needs?: readonly AdsManagerSet[]; sort?: AdsManagerSort; /** Why it says "Planned" or has no value. */ hint?: string }

const G = { first: 'Campaign', set: 'Settings', shop: 'At the shop', auto: 'Automation', money: 'Money', views: 'Views and clicks', order: 'What an order is worth', fresh: 'New customers', books: 'Books' }
const c = (group: string, id: string, label: string, width: number, more: Partial<ColumnFact> = {}): ColumnFact => ({ id, label, group, width, ...more })
const need = (...needs: AdsManagerSet[]) => ({ needs })
const orders = need('orders'), fresh = need('new'), settings = need('settings'), delivery = need('delivery'), auto = need('auto')

export const CAMPAIGN_COLUMNS: readonly ColumnFact[] = [
  c(G.first, 'name', 'Campaign', 290, { sort: 'name' }),
  c(G.set, 'on', 'Runs', 112, { sort: 'status' }),
  c(G.money, 'budget', 'Budget a day', 126, { ...need('settings', 'delivery'), sort: 'budget' }),
  c(G.money, 'spend', 'Spend', 92, { sort: 'spend' }), c(G.money, 'sales', 'Sales', 100, { sort: 'sales' }), c(G.money, 'acos', 'ACoS', 96, { ...settings, sort: 'acos' }),
  c(G.money, 'orders', 'Orders', 78, { sort: 'orders' }), c(G.money, 'roas', 'ROAS', 80, { sort: 'roas' }), c(G.money, 'cpc', 'Price of a click', 124, { sort: 'cpc' }),
  c(G.auto, 'who', 'Who sets it', 124), c(G.auto, 'bwho', 'Budget set by', 146, auto), c(G.set, 'ads', 'Products', 92, settings),
  c(G.set, 'portfolio', 'Portfolio', 180), c(G.set, 'place', 'Market', 120, { sort: 'market' }),
  c(G.shop, 'shop', 'At the shop', 146, delivery), c(G.shop, 'arrived', 'Last change', 126, delivery), c(G.shop, 'used', 'Budget used today', 146, delivery), c(G.shop, 'usedAvg', 'Used on average', 134, delivery),
  c(G.shop, 'onHours', 'Hours on today', 132, delivery), c(G.shop, 'noHours', 'Hours without money', 156, delivery), c(G.shop, 'start', 'Starts', 112, settings), c(G.shop, 'end', 'Ends', 112, settings),
  c(G.views, 'views', 'Views', 96, { sort: 'views' }), c(G.views, 'clicks', 'Clicks', 84, { sort: 'clicks' }), c(G.views, 'ctr', 'Clicks of 100 views', 142, { sort: 'ctr' }), c(G.views, 'cvr', 'Orders of 100 clicks', 152, { sort: 'cvr' }),
  c(G.views, 'top', 'Share of top places', 146, { ...delivery, hint: 'How often the ad was at the top of search, on the days Amazon reported it' }),
  c(G.views, 'seen', 'Seen views', 110, { hint: 'Amazon gives no such number for a campaign' }),
  c(G.auto, 'may', 'Nexus may write', 150, need('settings', 'auto')), c(G.auto, 'rules', 'Rules', 90, auto), c(G.auto, 'algo', 'Bid goal', 124, { ...settings, hint: 'Only written down. No engine reads it yet' }),
  c(G.auto, 'goal', 'Target ACoS', 116, settings), c(G.auto, 'bids', 'Bid limits', 138, settings), c(G.auto, 'limits', 'Budget limits', 128, settings),
  c(G.auto, 'places', 'Places', 152, { ...settings, hint: 'On top of the bid: top of search, rest of search, product pages' }), c(G.auto, 'type', 'Bidding type', 128, settings),
  c(G.auto, 'self', 'Bids by itself', 138, { ...settings, hint: 'Saved in Nexus. No engine reads it yet' }),
  c(G.order, 'units', 'Pieces sold', 110, orders), c(G.order, 'cpa', 'Ads cost of an order', 154, { sort: 'cpa' }), c(G.order, 'aov', 'Worth of an order', 140, { sort: 'aov' }), c(G.order, 'asp', 'Price of a piece', 128, orders),
  c(G.order, 'sameSales', 'Same product, sales', 150, orders), c(G.order, 'sameUnits', 'Same product, pieces', 154, orders), c(G.order, 'sameOrders', 'Same product, orders', 154, orders),
  c(G.order, 'other', 'Other products, sales', 156, orders), c(G.order, 'otherPct', 'Other products, %', 138, orders),
  c(G.fresh, 'nO', 'Orders, new buyers', 146, fresh), c(G.fresh, 'nOp', '% of orders', 112, fresh), c(G.fresh, 'nR', 'Of 100 clicks', 116, fresh), c(G.fresh, 'nS', 'Sales, new buyers', 140, fresh),
  c(G.fresh, 'nSp', '% of sales', 106, fresh), c(G.fresh, 'nU', 'Pieces, new buyers', 144, fresh), c(G.fresh, 'nUp', '% of pieces', 110, fresh),
  c(G.books, 'kR', 'Book pages read', 132, orders), c(G.books, 'kM', 'Book money', 106, orders),
]
export const COLUMN = new Map(CAMPAIGN_COLUMNS.map((x) => [x.id, x]))
export const ALL_COLUMNS: ReadonlySet<string> = new Set(COLUMN.keys())

export const SETS: Record<SetId, { label: string; cols: readonly string[] }> = {
  money: { label: 'Money', cols: ['name', 'on', 'budget', 'spend', 'sales', 'acos', 'orders', 'cpc', 'who'] },
  delivery: { label: 'Delivery', cols: ['name', 'shop', 'arrived', 'used', 'noHours', 'views', 'ctr', 'top'] },
  auto: { label: 'Automation', cols: ['name', 'may', 'who', 'rules', 'goal', 'bids', 'limits', 'places'] },
  new: { label: 'New customers', cols: ['name', 'nO', 'nOp', 'nR', 'nS', 'nSp', 'nU', 'nUp'] },
  all: { label: 'Everything', cols: CAMPAIGN_COLUMNS.map((x) => x.id) },
}
/** eBay has no hours, no places and no share of the top: its set "Delivery" shows what it does give. */
const EBAY_DELIVERY = ['name', 'shop', 'arrived', 'used', 'views', 'clicks', 'ctr', 'cvr']
/** The campaigns on the page of a portfolio. */
export const PORTFOLIO_COLS = ['name', 'on', 'budget', 'spend', 'sales', 'acos', 'who', 'bids', 'may']
export function columnsOf(set: SetId | 'own', own: readonly string[] | null, onlyEbay = false): string[] {
  const ids = set === 'own' ? (own ?? []).filter((id) => COLUMN.has(id)) : set === 'delivery' && onlyEbay ? EBAY_DELIVERY : SETS[set].cols
  return ids.length ? [...new Set(['name', ...ids])] : [...SETS.money.cols]
}
/** The parts of the answer these columns need. */
export function setsAsked(set: SetId | 'own', own: readonly string[] | null): AdsManagerSet[] {
  return [...new Set(columnsOf(set, own).flatMap((id) => COLUMN.get(id)?.needs ?? []))]
}

// ── what a person kept in the old list ──────────────────────────────────────────────────────────────────────────────

/** Old column → its new place. The old "Bid Algorithm" was four columns in one tick. */
const OLD: Record<string, string[]> = {
  delivery: ['arrived'], amazonDelivery: ['shop'], automation: ['may'], bidAlgorithm: ['algo', 'who', 'goal', 'bids', 'self'], status: ['on'], minMaxBudget: ['limits'], rules: ['rules'], biddingStrategy: ['type'], bidMultiplier: ['places'],
  startDate: ['start'], endDate: ['end'], dailyBudget: ['budget'], curBudgetUtil: ['used'], avgBudgetUtil: ['usedAvg'], spend: ['spend'], sales: ['sales'], acos: ['acos'], roas: ['roas'], impressions: ['views'], clicks: ['clicks'],
  cpc: ['cpc'], cvr: ['cvr'], ctr: ['ctr'], ppcOrders: ['orders'], kindleReads: ['kR'], kindleRoyalties: ['kM'], saleUnits: ['units'], cpa: ['cpa'], viewImpr: ['seen'], aov: ['aov'], asp: ['asp'], otherSales: ['other'], otherSalesPct: ['otherPct'],
  ntbOrders: ['nO'], ntbOrdersPct: ['nOp'], ntbOrderRate: ['nR'], ntbSales: ['nS'], ntbSalesPct: ['nSp'], ntbUnits: ['nU'], ntbUnitsPct: ['nUp'], sameSkuSales: ['sameSales'], sameSkuSaleUnits: ['sameUnits'], sameSkuOrders: ['sameOrders'],
  actBidHours: ['onHours'], oobHours: ['noHours'], topOfSearchIS: ['top'],
}
export const OLD_COLUMN_KEYS = Object.keys(OLD)
/** The columns somebody chose in the old list, in their order; null when they never chose (all columns stood there). */
export function columnsFromOld(raw: unknown): string[] | null {
  const o = raw as { order?: unknown; visible?: unknown } | null
  const visible = Array.isArray(o?.visible) ? o.visible.filter((k): k is string => typeof k === 'string' && k in OLD) : []
  if (!visible.length || visible.length >= OLD_COLUMN_KEYS.length) return null
  const order = Array.isArray(o?.order) ? o.order.filter((k): k is string => typeof k === 'string') : []
  const at = (k: string) => { const i = order.indexOf(k); return i < 0 ? 999 : i }
  return ['name', ...new Set([...visible].sort((a, b) => at(a) - at(b)).flatMap((k) => OLD[k]!))]
}
/** Widths a person dragged in the old list. */
export function widthsFromOld(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && v >= 50 && v <= 900 && OLD[k]?.length === 1) out[OLD[k]![0]!] = v
  return out
}
