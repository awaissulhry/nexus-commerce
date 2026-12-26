/**
 * ads-products.ts — the page Products: what is true of each product whatever shops a person looks at: its stage in the ads strategy,
 * what is left of one piece, its stock by size and colour, and its next step. The sales and the cost of its ads come from the Ad
 * Manager (level products), because they follow the chosen places.
 *
 * A number nobody read is null, never 0.
 */
import type { AdsPiece } from './ads-left.js'

/** The goal of the ads strategy at the product: the stage of its playbook. In the order of a product's life. */
export const ADS_STAGES = ['LAUNCH', 'GROW', 'PROFIT', 'DEFEND', 'CLEAR_STOCK'] as const
export type AdsStage = (typeof ADS_STAGES)[number]
export const isAdsStage = (v: unknown): v is AdsStage => (ADS_STAGES as readonly unknown[]).includes(v)

/** `today`: the tax is left in the price, as it always was. `without_tax`: it is taken off. */
export type AdsLimitInForce = 'today' | 'without_tax'
export interface AdsProductStageAt { market: string; stage: AdsStage | null; /** Percent; the target ACoS a person set for this product. */ targetAcosPct: number | null }
export interface AdsProductSize { name: string; units: number; /** Its part of the pieces sold in 12 months, 0 to 100; null: nothing sold. */ sharePct: number | null }
export interface AdsProductColour { name: string; sizes: AdsProductSize[] }

/** What a person should do next, the most urgent first. `n`: pieces, days or products, as the kind says. */
export const ADS_PRODUCT_STEPS = ['sold_out', 'cost', 'ends_soon', 'sizes', 'stage', 'old_stock', 'no_ads'] as const
export type AdsProductStepKind = (typeof ADS_PRODUCT_STEPS)[number]
export interface AdsProductStep { kind: AdsProductStepKind; n: number | null; /** A date, a colour, a stage. */ what: string | null }

export interface AdsProductFacts {
  id: string
  category: string | null
  stages: AdsProductStageAt[]
  /** Of the market it sells most in, from its own orders of 90 days; without an order from its price and its cost. */
  piece: AdsPiece & { market: string | null; currency: string; /** Percent of a sale that is left for ads when the tax stays in the price. */ todayPct: number | null; /** Which of the two numbers the engines use. */ inForce: AdsLimitInForce; from: 'orders' | 'price' }
  /** Sizes and colours without a cost. */
  costMissing: number
  stock: { units: number; days: number | null; atAmazon: number | null; next: { day: string; units: number } | null; /** Over 180 days at Amazon. */ old: number | null } | null
  /** Of 100 buyers so many find their size; null: nobody knows what sells. */
  servedPct: number | null
  colours: AdsProductColour[]
  stars: { avg: number; n: number } | null
  /** Pieces that came back of 100 sold in 12 months; null: not known. */
  returnsPct: number | null
  steps: AdsProductStep[]
}
export interface AdsProductBoard { at: string; products: AdsProductFacts[]; unread: string[] }

/** GET /advertising/products/costs — sizes and colours without a cost. `nearCents`: the middle cost of the other sizes of the same product, a hint that is never saved by itself. */
export interface AdsProductCost { id: string; sku: string; size: string | null; colour: string | null; product: { id: string; name: string }; nearCents: number | null }
export interface AdsProductCosts { lines: AdsProductCost[]; total: number }

// ── one product ──────────────────────────────────────────────────────────────

/** One line of "when does it move on": what must be true, and the number of now. `met` null: nobody knows. */
export interface AdsStageLine { metric: 'daysInPhase' | 'adOrders' | 'acosToTargetPct' | 'ordersChangePct' | 'sellableUnits'; op: 'gte' | 'lte'; value: number; windowDays: number | null; now: number | null; met: boolean | null }
/** What Nexus does in a stage: the numbers of the playbook of this product, or those it starts with. */
export interface AdsStageDoes {
  stage: AdsStage
  /** Percent. The target of this product in the stage; null: not known before a playbook is made. */
  targetAcosPct: number | null
  keywordAfterOrders: number | null
  blockAfterClicks: number | null
  topOfSearch: 'on' | 'light' | 'off'
  /** Campaigns that look for new words: normal bids, the lowest bid, more money. */
  research: 'normal' | 'low' | 'more'
  looks: 'daily' | 'weekly' | 'off'
}
export interface AdsProductPlanAt {
  market: string
  stage: AdsStage | null
  targetAcosPct: number | null
  since: string | null
  days: number | null
  /** Days until Nexus may propose another one. */
  heldDays: number
  /** The rules that lead on; `to` 'ask': a person decides. */
  next: Array<{ to: AdsStage | 'ask'; met: boolean; lines: AdsStageLine[] }>
  /** The stage it is ready for now. */
  ready: AdsStage | null
  /** A playbook exists for this product: its own numbers. Else the numbers that a playbook starts with. */
  playbook: boolean
  does: AdsStageDoes[]
}
/** A light before the ads start. `unknown` is no fault and no pass. */
export type AdsLightState = 'ok' | 'look' | 'no' | 'unknown'
export interface AdsProductLight { id: 'stock' | 'buybox' | 'cost' | 'stars' | 'photos' | 'page'; state: AdsLightState; n: number | null; of: number | null }
export interface AdsProductPlan { id: string; name: string; markets: AdsProductPlanAt[]; lights: AdsProductLight[]; /** Campaigns that Nexus may change by itself. */ allowed: { n: number; of: number } | null; unread: string[] }

