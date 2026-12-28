/**
 * Outbound — an order that a person must look at first: "The buyer wants size 43, not 42", "The buyer pressed Cancel on eBay". The server
 * gives the reason with the row (`askFirst`; apps/api services/fulfillment/ask-first.ts), a page never works it out.
 *
 * Nothing is refused because of it. A button for many leaves such an order out until a person ticks it, and its reason stands in its row.
 */
import { NOT_PAID_QUESTION } from '@nexus/shared/orders'

export interface MayAsk { id: string; /** Why a person must look at the order first. */ askFirst?: string }

/**
 * The ticks after a press, or null: as they were pressed. `head`: the box in the head. It takes every row that can go and leaves the others;
 * pressed again it takes all ticks away. A range (Shift+click) leaves them out as well. One press on a row's own box always counts.
 */
export function ticksAfterPress(rows: readonly MayAsk[], before: ReadonlySet<string>, now: ReadonlySet<string>, head: boolean): Set<string> | null {
  const asks = new Set(rows.filter((r) => r.askFirst).map((r) => r.id))
  const added = [...now].filter((id) => !before.has(id))
  if (asks.size === 0 || added.length === 0) return null
  // Only such rows were left to tick: every row that can go has its tick already.
  if (head && added.every((id) => asks.has(id))) return new Set()
  if ((!head && added.length === 1) || !added.some((id) => asks.has(id))) return null
  return new Set([...now].filter((id) => before.has(id) || !asks.has(id)))
}

/** Ticked rows whose reason came after the tick: the person ticked an order that could go. `known`: the rows that had a reason before. */
export const lateAsks = (rows: readonly MayAsk[], ticked: ReadonlySet<string>, known: ReadonlySet<string>): string[] =>
  rows.filter((r) => r.askFirst && ticked.has(r.id) && !known.has(r.id)).map((r) => r.id)

/** "3 more wait for you first", beside what a button for many takes. */
export const waitForYou = (n: number): string | null => (n > 0 ? `${n} more ${n === 1 ? 'waits' : 'wait'} for you first` : null)

/** One order in the question before a press that takes many (`_ui/CountConfirm`): its number, and why it waits. */
export interface AskRow { id: string; ref: string; why: string }
/** What a press for many takes at once (`rest`), and the orders it asks about first. */
export function splitAsks<T extends { askFirst?: string }>(list: readonly T[], of: (row: T) => { id: string; ref: string }): { rows: AskRow[]; rest: T[] } {
  return { rows: list.flatMap((row) => (row.askFirst ? [{ ...of(row), why: row.askFirst }] : [])), rest: list.filter((row) => !row.askFirst) }
}

/** In a list of labels to buy: this one starts without its tick. A tick is the person's yes. */
export const startsWithoutTick = (rate: { notPaid?: true; askFirst?: string } | undefined): boolean => !!(rate?.notPaid || rate?.askFirst)

/** Where there is no list with ticks (the pack station): one question before the label, for the design system's confirm. */
export function askFirstAsk(ref: string | null, why: string, notPaid = false) {
  return {
    level: 'confirm' as const,
    title: ref ? `Look at order ${ref} first` : 'Look at this order first',
    consequences: [`${why}.`, ...(notPaid ? [NOT_PAID_QUESTION.words] : [])],
    confirmLabel: NOT_PAID_QUESTION.yes,
  }
}
