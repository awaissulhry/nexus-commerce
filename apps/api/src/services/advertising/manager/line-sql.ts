/**
 * One statement per list: the lines of a level over all chosen channels, their numbers, the filters, the totals over ALL
 * lines that fit, and one page of them. Text in, text out: nothing here talks to the database.
 *
 *   pl_…      the chosen places of a channel, by the way each table writes a market
 *   c_…       its campaigns in these places that fit the filters about a campaign (a_… = before the filters)
 *   cm_…      their numbers of the window (the campaign reports: the shop's own total)
 *   l         the lines of the level, with their numbers
 *   f         the lines that fit every filter, with the numbers made of two numbers (ACoS, price of a click …)
 *
 * NUMBERS UNDER A CAMPAIGN. Amazon's product report names the ad, but it comes later than the campaign report and differs
 * from it. So an ad group and an ad get their part of the campaign's own number, by the parts of the product report, as on
 * the campaign page (ads-detail-metrics.service.ts): the lines of a campaign always add up to the campaign. Without a
 * report below the campaign (Sponsored Brands) the parts are equal, and the line says so (`made`).
 * Keywords and searches have a report of their own: theirs is read as it is.
 *
 * Each channel has its own parts, and its campaigns are read in place (NOT MATERIALIZED): PostgreSQL knows nothing about
 * the rows of a kept part, guesses one, and then goes through 5,000 campaigns once for every ad group. Only the searches
 * keep them: there the campaigns stand beside a sum of the statement itself, which PostgreSQL knows nothing about either.
 */
import type { AdsManagerLevel, AdsManagerRange, AdsManagerSort } from '@nexus/shared/ads-manager'
import { groupBidSql, keywordBidSql } from './bid-shown.js'
import { AMAZON, BASE, FRESH, GOOGLE_ACCOUNT, META_ACCOUNT, NO_NUMBERS, ORDERS, daysSql, type Measure, type Numbers, type Report } from './numbers.js'
import { heldLowSql } from '../normal-bid.js'
import type { ManagerFilters, Range } from './query.js'
import type { ManagerPlace } from './scope.js'

export class Params {
  readonly values: unknown[] = []
  add(value: unknown): string { this.values.push(value); return `$${this.values.length}` }
}

/** What the filters mean in ids, where only the services know it (setters.ts, products.ts). */
export interface Narrowed {
  campaigns?: string[]
  groups?: string[]
  ads?: string[]
  /** Beside `groups` or `setter`, which are Amazon's: the campaigns of eBay that fit. */
  ebayCampaigns?: string[]
  /**
   * Who sets it, for keywords: the ad groups where it is the asked one when no person holds the keyword, and when one does.
   * A keyword that is off is nobody's, or the person's who holds it.
   */
  setter?: { free: string[]; held: string[]; heldTargets: string[]; nobody: boolean; person: boolean }
}

export interface LineInput {
  level: Exclude<AdsManagerLevel, 'products' | 'portfolios'>
  places: ManagerPlace[]
  /** The numbers of the window (numbers.ts), of the reports `reportsOf` names. Searches read theirs here. */
  numbers: Partial<Record<Report, Numbers>>
  allAmazon: boolean
  from: string
  to: string
  /** Only these days of each place count (the days read on both sides of a comparison). */
  onlyDays?: ReadonlyMap<string, readonly string[]>
  filters: ManagerFilters
  narrowed?: Narrowed[]
  /** Only these lines. */
  ids?: string[]
  /** Only what a sum over campaigns needs (portfolios.ts): thousands of lines, a third of the size. */
  slim?: boolean
  /** The ids of all lines that fit, too: a comparison counts the same lines on both sides. */
  allIds?: boolean
  withOrders?: boolean
  withNew?: boolean
  sort: AdsManagerSort
  dir: 'asc' | 'desc'
  limit: number
  offset: number
}

/** A line as the statement gives it. Money in the smallest unit, not rounded yet. */
export interface SqlLine {
  ch: string; place: string; cur: string | null; w: boolean; id: string; name: string | null
  cid: string | null; cname: string | null; gid: string | null; gname: string | null
  st: string | null; cst: string | null; kind: string | null; shop: string | null; may: string; low: boolean
  budget: number | null; bid: number | null; target: number | null; pf: string | null
  match: string | null; made: string | null; nr: string | null
  spend: number | null; sales: number | null; orders: number | null; clicks: number | null; views: number | null
  units?: number | null; ss?: number | null; su?: number | null; so?: number | null; kp?: number | null; km?: number | null
  no?: number | null; ns?: number | null; nu?: number | null
}
export interface SqlTotal extends Pick<SqlLine, 'ch' | 'cur' | 'spend' | 'sales' | 'orders' | 'clicks' | 'views' | 'units' | 'ss' | 'su' | 'so' | 'kp' | 'km' | 'no' | 'ns' | 'nu'> { n: number; budgets: number | null }
export interface SqlAnswer { totals: SqlTotal[] | null; hidden: Array<{ cur: string | null; n: number; spend: number | null }> | null; rows: SqlLine[] | null; ids?: string[] | null }

const name = (channel: string) => channel.toLowerCase()
const list = (xs: readonly string[]) => xs.join(', ')
/**
 * Is there a `low` on this ad group's line (and on its ads')? A stop of its own or of its campaign in force; its own stop is
 * over and not every bid is back; or its campaign's is, and one of ITS bids is still remembered. The lines' `low` is told
 * from this same answer (below.ts), so the filter and the field cannot differ.
 */
const groupLowSql = (c: string, g: string) => `(${c}.stop OR ${g}."bidsSuppressedAt" IS NOT NULL OR ${g}."bidsGiveBackAt" IS NOT NULL OR (${c}.low AND (
  (${g}."suppressedFromBidCents" IS NOT NULL AND ${g}.status <> 'ARCHIVED' AND ${g}."orphanedAt" IS NULL)
  OR EXISTS (SELECT 1 FROM "AdTarget" h WHERE h."adGroupId" = ${g}.id AND h."suppressedFromBidCents" IS NOT NULL AND NOT h."isNegative" AND h.status <> 'ARCHIVED' AND h."orphanedAt" IS NULL))))`
const sum = (column: string) => `SUM(${column})::float8`

/** The channels that have lines on a level. A statement needs one at least. */
export const channelsOf = (level: AdsManagerLevel): readonly string[] => (level === 'campaigns' ? ['AMAZON', 'EBAY', 'GOOGLE', 'META'] : ['AMAZON', 'EBAY'])

/** The reports the lines of a level need, for the chosen channels. */
export function reportsOf(level: AdsManagerLevel, channels: readonly string[]): Report[] {
  const amazon: Partial<Record<AdsManagerLevel, Report[]>> = { groups: ['amazon_campaign', 'amazon_ad'], ads: ['amazon_campaign', 'amazon_ad'], products: ['amazon_campaign', 'amazon_ad'], keywords: ['amazon_target'], searches: [] }
  const ebay: Partial<Record<AdsManagerLevel, Report[]>> = { groups: ['ebay_keyword'], ads: ['ebay_campaign', 'ebay_listing'], products: ['ebay_campaign', 'ebay_listing'], keywords: ['ebay_keyword'], searches: [] }
  return [
    ...(channels.includes('AMAZON') ? amazon[level] ?? ['amazon_campaign' as const] : []), ...(channels.includes('EBAY') ? ebay[level] ?? ['ebay_campaign' as const] : []),
    ...(level === 'campaigns' && channels.includes('GOOGLE') ? ['google_campaign' as const] : []), ...(level === 'campaigns' && channels.includes('META') ? ['meta_campaign' as const] : []),
  ]
}

