/** What the questions of a button for many orders say, from the server's own reasons (`act.askBefore`). Nothing here decides who waits. Pure. */
import type { AskAnswer, MarkedShipped } from '../_window/acts'
import { plural } from '../_lib/words'

/** One order, or one chat, that a button for many stops at. `can: false` = the press cannot do it, whatever a person says. */
export interface WaitLine { id: string; number?: string; name?: string; buyer?: string | null; why: string; can?: boolean }

/** "Release": null = nobody has to look, so the press goes on at once. `rest` = the ids without the ones that wait; null = nothing else would be released. */
export function releaseQuestion(asks: AskAnswer, ids: readonly string[]): { title: string; note: string; lines: WaitLine[]; rest: string[] | null; yes: string } | null {
  const { lines } = asks
  if (!lines.length) return null
  const wait = new Set(lines.map((line) => line.id))
  return asks.go.length
    ? { title: `${lines.length} of these orders ${lines.length === 1 ? 'waits' : 'wait'} for a person`, note: `Released, a parcel can leave. “Leave them out” releases only the other ${asks.go.length === 1 ? 'one' : asks.go.length}.`, lines, rest: ids.filter((id) => !wait.has(id)), yes: 'Take them along' }
    : { title: `Release ${plural(lines.length, 'order')}?`, note: 'Released, a parcel can leave. Read the reason first.', lines, rest: null, yes: 'Release' }
}

export const shippedTitle = (count: number): string => (count ? `Mark ${plural(count, 'order')} as shipped?` : 'No order is picked')
/** What a person must know beside the list. */
export function shippedNotes({ lines, closed, stockKnown }: AskAnswer): string[] {
  const may = lines.filter((line) => line.can).length, never = lines.length - may
  return [
    !stockKnown && 'The stock could not be read: look yourself if the goods are here.',
    closed > 0 && `${plural(closed, 'order')} ${closed === 1 ? 'has left already or is' : 'have left already or are'} cancelled: nothing changes there.`,
    may > 0 ? `${plural(lines.length, 'order')} ${lines.length === 1 ? 'stays' : 'stay'} out. Tick one to mark it all the same.${never ? ' A grey one cannot be marked now.' : ''}` : never > 0 && `${plural(never, 'order')} cannot be marked now.`,
  ].filter((words): words is string => !!words)
}
/** The ones a person can tick stand first. */
export const tickableFirst = <T extends WaitLine>(lines: readonly T[]): T[] => [...lines.filter((line) => line.can !== false), ...lines.filter((line) => line.can === false)]
/** After the press: the orders that were not marked, and the ones whose pieces Nexus did not take out of the stock. Empty = all went well. */
export function afterShipped({ refused, untaken }: Pick<MarkedShipped, 'updated' | 'refused' | 'untaken'>, nameOf: (id: string) => { number: string; buyer: string | null }): WaitLine[] {
  const ids = (list: ReadonlyArray<{ orderId: string }>) => [...new Set(list.map((one) => one.orderId))]
  return [
    ...ids(refused).map((id) => ({ id, ...nameOf(id), why: `Not marked. ${refused.filter((one) => one.orderId === id).map((one) => one.reason).join(' ')}` })),
    ...ids(untaken).map((id) => ({ id, ...nameOf(id), why: `Marked, but the stock did not go down: ${untaken.filter((one) => one.orderId === id).map((one) => (one.sku ? `${one.units} × ${one.sku}` : plural(one.units, 'piece'))).join(', ')}. Nexus held none for it, so count them.` })),
  ]
}
