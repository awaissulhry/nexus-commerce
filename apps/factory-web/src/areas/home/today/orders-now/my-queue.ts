import type { ApiClient } from '../../../../lib/api/client'
import { fetchToday } from '../api'
import { TODAY_INCLUDE, type TodayAnswer, type TodayItem } from '../model'

/**
 * What only THIS person can solve beside the orders' own acts: what they are asked to decide, their tasks, and where somebody named them. The
 * alerts are everybody's: they are counted, with the door to their list.
 */
export const MINE = ['APPROVAL', 'TASK', 'MENTION'] as const

export interface MyQueue {
  readonly items: readonly TodayItem[]
  /** There are more than these: the door to the whole list. */
  readonly more: boolean
  readonly alerts: number
}

export const queueOf = (answers: readonly Pick<TodayAnswer, 'items' | 'nextCursor' | 'counts'>[]): MyQueue => {
  const items = new Map<string, TodayItem>()
  for (const answer of answers) for (const item of answer.items) if ((MINE as readonly string[]).includes(item.category)) items.set(item.key, item)
  return {
    items: [...items.values()],
    more: answers.some((answer) => answer.nextCursor !== null),
    alerts: Math.max(0, ...answers.map((answer) => answer.counts.tiles.find((tile) => tile.tile === 'ALERT')?.count ?? 0)),
  }
}

export const readMyQueue = async (api: ApiClient, signal?: AbortSignal): Promise<MyQueue> => queueOf(await Promise.all(MINE.map((category) => fetchToday(api, { category, include: TODAY_INCLUDE }, signal))))
