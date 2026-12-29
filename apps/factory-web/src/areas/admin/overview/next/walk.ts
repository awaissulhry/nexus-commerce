import { ONE_MORE, POINT_IDS, roadOpen, type PointAction, type PointId, type ReadyLists } from '../model'

/**
 * The walk through "Get the factory ready": the point a person went to from the list, so that its page can say "done" and lead to the next
 * one, without the way back. Kept in this tab, for this company, until the list is opened again or the line is closed.
 */
const KEY = 'nexus-ready-point'

/** The tab's own memory; null where the browser gives none: then there is no line, and the list is one press away as before. */
export const walkMemory = (): Storage | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
type Memory = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null

/** The point, and the page its button opened. */
export interface Kept {
  readonly id: PointId
  readonly href: string
}

export function keepPoint(memory: Memory, prefix: string, { id, href }: Kept): void {
  try {
    memory?.setItem(KEY, JSON.stringify([prefix, id, href]))
  } catch {
    // A full memory: no line.
  }
}
export const forgetPoint = (memory: Memory): void => memory?.removeItem(KEY)
export function keptPoint(memory: Memory, prefix: string): Kept | null {
  try {
    const [of, id, href] = JSON.parse(memory?.getItem(KEY) ?? '[]') as string[]
    const point = POINT_IDS.find((each) => each === id)
    return of === prefix && point && href ? { id: point, href } : null
  } catch {
    return null
  }
}

/**
 * The page this person stands on is the one the next step opens: no press leads there. The page of a new order is one page, with a draft in its
 * address or not yet; the other pages are another place when their address asks for another part (`?tab=`).
 */
export const isHere = (step: { readonly id: PointId; readonly href: string }, here: { readonly pathname: string; readonly search: string }): boolean => {
  const [path, query = ''] = step.href.split('#')[0]!.split('?')
  if (path !== here.pathname) return false
  const now = new URLSearchParams(here.search)
  return step.id === 'firstOrder' || [...new URLSearchParams(query)].every(([key, value]) => now.get(key) === value)
}

/** Where it goes on: the page of the next point, the list (the next one is answered there, or somebody else does it), or nothing is left. */
export type NextStep = { readonly kind: 'point' | 'more'; readonly id: PointId; readonly href: string; readonly press?: PointAction } | { readonly kind: 'list' } | { readonly kind: 'all'; /** What stands on Later: not everything is done. */ readonly later: number }

/** A printed basket waits for hands: somebody of the floor with a badge, a tablet to scan it on, a team. */
export const HANDS: readonly PointId[] = ['people', 'device', 'team']

/**
 * The next point after this one: the short road to the first basket first, then who works on it, then the lists in their order, then from the start; null: this one is
 * not done yet (or cannot be read). `more`: what was begun is there, and one more thing of it is asked: the second list of sizes to look at, the
 * certificate of the product that was just made. What was put on Later is not asked.
 */
export function nextAfter(lists: ReadyLists, { id, href }: Kept): NextStep | null {
  const road = roadOpen(lists) ? lists.road : []
  const all = [...road, ...[...lists.order, ...lists.floor].filter((point) => point.state !== 'off')]
  const at = all.findIndex((point) => point.id === id)
  const here = all[at] ?? lists.road.find((point) => point.id === id)
  if (here?.action && ONE_MORE.includes(here.action.label) && here.action.href !== href) return { kind: 'more', id, href: here.action.href, press: here.action.label }
  if (here?.state !== 'done') return null
  const printed = lists.road.some((point) => point.id === 'print' && point.state === 'done')
  const hands = printed ? HANDS.flatMap((hand) => all.filter((point) => point.id === hand && point.action)) : []
  const left = [...road, ...hands, ...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))].filter((point) => point.state !== 'done')
  if (left.length === 0) return { kind: 'all', later: lists.aside.length }
  const next = left.find((point) => point.state === 'open' || point.state === 'waiting')
  if (!next?.action) return { kind: 'list' }
  // What is begun is not named like a new thing: the product is there, its certificate is what comes next.
  return { kind: 'point', id: next.id, href: next.action.href, ...(ONE_MORE.includes(next.action.label) ? { press: next.action.label } : {}) }
}
