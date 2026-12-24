/**
 * Today — "What needs me, and how is business?" One line for each kind of work, with the number of the area it comes from: the
 * same number as in the menu and on that page. A part that could not be read says so; it is never 0. Types and words.
 */
import type { Tone } from './messages.js'
import type { OrderRow } from './orders.js'

export const TODAY_LINES = ['ship', 'waits', 'messages', 'signins', 'channels', 'returns', 'prices', 'buy', 'suppliers', 'approvals', 'reviews', 'tracking'] as const
export type TodayLineId = (typeof TODAY_LINES)[number]
export interface TodayExample { words: string; detail: string | null; tone: Tone; href: string; at: string | null }
export interface TodayLine {
  id: TodayLineId
  /** "Orders to ship today". */
  label: string
  /** OPEN: somebody has to do something. NOT_READ: the count is not known now. NO_RIGHT: this person may not see it. */
  state: 'OPEN' | 'NOT_READ' | 'NO_RIGHT'
  count: number | null
  tone: Tone
  /** "2 are late. 13 can get their label now"; or why it was not read. */
  words: string
  /** The worst one or two, in words. */
  examples: TodayExample[]
  button: { label: string; href: string } | null
}
export interface TodayView {
  readAt: string
  /** Most urgent first. */
  lines: TodayLine[]
  /** What was looked at and needs nobody: "returns", "tracking numbers". */
  allGood: string[]
  /** The first waiting orders, as the rows of Needs you; null = they could not be read, or this person may not see orders. */
  waiting: OrderRow[] | null
  /** What comes in the next 7 days, soonest first. */
  week: Array<{ day: string; words: string; href: string }>
}

export interface SalesDay { day: string; /** Euro cents without VAT. */ sales: number; orders: number }
export interface TodaySales {
  readAt: string
  timeZone: string
  today: { sales: number; orders: number }
  yesterday: { sales: number; orders: number }
  month: { sales: number; orders: number }
  /** null = this person may not see money, or nothing sold has a known cost. */
  profit: { month: number; margin: number | null } | null
  seesMoney: boolean
  /** Sizes that sold this month without a known cost: they are in no profit. */
  withoutCost: number
  /** The last 14 days with today. */
  days: SalesDay[]
}
export interface TodayChannel { id: string; channel: string; name: string; account: string | null; state: 'OK' | 'SIGN_IN' | 'PROBLEM'; words: string; tone: Tone; today: { sales: number; orders: number } | null; button: { label: string; href: string } | null }

/** The parts a person can hide or move on Today. */
export const TODAY_PARTS = ['needs', 'sales', 'channels', 'week', 'happened'] as const
export type TodayPart = (typeof TODAY_PARTS)[number]
export const TODAY_PART_LABELS: Record<TodayPart, string> = { needs: 'Needs you', sales: 'Sales', channels: 'Channels', week: 'Next 7 days', happened: 'What happened' }
export interface TodayLayout { order: TodayPart[]; hidden: TodayPart[] }
