/**
 * How each column is drawn, for every level. A column says its value first (what a sort arrow, a copy and a screen reader
 * meet, and what tells the grid that a cell must be drawn again) and then its look. The words and widths of the campaign
 * columns stand in `columnSets.ts`.
 */
import type { ColDef } from '@/design-system/grid'
import type {
  AdsManagerAdLine, AdsManagerBid, AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerKeywordLine, AdsManagerLine, AdsManagerNumbers, AdsManagerPortfolioLine, AdsManagerProductLine, AdsManagerSearchLine, AdsManagerSetBy, AdsManagerSort,
} from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { cdnSquare } from '@/design-system/lib'
import { COLUMN, PORTFOLIO_COLS, columnsOf, type SetId } from './columnSets'
import { goalWords, heldWhy, isEbay, isTest, placesWords, rateWords, shopHeldWhy, span, typeWords } from './changes'
import { DASH, count, dayWords, money, ordersWords, percent, ratio, whenWords } from './format'
import { act, attrs, button, domCell, h, icon, link, losesCell, mark, muted, nameButton, nameWords, reactCell, tag, twoLines, type Draw, type Drawn } from './dom'
import { NO_RATE } from './ebayListings'
import { KIND_WORDS, MATCH_WORDS, SETTER_WORDS, SHOP_WORDS, STATUS_WORDS, isGoingBack, keywordWords, limitPauseWhy, limitPauseWords, lowShort, matchOf, refusedLow, refusedSays, shopTone } from './levels'
import { insideName, isLine, type Row } from './rows'
import { searchUse } from './searchUse'
import { stamp } from './stamps'
import { plainWords } from '../../_shared/serverWords'
import { NEEDS_LEAVES, NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { limitsFrom, losesWords } from '../../_shared/leaves'

/** What the cells need from the page: links, and what is changed but not saved yet. Read when a cell is drawn. */
export interface CellWorld {
  phone: boolean
  /** Budget and target typed in the list, by the key of the line. */
  draft: Record<string, { budget?: number; acos?: number | null; bid?: number } | undefined>
  campaignHref: (l: { channel: string; id: string }) => string
  groupHref: (l: { channel: string; campaign: { id: string }; id: string }) => string
  portfolioHref: (id: string) => string
  /** Why a line cannot be changed from here because of the market or the shop's own rules. */
  opened: ReadonlySet<string>
  /** The list stands on the page of one of these: its lines do not name it again. */
  inside?: 'campaign' | 'group' | 'portfolio'
  /** Amazon's idea of a bid, by the id of the keyword. */
  ideas?: ReadonlyMap<string, number>
  /** On the page of a campaign: all keywords and products of its ad groups together. */
  sums?: { keywords: number | null; products: number | null }
  /** eBay General: who sets the rate of the listings, and the one rate of a campaign that has one for all. */
  rate?: { by: 'fixed' | 'by_rule' | 'shop' | null; pct?: number | null }
}
type World = { current: CellWorld }
type Value = string | number | null
export type Col = ColDef<Row>

const numbersOf = (r: Row): { n: AdsManagerNumbers; cur: string | null } | null =>
  r.kind === 'total' ? { n: r.numbers, cur: r.currency } : isLine(r) && r.line.level !== 'products' ? { n: r.line.numbers, cur: r.line.currency } : null
const NOT_READ: Record<string, string> = { not_in_window: 'No day of this window was read', no_report: 'The shop gives no such number here', two_currencies: 'Its rows name two currencies, so its money cannot be added' }
/** The server took the number out: this person may not see it. That is not "none" and not "no sale". */
const notForYou = (why = NEEDS_MONEY): HTMLElement => muted(DASH, why) as HTMLElement
const notRead = (r: Row): string | null => (isLine(r) && r.line.level !== 'products' && r.line.notRead ? NOT_READ[r.line.notRead] ?? 'Not read' : null)

export interface ColumnIn { id: string; head: string; width: number; value: (r: Row) => Value; draw: Draw<Row>; right?: boolean; sort?: AdsManagerSort; hide?: boolean; hint?: string; flex?: boolean; pin?: 'left' | 'right'; /** Steps out when the list has no room for all of its columns: 1 first. */ yields?: number }
/** The column that shows an order: for the sort list of the phone. */
export const SORT_COLUMN: Partial<Record<AdsManagerSort, string>> = { name: 'name', spend: 'spend', sales: 'sales', acos: 'acos', roas: 'roas', orders: 'orders', clicks: 'clicks', views: 'views', cpc: 'cpc', ctr: 'ctr', cvr: 'cvr', cpa: 'cpa', aov: 'aov', budget: 'budget', bid: 'bid', status: 'on', market: 'place', tacos: 'tacos', profit: 'profit', stock: 'stock' }

/** Columns of fixed words and pairs of numbers: they get the room of their longest one too (`room.ts`). Names keep their dots. */
const FIT = new Set(['on', 'bids', 'limits', 'places', 'type', 'may', 'shop', 'last', 'match', 'state', 'made'])
/** Builds the grid's columns; the server sorts, so the grid only shows the arrow. */
export function build(list: readonly ColumnIn[], phone: boolean, sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' }): Col[] {
  return list.map((c) => ({
    colId: c.id, headerName: c.head, headerTooltip: c.hint, hide: c.hide,
    ...(c.flex ? { flex: 1, minWidth: c.width } : { width: c.width }), ...(c.pin ? { pinned: c.pin } : {}),
    // On a card the name is the title, in words; in the list its value also says when the cell must be drawn again.
    valueGetter: (p) => (!p.data ? null : phone && c.id === 'name' ? keywordWords(p.data.name) : c.value(p.data)), cellRenderer: phone ? reactCell(c.draw) : domCell(c.draw),
    ...(c.right ? { type: 'rightAligned', cellClass: 'nds-ag-cell am-r' } : { cellClass: 'nds-ag-cell' }),
    suppressHeaderMenuButton: true, sortable: !!c.sort, comparator: () => 0, sortingOrder: c.sort === 'name' ? ['asc', 'desc'] : ['desc', 'asc'],
    sort: c.sort && c.sort === sort.sort ? sort.dir : null, context: { sort: c.sort, value: c.value, draw: c.draw, right: c.right || FIT.has(c.id), yields: c.yields },
  }))
}

// ── parts ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const num = (id: string, head: string, width: number, get: (n: AdsManagerNumbers) => number | null | undefined, show: (v: number, cur: string | null) => string, sort?: AdsManagerSort, more: Partial<ColumnIn> = {}): ColumnIn => ({
  id, head, width, right: true, sort, value: (r) => { const x = numbersOf(r); return x ? get(x.n) ?? null : null },
  draw: (r) => {
    const x = numbersOf(r)
    if (!x) return null
    const why = notRead(r), v = get(x.n)
    if (v === undefined) return notForYou()
    if (v == null) return muted(DASH, why ?? undefined)
    return h(r.kind === 'total' ? 'b' : 'span', 'am-num', show(v, x.cur))
  }, ...more,
})
const MONEY = {
  spend: (o: Partial<ColumnIn> = {}, whole = false) => num('spend', 'Spend', 92, (n) => n.spendCents, (v, c) => money(v, c, whole), 'spend', o),
  sales: (o: Partial<ColumnIn> = {}, whole = false) => num('sales', 'Sales', 100, (n) => n.salesCents, (v, c) => money(v, c, whole), 'sales', o),
  orders: (o: Partial<ColumnIn> = {}) => num('orders', 'Orders', 80, (n) => n.orders, ordersWords, 'orders', o),
  clicks: (o: Partial<ColumnIn> = {}) => num('clicks', 'Clicks', 84, (n) => n.clicks, (v) => count(v), 'clicks', o),
}
const acosOf = (r: Row, goal: number | null | undefined, word = 'goal'): Drawn => {
  const x = numbersOf(r)
  if (!x) return null
  if (x.n.acos === undefined) return notForYou()
  if (x.n.acos == null) return muted(x.n.spendCents == null ? DASH : 'No sale', notRead(r) ?? undefined)
  const over = goal != null && x.n.acos > goal
  return twoLines(h('b', 'am-num', percent(x.n.acos)), goal == null ? null : attrs(h('span', over ? 'am-over' : '', over ? `over ${percent(goal, 0)}` : `${word} ${percent(goal, 0)}`), {}))
}
const acosCol = (goal: (r: Row) => number | null | undefined, word?: string, width = 92): ColumnIn => ({
  id: 'acos', head: 'ACoS', width, right: true, sort: 'acos', value: (r) => `${numbersOf(r)?.n.acos ?? ''}|${goal(r) ?? ''}`, draw: (r) => acosOf(r, r.kind === 'total' ? null : goal(r), word),
})
/** The numbers every level has that are off at the start. */
const MORE = (): ColumnIn[] => [
  num('views', 'Views', 96, (n) => n.views, (v) => count(v), 'views', { hide: true }), num('roas', 'ROAS', 80, (n) => n.roas, (v) => ratio(v), 'roas', { hide: true }),
  num('cpc', 'Price of a click', 124, (n) => n.cpcCents, (v, c) => money(v, c), 'cpc', { hide: true }), num('ctr', 'Clicks of 100 views', 146, (n) => n.ctr, (v) => percent(v, 2), 'ctr', { hide: true }),
  num('cvr', 'Orders of 100 clicks', 152, (n) => n.cvr, (v) => percent(v, 1), 'cvr', { hide: true }), num('cpa', 'Ads cost of an order', 154, (n) => n.cpaCents, (v, c) => money(v, c), 'cpa', { hide: true }),
  num('aov', 'Worth of an order', 140, (n) => n.aovCents, (v, c) => money(v, c), 'aov', { hide: true }),
]
export const kindWords = (l: Pick<AdsManagerCampaignLine, 'kind' | 'market'>) => `${KIND_WORDS[l.kind]}${l.market ? ` · ${adsMarketName(l.market)}` : ''}`
export const setterWords = (s: AdsManagerSetBy | null | undefined): string => (!s ? DASH : s.kind === 'engine' && s.name ? s.name : SETTER_WORDS[s.kind])
const setterTitle = (s: AdsManagerSetBy): string => [s.name && `${SETTER_WORDS[s.kind]}: ${s.name}`, s.also.length > 0 && `Also set up to write it: ${s.also.map((a) => a.name ?? SETTER_WORDS[a.kind]).join(', ')}`].filter(Boolean).join('. ')
const whoCell = (s: AdsManagerSetBy | null | undefined): Drawn => (!s ? muted(DASH) : tag(s.kind === 'nobody' ? 'warning' : s.kind === 'person' ? 'neutral' : 'info', setterWords(s), setterTitle(s) || undefined))
const lowWords = (low: NonNullable<AdsManagerCampaignLine['low']>) => isGoingBack(low) ? 'The stop is over. The shop gets the old bids now, one after the other' : `Bids are held very low since ${whenWords(low.since)}${low.by.kind === 'nobody' ? '' : `, by ${low.by.name ?? SETTER_WORDS[low.by.kind]}`}. The normal bids come back`
const total = (r: Row): Drawn | undefined => (r.kind === 'total' && r.plain ? h('b', '', r.name) : r.kind === 'total' ? h('span', 'am-lv', mark(r.channel), h('b', '', r.name), h('span', 'am-small am-sub', count(r.lines))) : undefined)

