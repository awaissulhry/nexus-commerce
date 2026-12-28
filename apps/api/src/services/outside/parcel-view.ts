/**
 * What the buyer's page says about a parcel, from what we know: pure rules, no database.
 *
 *   state   where it is, in one word the page has a sentence for.
 *   days    the day we said (`promisedDay`) and the day the CARRIER says now (`newDay`). A new day is only ever the carrier's own:
 *           without one the page says that no new day is known.
 *   steps   the six steps of a parcel with their real times. A step nobody told us the time of has none.
 *
 * A day is a day where the buyer lives ("2027-01-08"), never an instant: midnight in Rome is the day before in London.
 */
export type ParcelState = 'soon' | 'way' | 'late' | 'here' | 'missed' | 'problem' | 'back' | 'cancelled'
export type StepKey = 'order' | 'packed' | 'left' | 'way' | 'driver' | 'door'

export interface ParcelScan { code: string; occurredAt: Date; location: string | null; expectedDay: string | null }
export interface ParcelFacts {
  status: string
  orderedAt: Date | null
  packedAt: Date | null
  shippedAt: Date | null
  deliveredAt: Date | null
  /** The last day the shop or the channel said. */
  promisedAt: Date | null
  /** Newest first. */
  scans: readonly ParcelScan[]
  timeZone: string
}
export interface ParcelStep { key: StepKey; at: string | null; is: 'done' | 'now' | 'next' }
export interface ParcelWay { state: ParcelState; promisedDay: string | null; newDay: string | null; deliveredAt: string | null; nowPlace: string | null; steps: ParcelStep[] }

const DAY = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/
/** The day the carrier says the parcel comes, as the carrier's own notice carries it. An unreadable or impossible one is none. */
export function carrierDayOf(payload: unknown): string | null {
  const value = (payload as { expected_delivery_date?: unknown } | null)?.expected_delivery_date
  const day = typeof value === 'string' ? DAY.exec(value.trim())?.[1] : undefined
  return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day) ? day : null
}
/** The day of an instant where the buyer lives. */
export const dayIn = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']
const ORDER: readonly StepKey[] = ['order', 'packed', 'left', 'way', 'driver', 'door']

export function parcelWay(facts: ParcelFacts, now: Date): ParcelWay {
  const { scans, timeZone } = facts
  const newest = scans[0] ?? null
  const firstOf = (code: string) => [...scans].reverse().find((scan) => scan.code === code)?.occurredAt ?? null
  const lastOf = (code: string) => scans.find((scan) => scan.code === code)?.occurredAt ?? null

  const deliveredAt = facts.deliveredAt ?? lastOf('DELIVERED')
  const isHere = facts.status === 'DELIVERED' || (deliveredAt !== null && facts.status !== 'RETURNED')
  const hasLeft = LEFT.includes(facts.status) || facts.shippedAt !== null || scans.some((scan) => ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERY_ATTEMPTED'].includes(scan.code))
  const promisedDay = facts.promisedAt ? dayIn(facts.promisedAt, timeZone) : null
  const carrierDay = scans.find((scan) => scan.expectedDay)?.expectedDay ?? null
  const today = dayIn(now, timeZone)

  const state: ParcelState = facts.status === 'CANCELLED' || (!hasLeft && newest?.code === 'CANCELLED') ? 'cancelled'
    : facts.status === 'RETURNED' || newest?.code === 'RETURNED_TO_SENDER' ? 'back'
      : isHere ? 'here'
        : newest?.code === 'EXCEPTION' ? 'problem'
          : newest?.code === 'DELIVERY_ATTEMPTED' ? 'missed'
            : (carrierDay && promisedDay && carrierDay > promisedDay) || ((carrierDay ?? promisedDay) !== null && (carrierDay ?? promisedDay)! < today) ? 'late'
              : hasLeft ? 'way' : 'soon'
  // A day the carrier said that is over already is no news any more.
  const newDay = carrierDay && carrierDay >= today && carrierDay !== promisedDay ? carrierDay : null

  const times: Record<StepKey, Date | null> = {
    order: facts.orderedAt, packed: facts.packedAt, left: facts.shippedAt ?? firstOf('PICKED_UP'), way: firstOf('IN_TRANSIT'), driver: lastOf('OUT_FOR_DELIVERY'), door: deliveredAt,
  }
  // The step the parcel is in. One that has not left stands at the last thing that is true, never at "left".
  const reached: StepKey = state === 'here' ? 'door' : newest?.code === 'OUT_FOR_DELIVERY' || newest?.code === 'DELIVERY_ATTEMPTED' ? 'driver' : hasLeft ? 'way' : facts.packedAt ? 'packed' : 'order'
  const at = ORDER.indexOf(reached)
  const steps = ORDER.map((key, i): ParcelStep => ({ key, at: times[key]?.toISOString() ?? null, is: state === 'here' || i < at ? 'done' : i === at ? 'now' : 'next' }))
  return { state, promisedDay, newDay, deliveredAt: state === 'here' ? deliveredAt?.toISOString() ?? null : null, nowPlace: scans.find((scan) => scan.location)?.location ?? null, steps }
}
