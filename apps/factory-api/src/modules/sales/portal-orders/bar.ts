import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { ORDER_WAITS_FOR, waitsForAny } from '@nexus/factory-domain/sales/orders/waits'
import { isStillToShip, type CustomerOrderStatus } from '@nexus/factory-domain/sales/portal-orders/status'
import { PORTAL_ORDERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'
import { portalSeenReader, rowNewsFor } from '../orders/seen'
import { orderWaitsOf, portalWaitsReader } from '../orders/waits'
import type { PortalReader } from './access'

/**
 * N33 — the filter bar of the customer's Orders & requests (its Sheet and its List: GET /portal/sales-orders/sheet?f=, GET
 * /portal/sales-orders?f=, the file, and GET /portal/inquiries?f= for the requests beside them). The rows are made in code from the
 * party's own reads (./orders.ts readList pages them in memory), so the bar keeps them there, BEFORE the search, the chips and the page:
 * the count, the chips, "more", the band and the file all stand under the term. What only a read of the rows' windows and news says
 * (`waits`, `unread`) is read for every row the other asks kept, in parts of 100, only when the term asks it.
 */

/** What the bar reads of one row: an order, a Sent order, a draft, or a request written to us. */
export interface OrderBarRow {
  readonly id: string
  readonly kind: 'ORDER' | 'REQUEST' | 'DRAFT' | 'INQUIRY'
  /** An order's customer status or a request's own state; a draft has none. */
  readonly status: string | null
  readonly needsYou: boolean
  /** The promise, open while pieces are still to ship (a past promise is Late only then). */
  readonly promised: { readonly day: BusinessDate | null; readonly open: boolean }
  readonly wanted: BusinessDate | null
  readonly ordered: BusinessDate | null
  readonly product: readonly string[]
}

/** The window and the news of a row (read only when asked). */
export interface OrderBarFacts {
  readonly waits: readonly string[]
  readonly unread: boolean
}

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalOrdersAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_ORDERS_FILTERS, term)

/** A row of the sheet (./orders.ts: an order, a Sent order or a draft) as the bar reads it. */
export const sheetBarRow = (
  row: { readonly kind: 'ORDER' | 'REQUEST' | 'DRAFT'; readonly id: string; readonly status: CustomerOrderStatus | null; readonly needsYou: boolean; readonly promiseDate: BusinessDate | null; readonly requestedDate: BusinessDate | null; readonly orderedOn: BusinessDate | null },
  styles: readonly string[],
): OrderBarRow => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  needsYou: row.needsYou,
  promised: { day: row.promiseDate, open: row.status !== null && isStillToShip(row.status) },
  wanted: row.requestedDate,
  ordered: row.orderedOn,
  product: styles,
})

/** The test of a row: true when it meets every ask. `facts`: the windows and news, when the term asks them. */
export const orderKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate, facts: ReadonlyMap<string, OrderBarFacts> | null): ((row: OrderBarRow) => boolean) =>
  rowTest(
    PORTAL_ORDERS_FILTERS,
    asks,
    {
      kind: (row) => row.kind,
      status: (row) => row.status,
      waits: (row) => facts?.get(row.id)?.waits ?? null,
      unread: (row) => (facts?.get(row.id)?.unread ? 'yes' : null),
      needsYou: (row) => (row.needsYou ? 'yes' : null),
      promised: (row) => row.promised,
      wanted: (row) => row.wanted,
      ordered: (row) => row.ordered,
      product: (row) => row.product,
    },
    today,
  )

/** The windows and news of these rows (a request written to us has neither), in the tenant's scope for this party only. */
const AT_ONCE = 100
async function barFactsOf(reader: PortalReader, rows: readonly OrderBarRow[]): Promise<Map<string, OrderBarFacts>> {
  const partyId = reader.session.partyId
  const asked = rows.filter((row) => row.kind !== 'INQUIRY')
  const out = new Map<string, OrderBarFacts>()
  if (asked.length === 0) return out
  await reader.inTenant(async (client) => {
    for (let at = 0; at < asked.length; at += AT_ONCE) {
      const part = asked.slice(at, at + AT_ONCE)
      const fresh = await rowNewsFor(client, portalSeenReader(reader), part.map((row) => ({ kind: row.kind === 'ORDER' ? ('ORDER' as const) : ('REQUEST' as const), id: row.id, partyId })))
      const waits = await orderWaitsOf(client, portalWaitsReader({ ...reader, partyId }), { orderIds: part.filter((row) => row.kind === 'ORDER').map((row) => row.id), requestIds: part.filter((row) => row.kind !== 'ORDER').map((row) => row.id) })
      for (const row of part) {
        const window = waits.get(row.id)
        out.set(row.id, { unread: fresh.get(row.id)?.unread ?? false, waits: window ? ORDER_WAITS_FOR.filter((side) => waitsForAny(window, [side])) : [] })
      }
    }
  })
  return out
}

/** The entries the term keeps: first by what the rows hold, then (only when asked) by their windows and news. */
export async function keptByBar<Entry>(reader: PortalReader, asks: ReadonlyMap<string, Ask>, today: BusinessDate, entries: readonly Entry[], barOf: (entry: Entry) => OrderBarRow): Promise<Entry[]> {
  if (asks.size === 0) return [...entries]
  const plain = new Map([...asks].filter(([key]) => key !== 'waits' && key !== 'unread'))
  const first = entries.filter((entry) => orderKeeps(plain, today, null)(barOf(entry)))
  if (plain.size === asks.size || first.length === 0) return first
  const facts = await barFactsOf(reader, first.map(barOf))
  const keep = orderKeeps(asks, today, facts)
  return first.filter((entry) => keep(barOf(entry)))
}