const runs = (o: { on: boolean; held: string | null; name: string; word?: string; act?: string }): Drawn => {
  const el = stamp(`${o.on ? 'on' : 'off'}${o.held ? '-held' : ''}`)
  attrs(el, { 'aria-label': `${o.name} is ${o.on ? 'on' : 'off'}` })
  if (!o.held) act(el, o.act ?? 'flip')
  const words = h('span', 'am-small am-sub', o.word ?? (o.on ? 'On' : 'Off'))
  return o.held ? attrs(h('span', 'am-lv', el, words), { title: o.held }) : h('span', 'am-lv', el, words)
}
/** A value with a pencil: press it and type. */
const editable = (first: Node | string, second: Node | string | null, o: { act: string; label: string; held?: string | null }): Drawn => {
  const words = twoLines(typeof first === 'string' ? h('b', 'am-num', first) : first, second)
  return o.held ? attrs(h('span', 'am-muted', words), { title: o.held }) : button('am-edit', o.act, `${o.label}. Change`, icon('pen', 'pen'), words)
}
const newValue = (now: string, next: string) => h('b', 'am-num am-new', h('s', '', now), ` ${next}`)
const pick = (words: string | Node, what: string, label: string, held?: string | null): Drawn => (held ? attrs(h('span', 'am-muted', words), { title: held }) : button('am-edit am-left', what, `${label}. Change`, words))
/** The ⋯ of a line. One menu is drawn, where it is pressed. */
const menuCol: ColumnIn = {
  id: 'actions', head: '', width: 60, pin: 'right', value: (r) => (isLine(r) || r.kind === 'channel' ? r.key : null),
  draw: (r) => (isLine(r) || r.kind === 'channel' ? attrs(act(stamp('more'), 'menu', `More for ${r.name}`), { 'aria-haspopup': 'menu' }) : null),
}

// ── campaigns ───────────────────────────────────────────────────────────────────────────────────────────────────────

const camp = (f: (l: AdsManagerCampaignLine, r: Row) => Drawn): Draw<Row> => (r) => (isLine(r) && r.line.level === 'campaigns' ? f(r.line, r) : null)
const campValue = (f: (l: AdsManagerCampaignLine) => Value) => (r: Row): Value => (isLine(r) && r.line.level === 'campaigns' ? f(r.line) : null)
const SHOWS = new Set(['shows', 'paused', 'ended', 'unknown'])

/** So many small letters stand beside each other under a name; fewer in the narrow list of a portfolio. */
const LETTERS = 36, FEW_LETTERS = 29
/** The name, what it is, and only what needs a look beside it. */
export function campaignName(l: AdsManagerCampaignLine, w: CellWorld, o: { inside?: string } = {}): HTMLElement {
  const warn = l.delivery && !SHOWS.has(l.delivery.shop) ? SHOP_WORDS[l.delivery.shop] : null
  const kind = `${kindWords(l)}${l.status === 'archived' || l.status === 'ended' || l.status === 'draft' ? ` · ${STATUS_WORDS[l.status]}` : ''}`
  // What needs a look keeps its place; what kind it is gives way, in whole words (they are ours: they never end in dots).
  const beside = (warn ? warn.length + 4 : 0) + (l.low ? lowShort(l.low).length + 4 : 0) + (l.limitPause ? limitPauseWords(l.limitPause).length + 4 : 0), parts = kind.split(' · ')
  while (parts.length > 1 && parts.join(' · ').length + beside > (w.inside === 'portfolio' ? FEW_LETTERS : LETTERS)) parts.shift()
  const sub = h('em', 'am-subwords', attrs(h('span', 'am-dots', parts.join(' · ')), { title: kind }))
  if (warn) sub.append(h('span', 'am-warnword', '· ', icon('warn'), ` ${warn}`))
  if (l.low) sub.append('· ', attrs(h('span', 'am-low', icon(isGoingBack(l.low) ? 'clock' : 'moon'), ` ${lowShort(l.low)}`), { title: lowWords(l.low) }))
  if (l.limitPause) sub.append('· ', attrs(h('span', 'am-low', icon(l.limitPause.coming ? 'clock' : 'moon'), ` ${limitPauseWords(l.limitPause)}`), { title: limitPauseWhy(l.limitPause) }))
  return h('span', 'am-rn', o.inside == null ? mark(l.channel) : null, h('span', '', link(w.campaignHref(l), o.inside ?? l.name), sub))
}