export class LineSql {
  readonly p = new Params()
  readonly measures: Measure[]
  private readonly ctes: string[] = []
  private readonly channels: string[]

  constructor(private readonly q: LineInput) {
    this.measures = [...BASE, ...(q.withOrders ? ORDERS : []), ...(q.withNew ? FRESH : [])]
    this.channels = channelsOf(q.level).filter((channel) => q.places.some((x) => x.channel === channel))
    this.placesCte()
  }

  private has(channel: string) { return this.channels.includes(channel) }

  /** `columns`: a union takes its names from its first part, and which part comes first depends on the chosen channels. */
  private cte(name: string, body: string, how: 'KEPT' | 'IN PLACE' | '' = '', columns?: readonly string[]) {
    this.ctes.push(`${name}${columns ? `(${list(columns)})` : ''} AS ${how === 'KEPT' ? 'MATERIALIZED ' : how === 'IN PLACE' ? 'NOT MATERIALIZED ' : ''}(${body})`)
  }

  private placesCte() {
    for (const channel of new Set(this.q.places.map((x) => x.channel))) {
      const rows = this.q.places.filter((x) => x.channel === channel).flatMap((x) => x.raws.map((raw) => ({ x, raw })))
      const col = (of: (r: (typeof rows)[number]) => unknown, type: string) => `${this.p.add(rows.map(of))}::${type}[]`
      this.cte(`pl_${name(channel)}`, `SELECT * FROM unnest(${col((r) => r.raw, 'text')}, ${col((r) => r.x.id, 'text')}, ${col((r) => r.x.currency, 'text')},
        ${col((r) => r.x.microsPerMinor, 'float8')}, ${col((r) => r.x.access === 'write', 'bool')}, ${col((r) => this.wasRead(r.x), 'bool')}) AS x(raw, place, cur, mu, w, rd)`)
    }
  }

  /** At least one day of the lines' window was read there: then a line without a row is a real zero. */
  private wasRead(x: ManagerPlace): boolean {
    if (this.q.onlyDays) return (this.q.onlyDays.get(x.id)?.length ?? 0) > 0
    for (const d of x.readDays) if (d >= this.q.from && d <= this.q.to) return true
    return false
  }

  /** A report's numbers as rows. PostgreSQL knows how many there are, so it joins them well. */
  private given(report: Report): string {
    const n = this.q.numbers[report] ?? NO_NUMBERS
    const text = (values: readonly string[]) => `${this.p.add(values)}::text[]`
    return `unnest(${text(n.k)}, ${text(n.x)}, ${text(n.c1)}, ${text(n.c2)}, ${this.measures.map((m) => `${this.p.add(n[m] ?? [])}::float8[]`).join(', ')}) AS n(k, x, c1, c2, ${list(this.measures)})`
  }

