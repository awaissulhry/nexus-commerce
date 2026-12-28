/**
 * ads-brain.ts — what the page "Nexus Brain" reads (GET /api/advertising/automation/brain/page): every product with the Brain, what each
 * of its parts may do there, and who stopped what. The API answers with these types and the web reads them.
 */

/** The parts of the table. `bids` is the only one that works on campaigns the Brain was let into. */
export const ADS_BRAIN_PARTS = ['bids', 'budgets', 'negatives', 'harvest', 'state', 'hours', 'placements', 'structure'] as const
export type AdsBrainPart = (typeof ADS_BRAIN_PARTS)[number]
/** The parts that stand only in the window of a product. They can work alone too, so what counts "alone" counts them. */
export const ADS_BRAIN_MORE = ['portfolioCap', 'adGroupBids', 'biddingStrategy', 'offAmazon'] as const
export type AdsBrainMore = (typeof ADS_BRAIN_MORE)[number]
export type AdsBrainStep = 'OFF' | 'WATCH' | 'ASK' | 'AUTO'

/** Who stopped a part, when and where: `everywhere`: for every product (of the market, or of all). */
export interface AdsBrainStop { by: string; at: string; why: string | null; market: string | null; everywhere: boolean }
export interface AdsBrainPartNow {
  /** What is set. */
  step: AdsBrainStep
  /** What it does now: a stop, a lock, a campaign left out or the server can hold it below its step. */
  does: AdsBrainStep
  /** Why it does less than its step; null: it does what is set. */
  held: 'stopped' | 'locked' | 'left_out' | 'server' | null
  stop: AdsBrainStop | null
  /** Who set it and when; null: nobody, it is the start. */
  by: string | null
  at: string | null
  /** The steps the server takes today. */
  may: AdsBrainStep[]
}
export interface AdsBrainProduct {
  /** `<product>|IT`. */
  id: string
  productId: string
  market: string
  name: string
  sku: string
  imageUrl: string | null
  /** The product is with the Brain; false: only some of its campaigns are, one by one. */
  enrolled: boolean
  campaigns: number
  /** The campaigns whose bids the Brain sets, and the ones it shares with other products (never the Brain's). */
  live: number
  shared: number
  parts: Record<AdsBrainPart | AdsBrainMore, AdsBrainPartNow>
  /** Questions of the Brain that wait for a person. */
  waiting: number
}
export interface AdsBrainPageAnswer {
  /** The switch on the server: `watch`: whatever is set, nothing is sent. */
  server: 'off' | 'watch' | 'on'
  products: AdsBrainProduct[]
  /** Campaigns of several products whose bids the Brain sets, one by one: no product speaks for them. */
  sharedLive: number
  /** Stops for every product. */
  stops: Array<AdsBrainStop & { part: AdsBrainPart | AdsBrainMore }>
  unread: string[]
}

export const ADS_BRAIN_STEP: Readonly<Record<string, AdsBrainStep>> = { OFF: 'OFF', OBSERVE: 'WATCH', PROPOSE: 'ASK', AUTO: 'AUTO' }
/** The word the server takes for a step. */
export const ADS_BRAIN_LEVEL: Readonly<Record<AdsBrainStep, string>> = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }
