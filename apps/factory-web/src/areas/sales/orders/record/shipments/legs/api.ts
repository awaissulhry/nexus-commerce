import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { z } from 'zod'
import { ORDER_WARNING_KINDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { newIdempotencyKey, type ApiClient } from '../../../../../../lib/api/client'

/**
 * owb-ss3 (S3 web A; design plan § 5n + § 7 "Shipping: three ways", the word table "At our warehouse") — the calls of "to our
 * warehouse first" (server Shape: build/briefs/owb-ss1.md § Shape, FIXED): the legs of an order, the company's own warehouses with
 * what sits there and what is on the way, and the two acts — **It arrived at the warehouse** and **Send on to the customer**. Every
 * answer is checked (zod; unknown fields are dropped). Sending on answers 409 WARNINGS (the base helper's shape: code `conflict`,
 * issues `warning/<KIND>`) while a payment due before shipping is open: the window says it in words and "Send it anyway" sends the
 * same act again with `overrides`.
 */

const enc = encodeURIComponent

export const LEG_STATES = ['ON_THE_WAY', 'AT_OUR_WAREHOUSE', 'SENT_ON'] as const
export type LegState = (typeof LEG_STATES)[number]

const borderSchema = z.object({ from: z.string(), to: z.string(), destination: z.enum(['EXPORT', 'EU']) }).nullable()
export type Border = NonNullable<z.infer<typeof borderSchema>>

export const legSchema = z.object({
  shipmentId: z.string(),
  version: z.number(),
  warehouse: z.object({ siteId: z.string(), name: z.string(), city: z.string().nullable() }),
  /** SHIPPED and not arrived · arrived and not sent on · sent on. */
  state: z.enum(LEG_STATES),
  arrivedAt: z.string().nullable(),
  forwardedAt: z.string().nullable(),
  forwardedWithoutLabel: z.boolean(),
  /** Sent on: where it goes now (absent on an older answer). */
  goesTo: z.object({ name: z.string(), line1: z.string(), line2: z.string(), postalCode: z.string(), city: z.string(), country: z.string() }).nullable().optional(),
  /** Pieces that left on their own (absent on an older answer). */
  gone: z.number().optional(),
  /** The customer fetched the box there: who took it, and the plate. */
  takenBy: z.object({ name: z.string(), plate: z.string().nullable() }).nullable().optional(),
  label: z.object({ sentAt: z.string(), byCustomer: z.boolean(), fileId: z.string() }).nullable(),
  /** arrived / sendOn: shipping.manage · label: shipping.plan OR shipping.manage (the server's own answer per row). */
  may: z.object({ arrived: z.boolean(), sendOn: z.boolean(), label: z.boolean() }),
  /**
   * owr-s3-5 (R6 B3; server owr-s3-4): a payment step due before shipping is still open on an order of the shipment — the yellow line
   * BEFORE Send on (absent on an older answer: no line; the 409 still says it).
   */
  paymentDue: z.boolean().default(false),
  /** All that Send on asks before the press, the payment among it (absent on an older answer: the payment only). */
  leavingAsks: z.array(z.enum(ORDER_WARNING_KINDS)).optional(),
  /** What it meets on its way to the customer: a customs border, or another state of the EU (absent on an older answer). */
  border: borderSchema.optional(),
  /** The new box labels with the customer's address: how many, which are not on paper yet, whether the warehouse's printer makes them (null: none is needed). */
  newLabel: z.object({ boxes: z.number(), missing: z.array(z.object({ parcelId: z.string(), seq: z.number() })), prints: z.boolean() }).nullable().optional(),
})
export type Leg = z.infer<typeof legSchema>

/** The legs of an order's shipments that go to our warehouse first (shipping.view). */
export function warehouseLegs(api: ApiClient, salesOrderId: string, signal?: AbortSignal): Promise<Leg[]> {
  return api.get('/shipping/warehouse-legs', { query: { salesOrderId }, schema: z.object({ legs: z.array(legSchema) }), signal }).then((answer) => answer.legs)
}

const customerSchema = z.object({ partyId: z.string(), code: z.string(), name: z.string() })

export const ourWarehouseSchema = z.object({
  siteId: z.string(),
  companyId: z.string().optional(),
  code: z.string(),
  name: z.string(),
  city: z.string().nullable(),
  country: z.string(),
  atWarehouse: z.array(
    z.object({
      shipmentId: z.string(),
      number: z.string(),
      customer: customerSchema,
      salesOrders: z.array(z.object({ id: z.string(), number: z.string() })),
      pieces: z.number(),
      /** Pieces that left it on their own (absent on an older answer). */
      gone: z.number().optional(),
      asked: z.number().optional(),
      arrivedAt: z.string(),
      border: borderSchema.optional(),
      labelSentAt: z.string().nullable(),
    }),
  ),
  // owb-ss-lm1a (look match): its orders and whether the customer's label came (absent on an older answer: none, not yet).
  onTheWay: z.array(
    z.object({
      shipmentId: z.string(),
      number: z.string(),
      customer: customerSchema,
      salesOrders: z.array(z.object({ id: z.string(), number: z.string() })).default([]),
      pieces: z.number(),
      shippedAt: z.string(),
      labelSentAt: z.string().nullable().default(null),
    }),
  ),
})
export type OurWarehouse = z.infer<typeof ourWarehouseSchema>
export type AtWarehouseRow = OurWarehouse['atWarehouse'][number]
export type OnTheWayRow = OurWarehouse['onTheWay'][number]

/** The company's own warehouses (sites of kind WAREHOUSE), each with what sits there and what is on its way (shipping.view). */
export function ourWarehouses(api: ApiClient, signal?: AbortSignal): Promise<OurWarehouse[]> {
  return api.get('/shipping/our-warehouses', { schema: z.object({ warehouses: z.array(ourWarehouseSchema) }), signal }).then((answer) => answer.warehouses)
}

/** It arrived at the warehouse (shipping.manage): once, while SHIPPED. */
export function markArrived(api: ApiClient, shipmentId: string, version: number): Promise<{ shipmentId: string; arrivedAt: string; version: number }> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/arrived`, { body: { version }, schema: z.object({ shipmentId: z.string(), arrivedAt: z.string(), version: z.number() }) })
}

export interface ForwardBody {
  readonly version: number
  readonly carrier: string | null
  readonly trackingNumber: string | null
  /** The warnings the person saw and goes on with (none: the first warning answers 409). */
  readonly overrides?: readonly OrderWarningKind[]
  /** The papers of the law that are not on file, passed with a reason where that may be. */
  readonly override?: OverrideInput
  /** The customer fetches it there: who takes it. */
  readonly collectedBy?: { readonly name: string; readonly plate?: string }
}

const forwardedSchema = z.object({
  shipmentId: z.string(),
  forwardedAt: z.string(),
  forwardedWithoutLabel: z.boolean(),
  version: z.number(),
  newLabels: z.object({ boxes: z.number(), missing: z.array(z.object({ seq: z.number() })), sent: z.array(z.string()).optional(), problem: z.string().nullable(), why: z.enum(['RIGHT', 'PRINTER']).nullable().optional() }).nullable().optional(),
})
export type Forwarded = z.infer<typeof forwardedSchema>

/** Send on to the customer (shipping.manage): after it arrived, once; without the customer's label it goes on with a logged warning. */
export function forwardShipment(api: ApiClient, shipmentId: string, body: ForwardBody): Promise<Forwarded> {
  return api.post(`/shipping/shipments/${enc(shipmentId)}/forward`, {
    // The new labels come with this press: from the warehouse's printer, else as one PDF (newLabelsPdf).
    body: { version: body.version, carrier: body.carrier, trackingNumber: body.trackingNumber, printsLabels: true, ...(body.collectedBy ? { collectedBy: body.collectedBy } : {}), ...(body.override ? { override: body.override } : {}), ...(body.overrides && body.overrides.length > 0 ? { overrides: [...body.overrides] } : {}) },
    schema: forwardedSchema,
  })
}

/** The new labels that are not on paper yet, as one PDF for any printer (shipping.pack). */
export const newLabelsPdf = (api: ApiClient, shipmentId: string): Promise<Uint8Array> => api.bytes(`/shipping/packing/${enc(shipmentId)}/cartons/marks/pdf`, { method: 'POST', body: {}, idempotencyKey: newIdempotencyKey() })

/** The kinds of warning the web knows (the domain's list). */
export const WARNING_KINDS: readonly OrderWarningKind[] = ORDER_WARNING_KINDS
