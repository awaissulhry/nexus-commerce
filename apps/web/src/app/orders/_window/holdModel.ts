/** "Hold", in words: when it can end, why the press is grey, and what it costs at Amazon. Pure; HoldWindow.tsx draws it. */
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

/** How many of these are Amazon orders whose ship-by time is over: a hold of them costs something at Amazon. */
export const lateAtAmazon = (rows: ReadonlyArray<Pick<OrderRow, 'channel' | 'shipBy'>>, now = new Date()): number => rows.filter((row) => row.channel === 'AMAZON' && isLate(row.shipBy?.at, now)).length
/** Said before the press; null = none of them is a late Amazon order. */
export function amazonWords(late: number, count: number): { title: string; words: string } | null {
  if (late === 0) return null
  if (count === 1) return { title: 'Amazon counts it as shipped late', words: 'Its ship-by time is over, and a hold does not stop that clock. It makes your late shipment rate at Amazon worse.' }
  return { title: `${late === count ? 'All of them are' : late === 1 ? '1 of them is' : `${late} of them are`} late at Amazon`, words: 'Amazon counts each late one, and a hold does not stop that clock. It makes your late shipment rate at Amazon worse.' }
}
