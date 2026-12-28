/**
 * "Hold", in words: when it can end, why the press is grey, and what it costs at Amazon. Pure; HoldWindow.tsx draws it, for Orders and for
 * the Ship queue. The queue's orders have no parcel yet, so each one ends by its own ship-by time (`holdPlan`).
 */
import type { OrderRow } from '@nexus/shared/orders'
import { waitChoices } from '../../fulfillment/outbound/_order/orderModalModel'

export const HOLD_REASONS = ['Wait for the size', 'Wait for the address', 'Wait for stock', 'Check the buyer', 'Another reason'] as const
/** "When I release it". */
export const NO_END = 'open'

const isLate = (shipBy: string | null | undefined, now: Date): boolean => !!shipBy && Date.parse(shipBy) < now.getTime()
/** "Today 15:00, 2 h before ship-by", "Tomorrow 09:00", "In 4 hours, today 13:10". */
const endWords = (e: { id: string; when: string }) => (e.id === 'latest' ? `${e.when}, 2 h before ship-by` : e.id === '4h' ? `In 4 hours: ${e.when}` : e.when)

export interface HoldEnd { value: string; label: string; until: string | null; heldReason?: string }
/**
 * When the hold can end. Without a parcel only a time can end it, before the ship-by time; but an order that is late already has no such time
 * left, so it is held until a person releases it (api order-wait.ts UNTIL_RELEASED). `held`: why nothing can be chosen, within the last 2 hours.
 */
export function holdEnds(shipBy: string | null, noParcel: boolean, now: Date): { ends: HoldEnd[]; first: string; held: string | null } {
  const times = waitChoices(shipBy, now)
  const timeOnly = noParcel && !isLate(shipBy, now)
  return {
    ends: [...times.map((e) => ({ value: e.id, label: endWords(e), until: e.until })), { value: NO_END, label: 'When I release it', until: null, ...(timeOnly ? { heldReason: 'There is no parcel yet: choose a time' } : {}) }],
    first: times[0]?.id ?? NO_END,
    held: timeOnly && !times.length ? 'It must ship within 2 hours: there is no time left to wait' : null,
  }
}

// ── Several orders without a parcel (Outbound › Ship queue) ─────────

export interface BareOrder { id: string; number: string; channel: string; shipBy: string | null; /** Why its parcel stands still already (the row's `wait`). */ wait?: { kind: string; reason: string } | null }
export interface HoldPlan {
  /** A time ends the hold, at the latest 2 hours before the order's own ship-by. */
  timed: BareOrder[]
  /** Late already: only Release ends it. */
  open: BareOrder[]
  /** Nobody can hold these; why. */
  stay: Array<{ id: string; number: string; why: string }>
}
const EACH = 2 * 3_600_000
/** These stand still already, and a hold would say nothing new or is refused: a cancel or a size at the channel, a blocked buyer, a hold. */
const STANDS = new Set(['CANCEL', 'CHANGE', 'BLOCKED', 'HOLD', 'UNTIL_RELEASED'])
const bare = (words: string) => words.trim().replace(/[.\s]+$/, '')
/** What a hold does to each of them, before the press. The server looks again and may still refuse one. */
export function holdPlan(orders: readonly BareOrder[], now: Date): HoldPlan {
  const plan: HoldPlan = { timed: [], open: [], stay: [] }
  for (const order of orders) {
    const stay = (why: string) => plan.stay.push({ id: order.id, number: order.number, why })
    if (order.wait && STANDS.has(order.wait.kind)) stay(order.wait.kind === 'HOLD' || order.wait.kind === 'UNTIL_RELEASED' ? 'On hold already' : bare(order.wait.reason))
    else if (!order.shipBy) stay('No ship-by time, so Nexus does not know when the hold must end')
    else if (isLate(order.shipBy, now)) plan.open.push(order)
    else if (Date.parse(order.shipBy) - EACH <= now.getTime()) stay('Must ship within 2 hours: no time left to wait')
    else plan.timed.push(order)
  }
  return plan
}

/** "3 orders: Must ship within 2 hours", "402-1: The parcel has left": the same reason once, the most orders first, at most three reasons. */
export function whyWords(stay: ReadonlyArray<{ number: string; why: string }>): string {
  const by = new Map<string, string[]>()
  for (const one of stay) by.set(bare(one.why), [...(by.get(bare(one.why)) ?? []), one.number])
  const all = [...by].sort((a, b) => b[1].length - a[1].length)
  const said = all.slice(0, 3).map(([why, numbers]) => `${numbers.length === 1 ? numbers[0] : `${numbers.length} orders`}: ${why}`)
  return `${said.join('; ')}${all.length > 3 ? '; and other reasons' : ''}.`
}
/** What stands in the window beside the fields, one sentence for each part that is not like the others. */
export function planWords({ timed, open, stay }: HoldPlan): string[] {
  const words: string[] = []
  const all = timed.length + open.length + stay.length
  if (open.length && all > 1) words.push(timed.length ? `${open.length} of them ${open.length === 1 ? 'is' : 'are'} late already: ${open.length === 1 ? 'it stays' : 'they stay'} on hold until you release ${open.length === 1 ? 'it' : 'them'}.` : open.length === 1 ? 'It is late already: it stays on hold until you release it.' : 'All of them are late already: they stay on hold until you release them.')
  if (new Set(timed.map((order) => order.shipBy)).size > 1) words.push('Each one ends at the latest 2 h before its own ship-by.')
  if (stay.length) words.push(all === 1 ? `It cannot be held. ${bare(stay[0].why)}.` : `${stay.length} cannot be held. ${whyWords(stay)}`)
  return words
}
/** When a hold of them can end. The times are those of the order that may wait longest; one that must ship earlier ends earlier. */
export function planEnds({ timed, open, stay }: HoldPlan, now: Date): { ends: HoldEnd[]; first: string; held: string | null } {
  const last = timed.map((order) => order.shipBy!).sort().at(-1) ?? null
  const { ends, first } = holdEnds(last, timed.length > 0, now)
  const several = new Set(timed.map((order) => order.shipBy)).size > 1
  return {
    // `until` null with an end: each as long as its own ship-by time lets it.
    ends: ends.map((end) => (end.value === 'latest' && several ? { ...end, label: 'As long as it can', until: null } : end)),
    first, held: timed.length + open.length ? null : stay.length === 1 ? stay[0].why : 'None of these orders can be held now',
  }
}

/** How many of these are Amazon orders whose ship-by time is over: a hold of them costs something at Amazon. */
export const lateAtAmazon = (rows: ReadonlyArray<Pick<OrderRow, 'channel' | 'shipBy'>>, now = new Date()): number => rows.filter((row) => row.channel === 'AMAZON' && isLate(row.shipBy?.at, now)).length
/** Said before the press; null = none of them is a late Amazon order. */
export function amazonWords(late: number, count: number): { title: string; words: string } | null {
  if (late === 0) return null
  if (count === 1) return { title: 'Amazon counts it as shipped late', words: 'Its ship-by time is over, and a hold does not stop that clock. It makes your late shipment rate at Amazon worse.' }
  return { title: `${late === count ? 'All of them are' : late === 1 ? '1 of them is' : `${late} of them are`} late at Amazon`, words: 'Amazon counts each late one, and a hold does not stop that clock. It makes your late shipment rate at Amazon worse.' }
}
