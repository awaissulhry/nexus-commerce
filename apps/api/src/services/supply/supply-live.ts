/**
 * FBA v3 FB-5 — the live message the four pages get when a SKU's supply status changes (`supply.status_changed`).
 *
 * Path: FB-4 publishes the fact durably (outbox) → the relay puts it on the broker → EVERY API replica's broadcast intake
 * of the inbound bus (Stock, Inbound, Replenishment: GET /api/fulfillment/inbound/events) and of the outbound bus
 * (Outbound › FBA: GET /api/fulfillment/outbound/events) delivers it to its own SSE connections, through `toSupplyLive`.
 * A durable consumer group would hand each event to ONE worker, which holds no browser connection: the per-replica
 * broadcast is the cross-replica path, the same one `shipment.created` takes. A redelivered event refreshes a row twice,
 * harmless (a refresh hint).
 *
 * SSE wire: `event: supply.status_changed` + `data: SupplyLiveMessage` (JSON). Pure: no database, no import cycle.
 */
import type { EventPayload } from '@nexus/events'

type Payload = EventPayload<'supply.status_changed'>

// A type, not an interface: the SSE listeners take Record<string, unknown>, which an interface does not satisfy.
export type SupplyLiveMessage = {
  type: 'supply.status_changed'
  productId: string
  sku: string
  /** The new level: OUT | CRITICAL | LOW | OK | OVER. */
  level: Payload['to']['level']
  /** The page of the next step (replenishment | inbound | stock | outbound); null = nothing to do. */
  nextPage: Payload['to']['nextPage']
  /** The level before; null when none was published (first seen). */
  fromLevel: Payload['to']['level'] | null
  cause: Payload['cause']
  /** ISO time the status was computed. */
  at: string
  /** Emit time (ms), as every bus event carries. */
  ts: number
}

/** The bus event the intake builds ({ type, ...payload, ts }) → the lean live message; null drops it. */
export function toSupplyLive(event: { type: string; ts: number } & Partial<Payload>): SupplyLiveMessage | null {
  if (process.env.NEXUS_DISABLE_SUPPLY_STATUS === '1') return null
  if (event.type !== 'supply.status_changed' || !event.productId || !event.sku || !event.to || !event.cause || !event.at) return null
  return {
    type: 'supply.status_changed', productId: event.productId, sku: event.sku, level: event.to.level, nextPage: event.to.nextPage,
    fromLevel: event.from?.level ?? null, cause: event.cause, at: event.at, ts: event.ts,
  }
}