  // ── Campaigns ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private amazonCampaigns(): string {
    const reasons = `(COALESCE(c."deliveryReasons", '{}') || COALESCE(c."servingStatus", ''))`
    const ended = `COALESCE(c."endDate" < CURRENT_DATE, false)`
    return `
      SELECT 'AMAZON' AS ch, pl.raw, pl.place, pl.cur, pl.mu, pl.w, pl.rd, c.id, c."externalCampaignId" AS ext, c.name,
             CASE WHEN c.status = 'ARCHIVED' THEN 'archived' WHEN c.status = 'DRAFT' THEN 'draft' WHEN c.status = 'PAUSED' THEN 'paused' WHEN ${ended} THEN 'ended'
                  WHEN ${STOPPED_SQL} THEN 'sleeping' ELSE 'on' END AS st,
             CASE WHEN c.status = 'ARCHIVED' THEN 'ended' WHEN c.status = 'DRAFT' THEN 'draft' WHEN c.status = 'PAUSED' THEN 'paused'
                  WHEN r.codes LIKE '%PAYMENT%' THEN 'payment' WHEN r.codes LIKE '%PORTFOLIO_OUT_OF_BUDGET%' THEN 'portfolio_cap' WHEN r.codes LIKE '%OUT_OF_BUDGET%' THEN 'budget_used_up'
                  WHEN r.codes LIKE '%INCOMPLETE%' THEN 'not_complete' WHEN r.codes LIKE '%PENDING_START_DATE%' OR c."startDate" > CURRENT_DATE THEN 'not_started'
                  WHEN ${ended} OR r.codes ~ '(^|,)(CAMPAIGN_)?ENDED' THEN 'ended' WHEN c."deliveryStatus" = 'DELIVERING' THEN 'shows' ELSE 'unknown' END AS shop,
             CASE COALESCE(c."adProduct", CASE c.type::text WHEN 'SB' THEN 'SPONSORED_BRANDS' WHEN 'SD' THEN 'SPONSORED_DISPLAY' ELSE 'SPONSORED_PRODUCTS' END)
                  WHEN 'SPONSORED_PRODUCTS' THEN CASE WHEN c."targetingType" = 'AUTO' THEN 'sp_auto' ELSE 'sp_manual' END
                  WHEN 'SPONSORED_BRANDS' THEN 'sb' WHEN 'SPONSORED_DISPLAY' THEN 'sd' WHEN 'SPONSORED_TELEVISION' THEN 'tv' ELSE 'other' END AS kind,
             CASE WHEN NOT pl.w THEN 'read' WHEN c."liveBidWritesEnabled" THEN 'yes' ELSE 'only_you' END AS may,
             c."dailyBudget"::float8 * 1e6 / pl.mu AS budget,
             CASE WHEN jsonb_typeof(c."dynamicBidding" -> 'targetAcos') = 'number' THEN (c."dynamicBidding" ->> 'targetAcos')::float8 * 100 END AS target,
             c."portfolioId" AS pf, (${STOPPED_SQL} OR c."bidsGiveBackAt" IS NOT NULL) AS low, ${STOPPED_SQL} AS stop, c."pinPlacement" AS lp, c."pinBids" AS lb, c."pinBudget" AS lm,
             COALESCE(c."dynamicBidding" ->> 'bidAutomation' = 'true', false) AS self
        FROM "Campaign" c JOIN pl_amazon pl ON pl.raw = c.marketplace, LATERAL (SELECT array_to_string(${reasons}, ',') AS codes) r`
  }

  private ebayCampaigns(): string {
    return `
      SELECT 'EBAY', pl.raw, pl.place, COALESCE(c."budgetCurrency", pl.cur), pl.mu, pl.w, pl.rd, c.id, c."externalCampaignId", c.name,
             CASE WHEN c.status IN ('ENDED', 'DELETED') OR COALESCE(c."endDate" < CURRENT_DATE, false) THEN 'ended' WHEN c.status IN ('PAUSED', 'SYSTEM_PAUSED', 'SUSPENDED') THEN 'paused' WHEN c.status = 'DRAFT' THEN 'draft' ELSE 'on' END,
             CASE WHEN c.status IN ('ENDED', 'DELETED') OR COALESCE(c."endDate" < CURRENT_DATE, false) THEN 'ended' WHEN c.status = 'PAUSED' THEN 'paused' WHEN c.status = 'SYSTEM_PAUSED' THEN 'paused_by_shop'
                  WHEN c.status = 'SUSPENDED' THEN 'stopped_by_shop' WHEN c.status = 'DRAFT' THEN 'draft' WHEN c.status IN ('SCHEDULED', 'PENDING') OR c."startDate" > CURRENT_TIMESTAMP THEN 'not_started'
                  WHEN c.status = 'RUNNING' THEN 'shows' ELSE 'unknown' END,
             CASE WHEN 'OFF_SITE' = ANY(c.channels) THEN 'ebay_offsite' WHEN COALESCE(c."fundingModel", CASE c."fundingStrategy" WHEN 'ADVANCED' THEN 'COST_PER_CLICK' END) = 'COST_PER_CLICK'
                  THEN CASE WHEN c."campaignTargetingType" = 'SMART' THEN 'ebay_smart' ELSE 'ebay_priority' END ELSE 'ebay_general' END,
             CASE WHEN NOT pl.w THEN 'read' WHEN EXISTS (SELECT 1 FROM "EbayCampaignAutomationPolicy" o WHERE o."campaignId" = c.id AND o.protected) THEN 'only_you' ELSE 'yes' END,
             c."dailyBudget"::float8 * 1e6 / pl.mu, NULL::float8, NULL::text, false, false, false, false, false, false
        FROM "EbayCampaign" c JOIN pl_ebay pl ON pl.raw = c.marketplace`
  }

  private googleCampaigns(): string {
    return `
      SELECT 'GOOGLE', pl.raw, pl.place, c."currencyCode", pl.mu, pl.w, pl.rd, c.id, c."campaignId", c.name,
             CASE WHEN c.status = 'REMOVED' OR c."removedAt" IS NOT NULL THEN 'archived' WHEN c.status = 'PAUSED' THEN 'paused' WHEN c."endDate" < CURRENT_DATE THEN 'ended' ELSE 'on' END,
             CASE WHEN c.status = 'REMOVED' OR c."removedAt" IS NOT NULL OR c."primaryStatus" = 'ENDED' THEN 'ended' WHEN c.status = 'PAUSED' THEN 'paused' WHEN c."primaryStatus" = 'PENDING' THEN 'not_started'
                  WHEN 'BUDGET_CONSTRAINED' = ANY(c."primaryStatusReasons") THEN 'budget_used_up' WHEN c."primaryStatus" IN ('ELIGIBLE', 'LIMITED', 'LEARNING') THEN 'shows' ELSE 'unknown' END,
             'google', 'read', c."budgetAmountMicros"::float8 / pl.mu, NULL::float8, NULL::text, false, false, false, false, false, false
        FROM "GoogleAdsCampaign" c CROSS JOIN pl_google pl
       WHERE c."customerId" = ${GOOGLE_ACCOUNT}`
  }

  private metaCampaigns(): string {
    return `
      SELECT 'META', pl.raw, pl.place, c."currencyCode", pl.mu, pl.w, pl.rd, c.id, c."campaignId", c.name,
             CASE WHEN c.status IN ('DELETED', 'ARCHIVED') OR c."removedAt" IS NOT NULL THEN 'archived' WHEN c.status = 'PAUSED' THEN 'paused' WHEN c."stopTime" < CURRENT_TIMESTAMP THEN 'ended' ELSE 'on' END,
             CASE WHEN c.status IN ('DELETED', 'ARCHIVED') OR c."removedAt" IS NOT NULL OR c."stopTime" < CURRENT_TIMESTAMP THEN 'ended' WHEN c.status = 'PAUSED' THEN 'paused' WHEN c."startTime" > CURRENT_TIMESTAMP THEN 'not_started'
                  WHEN c."effectiveStatus" = 'ACTIVE' THEN 'shows' ELSE 'unknown' END,
             'meta', 'read', c."dailyBudgetMicros"::float8 / pl.mu, NULL::float8, NULL::text, false, false, false, false, false, false
        FROM "MetaAdsCampaign" c CROSS JOIN pl_meta pl
       WHERE c."adAccountId" = ${META_ACCOUNT}`
  }

  /** The filters that speak about the campaign, on every level. */
  private campaignFilters(): string[] {
    const { filters: f, narrowed = [], level } = this.q
    const any = (column: string, values: readonly string[]) => `${column} = ANY(${this.p.add([...values])}::text[])`
    const out: string[] = []
    if (f.campaign?.length) out.push(any('c.id', f.campaign))
    if (f.portfolio?.length) {
      const named = f.portfolio.filter((x) => x !== 'none')
      const either = [...(named.length ? [any('c.pf', named)] : []), ...(f.portfolio.includes('none') ? [`(c.ch = 'AMAZON' AND c.pf IS NULL)`] : [])]
      out.push(`(${either.join(' OR ')})`)
    }
    if (f.kind?.length) out.push(any('c.kind', f.kind))
    if (f.shop?.length) out.push(any('c.shop', f.shop))
    if (f.may?.length) out.push(any('c.may', f.may))
    if (f.self) out.push(f.self === 'on' ? 'c.self' : `(c.ch = 'AMAZON' AND NOT c.self)`)
    if (f.target) out.push(f.target === 'yes' ? 'c.target IS NOT NULL' : 'c.target IS NULL')
    if (f.lock?.length) out.push(`(${f.lock.map((x) => ({ places: 'c.lp', bids: 'c.lb', budget: 'c.lm', none: 'NOT (c.lp OR c.lb OR c.lm)' })[x]).join(' OR ')})`)
    if (f.hide?.length) {
      const day = `(CURRENT_DATE - 1)`
      out.push(`(c.ch = 'EBAY' AND (${f.hide.map((x) => ({
        gone: `EXISTS (SELECT 1 FROM "EbayAd" x WHERE x."campaignId" = c.id AND x.status = 'STALE')`,
        no_stock: `EXISTS (SELECT 1 FROM "EbayAd" x WHERE x."campaignId" = c.id AND x."hiddenReason" IS NOT NULL)`,
        budget_yesterday: `(c.st = 'on' AND c.budget > 0 AND (SELECT SUM(x."adFeesCents") FROM "EbayAdsDailyPerformance" x WHERE x."entityType" = 'CAMPAIGN' AND x."entityId" = c.ext AND x.date = ${day}) >= c.budget * 0.9)`,
      })[x]).join(' OR ')}))`)
    }
    for (const n of narrowed) {
      if (n.campaigns) out.push(any('c.id', n.campaigns))
      if (n.ebayCampaigns) out.push(`(c.ch <> 'EBAY' OR ${any('c.id', n.ebayCampaigns)})`)
    }
    // Named lines: only their campaigns are worked out. A part of a campaign needs the whole campaign, but no other one.
    const { ids } = this.q
    if (ids && ids.length <= MAX_NAMED) {
      const named = this.p.add(ids)
      const of: Partial<Record<LineInput['level'], string>> = {
        campaigns: `SELECT unnest(${named}::text[])`,
        groups: `SELECT x."campaignId" FROM "AdGroup" x WHERE x.id = ANY(${named}::text[]) UNION SELECT x."campaignId" FROM "EbayAdGroup" x WHERE x.id = ANY(${named}::text[])`,
        keywords: `SELECT g."campaignId" FROM "AdTarget" x JOIN "AdGroup" g ON g.id = x."adGroupId" WHERE x.id = ANY(${named}::text[]) UNION SELECT x."campaignId" FROM "EbayKeyword" x WHERE x.id = ANY(${named}::text[])`,
        ads: `SELECT g."campaignId" FROM "AdProductAd" x JOIN "AdGroup" g ON g.id = x."adGroupId" WHERE x.id = ANY(${named}::text[]) UNION SELECT x."campaignId" FROM "EbayAd" x WHERE x.id = ANY(${named}::text[])`,
      }
      // A search says its campaign only in its own words: nothing to narrow, but the parameter needs its type.
      out.push(of[level] ? `c.id IN (${of[level]})` : `${named}::text[] IS NOT NULL`)
    }
    // `status` is the line's own word: only on this level the campaign is the line.
    if (level === 'campaigns' && f.low) out.push(f.low === 'yes' ? 'c.low' : 'NOT c.low')
    return out
  }

  private campaigns() {
    const of: Record<string, () => string> = { AMAZON: () => this.amazonCampaigns(), EBAY: () => this.ebayCampaigns(), GOOGLE: () => this.googleCampaigns(), META: () => this.metaCampaigns() }
    for (const channel of this.channels) {
      this.cte(`a_${name(channel)}`, of[channel]!(), 'IN PLACE', ['ch', 'raw', 'place', 'cur', 'mu', 'w', 'rd', 'id', 'ext', 'name', 'st', 'shop', 'kind', 'may', 'budget', 'target', 'pf', 'low', 'stop', 'lp', 'lb', 'lm', 'self'])
      const where = this.campaignFilters()
      this.cte(`c_${name(channel)}`, `SELECT * FROM a_${name(channel)} c${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, this.q.level === 'searches' ? 'KEPT' : 'IN PLACE')
    }
  }

  // ── Numbers of campaigns ───────────────────────────────────────────────────────────────────────────────────────────

  private pick(of: (m: Measure) => string): string { return list(this.measures.map((m) => `${of(m)} AS ${m}`)) }

  private campaignNumbers() {
    for (const channel of this.channels) {
      const [report, minor] = channel === 'AMAZON' ? ['amazon_campaign' as const, false] : channel === 'EBAY' ? ['ebay_campaign' as const, false] : channel === 'GOOGLE' ? ['google_campaign' as const, true] : ['meta_campaign' as const, true]
      const x = name(channel)
      this.cte(`cm_${x}`, `SELECT n.k AS ext, (SELECT pl.place FROM pl_${x} pl WHERE pl.raw = n.x) AS place, n.c1, n.c2,
          ${this.pick((m) => (m === 'sales' && minor ? `n.sales / (SELECT pl.mu FROM pl_${x} pl)` : `n.${m}`))} FROM ${this.given(report)}`)
    }
  }

  // ── Below the campaign ─────────────────────────────────────────────────────────────────────────────────────────────

  /** The part of `whole` that goes to a row with `part`: by the parts, or in equal parts when nobody has one. */
  private part(whole: string, part: string, w: string): string {
    return `CASE WHEN SUM(${part}) OVER ${w} > 0 THEN ${whole} * COALESCE(${part}, 0) / SUM(${part}) OVER ${w} ELSE ${whole} / COUNT(*) OVER ${w} END`
  }

  /** gv: every ad group of Amazon with its part of its campaign; `ads` = how many ads it has. */
  private amazonGroups() {
    // What Amazon's product report says of each ad.
    this.cte('ar', `SELECT n.k AS id, ${this.pick((m) => `n.${m}`)} FROM ${this.given('amazon_ad')}`)
    this.cte('gx', `
      SELECT g.id, c.id AS cid, c.ext, c.place, COUNT(a.id) AS ads, ${this.pick((m) => sum(`r.${m}`))}
        FROM "AdGroup" g JOIN c_amazon c ON c.id = g."campaignId" LEFT JOIN "AdProductAd" a ON a."adGroupId" = g.id LEFT JOIN ar r ON r.id = a.id
       GROUP BY 1, 2, 3, 4`)
    this.cte('gv', `
      SELECT x.id, x.cid, x.ads, m.c1, m.c2, m.ext IS NOT NULL AS known, ${list(this.measures.map((m) => `x.${m} AS r_${m}`))},
             ${this.pick((m) => this.part(`m.${m}`, `x.${m}`, 'w'))},
             CASE WHEN COALESCE(m.cost, 0) = 0 THEN NULL WHEN COUNT(*) OVER w = 1 OR ABS(SUM(x.cost) OVER w - m.cost) < 5000 THEN 'read' WHEN SUM(x.cost) OVER w > 0 THEN 'by_report' ELSE 'equal_parts' END AS made
        FROM gx x LEFT JOIN cm_amazon m ON m.ext = x.ext AND m.place = x.place WINDOW w AS (PARTITION BY x.cid)`)
  }

  /** av: every ad of the chosen places with its part, both shops. */
  ads(): this {
    const parts: string[] = []
    if (this.has('AMAZON')) {
      this.amazonGroups()
      parts.push(`
        SELECT a.id, g.cid, a."adGroupId" AS gid, g.c1, g.c2, g.known,
               ${this.pick((m) => `CASE WHEN g.r_${m} > 0 THEN g.${m} * COALESCE(r.${m}, 0) / g.r_${m} ELSE g.${m} / g.ads END`)},
               CASE WHEN COALESCE(g.cost, 0) = 0 THEN NULL WHEN g.ads = 1 AND g.made = 'read' THEN 'read' WHEN g.r_cost > 0 THEN CASE WHEN ABS(g.r_cost - g.cost) < 5000 THEN 'read' ELSE 'by_report' END ELSE 'equal_parts' END AS made
          FROM "AdProductAd" a JOIN gv g ON g.id = a."adGroupId" LEFT JOIN ar r ON r.id = a.id`)
    }
    if (this.has('EBAY')) {
      // An old row that names no campaign counts when its listing stands in one campaign only.
      this.cte('er', `SELECT n.k AS item, n.x AS cx, ${this.pick((m) => `n.${m}`)} FROM ${this.given('ebay_listing')}`)
      this.cte('ex', `
        SELECT a.id, c.id AS cid, c.ext, c.place, a."adGroupId" AS gid, ${this.pick((m) => `COALESCE(r.${m}, o.${m})`)}
          FROM (SELECT x.*, COUNT(*) OVER (PARTITION BY x."listingId") AS places FROM "EbayAd" x) a JOIN c_ebay c ON c.id = a."campaignId"
          LEFT JOIN er r ON r.item = a."listingId" AND r.cx = c.ext LEFT JOIN er o ON r.item IS NULL AND a.places = 1 AND o.item = a."listingId" AND o.cx = ''`)
      parts.push(`
        SELECT x.id, x.cid, x.gid, m.c1, m.c2, m.ext IS NOT NULL AS known, ${this.pick((m) => this.part(`m.${m}`, `x.${m}`, 'w'))},
               CASE WHEN COALESCE(m.cost, 0) = 0 THEN NULL WHEN COUNT(*) OVER w = 1 OR ABS(SUM(x.cost) OVER w - m.cost) < 5000 THEN 'read' WHEN SUM(x.cost) OVER w > 0 THEN 'by_report' ELSE 'equal_parts' END AS made
          FROM ex x LEFT JOIN cm_ebay m ON m.ext = x.ext AND m.place = x.place WINDOW w AS (PARTITION BY x.cid)`)
    }
    this.cte('av', parts.length ? parts.join(' UNION ALL ') : `SELECT NULL::text AS id, NULL::text AS cid, NULL::text AS gid, NULL::text AS c1, NULL::text AS c2, false AS known, ${this.pick(() => 'NULL::float8')}, NULL::text AS made WHERE false`)
    return this
  }

  /** The numbers of a line from its row `m`: no row is zero where the place was read and the shop gives such a number. */
  private numbers(o: { found: string; read?: string; c1?: string; c2?: string }): string {
    const read = o.read ? `(c.rd AND ${o.read})` : 'c.rd'
    const mixed = o.c1 ? `(${o.found} AND ${o.c1} <> ${o.c2})` : 'false'
    const value = (m: Measure) => {
      const v = m === 'cost' ? 'm.cost / c.mu' : `m.${m}`
      const zero = (BASE as readonly string[]).includes(m) ? `CASE WHEN ${read} THEN 0::float8 END` : 'NULL::float8'
      const money = ['cost', 'sales', 'ss', 'km', 'ns'].includes(m)
      const fresh = (FRESH as readonly string[]).includes(m) ? `CASE WHEN c.kind IN ('sb', 'sd') THEN ${v} END` : v
      return `CASE WHEN ${money ? `${mixed} THEN NULL WHEN ` : ''}${o.found} THEN ${(BASE as readonly string[]).includes(m) ? `COALESCE(${fresh}, 0)` : fresh} ELSE ${zero} END AS ${m === 'cost' ? 'spend' : m}`
    }
    return `c.mu, CASE WHEN ${mixed} THEN 'two_currencies' WHEN ${o.found} THEN NULL ${o.read ? `WHEN NOT ${o.read} THEN 'no_report' ` : ''}WHEN NOT c.rd THEN 'not_in_window' END AS nr, ${list(this.measures.map(value))}`
  }

  private static state(own: string, map: Record<string, string>): string {
    return `CASE ${own}::text ${Object.entries(map).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} ELSE 'on' END`
  }

  private words(columns: string[]): string[] {
    const q = this.q.filters.q?.trim()
    if (!q) return []
    const like = this.p.add(`%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`)
    return [`(${columns.map((c) => `${c} ILIKE ${like}`).join(' OR ')})`]
  }

  private lines() {
    const { level, filters: f, narrowed = [] } = this.q
    const any = (column: string, values: readonly string[]) => `${column} = ANY(${this.p.add([...values])}::text[])`
    const own = 'c.ch, c.place, c.w'
    // Two costly words about the campaign: below it they are worked out for every line, so only when a filter needs them.
    const shop = f.status?.includes('budget_used_up') ? 'c.shop' : 'NULL::text AS shop'
    const target = f.ranges.target ? 'c.target' : 'NULL::float8 AS target'
    const empty = { bid: 'NULL::float8 AS bid', match: 'NULL::text AS match', made: 'NULL::text AS made' }
    const both = (parts: string[]) => this.cte('l', parts.join(' UNION ALL '), '', [
      'ch', 'place', 'w', 'cur', 'id', 'name', 'cid', 'cname', 'gid', 'gname', 'st', 'cst', 'kind', 'shop', 'may', 'low', 'budget', 'bid', 'target', 'pf', 'match', 'made', 'mu', 'nr', ...this.measures.map((m) => (m === 'cost' ? 'spend' : m)),
    ])
    const inGroups = (column: string, shop: 'AMAZON' | 'EBAY' = 'AMAZON') => [
      ...(f.group?.length ? [any(column, f.group)] : []), ...narrowed.flatMap((n) => (n.groups && !(shop === 'EBAY' && n.ebayCampaigns) ? [any(column, n.groups)] : [])),
    ]
    const where = (parts: string[]) => (parts.length ? ` WHERE ${parts.join(' AND ')}` : '')

    if (level === 'campaigns') {
      both(this.channels.map((channel) => `SELECT ${own}, COALESCE(m.c1, c.cur), c.id, c.name, c.id, c.name, NULL::text, NULL::text, c.st, c.st, c.kind, c.shop, c.may, c.low, c.budget, NULL::float8, c.target, c.pf, NULL::text, NULL::text,
                    ${this.numbers({ found: 'm.ext IS NOT NULL', c1: 'm.c1', c2: 'm.c2' })}
               FROM c_${name(channel)} c LEFT JOIN cm_${name(channel)} m ON m.ext = c.ext AND m.place = c.place${where(this.words(['c.name', 'c.ext']))}`))
      return
    }
    if (level === 'groups') {
      const parts: string[] = []
      if (this.has('AMAZON')) {
        this.amazonGroups()
        const low = groupLowSql('c', 'g')
        parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur) AS cur, g.id, g.name, c.id AS cid, c.name AS cname, g.id AS gid, g.name AS gname,
                           CASE WHEN g.status = 'ENABLED' AND (c.stop OR g."bidsSuppressedAt" IS NOT NULL) THEN 'sleeping' ELSE ${LineSql.state('g.status', { ARCHIVED: 'archived', PAUSED: 'paused', DRAFT: 'draft' })} END AS st, c.st AS cst, c.kind, ${shop}, c.may, ${low} AS low,
                           NULL::float8 AS budget, (${groupBidSql('g')})::float8 AS bid, ${target}, c.pf, ${empty.match}, m.made, ${this.numbers({ found: 'm.known', c1: 'm.c1', c2: 'm.c2' })}
                      FROM "AdGroup" g JOIN c_amazon c ON c.id = g."campaignId" LEFT JOIN gv m ON m.id = g.id
                     ${where([...this.words(['g.name', 'c.name']), ...inGroups('g.id'), ...(f.low ? [f.low === 'yes' ? low : `NOT ${low}`] : [])])}`)
      }
      if (this.has('EBAY')) {
        // eBay gives no number of an ad group: it is the sum of its keywords.
        this.keywordRows()
        parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur), g.id, g.name, c.id, c.name, g.id, g.name, ${EBAY_STATE('g.status')}, c.st, c.kind, ${shop}, c.may, false, NULL::float8, g."defaultBidCents"::float8, NULL::float8, c.pf, NULL::text,
                           CASE WHEN m.cost > 0 THEN 'read' END, ${this.numbers({ found: 'm.gid IS NOT NULL', c1: 'm.c1', c2: 'm.c2' })}
                      FROM "EbayAdGroup" g JOIN c_ebay c ON c.id = g."campaignId"
                      LEFT JOIN (SELECT k."adGroupId" AS gid, MIN(r.c1) AS c1, MAX(r.c2) AS c2, ${this.pick((m) => sum(`r.${m}`))} FROM ek r JOIN "EbayKeyword" k ON k."externalKeywordId" = r.id GROUP BY 1) m ON m.gid = g.id
                     ${where([...this.words(['g.name', 'c.name']), ...inGroups('g.id', 'EBAY'), ...(f.low === 'yes' ? ['false'] : [])])}`)
      }
      both(parts)
      return
    }
    if (level === 'keywords') {
      const parts: string[] = []
      const setter = narrowed.filter((n) => n.setter).map(({ setter: s }) =>
        `CASE WHEN t.status <> 'ENABLED' AND NOT c.lb THEN CASE WHEN ${any('t.id', s!.heldTargets)} THEN ${s!.person} ELSE ${s!.nobody} END
              WHEN ${any('t.id', s!.heldTargets)} THEN ${any('t."adGroupId"', s!.held)} ELSE ${any('t."adGroupId"', s!.free)} END`)
      if (this.has('AMAZON')) {
        this.cte('tm', `SELECT n.k AS id, n.c1, n.c2, ${this.pick((m) => `n.${m}`)} FROM ${this.given('amazon_target')}`)
        const low = heldLowSql('t')
        parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur) AS cur, t.id, COALESCE(NULLIF(TRIM(t."expressionValue"), ''), REPLACE(LOWER(t."expressionType"), '_', ' ')) AS name, c.id AS cid, c.name AS cname, g.id AS gid, g.name AS gname,
                           CASE WHEN t.status = 'ENABLED' AND ${low} THEN 'sleeping' ELSE ${LineSql.state('t.status', { ARCHIVED: 'archived', PAUSED: 'paused', DRAFT: 'draft' })} END AS st, c.st AS cst, c.kind, ${shop}, c.may, ${low} AS low,
                           NULL::float8 AS budget, (${keywordBidSql('t')})::float8 AS bid, ${target}, c.pf, ${MATCH} AS match, ${empty.made}, ${this.numbers({ found: 'm.id IS NOT NULL', read: `(c.kind <> 'sb')`, c1: 'm.c1', c2: 'm.c2' })}
                      FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN c_amazon c ON c.id = g."campaignId" LEFT JOIN tm m ON m.id = t.id
                     ${where(['NOT t."isNegative"', ...this.words(['t."expressionValue"', 'c.name']), ...inGroups('g.id'), ...setter, ...(f.low ? [f.low === 'yes' ? low : `NOT ${low}`] : []), ...(f.match?.length ? [any(MATCH, f.match)] : [])])}`)
      }
      if (this.has('EBAY')) {
        this.keywordRows()
        parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur), t.id, t.text, c.id, c.name, g.id, g.name, ${EBAY_STATE('t.status')}, c.st, c.kind, ${shop}, c.may, false, NULL::float8, t."bidCents"::float8, NULL::float8, c.pf, LOWER(t."matchType"), NULL::text,
                           ${this.numbers({ found: 'm.id IS NOT NULL', c1: 'm.c1', c2: 'm.c2' })}
                      FROM "EbayKeyword" t JOIN "EbayAdGroup" g ON g.id = t."adGroupId" JOIN c_ebay c ON c.id = t."campaignId" LEFT JOIN ek m ON m.id = t."externalKeywordId"
                     ${where([...this.words(['t.text', 'c.name']), ...inGroups('g.id', 'EBAY'), ...(f.low === 'yes' ? ['false'] : []), ...(f.match?.length ? [any('LOWER(t."matchType")', f.match)] : [])])}`)
      }
      both(parts)
      return
    }
    if (level === 'ads') {
      this.ads()
      const parts: string[] = []
      const ads = narrowed.flatMap((n) => (n.ads ? [any('a.id', n.ads)] : []))
      if (this.has('AMAZON')) parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur) AS cur, a.id, COALESCE(p.name, a.sku, a.asin, a."adName") AS name, c.id AS cid, c.name AS cname, g.id AS gid, g.name AS gname,
                           ${LineSql.state('a.status', { ARCHIVED: 'archived', PAUSED: 'paused', DRAFT: 'draft' })} AS st, c.st AS cst, c.kind, ${shop}, c.may, ${groupLowSql('c', 'g')} AS low, NULL::float8 AS budget, ${empty.bid}, ${target}, c.pf, ${empty.match}, m.made,
                           ${this.numbers({ found: 'm.known', c1: 'm.c1', c2: 'm.c2' })}
                      FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" JOIN c_amazon c ON c.id = g."campaignId" LEFT JOIN "Product" p ON p.id = a."productId" LEFT JOIN av m ON m.id = a.id
                     ${where([...this.words(['p.name', 'p.sku', 'a.sku', 'a.asin', 'c.name']), ...inGroups('g.id'), ...ads, ...(f.low ? [f.low === 'yes' ? groupLowSql('c', 'g') : `NOT ${groupLowSql('c', 'g')}`] : [])])}`)
      if (this.has('EBAY')) parts.push(`SELECT ${own}, COALESCE(m.c1, c.cur), a.id, COALESCE(i.title, a."listingId", a."inventoryReference"), c.id, c.name, a."adGroupId", NULL::text,
                           CASE WHEN a.status = 'STALE' THEN 'ended' ELSE ${EBAY_STATE('a.status')} END, c.st, c.kind, ${shop}, c.may, false, NULL::float8, NULL::float8, NULL::float8, c.pf, NULL::text, m.made, ${this.numbers({ found: 'm.known', c1: 'm.c1', c2: 'm.c2' })}
                      FROM "EbayAd" a JOIN c_ebay c ON c.id = a."campaignId" LEFT JOIN "EbayListingIndex" i ON i."itemId" = a."listingId" AND i.marketplace = SPLIT_PART(UPPER(c.place), '-', 2) LEFT JOIN av m ON m.id = a.id
                     ${where([...this.words(['i.title', 'a."listingId"', 'c.name']), ...inGroups('a."adGroupId"', 'EBAY'), ...ads, ...(f.low === 'yes' ? ['false'] : [])])}`)
      both(parts)
      return
    }
    this.searches(any, own, shop, both, inGroups, where)
  }

  private searches(any: (column: string, values: readonly string[]) => string, own: string, shop: string, both: (parts: string[]) => void, inGroups: (column: string) => string[], where: (parts: string[]) => string) {
    const f = this.q.filters
    const parts: string[] = []
    const needsState = !!f.state?.length || f.job === 'sold_no_keyword'
    if (this.has('AMAZON')) {
      this.cte('sm', `
        SELECT p.query, p."campaignId" AS ext, p."adGroupId" AS gext, COALESCE(p."matchType", '') AS mt, (SELECT pl.place FROM pl_amazon pl WHERE pl.raw = MIN(p.marketplace)) AS place, MIN(p."currencyCode") AS c1, MAX(p."currencyCode") AS c2,
               ${this.pick((m) => (BASE as readonly string[]).includes(m) ? AMAZON[m] : 'NULL::float8')}
          FROM "AmazonAdsSearchTerm" p WHERE ${this.searchDays('AMAZON')}${this.searchesOf()}${this.words(['p.query']).map((x) => ` AND ${x}`).join('')} GROUP BY 1, 2, 3, 4`)
      // The ad group is looked up for the lines of the page (lines.service.ts); here only when a filter asks for it.
      const groups = inGroups('g.id'), tied = needsState || groups.length > 0
      let state = `NULL::text`
      if (needsState) {
        this.cte('kw', `SELECT DISTINCT LOWER(k."expressionValue") AS v, c.place FROM "AdTarget" k JOIN "AdGroup" g ON g.id = k."adGroupId" JOIN a_amazon c ON c.id = g."campaignId"
                         WHERE NOT k."isNegative" AND k.kind = 'KEYWORD' AND k.status <> 'ARCHIVED' AND k."expressionValue" IS NOT NULL AND c.st <> 'archived'`)
        this.cte('ng', `SELECT DISTINCT LOWER(k."expressionValue") AS v, g."campaignId" AS cid, CASE WHEN k."negativeLevel" = 'CAMPAIGN' THEN '' ELSE k."adGroupId" END AS gid FROM "AdTarget" k JOIN "AdGroup" g ON g.id = k."adGroupId"
                         WHERE k."isNegative" AND k.status <> 'ARCHIVED' AND k."expressionValue" IS NOT NULL AND k."expressionType" LIKE '%EXACT%'`)
        // IN over the whole list is looked up in a hash. EXISTS here went through the list once for every search.
        state = `CASE WHEN (LOWER(m.query), c.id, '') IN (SELECT v, cid, gid FROM ng) OR (LOWER(m.query), c.id, COALESCE(g.id, '')) IN (SELECT v, cid, gid FROM ng) THEN 'blocked' WHEN (LOWER(m.query), c.place) IN (SELECT v, place FROM kw) THEN 'keyword' ELSE 'new' END`
      }
      parts.push(`SELECT ${own}, m.c1 AS cur, ${this.q.ids ? `MD5(${SEARCH_ID})` : SEARCH_ID} AS id, m.query AS name, c.id AS cid, c.name AS cname, ${tied ? 'g.id' : 'NULL::text'} AS gid, ${tied ? 'g.name' : 'NULL::text'} AS gname, ${state} AS st, c.st AS cst, c.kind, ${shop}, c.may, false AS low,
                         NULL::float8 AS budget, NULL::float8 AS bid, NULL::float8 AS target, c.pf, ${VIA('m.mt')} AS match, NULL::text AS made, ${this.numbers({ found: 'true', c1: 'm.c1', c2: 'm.c2' })}
                    FROM sm m JOIN c_amazon c ON c.ext = m.ext${tied ? ` LEFT JOIN "AdGroup" g ON g."campaignId" = c.id AND g."externalAdGroupId" = m.gext` : ''}
                   ${where(['(c.place = m.place) IS TRUE', ...groups, ...(f.match?.length ? [any(VIA('m.mt'), f.match)] : [])])}`)
    }
    // eBay's searches are one sum of 30 days for each campaign: the newest one that ends in the window counts. Two sums can never be compared:
    // a comparison has none of them, and of eBay alone it is an answer without a line.
    if (this.has('EBAY') && (!this.q.onlyDays || !parts.length)) parts.push(`SELECT ${own}, m.currency, m.id, COALESCE(m.extra ->> 'search_query', SPLIT_PART(m."entityId", '::', 2)), c.id, c.name, NULL::text, NULL::text,
                         ${needsState ? `CASE WHEN EXISTS (SELECT 1 FROM "EbayNegativeKeyword" n WHERE n."campaignId" = c.id AND n."matchType" = 'EXACT' AND n.status <> 'ARCHIVED' AND LOWER(n.text) = LOWER(m.extra ->> 'search_query')) THEN 'blocked'
                              WHEN EXISTS (SELECT 1 FROM "EbayKeyword" k WHERE k."campaignId" = c.id AND k.status <> 'ARCHIVED' AND LOWER(k.text) = LOWER(m.extra ->> 'search_query')) THEN 'keyword' ELSE 'new' END` : 'NULL::text'}, c.st, c.kind, ${shop}, c.may, false,
                         NULL::float8, NULL::float8, NULL::float8, c.pf, 'other', NULL::text, c.mu, NULL::text, ${list(this.measures.map((x) => ({ cost: 'm."adFeesCents"::float8 * 10000 / c.mu', sales: 'm."salesCents"::float8', orders: 'm."soldQty"::float8', clicks: 'm.clicks::float8', views: 'm.impressions::float8', units: 'm."soldQty"::float8' })[x as string] ?? 'NULL::float8'))}
                    FROM (SELECT p.*, SPLIT_PART(p."entityId", '::', 1) AS cx, MAX(p.date) OVER (PARTITION BY SPLIT_PART(p."entityId", '::', 1)) AS newest FROM "EbayAdsDailyPerformance" p
                           WHERE p."entityType" = 'SEARCH_QUERY' AND ${this.searchDays('EBAY')}) m
                    JOIN c_ebay c ON c.ext = m.cx AND m.date = m.newest${where([...(this.q.onlyDays ? ['false'] : []), ...this.words([`m.extra ->> 'search_query'`]), ...(f.group?.length ? ['false'] : []), ...(f.match?.length ? [f.match.includes('other') ? 'true' : 'false'] : [])])}`)
    both(parts)
  }

  /** Inside one campaign or portfolio only its own searches are added up: the report has an index by campaign, and no other row is touched. */
  private searchesOf(): string {
    const { campaign, portfolio } = this.q.filters, named = portfolio?.filter((x) => x !== 'none') ?? []
    const of = campaign?.length ? `c.id = ANY(${this.p.add(campaign)}::text[])` : named.length && named.length === portfolio!.length ? `c."portfolioId" = ANY(${this.p.add(named)}::text[])` : null
    return of ? ` AND p."campaignId" = ANY(ARRAY(SELECT c."externalCampaignId" FROM "Campaign" c WHERE ${of} AND c."externalCampaignId" IS NOT NULL))` : ''
  }
  private searchDays(channel: string): string {
    const { places, onlyDays, allAmazon, from, to } = this.q
    const own = places.filter((x) => x.channel === channel)
    if (!onlyDays) return `p.date = ${daysSql(this.p.add(from), this.p.add(to))}${channel === 'AMAZON' && allAmazon ? '' : ` AND p.marketplace = ANY(${this.p.add(own.flatMap((x) => x.raws))}::text[])`}`
    const pairs = own.flatMap((x) => (onlyDays.get(x.id) ?? []).flatMap((day) => x.raws.map((raw) => ({ raw, day }))))
    return `p.date = ${daysSql(this.p.add(from), this.p.add(to))} AND (p.marketplace, p.date) IN (SELECT * FROM unnest(${this.p.add(pairs.map((x) => x.raw))}::text[], ${this.p.add(pairs.map((x) => x.day))}::date[]))`
  }

  /** ek: what eBay's keyword report says of each keyword. */
  private keywordRows() { this.cte('ek', `SELECT n.k AS id, n.c1, n.c2, ${this.pick((m) => `n.${m}`)} FROM ${this.given('ebay_keyword')}`) }

  // ── The answer ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private filtered() {
    const { filters: f, ids, level } = this.q
    const where: string[] = []
    if (ids) where.push(`f.id = ANY(${this.p.add(ids)}::text[])`)
    const states = f.status ?? []
    if (states.length) {
      const named = states.filter((x) => x !== 'budget_used_up')
      where.push(`(${[...(named.length ? [`f.st = ANY(${this.p.add(named)}::text[])`] : []), ...(states.includes('budget_used_up') ? [`(f.cst IN ('on', 'sleeping') AND f.shop IN ('budget_used_up', 'portfolio_cap'))`] : [])].join(' OR ')})`)
    }
    if (level === 'searches' && f.state?.length) where.push(`f.st = ANY(${this.p.add(f.state)}::text[])`)
    if (f.job === 'sold_no_keyword') where.push(`f.orders > 0 AND f.st = 'new'`)
    // A shop can name money without an order (eBay does): a search that brought money is never offered for a block.
    if (f.job === 'clicks_no_sale') where.push(`f.clicks > 0 AND f.orders = 0 AND COALESCE(f.sales, 0) = 0`)
    for (const [key, range] of Object.entries(f.ranges) as Array<[AdsManagerRange, Range]>) {
      // A person writes money in euro, a line holds it in cents.
      const column = `f.${key}`
      const value = (n: number) => `${this.p.add(n)}::float8${MONEY.has(key) ? ' * 1e6 / f.mu' : ''}`
      if (range.min != null) where.push(`${column} >= ${value(range.min)}`)
      if (range.max != null) where.push(`${column} <= ${value(range.max)}`)
    }
    const gone = states.length ? 'false' : level === 'searches' ? 'false' : `(l.st IN ('archived', 'ended') OR l.cst IN ('archived', 'ended'))`
    // Only what this answer sorts or filters by is worked out for every line.
    const made = Object.entries(MADE_OF_TWO).filter(([key]) => this.q.sort === key || f.ranges[key as AdsManagerRange]).map(([key, sql]) => `, ${sql} AS ${key}`).join('')
    this.cte('f', `SELECT * FROM (SELECT l.*, ${gone} AS gone${made} FROM l) f${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, 'KEPT')
  }

  build(): { text: string; values: unknown[] } {
    this.campaigns()
    if (this.q.level === 'campaigns' || this.q.level === 'groups' || this.q.level === 'ads') this.campaignNumbers()
    this.lines()
    this.filtered()
    const shown = this.measures.map((m) => (m === 'cost' ? 'spend' : m))
    const order = { name: 'LOWER(f.name)', status: 'f.st', market: 'f.place' }[this.q.sort as string] ?? `f.${this.q.sort}`
    const dir = this.q.dir === 'asc' ? 'ASC' : 'DESC'
    const text = `WITH ${this.ctes.join(',\n')}
      SELECT (SELECT json_agg(t) FROM (SELECT f.ch, f.cur, COUNT(*) AS n, ${list(shown.map((m) => `SUM(f.${m}) AS ${m}`))}, SUM(f.budget) FILTER (WHERE f.st IN ('on', 'sleeping')) AS budgets FROM f WHERE NOT f.gone GROUP BY 1, 2) t) AS totals,
             (SELECT json_agg(t) FROM (SELECT f.cur, COUNT(*) AS n, SUM(f.spend) AS spend FROM f WHERE f.gone GROUP BY 1) t) AS hidden,
             (SELECT json_agg(t) FROM (SELECT ${this.q.slim ? list(SLIM.map((x) => `f.${x}`)) : 'f.*'} FROM f WHERE NOT f.gone ORDER BY ${order} ${dir} NULLS LAST, LOWER(f.name), f.id LIMIT ${this.p.add(this.q.limit)}::int OFFSET ${this.p.add(this.q.offset)}::int) t) AS rows${this.q.allIds ? ', (SELECT json_agg(f.id) FROM f WHERE NOT f.gone) AS ids' : ''}`
    return { text, values: this.p.values }
  }

  /** The start of a statement about ads (products.ts): `av` and the campaigns, without the lines. */
  adsStart(): string {
    this.campaigns()
    this.campaignNumbers()
    this.ads()
    return `WITH ${this.ctes.join(',\n')}`
  }
}

const SLIM = ['ch', 'place', 'cur', 'id', 'pf', 'st', 'may', 'budget', 'spend', 'sales', 'orders', 'clicks', 'views']
/** As many lines as a page has: more ids than this are the lines of a whole list. */
const MAX_NAMED = 200
const MONEY: ReadonlySet<string> = new Set<AdsManagerRange>(['budget', 'bid', 'spend', 'sales', 'cpc'])

/** The numbers made of two numbers. The words for a person's eyes are made in lines.service.ts, by the same rule. */
const MADE_OF_TWO: Record<string, string> = {
  acos: 'l.spend / NULLIF(l.sales, 0) * 100', roas: 'l.sales / NULLIF(l.spend, 0)', cpc: 'l.spend / NULLIF(l.clicks, 0)', ctr: 'l.clicks / NULLIF(l.views, 0) * 100',
  cvr: 'l.orders / NULLIF(l.clicks, 0) * 100', cpa: 'l.spend / NULLIF(l.orders, 0)', aov: 'l.sales / NULLIF(l.orders, 0)',
}

const EBAY_STATE = (own: string) => `CASE WHEN ${own} IN ('ARCHIVED', 'DELETED', 'STALE') THEN 'archived' WHEN ${own} = 'PAUSED' THEN 'paused' ELSE 'on' END`

/** exact · phrase · broad · product · auto · audience · other */
/**
 * A stop really holds campaign "c". A Sponsored Brands or Display campaign can carry the mark of one that never lowered a bid (stop-truth.ts): there a bid at
 * the low bid of the stop has to stand, or it would read "very low bids" while its ads run at full bids.
 */
const STOPPED_SQL = `(c."bidsSuppressedAt" IS NOT NULL AND (COALESCE(c."adProduct", CASE c.type::text WHEN 'SB' THEN 'SPONSORED_BRANDS' WHEN 'SD' THEN 'SPONSORED_DISPLAY' ELSE 'SPONSORED_PRODUCTS' END) = 'SPONSORED_PRODUCTS'
  OR EXISTS (SELECT 1 FROM "AdGroup" sg JOIN "AdTarget" st ON st."adGroupId" = sg.id WHERE sg."campaignId" = c.id AND NOT st."isNegative" AND st."bidCents" <= COALESCE(c."bidsSuppressedFloorCents", 2) AND st."bidCents" < st."suppressedFromBidCents")))`
const MATCH = `CASE WHEN t.kind = 'KEYWORD' THEN CASE WHEN t."expressionType" IN ('EXACT', 'PHRASE', 'BROAD') THEN LOWER(t."expressionType") ELSE 'other' END
  WHEN t.kind = 'AUTO' OR t."expressionType" LIKE 'SEARCH_%' OR t."expressionType" IN ('PRODUCT_SUBSTITUTES', 'PRODUCT_COMPLEMENTS') THEN 'auto' WHEN t.kind LIKE '%AUDIENCE%' THEN 'audience'
  WHEN t.kind LIKE 'PRODUCT%' OR t.kind = 'CATEGORY' THEN 'product' ELSE 'other' END`
/** A search has no id: it is its words, in one ad group, by one match. lines.service.ts makes the short key of it. */
const SEARCH_ID = `CONCAT_WS('|', m.ext, m.gext, m.mt, m.query)`
const VIA = (mt: string) => `CASE ${mt} WHEN 'EXACT' THEN 'exact' WHEN 'PHRASE' THEN 'phrase' WHEN 'BROAD' THEN 'broad' WHEN 'TARGETING_EXPRESSION' THEN 'product' WHEN 'TARGETING_EXPRESSION_PREDEFINED' THEN 'auto' ELSE 'other' END`