/** The page of a portfolio has the rules beside its list: the same columns, a little narrower; on a small screen the bid limits step out first (they stand in "Columns"). Columns that a person chose all stay. */
const STEPS_OUT: Record<string, number> = { bids: 1, who: 2, may: 3 }
const BESIDE_RULES: Record<string, number> = { name: 236, on: 98, budget: 112, spend: 86, sales: 90, acos: 86, who: 116, bids: 122, may: 130 }
/** The columns of the campaign list as the person chose them. */
export function campaignColumns(set: SetId | 'own', own: readonly string[] | null, onlyEbay: boolean, world: World, o: { phone: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  const S = (f: (s: NonNullable<AdsManagerCampaignLine['settings']>, l: AdsManagerCampaignLine) => Drawn) => camp((l) => (l.settings ? f(l.settings, l) : null))
  const D = (f: (d: NonNullable<AdsManagerCampaignLine['delivery']>, l: AdsManagerCampaignLine) => Drawn) => camp((l) => (l.delivery ? f(l.delivery, l) : null))
  const none = (why?: string) => muted(DASH, why)
  type Extra = 'orders' | 'new'
  const extra = (from: Extra, key: string, show: (v: number, cur: string | null) => string): Pick<ColumnIn, 'value' | 'draw' | 'right'> => {
    const all = (r: Row) => (r.kind === 'total' ? r.total[from] : isLine(r) && r.line.level === 'campaigns' ? r.line[from] : null) as unknown as Record<string, number | null> | null | undefined, get = (r: Row) => all(r)?.[key] ?? null
    const cur = (r: Row) => (r.kind === 'total' ? r.currency : isLine(r) && r.line.level !== 'products' ? r.line.currency : null)
    return { right: true, value: get, draw: (r) => { const v = get(r), x = all(r); return x && !(key in x) ? notForYou() : v == null ? none(from === 'new' ? 'Counted only for Brands and Display' : 'The shop gave no such number') : h(r.kind === 'total' ? 'b' : 'span', 'am-num', show(v, cur(r))) } }
  }
  const m = (v: number, c: string | null) => money(v, c), whole = (v: number, c: string | null) => money(v, c, true)
  const look: Record<string, Partial<ColumnIn> & Pick<ColumnIn, 'value' | 'draw'>> = {
    name: { value: (r) => (r.kind === 'total' ? `${r.name}${r.lines}` : campValue((l) => `${l.name}|${l.status}|${l.delivery?.shop ?? ''}|${l.low ? lowShort(l.low) : ''}|${l.limitPause ? limitPauseWords(l.limitPause) : ''}`)(r)), draw: (r) => total(r) ?? (isLine(r) && r.line.level === 'campaigns' ? campaignName(r.line, world.current) : r.name) },
    on: { value: campValue((l) => `${l.status}|${l.limitPause ? 1 : ''}`), draw: camp((l) => runs({ on: l.status === 'on' || l.status === 'sleeping', held: l.status === 'archived' || l.status === 'ended' ? `${STATUS_WORDS[l.status]} for ever` : l.limitPause ? heldWhy(l) : shopHeldWhy(l), name: l.name, word: o.phone && l.limitPause ? limitPauseWords(l.limitPause) : l.status === 'sleeping' ? 'Sleeps' : l.status === 'archived' || l.status === 'ended' ? STATUS_WORDS[l.status] : undefined })) },
    budget: {
      right: true, value: (r) => (r.kind === 'total' ? r.total.budgetsCents ?? null : campValue((l) => `${l.settings?.budgetCents ?? ''}|${l.settings?.ratePct ?? ''}|${world.current.draft[l.key]?.budget ?? ''}|${l.delivery?.budgetUsed?.pct ?? ''}`)(r)),
      draw: (r) => {
        if (r.kind === 'total') return r.total.budgetsCents == null ? null : attrs(h('b', 'am-num', money(r.total.budgetsCents, r.currency, true)), { title: 'The daily budgets of the campaigns that are on' })
        return S((s, l) => {
          if (s.budgetCents === undefined) return notForYou()
          if (l.kind === 'ebay_general') return editable(rateWords(l), s.rateBy === 'shop' ? 'eBay moves it daily' : s.rateBy === 'by_rule' ? 'of a sale, by a rule' : `of a sale, ${s.products} listings`, { act: 'rate', label: `Rate of ${l.name}`, held: shopHeldWhy(l) })
          if (s.budgetCents == null) return none('It has no budget of its own')
          const used = l.delivery?.budgetUsed, next = world.current.draft[l.key]?.budget, now = money(s.budgetCents, l.currency)
          return editable(next != null ? newValue(now, money(next, l.currency)) : now, l.status === 'paused' ? 'paused' : used ? `${Math.round(used.pct)}% used ${used.day}` : null, { act: 'budget', label: `Budget a day of ${l.name}: ${now}`, held: shopHeldWhy(l) })
        })(r)
      },
    },
    spend: MONEY.spend({}, true), sales: MONEY.sales({}, true), orders: MONEY.orders(), clicks: MONEY.clicks(),
    acos: acosCol((r) => (isLine(r) && r.line.level === 'campaigns' ? (world.current.draft[r.key]?.acos !== undefined ? world.current.draft[r.key]!.acos : r.line.settings?.targetAcosPct) : null)),
    who: { value: campValue((l) => setterWords(l.setBy)), draw: camp((l) => whoCell(l.setBy)) },
    bwho: { value: campValue((l) => setterWords(l.auto?.budgetSetBy)), draw: camp((l) => (l.kind === 'ebay_general' ? none('It has a rate, no budget') : whoCell(l.auto?.budgetSetBy))) },
    ads: { right: true, value: campValue((l) => l.settings?.products ?? null), draw: S((s) => h('span', 'am-num', count(s.products))) },
    portfolio: { value: campValue((l) => l.portfolio?.name ?? null), draw: camp((l) => (l.portfolio ? link(world.current.portfolioHref(l.portfolio.id), l.portfolio.name, 'am-name am-small') : none())) },
    place: { value: campValue((l) => l.market), draw: camp((l) => (l.market ? adsMarketName(l.market) : none())) },
    shop: { value: campValue((l) => l.delivery?.shop ?? null), draw: D((d, l) => button('am-tagbtn', 'shop', `${l.name}: ${SHOP_WORDS[d.shop]}. Why?`, tag(shopTone(d.shop), SHOP_WORDS[d.shop]))) },
    arrived: {
      value: campValue((l) => l.delivery?.lastChange.state ?? null),
      draw: D((d) => {
        const c = d.lastChange
        const words = c.state === 'arrived' ? [icon('check', 'am-good'), ' Arrived'] : c.state === 'on_its_way' ? [icon('clock', 'am-muted'), ' On its way'] : c.state === 'refused' ? [h('span', 'am-warnword', icon('cross'), ' Refused')] : [muted(c.state === 'test_mode' ? 'Test mode' : 'Nothing sent')]
        return attrs(button('am-tagbtn', 'shop', 'Did my last change arrive?', ...words), { title: plainWords(c.why) || (c.at ? whenWords(c.at) : null) })
      }),
    },
    used: {
      value: campValue((l) => l.delivery?.budgetUsed?.pct ?? l.delivery?.budgetUsedNotRead ?? null),
      draw: D((d, l) => {
        const u = d.budgetUsed
        if (!u) return l.kind === 'ebay_general' || d.budgetUsedNotRead === 'no_budget' ? none('It has no budget of its own') : muted(d.budgetUsedNotRead === 'only_products' ? 'Only for Products' : 'Not reported today', d.budgetUsedNotRead === 'only_products' ? 'Amazon gives this number only for Sponsored Products' : 'The shop sent no number today. That is not 0%')
        const bar = h('span', 'am-used', attrs(h('i', ''), { style: `width:${Math.min(100, Math.max(0, u.pct))}%` }))
        if (u.pct >= 100) bar.dataset.full = 'true'
        return h('span', 'am-two', h('span', 'am-num', `${Math.round(u.pct)}% `, h('span', 'am-muted am-small', u.day === 'yesterday' ? 'yesterday' : whenWords(u.at).replace('today ', 'at '))), bar)
      }),
    },
    usedAvg: { right: true, value: campValue((l) => l.delivery?.budgetUsedOnAverage?.pct ?? null), draw: D((d) => (d.budgetUsedOnAverage ? attrs(h('span', 'am-num', percent(d.budgetUsedOnAverage.pct, 0)), { title: `Over ${d.budgetUsedOnAverage.days} days with a report` }) : none())) },
    onHours: { value: campValue((l) => l.delivery?.hoursToday?.on ?? null), draw: D((d) => (d.hoursToday ? twoLines(h('b', 'am-num', `${hours(d.hoursToday.on)} h`), `of ${hours(d.hoursToday.watched)} h watched`, false) : none('Not watched today'))) },
    noHours: { value: campValue((l) => l.delivery?.hoursToday?.withoutMoney ?? null), draw: D((d) => (d.hoursToday ? twoLines(h('b', 'am-num', `${hours(d.hoursToday.withoutMoney)} h`), `of ${hours(d.hoursToday.watched)} h watched`, false) : none('Not watched today'))) },
    start: { value: campValue((l) => l.settings?.starts ?? null), draw: S((s) => (s.starts ? `${dayWords(s.starts)} ${s.starts.slice(0, 4)}` : none())) },
    end: { value: campValue((l) => l.settings?.ends ?? null), draw: S((s) => (s.ends ? `${dayWords(s.ends)} ${s.ends.slice(0, 4)}` : none('No last day'))) },
    top: { right: true, value: campValue((l) => l.delivery?.topShare?.pct ?? null), draw: D((d) => (d.topShare ? attrs(h('span', 'am-num', percent(d.topShare.pct, 0)), { title: `On ${d.topShare.days} days Amazon reported` }) : none())) },
    seen: { value: () => null, draw: camp(() => tag('neutral', 'Planned')) },
    may: {
      value: campValue((l) => `${l.access.mayWrite}${l.auto?.ebay?.posture ?? ''}${l.auto?.ebay?.protected ? 'p' : ''}${l.auto?.locks.join() ?? ''}`),
      draw: camp((l) => {
        if (world.current.inside === 'portfolio') { const held = heldWhy(l); return runs({ on: l.access.mayWrite === 'yes', held, name: `Nexus may write to ${l.name}`, act: 'may' }) }
        const locks = l.auto?.locks ?? []
        const lock = locks.length ? attrs(h('span', 'am-low am-lock', icon('lock'), ` ${locks.join(', ')} locked`), { title: `Only you change the ${locks.join(' and ')} here` }) : null
        if (isEbay(l) && l.auto?.ebay) return twoLines(h('b', '', l.auto.ebay.posture === 'INHERIT' ? 'Like eBay as a whole' : ({ OFF: 'Off', SUGGEST: 'Ask me', AUTO: 'Auto' } as Record<string, string>)[l.auto.ebay.posture] ?? l.auto.ebay.posture), l.auto.ebay.protected ? 'protected, only you' : null, false)
        const words = l.access.mayWrite === 'yes' ? h('b', '', 'Yes') : muted(l.access.mayWrite === 'only_you' ? 'No, only you' : isTest(l) ? 'Test mode' : 'No, only read', l.access.why ?? undefined)
        return twoLines(words, lock, false)
      }),
    },
    rules: { value: campValue((l) => l.auto?.rules.length ?? null), draw: camp((l) => { const n = l.auto?.rules.length ?? 0; return attrs(pick(n ? `${n} ${n === 1 ? 'rule' : 'rules'}` : muted('None'), 'rule', `Rules of ${l.name}`) as HTMLElement, { title: l.auto?.rules.map((r) => r.name).join('\n') }) }) },
    algo: { value: campValue((l) => l.settings?.bidGoal ?? null), draw: S((s, l) => pick(goalWords(s.bidGoal), 'algo', `Bid goal of ${l.name}`, isEbay(l) ? 'eBay has no such setting' : heldWhy(l))) },
    goal: {
      right: true, value: campValue((l) => `${l.settings?.targetAcosPct ?? ''}|${world.current.draft[l.key]?.acos ?? ''}`),
      draw: S((s, l) => { if (s.targetAcosPct === undefined) return notForYou(); const d = world.current.draft[l.key]?.acos, now = s.targetAcosPct == null ? 'None' : percent(s.targetAcosPct, Number.isInteger(s.targetAcosPct) ? 0 : 1); return isEbay(l) ? none('eBay has no such setting') : editable(d !== undefined ? newValue(now, d == null ? 'None' : `${d}%`) : now, null, { act: 'acos', label: `Target ACoS of ${l.name}: ${now}`, held: heldWhy(l) }) }),
    },
    bids: { value: campValue((l) => `${l.settings?.minBidCents}|${l.settings?.maxBidCents}`), draw: S((s, l) => (isEbay(l) ? none('Planned for eBay') : s.minBidCents === undefined ? notForYou() : pick(h('span', 'am-num', span(s.minBidCents, s.maxBidCents, (n) => money(n, l.currency))), 'bids', `Bid limits of ${l.name}`, heldWhy(l)))) },
    limits: { value: campValue((l) => `${l.settings?.minBudgetCents}|${l.settings?.maxBudgetCents}`), draw: S((s, l) => (isEbay(l) ? none('Planned for eBay') : s.minBudgetCents === undefined ? notForYou() : pick(h('span', 'am-num', span(s.minBudgetCents, s.maxBudgetCents, (n) => money(n, l.currency, true))), 'limits', `Budget limits of ${l.name}`, heldWhy(l)))) },
    places: {
      value: campValue((l) => placesWords(l.settings?.places)),
      draw: S((s, l) => {
        if (!s.places) return muted(isEbay(l) ? 'Not on eBay' : DASH)
        const plan = l.setBy && (l.setBy.kind === 'plan' || l.setBy.kind === 'brain')
        const cell = pick(h('span', 'am-num', placesWords(s.places)), 'places', `Places of ${l.name}`, shopHeldWhy(l))
        return plan ? h('span', 'am-lv', cell as Node, attrs(h('span', 'am-muted', icon('timer')), { title: `${l.setBy!.kind === 'brain' ? 'The Brain' : 'The hourly plan'} writes this again every hour. A number by hand does not hold` })) : cell
      }),
    },
    type: { value: campValue((l) => l.settings?.biddingType ?? null), draw: S((s, l) => (isEbay(l) ? typeWords(s.biddingType) : pick(typeWords(s.biddingType), 'type', `Bidding type of ${l.name}`, shopHeldWhy(l)))) },
    self: { value: campValue((l) => (l.settings?.bidsByItself ? 1 : 0)), draw: S((s, l) => (isEbay(l) ? none() : h('span', 'am-lv', act(stamp(s.bidsByItself ? 'on' : 'off'), 'self', `Bids by itself: ${l.name}`), tag('neutral', 'Planned')))) },
    units: extra('orders', 'units', (v) => count(v)), asp: extra('orders', 'aspCents', m), sameSales: extra('orders', 'sameProductSalesCents', whole), sameUnits: extra('orders', 'sameProductUnits', (v) => count(v)), sameOrders: extra('orders', 'sameProductOrders', (v) => count(v)),
    other: extra('orders', 'otherSalesCents', whole), otherPct: extra('orders', 'otherSalesPct', (v) => percent(v)), kR: extra('orders', 'bookPages', (v) => count(v)), kM: extra('orders', 'bookMoneyCents', m),
    nO: extra('new', 'orders', (v) => count(v)), nOp: extra('new', 'ordersPct', (v) => percent(v)), nR: extra('new', 'per100Clicks', (v) => percent(v, 2)), nS: extra('new', 'salesCents', whole), nSp: extra('new', 'salesPct', (v) => percent(v)), nU: extra('new', 'units', (v) => count(v)), nUp: extra('new', 'unitsPct', (v) => percent(v)),
    ...Object.fromEntries(MORE().map((c) => [c.id, c])),
  }
  const ids = columnsOf(set, own, onlyEbay), wide = ids.length > 12, beside = world.current.inside === 'portfolio' ? BESIDE_RULES : null
  const list = ids.map((id): ColumnIn => {
    const f = COLUMN.get(id)!, l = look[id]!
    const head = onlyEbay ? ({ budget: 'Rate or budget', used: 'Budget used yesterday', spend: 'Ad fees' } as Record<string, string>)[id] ?? f.label : f.label
    return { ...l, id, head, width: id === 'name' ? (wide ? 290 : beside?.name ?? 300) : id === 'budget' && onlyEbay ? 156 : id === 'used' && onlyEbay ? 170 : id === 'spend' && onlyEbay ? 104 : beside?.[id] ?? f.width, sort: f.sort, hint: f.hint, hide: false, yields: beside && own?.join() === PORTFOLIO_COLS.join() ? STEPS_OUT[id] : undefined, ...(id === 'name' ? (wide ? { pin: 'left' as const } : { flex: true }) : {}) }
  })
  const cols = build([...list, menuCol], o.phone, o.sort)
  if (!wide || o.phone) return cols
  // Many columns stand under the names of their groups, so nobody gets lost in forty of them.
  const groups: Array<{ head: string; children: Col[] }> = []
  cols.forEach((c, i) => {
    const head = i === 0 || i === cols.length - 1 ? '' : COLUMN.get(c.colId!)!.group
    if (groups.at(-1)?.head === head && head) groups.at(-1)!.children.push(c)
    else groups.push({ head, children: [c] })
  })
  return groups.map((g) => ({ headerName: g.head, children: g.children })) as unknown as Col[]
}

// ── the other levels ────────────────────────────────────────────────────────────────────────────────────────────────

const of = <L extends AdsManagerLine>(level: L['level'], f: (l: L, r: Row) => Drawn): Draw<Row> => (r) => (isLine(r) && r.line.level === level ? f(r.line as L, r) : null)
const val = <L extends AdsManagerLine>(level: L['level'], f: (l: L) => Value) => (r: Row): Value => (isLine(r) && r.line.level === level ? f(r.line as L) : null)
const nameValue = (r: Row): Value => (isLine(r) ? `${r.name}|${'status' in r.line ? r.line.status : ''}` : r.name)
const firstCol = (head: string, width: number, draw: (r: Row) => Drawn): ColumnIn => ({ id: 'name', head, width, flex: true, sort: 'name', value: nameValue, draw: (r) => total(r) ?? draw(r) })
type Below = AdsManagerGroupLine | AdsManagerKeywordLine | AdsManagerAdLine
/** A line below a campaign that is off runs for nobody: say so beside its own switch. */
const campOff = (l: Below) => (l.campaignStatus !== 'on' && l.campaignStatus !== 'sleeping' && l.status === 'on' ? `, campaign ${STATUS_WORDS[l.campaignStatus].toLowerCase()}` : '')
const runsCol = <L extends Below>(level: L['level'], word?: (l: L) => string | undefined): ColumnIn => ({
  id: 'on', head: 'Runs', width: 100, sort: 'status', value: val<L>(level, (l) => `${l.status}${l.campaignStatus}${word?.(l) ?? ''}`),
  draw: of<L>(level, (l) => { const w = word?.(l); if (w) return attrs(button('am-tagbtn am-small am-sub', 'kept', `${keywordWords(l.name)} is kept off by you. Turn on`, icon('lock'), ` ${w}`), { title: w }); return attrs(runs({ on: l.status === 'on' || l.status === 'sleeping', held: l.status === 'archived' || l.status === 'ended' ? `${STATUS_WORDS[l.status]} for ever` : shopHeldWhy(l), name: keywordWords(l.name) }) as HTMLElement, { title: campOff(l) ? `It is on${campOff(l)}: nothing is shown` : shopHeldWhy(l) }) }),
})
/**
 * What the shop has now is the big number, and what a person set stands under it while the two differ:
 *   as usual            €0.72
 *   a stop holds it     €0.02 · moon, back to €0.72      (`lowNowCents`; the change is kept until the stop ends)
 *   the stop is over    €0.02 · clock, €0.72 on its way  (`low.goingBack`: the shop is asked for the old bid already)
 *   Amazon refuses it   €0.02 · warning, €0.72 refused   (`low.refused`: it does not come back by itself, a person sets another one)
 * A new bid is always the normal one, so while it is low the typed number stands in the small line.
 */
const bidCell = (b: AdsManagerBid | null, l: Below, label: string, w: World): Drawn => {
  if (!b) return muted(DASH)
  if (b.bidCents === undefined) return notForYou()
  const now = money(b.bidCents, l.currency), typed = w.current.draft[l.key]?.bid, idea = w.current.ideas?.get(l.id)
  if (b.lowNowCents != null) {
    const over = isGoingBack(l.low), low = money(b.lowNowCents, l.currency), next = typed != null ? [h('s', '', now), ` ${money(typed, l.currency)}`] : [now], no = refusedLow(l.low)
    if (no) return editable(low, attrs(h('span', 'am-warnword', icon('warn'), ' ', ...next, typed != null ? '' : ' refused'), { title: refusedSays(no, l.kind) }), { act: 'bid', label: `${label}: ${low} now, Amazon refuses ${now}`, held: shopHeldWhy(l) })
    const back = attrs(h('span', 'am-low', icon(over ? 'clock' : 'moon'), over ? '' : ' back to', ' ', ...next, over ? ' on its way' : ''), { title: over ? 'The stop is over. The shop gets the old bid now' : 'A stop holds the bid very low. This bid comes back when it ends' })
    return editable(low, back, { act: 'bid', label: `${label}: ${low} now, ${now} ${over ? 'is on its way' : 'comes back'}`, held: shopHeldWhy(l) })
  }
  return editable(typed != null ? newValue(now, money(typed, l.currency)) : now, idea != null ? `${l.channel === 'EBAY' ? 'eBay' : 'Amazon'} ${money(idea, l.currency)}` : null, { act: 'bid', label: `${label}: ${now}`, held: shopHeldWhy(l) })
}
const MADE: Record<string, string> = { by_report: 'Shared out: the campaign’s number, by the parts the shop’s product report gives', equal_parts: 'Shared out in equal parts: the shop gives only the number of the campaign', mixed: 'Some of it is shared out: the shop does not give every number at this level' }
/** The mark on a number that is not the shop's own for this line. */
const shared = (made: string | null): Node | null => (made && MADE[made] ? attrs(h('em', 'am-shared', 'shared out'), { title: MADE[made] }) : null)
const withShared = (c: ColumnIn, made: (r: Row) => string | null): ColumnIn => ({ ...c, value: (r) => `${c.value(r) ?? ''}|${made(r) ?? ''}`, draw: (r) => { const it = c.draw(r), s = shared(made(r)); return s && it ? h('span', 'am-two am-end', it, s) : it } })
const campaignOf = (l: { channel: string; campaign: { id: string; name: string } | null }, w: World): Node => (l.campaign ? link(w.current.campaignHref({ channel: l.channel, id: l.campaign.id }), l.campaign.name, 'am-sublink') : muted('No campaign known'))

export function groupColumns(w: World, o: { phone: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type G = AdsManagerGroupLine
  const made = (r: Row) => (isLine(r) && r.line.level === 'groups' ? r.line.made : null)
  const sumOr = (k: 'keywords' | 'products', draw: Draw<Row>): Draw<Row> => (r) => { const n = r.kind === 'total' ? w.current.sums?.[k] : null; return n != null ? h('b', 'am-num', count(n)) : draw(r) }
  return build([
    firstCol('Ad group', 250, of<G>('groups', (l) => w.current.inside === 'campaign' ? link(w.current.groupHref(l), l.name) : h('span', 'am-rn', mark(l.channel), h('span', '', link(w.current.groupHref(l), l.name), h('em', '', campaignOf(l, w)))))),
    runsCol<G>('groups'), { id: 'bid', head: 'Start bid', width: 126, right: true, sort: 'bid', value: val<G>('groups', (l) => `${l.startBid?.bidCents ?? ''}|${l.startBid?.lowNowCents ?? ''}|${w.current.draft[l.key]?.bid ?? ''}`), draw: of<G>('groups', (l) => bidCell(l.startBid, l, `Start bid of ${l.name}`, w)) },
    { id: 'targets', head: 'Keywords', width: 96, right: true, value: (r) => (r.kind === 'total' ? w.current.sums?.keywords ?? null : val<G>('groups', (l) => l.keywords)(r)), draw: sumOr('keywords', of<G>('groups', (l) => h('span', 'am-num', count(l.keywords)))) }, { id: 'ads', head: 'Products', width: 96, right: true, value: (r) => (r.kind === 'total' ? w.current.sums?.products ?? null : val<G>('groups', (l) => l.products)(r)), draw: sumOr('products', of<G>('groups', (l) => h('span', 'am-num', count(l.products)))) },
    withShared(MONEY.spend({ width: 100 }), made), MONEY.sales({ width: 110 }), acosCol(() => null, undefined, 84), MONEY.orders(), MONEY.clicks(), ...MORE(), menuCol,
  ], o.phone, o.sort)
}

/** Amazon's four words for an automatic campaign, as a person says them. */
/** What was sold by a keyword; the server gives it when one of these columns is on (`view.ts` SOLD). */
const sold = (id: string, head: string, width: number, key: keyof NonNullable<AdsManagerKeywordLine['orders']>, show: (v: number, cur: string | null) => string): ColumnIn => {
  const all = (r: Row) => (r.kind === 'total' ? r.total.orders : isLine(r) && r.line.level === 'keywords' ? r.line.orders : undefined), get = (r: Row): number | null => all(r)?.[key] ?? null
  return { id, head, width, right: true, hide: true, value: get, draw: (r) => { const v = get(r), x = all(r); return x && !(key in x) ? notForYou() : v == null ? muted(DASH, 'The shop gave no such number') : h(r.kind === 'total' ? 'b' : 'span', 'am-num', show(v, r.kind === 'total' ? r.currency : isLine(r) && r.line.level === 'keywords' ? r.line.currency : null)) } }
}
const SOLD_COLUMNS = (): ColumnIn[] => [
  sold('units', 'Pieces sold', 110, 'units', (v) => count(v)), sold('asp', 'Price of a piece', 124, 'aspCents', (v, c) => money(v, c)), sold('sameSales', 'Same product, sales', 150, 'sameProductSalesCents', (v, c) => money(v, c)), sold('sameUnits', 'Same product, pieces', 154, 'sameProductUnits', (v) => count(v)),
  sold('other', 'Other products, sales', 156, 'otherSalesCents', (v, c) => money(v, c)), sold('otherPct', 'Other products, %', 138, 'otherSalesPct', (v) => percent(v)),
]
const hours = (n: number): string => String(Math.round(n * 10) / 10)
export function keywordColumns(w: World, o: { phone: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type K = AdsManagerKeywordLine
  const own = w.current.inside === 'campaign' || w.current.inside === 'group'
  return build([
    firstCol('Keyword', own ? 184 : 236, of<K>('keywords', (l) => own ? nameButton('open', `Open ${keywordWords(l.name)}`, keywordWords(l.name)) : h('span', 'am-rn', mark(l.channel), h('span', '', nameButton('open', `Open ${keywordWords(l.name)}`, keywordWords(l.name)), h('em', '', campaignOf(l, w)))))),
    { id: 'match', head: 'Match', width: own ? 82 : 96, value: val<K>('keywords', (l) => l.match), draw: of<K>('keywords', (l) => matchOf(l)) }, { id: 'g', head: 'Ad group', width: own ? 104 : 150, hide: w.current.inside !== 'campaign', value: val<K>('keywords', (l) => l.group.name), draw: of<K>('keywords', (l) => link(w.current.groupHref({ channel: l.channel, campaign: l.campaign, id: l.group.id }), l.group.name, 'am-name am-small')) },
    runsCol<K>('keywords', (l) => (l.keptOff ? 'Kept off' : undefined)),
    { id: 'bid', head: 'Bid', width: 126, right: true, sort: 'bid', value: val<K>('keywords', (l) => `${l.bid?.bidCents ?? ''}|${l.bid?.lowNowCents ?? ''}|${refusedLow(l.low) ?? ''}|${w.current.draft[l.key]?.bid ?? ''}|${w.current.ideas?.get(l.id) ?? ''}`), draw: of<K>('keywords', (l) => bidCell(l.bid, l, `Bid of ${keywordWords(l.name)}`, w)) },
    { id: 'who', head: 'Who sets it', width: own ? 118 : 124, value: val<K>('keywords', (l) => setterWords(l.setBy)), draw: of<K>('keywords', (l) => whoCell(l.setBy)) },
    MONEY.spend(own ? { width: 94 } : {}), MONEY.sales(own ? { width: 96 } : {}), acosCol((r) => (isLine(r) && r.line.level === 'keywords' ? r.line.targetAcosPct : null), undefined, own ? 92 : 96), MONEY.orders(own ? { width: 74 } : {}), MONEY.clicks(own ? { width: 76 } : {}), ...MORE(), ...SOLD_COLUMNS(), menuCol,
  ], o.phone, o.sort)
}

export function searchColumns(w: World, o: { phone: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type S = AdsManagerSearchLine
  const next = of<S>('searches', (l) => {
    if (l.state !== 'new') return muted('Nothing to do')
    const why = heldWhy(l) ?? (w.current.inside ? null : searchUse([l]).why)
    if (why) return muted('Only read', why)
    const sold = (l.numbers.orders ?? 0) > 0, b = (words: string, what: string, first: boolean) => { const el = act(stamp(first ? 'xs-tonal' : 'xs'), what, `${words}: ${l.name}`); el.textContent = words; return el }
    return h('span', 'am-lv', b('Keyword', 'keyword', sold), b('Block', 'block', !sold))
  })
  return build([
    firstCol('What buyers typed', 236, of<S>('searches', (l) => w.current.inside && w.current.inside !== 'portfolio' ? twoLines(nameWords(l.name), l.channel === 'EBAY' ? null : `Came in by ${MATCH_WORDS[l.via] ?? l.via}`, false) : h('span', 'am-rn', mark(l.channel), h('span', '', nameWords(l.name), h('em', '', l.channel === 'EBAY' ? '' : `${MATCH_WORDS[l.via] ?? l.via} · `, campaignOf(l, w)))))),
    { id: 'state', head: 'State', width: 124, value: val<S>('searches', (l) => l.state), draw: of<S>('searches', (l) => tag(l.state === 'keyword' ? 'positive' : l.state === 'blocked' ? 'neutral' : 'info', l.state === 'keyword' ? 'Is a keyword' : l.state === 'blocked' ? 'Blocked' : 'New')) },
    MONEY.clicks(), MONEY.spend(), MONEY.orders(), MONEY.sales({}, true), acosCol(() => null, undefined, 88), ...MORE(), { id: 'act', head: 'Next step', width: 168, value: val<S>('searches', (l) => l.state), draw: next }, menuCol,
  ], o.phone, o.sort)
}

export const thumb = (src: string | null): Element => { const el = stamp(src ? 'thumb' : 'thumb-none'); const img = src ? el.querySelector('img') : null; if (img) { el.querySelector('.nds-thumb-skel')?.remove(); img.classList.add('is-loaded'); img.loading = 'lazy'; img.onerror = () => el.replaceWith(stamp('thumb-none')); img.src = cdnSquare(src!, 80) } return el }
export function adColumns(w: World, o: { phone: boolean; onlyEbay: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type A = AdsManagerAdLine
  const made = (r: Row) => (isLine(r) && r.line.level === 'ads' ? r.line.made : null), own = w.current.inside === 'campaign' || w.current.inside === 'group', by = w.current.rate?.by
  const rates = o.onlyEbay && (!own || !!by)
  const rate = of<A>('ads', (l) => {
    const pct = l.listing?.ratePct
    if (l.listing && pct === undefined) return notForYou()
    if (own && by && by !== 'fixed') return twoLines(h('b', 'am-num', w.current.rate!.pct == null ? DASH : `${by === 'shop' ? 'to ' : ''}${percent(w.current.rate!.pct, 1)}`), by === 'shop' ? 'eBay moves it' : 'one for all')
    if (pct == null) return muted(DASH)
    return own ? editable(h('b', `am-num${l.losesOverPct != null && pct > l.losesOverPct ? ' am-over' : ''}`, percent(pct, 1)), 'of a sale', { act: 'rate', label: `Rate of ${l.name}: ${percent(pct, 1)}`, held: heldWhy(l) }) : h('span', 'am-num', percent(pct, 1))
  })
  const small = (words: string, what: string, label: string) => { const el = stamp('xs'); el.textContent = words; return attrs(act(el, what, label), {}) }
  return build([
    firstCol(o.onlyEbay ? 'Listing' : 'Product', 294, of<A>('ads', (l) => h('span', 'am-prod', thumb(l.product?.imageUrl ?? null), twoLines(o.phone ? nameButton('open', `Open ${l.product?.name ?? l.name}`, l.product?.name ?? l.name) : nameWords(l.product?.name ?? l.name), [l.listing?.label, l.sku ?? l.product?.sku, l.shopItem].filter(Boolean).slice(0, 2).join(' · ') || null, false)))),
    ...(own ? [] : [{ id: 'camp', head: 'Campaign', width: 260, value: val<A>('ads', (l) => l.campaign.name), draw: of<A>('ads', (l) => h('span', 'am-lv', mark(l.channel), link(w.current.campaignHref({ channel: l.channel, id: l.campaign.id }), l.campaign.name, 'am-name am-small'))) } satisfies ColumnIn]),
    ...(own && w.current.inside === 'campaign' && !o.onlyEbay ? [{ id: 'g', head: 'Ad group', width: 126, hide: true, value: val<A>('ads', (l) => l.group?.name ?? null), draw: of<A>('ads', (l) => (l.group ? link(w.current.groupHref({ channel: l.channel, campaign: l.campaign, id: l.group.id }), l.group.name, 'am-name am-small') : muted(DASH))) } satisfies ColumnIn] : []),
    ...(rates ? [{ id: 'rate', head: 'Rate', width: own ? 106 : 92, right: true, value: val<A>('ads', (l) => `${l.listing?.ratePct ?? ''}|${by ?? ''}`), draw: rate } satisfies ColumnIn] : []),
    ...(rates && own ? [{ id: 'be', head: 'Loses over', width: 112, hint: 'Over this part of a sale the ads cost more than it leaves. The first number is the one Nexus works with', right: true, value: val<A>('ads', (l) => l.losesOverPct ?? null), draw: of<A>('ads', (l) => (l.losesOverPct === undefined ? notForYou(NEEDS_LEAVES) : l.losesOverPct == null && l.noRate ? muted('Not known', NO_RATE) : l.losesOverPct == null ? small(l.product ? 'Add cost' : 'Match…', l.product ? 'cost' : 'match', `${l.product ? 'Add the cost of' : 'Match'} ${l.name}`) : losesCell(limitsFrom(l.losesOverPct, l.losesOverTax), (words) => button('am-link am-num', 'cost', `${losesWords(limitsFrom(l.losesOverPct, l.losesOverTax)!)} Change the cost`, words)))) } satisfies ColumnIn] : []),
    { id: 'price', head: 'Price', width: 88, right: true, hide: !o.onlyEbay && !own, value: val<A>('ads', (l) => l.priceCents), draw: of<A>('ads', (l) => (l.priceCents == null ? muted(DASH, 'Nexus has no price of it here') : h('span', 'am-num', money(l.priceCents, l.currency)))) },
    ...(own && o.onlyEbay ? [] : [runsCol<A>('ads')]),
    { id: 'stock', head: 'Stock', width: 84, right: !own, value: val<A>('ads', (l) => `${l.stock}|${l.listing?.hidden ?? ''}|${l.listing?.gone ?? ''}`), draw: of<A>('ads', (l) => (l.listing?.gone ? tag('danger', 'Gone') : l.listing?.hidden || l.stock === 0 ? tag('warning', 'None', l.listing ? 'eBay hides the ad until there is stock again' : 'Nothing in stock: Amazon does not show it') : l.stock == null ? muted(DASH, 'Nexus does not know this product') : h('span', 'am-num', count(l.stock)))) },
    withShared(MONEY.spend({ width: 100, ...(own && o.onlyEbay ? { head: 'Ad fees' } : {}) }), made), MONEY.sales(), acosCol((r) => (isLine(r) && r.line.level === 'ads' ? r.line.losesOverPct : null), 'loses over', 116), MONEY.orders(), MONEY.clicks({ hide: !own }), ...MORE(), menuCol,
  ], o.phone, o.sort)
}

export function portfolioColumns(w: World, o: { phone: boolean; dock: boolean; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type P = AdsManagerPortfolioLine
  const sumOf = (r: Row, f: (t: { budgetsCents?: number }) => number | undefined) => (r.kind === 'total' ? f(r.total) ?? null : null)
  return build([
    // Wide enough for "Germany · 35 of 46 campaigns on"; with it the last column is still in sight at 1440.
    firstCol('Portfolio', 238, of<P>('portfolios', (l) => {
      const sub = h('em', '', `${l.market ? `${adsMarketName(l.market)} · ` : ''}${l.campaigns.on} of ${l.campaigns.all} campaigns on`)
      if (l.portfolio && !l.portfolio.atShop) sub.append(' · ', attrs(h('span', 'am-warnword', 'only in Nexus'), { title: 'Amazon does not know it yet' }))
      return h('span', 'am-rn', mark(l.channel), h('span', '', l.portfolio ? link(w.current.portfolioHref(l.id), l.name) : h('b', '', 'No portfolio'), sub))
    })),
    { id: 'state', head: 'State', width: 96, hide: true, value: val<P>('portfolios', (l) => l.portfolio?.state ?? null), draw: of<P>('portfolios', (l) => (l.portfolio ? tag(l.portfolio.state === 'on' ? 'positive' : 'neutral', ({ on: 'On', paused: 'Paused', archived: 'Archived', unknown: 'Not known' })[l.portfolio.state]) : muted(DASH))) },
    { id: 'arch', head: 'Archived campaigns', width: 150, right: true, hide: true, value: val<P>('portfolios', (l) => l.campaigns.archived), draw: of<P>('portfolios', (l) => h('span', 'am-num', count(l.campaigns.archived))) },
    {
      id: 'cap', head: 'Cap a month', width: 124, right: true, value: val<P>('portfolios', (l) => `${l.cap?.amountCents ?? ''}|${l.cap?.usedPct ?? ''}`),
      draw: of<P>('portfolios', (l) => (!l.portfolio ? muted(DASH) : l.cap && l.cap.amountCents === undefined ? notForYou() : editable(l.cap ? money(l.cap.amountCents, l.cap.currency, true) : 'No cap', l.cap ? `${l.cap.reached ? 'used up' : l.cap.usedPct == null ? 'use not known' : `${percent(l.cap.usedPct, 0)} used`}${l.cap.policy === 'dates' && l.cap.to ? `, until ${dayWords(l.cap.to)}` : ''}` : null, { act: 'cap', label: `Cap of ${l.name}`, held: heldWhy(l) }))),
    },
    { id: 'budget', head: 'Budgets a day', width: 108, right: true, sort: 'budget', value: (r) => sumOf(r, (t) => t.budgetsCents) ?? val<P>('portfolios', (l) => l.budgetsCents ?? null)(r), draw: (r) => (r.kind === 'total' && r.total.budgetsCents === undefined ? notForYou() : r.kind === 'total' ? h('b', 'am-num', money(r.total.budgetsCents ?? null, r.currency, true)) : of<P>('portfolios', (l) => (l.budgetsCents === undefined ? notForYou() : h('span', 'am-num', money(l.budgetsCents, l.currency, true))))(r)) },
    MONEY.spend({}, true), MONEY.sales({}, true), acosCol(() => null, undefined, 84), MONEY.orders(),
    { id: 'may', head: 'Nexus may write', width: 132, value: val<P>('portfolios', (l) => `${l.campaigns.mayWrite}/${l.campaigns.all}${l.access.mayWrite}`), draw: of<P>('portfolios', (l) => (l.access.mayWrite === 'read' ? muted(isTest(l) ? 'Test mode' : 'No, only read', l.access.why ?? undefined) : `${l.campaigns.mayWrite} of ${l.campaigns.all}`)) },
    { id: 'rules', head: 'Rules', width: 74, hide: o.dock, value: val<P>('portfolios', (l) => l.rules.length), draw: of<P>('portfolios', (l) => attrs(h('span', l.rules.length ? 'am-num' : 'am-muted', l.rules.length ? String(l.rules.length) : 'None'), { title: l.rules.map((r) => r.name).join('\n') || null })) },
    { id: 'synced', head: 'Read from Amazon', width: 146, hide: true, value: val<P>('portfolios', (l) => l.portfolio?.readAt ?? null), draw: of<P>('portfolios', (l) => (l.portfolio ? whenWords(l.portfolio.readAt) : muted(DASH))) },
    MONEY.clicks({ hide: o.dock }), ...MORE(), menuCol,
  ], o.phone, o.sort)
}

// ── products ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** null: this person may not see it. */
const costs = (list: ReadonlyArray<{ currency: string; spendCents?: number }> | undefined, whole = true): string | null => (!list || list.some((c) => c.spendCents === undefined) ? null : list.length ? list.map((c) => money(c.spendCents, c.currency, whole)).join(' + ') : DASH)
/** The products, each on every channel. A line opens to its channels and their largest campaigns. */
export function productColumns(w: World, o: { phone: boolean; channels: readonly string[]; sort: { sort: AdsManagerSort; dir: 'asc' | 'desc' } }): Col[] {
  type P = AdsManagerProductLine
  const prod = (f: (p: P) => Drawn) => of<P>('products', f)
  const name: Draw<Row> = (r) => {
    if (r.kind === 'product-total') return h('b', '', r.name)
    if (r.kind === 'reading') return attrs(h('span', 'am-tree am-muted', r.error ? `Its campaigns could not be read: ${r.error}` : 'Reading its campaigns…'), { 'data-depth': '1', role: 'status' })
    if (r.kind === 'channel') return attrs(h('span', 'am-tree', attrs(button('am-x', 'shut', `${r.name}: show or hide its campaigns`, icon(w.current.opened.has(r.key) ? 'shut' : 'open')), {}), mark(r.channel), h('b', '', r.name), h('span', 'am-small am-sub', `${r.campaigns} ${r.campaigns === 1 ? 'campaign' : 'campaigns'}`)), { 'data-depth': '1' })
    if (r.kind === 'more') return attrs(h('span', 'am-tree', button('am-link am-small', 'all', undefined, `${r.name} `, icon('go'))), { 'data-depth': '2' })
    if (!isLine(r)) return null
    if (r.line.level === 'campaigns') return attrs(h('span', 'am-tree', campaignName(r.line, w.current, { inside: insideName(r.line.name, r.line.products.first[0]?.name ?? '') })), { 'data-depth': '2' })
    const p = r.line as P, n = Object.values(p.campaigns).reduce((a, x) => a + x, 0), open = w.current.opened.has(p.id)
    return attrs(h('span', 'am-tree', n && !w.current.phone ? attrs(button('am-x', 'expand', `${open ? 'Hide' : 'Show'} the campaigns of ${p.name}`, icon(open ? 'open' : 'shut')), { 'aria-expanded': String(open) }) : h('span', 'am-x'),
      h('span', 'am-prod', thumb(p.imageUrl), h('span', '', nameButton('open', `Open ${p.name}`, p.name), h('em', '', `${n ? `${n} ${n === 1 ? 'campaign' : 'campaigns'}` : 'No ads yet'} · ${p.variations} ${p.variations === 1 ? 'variation' : 'variations'}`)))), { 'data-depth': '0' })
  }
  const salesCol = (channel: string): ColumnIn => {
    const at = (r: Row): Array<{ currency: string; salesCents?: number; acos?: number | null }> => {
      if (r.kind === 'product-total') return r.answer.totals.filter((t) => t.channel === channel && t.numbers.salesCents !== null).map((t) => ({ currency: t.currency ?? 'EUR', salesCents: t.numbers.salesCents ?? undefined, acos: t.numbers.acos }))
      if (r.kind === 'channel') return r.channel === channel ? r.product.sales.filter((s) => s.channel === channel) : []
      if (isLine(r) && r.line.level === 'campaigns') return r.line.channel === channel && r.line.numbers.salesCents !== null ? [{ currency: r.line.currency ?? 'EUR', salesCents: r.line.numbers.salesCents, acos: r.line.numbers.acos }] : []
      return isLine(r) && r.line.level === 'products' ? r.line.sales.filter((s) => s.channel === channel) : []
    }
    const over = (r: Row) => (isLine(r) && r.line.level === 'products' ? r.line.profit?.[0]?.losesOverPct : r.kind === 'channel' ? r.product.profit?.[0]?.losesOverPct : null) ?? null
    return {
      id: `s-${channel}`, head: o.channels.length > 1 ? `${channelLabel(channel)} sales` : 'Sales', width: 122, right: true, hint: 'Each channel counts a sale in its own way, so they stand beside each other', value: (r) => at(r).map((s) => s.salesCents).join('+') || null,
      draw: (r) => {
        const s = at(r)
        if (!s.length) return isLine(r) && r.line.level === 'products' ? muted((r.line.campaigns[channel] ?? 0) > 0 ? DASH : 'No ads') : null
        if (s.some((x) => x.salesCents === undefined)) return notForYou()
        const lose = over(r), a = s[0]!.acos, loses = lose != null && a != null && a > lose
        return twoLines(h('b', 'am-num', s.map((x) => money(x.salesCents, x.currency, true)).join(' + ')), a === undefined ? null : a == null ? 'no sale' : h('span', loses ? 'am-over' : '', `${loses ? 'Loses, ' : 'ACoS '}${percent(a)}`))
      },
    }
  }
  const spendOf = (r: Row): string | null => {
    if (r.kind === 'product-total') { if (r.answer.totals.some((t) => t.numbers.spendCents === undefined)) return null; const by = new Map<string, number>(); for (const t of r.answer.totals) if (t.numbers.spendCents != null) by.set(t.currency ?? 'EUR', (by.get(t.currency ?? 'EUR') ?? 0) + t.numbers.spendCents); return costs([...by].map(([currency, spendCents]) => ({ currency, spendCents }))) }
    if (r.kind === 'channel') return costs(r.product.sales.filter((s) => s.channel === r.channel))
    if (!isLine(r)) return null
    return r.line.level === 'products' ? costs(r.line.cost) : r.line.level === 'campaigns' ? (r.line.numbers.spendCents === undefined ? null : money(r.line.numbers.spendCents, r.line.currency, true)) : null
  }
  const wholeOr = (key: 'tacos' | 'profit', f: (p: P) => Drawn): Draw<Row> => { const line = prod(f); return (r) => (r.kind === 'product-total' ? (r.whole?.[key] ? h('b', 'am-num', r.whole[key]) : null) : line(r)) }
  const cols: ColumnIn[] = [
    { id: 'name', head: 'Product', width: 310, flex: true, sort: 'name', value: (r) => `${r.name}|${isLine(r) && r.line.level === 'products' && w.current.opened.has(r.line.id) ? 1 : 0}${r.kind === 'channel' && w.current.opened.has(r.key) ? 1 : 0}`, draw: name },
    { id: 'goal', head: 'Goal', width: 112, hint: 'The target ACoS of the ads strategy. One goal for a product (Earn, Balance, Grow) is planned', value: (r) => (isLine(r) && r.line.level === 'products' ? r.line.goals.map((g) => `${g.market}${g.targetAcosPct}`).join() : null), draw: (r) => {
      if (isLine(r) && r.line.level === 'campaigns') { const g = r.line.settings?.targetAcosPct; return g == null ? null : h('span', 'am-small am-sub', `own: ${percent(g, 0)}`) }
      return prod((p) => { if (p.goals.some((g) => g.targetAcosPct === undefined)) return notForYou(); const set = p.goals.filter((g) => g.targetAcosPct != null); if (!set.length) return button('am-goalbtn am-muted', 'goal', `Goal of ${p.name}: none`, 'None'); const all = [...new Set(set.map((g) => g.targetAcosPct!))].sort((a, b) => a - b); return button('am-goalbtn', 'goal', `Goal of ${p.name}`, twoLines(h('b', '', `ACoS to ${percent(all[0]!, 0)}`), all.length > 1 ? `up to ${percent(all.at(-1)!, 0)}` : set.map((g) => g.market).join(', '), false)) })(r)
    } },
    { id: 'spend', head: 'Spend', width: 112, right: true, sort: 'spend', value: spendOf, draw: (r) => { const s = spendOf(r); if (s == null) return r.kind === 'product-total' || r.kind === 'channel' || isLine(r) ? notForYou() : null; const el = h(r.kind === 'product-total' ? 'b' : 'span', 'am-num', s); return isLine(r) && r.line.level === 'products' && r.line.made.sharedPct >= 1 ? attrs(twoLines(el, `${percent(r.line.made.sharedPct, 0)} shared out`), { title: 'This part of its cost comes from campaigns with several products, where the shop does not say which one cost it. Nexus shares it out in equal parts' }) : el } },
    ...o.channels.map(salesCol),
    { id: 'tacos', head: 'Ads cost, %', width: 104, right: true, sort: 'tacos', hint: 'Ads cost out of all shop sales, with and without ads', value: (r) => (isLine(r) && r.line.level === 'products' ? r.line.shop[0]?.tacos ?? null : r.kind === 'product-total' ? r.whole?.tacos ?? null : null), draw: wholeOr('tacos', (p) => (p.shop[0] && p.shop[0].tacos === undefined ? notForYou() : p.shop[0]?.tacos == null ? muted(DASH, 'Its shop sales are not known') : h('b', 'am-num', p.shop.map((s) => percent(s.tacos)).join(' · ')))) },
    {
      id: 'profit', head: 'Profit after ads', width: 126, right: true, sort: 'profit', hint: 'After ads, product cost and fees. VAT and returns are not taken off yet', value: (r) => (isLine(r) && r.line.level === 'products' ? r.line.profit?.map((x) => x.profitAfterAdsCents).join() ?? null : r.kind === 'product-total' ? r.whole?.profit ?? null : null),
      draw: wholeOr('profit', (p) => { if (!p.profit) return notForYou(NEEDS_MARGINS); const x = p.profit[0]; if (!x) return muted(DASH, 'Its product cost or its sales are not known'); if (x.profitAfterAdsCents == null) return muted('Cost not known', `The cost of only ${percent(x.knownPct, 0)} of its sales is known`); return h('b', `am-num${x.profitAfterAdsCents < 0 ? ' am-over' : ''}`, p.profit.map((y) => money(y.profitAfterAdsCents, y.currency, true)).join(' + ')) }),
    },
    { id: 'stock', head: 'Stock', width: 98, right: true, sort: 'stock', value: (r) => (isLine(r) && r.line.level === 'products' ? r.line.stock?.days ?? r.line.stock?.units ?? null : null), draw: prod((p) => { const s = p.stock; if (!s) return muted(DASH); if (!s.units) return tag('danger', 'None'); if (s.days == null) return attrs(h('span', 'am-num', `${count(s.units)} pcs`), { title: 'Nobody knows how fast it sells' }); const words = `${count(s.days)} days`; return s.days < 14 ? tag('warning', words, `${count(s.units)} pieces`) : attrs(h('span', 'am-num', words), { title: `${count(s.units)} pieces` }) }) },
    { id: 'mode', head: 'Mode', width: 124, hide: true, hint: 'One mode for a whole product is planned. Today each rule and plan has its own', value: () => null, draw: (r) => (isLine(r) && r.line.level === 'campaigns' ? h('span', 'am-small am-sub', setterWords(r.line.setBy)) : prod(() => tag('neutral', 'Planned'))(r)) },
    menuCol,
  ]
  return build(cols, o.phone, o.sort)
}