export interface AdsProductPieceAt { channel: 'AMAZON' | 'EBAY'; market: string; currency: string; pieces: number; from: 'orders' | 'listing'; piece: AdsPiece; todayPct: number | null; inForce: AdsLimitInForce }
export interface AdsProductMoney { id: string; places: AdsProductPieceAt[]; costMissing: number }

export interface AdsProductStock {
  id: string; units: number | null; perDay: number | null; days: number | null; atAmazon: number | null; here: number | null
  arrivals: Array<{ day: string; units: number; late: boolean }>
  /** Pieces at Amazon by age; null: no report. */
  ages: { to90: number; to180: number; over180: number; at: string } | null
  soldOut: Array<{ sku: string; from: string; to: string | null }>
  /** Chosen in Commerce: whom buyers take instead. */
  sisters: Array<{ id: string; name: string; sharePct: number; days: number | null }>
  unread: string[]
}
export interface AdsProductSizeBack { colour: string | null; size: string | null; sold: number; back: number; pct: number | null; /** Of its returns. */ small: number; large: number }
export interface AdsProductSizes { id: string; /** Of 100 sold of this category in 12 months. */ normalPct: number | null; sizes: AdsProductSizeBack[]; /** Ad groups of Amazon by colour: `own` hold only this colour. */ groups: Array<{ colour: string; own: number; shared: number }>; unread: string[] }

export interface AdsProductWord { word: string; volume: number; seenPct: number | null; clickedPct: number | null; boughtPct: number | null; orders: number; clicks: number; /** null: this person may not see money. */ spendCents: number | null; salesCents: number | null; hasKeyword: boolean }
export interface AdsProductWords { id: string; market: string; currency: string; week: string | null; words: AdsProductWord[]; total: number; /** Ad groups that also hold other products: their searches belong to nobody here, so they are left out. */ sharedGroups: number; unread: string[] }

export type AdsHappenedKind = 'ads' | 'price' | 'stock' | 'photo' | 'stage'
/** One line of the history. `n`: how many of the same kind at that minute. */
export interface AdsHappened { id: string; at: string; kind: AdsHappenedKind; what: string; name: string | null; market: string | null; before: string | null; after: string | null; currency: string | null; unit: 'money' | 'range' | 'percent' | 'word'; by: string | null; maker: string | null; n: number; campaignId: string | null; help: 'better' | 'same' | 'worse' | 'early' | null }
export interface AdsProductHistory { id: string; from: string; to: string; lines: AdsHappened[]; total: number; unread: string[] }

// ── why did it change ────────────────────────────────────────────────────────
export type AdsCauseKind = 'price' | 'stock' | 'photo' | 'bids' | 'buybox' | 'visits' | 'season'
/** main: most likely · also: may have a part in it · no: looked at, not the cause · blind: could not look. */
export type AdsCauseRole = 'main' | 'also' | 'no' | 'blind'
/** `n`, `from`, `to`: the numbers of the sentence; what they are, the kind says. */
export interface AdsCause { kind: AdsCauseKind; role: AdsCauseRole; n: number | null; from: number | null; to: number | null; what: string | null; since: string | null; currency: string | null }
/** GET /advertising/products/why?id= — the last 7 days with sales against the 14 before, in pieces on Amazon. It puts days side by side: a cause is likely, never sure. */
export interface AdsProductWhy {
  id: string; name: string
  now: { from: string; to: string; perDay: number }
  before: { from: string; to: string; perDay: number }
  /** Percent; null: nothing sold before. */
  changePct: number | null
  /** Too few pieces to say anything. */
  few: boolean
  days: Array<{ date: string; units: number }>
  causes: AdsCause[]
}
