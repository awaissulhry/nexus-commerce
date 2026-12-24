import { POINT_IDS, type PointId, type ReadyLists } from '../model'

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

/** Where it goes on: the page of the next point, the list (the next one is answered there, or somebody else does it), or nothing is left. */
export type NextStep = { readonly kind: 'point' | 'more'; readonly id: PointId; readonly href: string } | { readonly kind: 'list' } | { readonly kind: 'all' }

/**
 * The next point after this one in the order of the lists, then from the start; null: this one is not done yet (or cannot be read). `more`: a
 * thing of it was looked at, and it asks to look at another one (the second list of sizes).
 */
export function nextAfter(lists: ReadyLists, { id, href }: Kept): NextStep | null {
  const all = [...lists.order, ...lists.floor].filter((point) => point.state !== 'off')
  const at = all.findIndex((point) => point.id === id)
  const here = all[at]
  if (here?.action?.label === 'look' && here.action.href !== href) return { kind: 'more', id, href: here.action.href }
  if (here?.state !== 'done') return null
  const left = [...all.slice(at + 1), ...all.slice(0, at)].filter((point) => point.state !== 'done')
  if (left.length === 0) return { kind: 'all' }
  const next = left.find((point) => point.state === 'open' || point.state === 'waiting')
  return next?.action ? { kind: 'point', id: next.id, href: next.action.href } : { kind: 'list' }
}
