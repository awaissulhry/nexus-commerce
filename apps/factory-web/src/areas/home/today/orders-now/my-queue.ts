import type { ApiClient } from '../../../../lib/api/client'
import { fetchToday } from '../api'
import { TODAY_INCLUDE, type TodayAnswer, type TodayItem } from '../model'
import { doesOrderActs, readsTodayQueue } from './model'

/**
 * What only THIS person can solve beside the orders' own acts: what they are asked to decide, their tasks, and where somebody named them. The
 * alerts are everybody's: they are counted, with the door to their list. But where a person was hurt (`first`) is a row, before everything: an
 * accident to read, the hours of the report to INAIL, a call without a report.
 */
/** A paid deposit whose invoice cannot be made: the law counts its days, so it is a row of who makes invoices, not one of the counted alerts. */
export const isDepositWait = (item: Pick<TodayItem, 'kind' | 'key'>): boolean => item.kind === 'INVOICE_TO_ISSUE' && item.key.includes(':deposit:')
export const MINE = ['APPROVAL', 'TASK', 'MENTION'] as const

export interface MyQueue {
  readonly items: readonly TodayItem[]
  /** The rows of `items` that stand before every other row of the page. */
  readonly first: ReadonlySet<string>
  /** There are more than these: the door to the whole list. */
  readonly more: boolean
  readonly alerts: number
  /** So many of them are urgent: the line says it, so nothing red hides behind a quiet word. */
  readonly urgent: number
}

/** The alerts for everybody who sees the thing. Where a person was hurt is a row of the reader: it is not counted here a second time. */
export const alertsOf = (answer: Pick<TodayAnswer, 'counts' | 'first'>): number => Math.max(0, (answer.counts.tiles.find((tile) => tile.tile === 'ALERT')?.count ?? 0) - answer.first.length)

/**
 * How many of a list's rows are "for everybody": none for who does none of the orders' acts, because on Today their "Needs you" holds the alerts
 * too (readsTodayQueue): the same number has to stand on both pages.
 */
export const forAllOf = (answer: Pick<TodayAnswer, 'counts' | 'first'>, permissions: readonly string[]): number => (readsTodayQueue(permissions.includes('orders.view') && doesOrderActs(permissions)) ? 0 : alertsOf(answer))

export const queueOf = (answers: readonly Pick<TodayAnswer, 'items' | 'nextCursor' | 'counts' | 'first'>[], deposits: readonly TodayItem[] = []): MyQueue => {
  const items = new Map<string, TodayItem>()
  for (const answer of answers) for (const item of answer.first) items.set(item.key, item)
  const first = new Set(items.keys())
  for (const answer of answers) for (const item of answer.items) if ((MINE as readonly string[]).includes(item.category)) items.set(item.key, item)
  for (const item of deposits) items.set(item.key, item)
  return {
    items: [...items.values()],
    first,
    more: answers.some((answer) => answer.nextCursor !== null),
    alerts: Math.max(0, ...answers.map((answer) => alertsOf(answer) - deposits.length)),
    urgent: Math.max(0, ...answers.map((answer) => (answer.counts.urgentAlerts ?? 0) - deposits.filter((item) => item.severity === 'HIGH').length)),
  }
}

export const readMyQueue = async (api: ApiClient, signal?: AbortSignal): Promise<MyQueue> => {
  const [invoices, ...answers] = await Promise.all([fetchToday(api, { kind: 'INVOICE_TO_ISSUE', include: TODAY_INCLUDE }, signal), ...MINE.map((category) => fetchToday(api, { category, include: TODAY_INCLUDE }, signal))])
  return queueOf(answers, invoices!.items.filter(isDepositWait))
}
