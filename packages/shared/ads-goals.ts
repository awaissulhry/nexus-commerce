/**
 * ads-goals.ts — what the page "AI Advertising" reads (GET /api/advertising/ai-goals/page): every goal with its numbers in the days asked for, the
 * plans of Nexus that belong to no goal, and the days of all of them together. The API answers with these types and the web reads them.
 *
 * Money is in cents of the line's currency and never added over two currencies; a money key is absent when this person may not see it.
 */

/** Off, Ask me, or alone. "Watch" does not exist for a goal yet. */
import type { AdsTaxPair } from './ads-places.js'

export type AdsGoalMode = 'OFF' | 'ASK' | 'AUTO'
/** draft: written and not started. part: some of its campaigns were not made. */
export type AdsGoalState = 'draft' | 'part' | 'runs' | 'archived'
export interface AdsGoalNumbers { spendCents?: number; salesCents?: number; acosPct?: number | null; orders: number; clicks: number; views: number }
export interface AdsGoalRule { id: string; does: 'harvest' | 'negate'; name: string; on: boolean; /** It works without a question. */ alone: boolean }
export interface AdsGoalLine {
  id: string
  /** Null: it was never started, or its plan is gone. */
  planId: string | null
  name: string
  /** ROAS, SALES, IMPRESSION, LIQUIDATE, RANK, as stored. */
  aim: string
  market: string | null
  currency: string
  state: AdsGoalState
  product: { name: string; imageUrl: string | null }
  products: number
  mode: AdsGoalMode
  /** What it built and what of it is there. `state`: on, paused or archived at Amazon. */
  campaigns: Array<{ id: string; role: string; name: string; state: 'on' | 'paused' | 'archived'; budgetCents?: number; /** Amazon has it. */ there: boolean; numbers: AdsGoalNumbers }>
  /** How many campaigns belong to this goal; more than `campaigns` when some were not made. */
  planned: number
  rules: AdsGoalRule[]
  /** The day budgets of its running campaigns together, and the one number written in the goal. */
  budget: { nowCents?: number; goalCents?: number; shared: boolean; /** Used on the last day with numbers. */ usedPct: number | null }
  /** The target a person wrote; null: none, and Nexus works with 30. `factor`: this aim works at so many times the target. */
  targetPct: number | null
  factor: number
  minBidCents?: number | null
  maxBidCents?: number | null
  /** The most one look may change a bid, in percent. */
  stepPct: number
  numbers: AdsGoalNumbers
  /** The part of a sale that is left before ads, 0 to 1; null: the cost of its products is not known. And what the ads left after their cost. */
  earns?: number | null
  /** The same with the tax in the price and without it; not there while the tax is not known. */
  earnsTax?: AdsTaxPair
  earnedCents?: number | null
  startedAt: string | null
  createdAt: string
  lastLookAt: string | null
  /** Changes made in 7 days, with your yes or alone. */
  changes7d: number
  /** Before "Auto": the test of the server, and how far this goal is. */
  test: { days: number; ofDays: number; looks: number; ofLooks: number; done: number; ofDone: number } | null
}
/** A plan of the Super Wizard or of Claude that no goal names. It can work alone too, so it stands on the page. */
export interface AdsGoalPlan { planId: string; name: string; market: string; currency: string; mode: AdsGoalMode; campaigns: number; lastLookAt: string | null; changes7d: number; /** The most all its budgets may be in a day; null: no limit was written. */ dayLimitCents?: number | null }
export interface AdsGoalsAnswer {
  window: { from: string; to: string; days: number }
  goals: AdsGoalLine[]
  plans: AdsGoalPlan[]
  /** Rules that were made for a goal or a plan and that none of them names any more: they are on, and no "Off" of a goal reaches them. */
  lost?: AdsGoalRule[]
  /** One line for each currency, the largest cost first. */
  totals: Array<{ currency: string; now: AdsGoalNumbers; before: AdsGoalNumbers }>
  days: Array<{ day: string; currency: string; /** One goal; the days of all together are their sum. */ goalId: string; spendCents?: number; salesCents?: number; orders: number; clicks: number }>
  /** The newest day whose numbers are in. */
  through: string | null
  archived: number
  /** `asks`: whatever stands on Auto asks first, because the account's switch says so. `stopped`: nothing is sent. */
  account: 'alone' | 'asks' | 'stopped' | null
}
export interface AdsGoalGone { id: string; name: string; aim: string; market: string | null; campaigns: number; archivedAt: string }
