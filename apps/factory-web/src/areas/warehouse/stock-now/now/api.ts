import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { ITEM_TRACKINGS } from '@nexus/factory-domain/inventory/ledger/moves'
import { ACT_KINDS, NO_BACK, type ActKind } from '@nexus/factory-domain/inventory/stock-now/acts'
import { HOLD_WHYS, STOCK_GROUPS } from '@nexus/factory-domain/inventory/stock-now/rows'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * The calls of Stock › Now and Stock › History (apps/factory-api modules/inventory/stock-now): where it lies, one material with all that is
 * done with it, the three acts (give, move, count) and the way back of each. No money in any of them. Unknown fields are dropped.
 */
const uom = z.enum(UOMS)
const place = z.object({ id: z.string(), code: z.string(), name: z.string() })
export type Place = z.infer<typeof place>
const both = z.object({ it: z.string(), en: z.string() })
const colour = z.object({ id: z.string(), name: z.string() })
const hold = z.object({ why: z.enum(HOLD_WHYS), words: both.nullable(), note: z.string().nullable() })
export type Hold = z.infer<typeof hold>
const material = z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string(), baseUom: uom, tracking: z.enum(ITEM_TRACKINGS) })
export type Material = z.infer<typeof material>

/** What stands behind a missing thing: on hold here, ordered already, still to buy; and what the buyer has of it on the list. */
const cover = z
  .object({ onHold: z.string(), comes: z.string(), comesOn: z.string().nullable(), late: z.boolean(), toBuy: z.string(), buyer: z.object({ counted: z.boolean(), askedBy: z.array(z.string()) }).nullable() })
  .nullable()
export type Cover = NonNullable<z.infer<typeof cover>>

const rowSchema = z.object({
  key: z.string(),
  siteId: z.string(),
  siteCode: z.string(),
  item: material,
  colour: colour.nullable(),
  group: z.enum(STOCK_GROUPS),
  supplier: z.string().nullable(),
  owner: z.string().nullable(),
  hold: hold.nullable(),
  place: place.nullable(),
  places: z.number(),
  there: z.string(),
  away: z.string().nullable(),
  hides: z.number().nullable(),
  lots: z.number(),
  lot: z.object({ id: z.string(), code: z.string() }).nullable(),
  forOrders: z.string().nullable(),
  missing: z.string().nullable(),
  cover,
  free: z.string().nullable(),
  firstShort: z.object({ orderId: z.string(), orderNumber: z.string(), day: z.string() }).nullable(),
  madeFor: z.array(z.object({ orderId: z.string(), number: z.string(), customer: z.string() })),
})
export type NowRow = z.infer<typeof rowSchema>
const beyondSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('HIDE'), id: z.string(), code: z.string(), name: z.string(), quantity: z.string(), uom, place: z.object({ code: z.string(), name: z.string() }).nullable() }),
  z.object({ kind: z.literal('BASKET'), id: z.string(), name: z.string(), what: z.string(), size: z.string(), orderId: z.string().nullable(), orderNumber: z.string().nullable(), customer: z.string().nullable(), where: both.nullable(), ready: z.boolean(), since: z.string().nullable() }),
  z.object({ kind: z.literal('BOX'), id: z.string(), number: z.string(), customer: z.string(), orderNumber: z.string(), boxes: z.number(), status: z.string(), left: z.string().nullable(), carrier: z.string().nullable() }),
])
export type Beyond = z.infer<typeof beyondSchema>
const nowSchema = z.object({ asOf: z.string(), sites: z.array(place), rows: z.array(rowSchema), counts: z.object({ missing: z.number(), hold: z.number() }), beyond: z.array(beyondSchema) })
export type StockNow = z.infer<typeof nowSchema>
export const readNow = (api: ApiClient, query: { readonly siteId?: string | null; readonly q?: string }, signal?: AbortSignal): Promise<StockNow> => api.get('/inventory/now', { query: { siteId: query.siteId ?? undefined, q: query.q?.trim() || undefined }, schema: nowSchema, signal })

const actSchema = z.object({
  id: z.string(),
  kind: z.enum(ACT_KINDS),
  isBack: z.boolean(),
  siteId: z.string(),
  at: z.string(),
  by: z.string().nullable(),
  moves: z.number(),
  things: z.array(z.object({ name: z.string(), colour: z.string().nullable(), uom, quantity: z.string(), hides: z.number().nullable() })),
  moreThings: z.number(),
  from: z.array(z.string()),
  to: z.array(z.string()),
  orders: z.array(z.object({ id: z.string(), number: z.string() })),
  workOrders: z.array(z.string()),
  count: z.object({ id: z.string(), number: z.string(), place: z.string().nullable(), countedBy: z.array(z.string()) }).nullable(),
  receipt: z.object({ id: z.string(), number: z.string(), supplier: z.string() }).nullable(),
  note: z.string().nullable(),
  back: z.discriminatedUnion('way', [z.object({ way: z.literal('PRESS'), second: z.literal(true).optional() }), z.object({ way: z.literal('DELIVERY') }), z.object({ way: z.literal('NONE'), why: z.enum(NO_BACK) })]),
})
export type Act = z.infer<typeof actSchema>

const itemSchema = z.object({
  asOf: z.string(),
  site: z.object({ id: z.string(), companyId: z.string(), code: z.string(), name: z.string() }),
  item: material,
  colour: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  supplier: z.object({ id: z.string(), name: z.string(), usualDays: z.number().nullable() }).nullable(),
  usualOrder: z.object({ quantity: z.string(), uom }).nullable(),
  always: z.string().nullable(),
  numbers: z.object({ there: z.string(), onHold: z.string(), ofCustomers: z.string(), away: z.string(), forOrders: z.string().nullable(), missing: z.string().nullable(), free: z.string().nullable(), inRolls: z.string() }),
  cover,
  short: z
    .object({
      orderId: z.string(),
      orderNumber: z.string(),
      day: z.string(),
      step: z.string().nullable(),
      missing: z.string(),
      comesOn: z.string().nullable(),
      arrivals: z.array(z.object({ purchaseOrderNumber: z.string().nullable(), day: z.string().nullable(), quantity: z.string(), overdue: z.boolean(), draft: z.boolean() })),
    })
    .nullable(),
  lying: z.array(
    z.object({
      place: place.extend({ blocked: z.boolean(), forHold: z.boolean(), away: z.boolean() }),
      lot: z.object({ id: z.string(), code: z.string(), receivedAt: z.string().nullable(), supplier: z.string().nullable() }).nullable(),
      hide: z.object({ id: z.string(), code: z.string() }).nullable(),
      owner: z.string().nullable(),
      hold: hold.nullable(),
      inRolls: z.boolean(),
      quantity: z.string(),
    }),
  ),
  needs: z.array(z.object({ orderId: z.string().nullable(), workOrderId: z.string().nullable(), number: z.string(), customer: z.string().nullable(), needs: z.string(), day: z.string().nullable(), workOrders: z.array(z.string()) })),
  acts: z.array(actSchema),
  may: z.object({ give: z.boolean(), over: z.boolean(), move: z.boolean(), count: z.boolean() }),
})
export type StockItem = z.infer<typeof itemSchema>
export type LyingPart = StockItem['lying'][number]
export type OrderNeed = StockItem['needs'][number]
/** One material at one plant: what the side panel and the windows are about. */
export interface ItemRef {
  readonly siteId: string
  readonly itemId: string
  readonly colourId: string | null
}
export const readItem = (api: ApiClient, ref: ItemRef, signal?: AbortSignal): Promise<StockItem> => api.get('/inventory/now/item', { query: { siteId: ref.siteId, itemId: ref.itemId, itemColourId: ref.colourId ?? undefined }, schema: itemSchema, signal })

const placesSchema = z.object({ places: z.array(place.extend({ label: z.string().nullable(), forHold: z.boolean(), forFinished: z.boolean(), blocked: z.boolean() })) })
export type StockPlace = z.infer<typeof placesSchema>['places'][number] & { readonly siteId: string; /** Said only where several plants are offered. */ readonly site?: string }
export const readPlaces = async (api: ApiClient, siteId: string): Promise<StockPlace[]> => (await api.get('/inventory/now/places', { query: { siteId }, schema: placesSchema })).places.map((entry) => ({ ...entry, siteId }))

const historySchema = z.object({ acts: z.array(actSchema), next: z.string().nullable() })
export type HistoryPage = z.infer<typeof historySchema>
export const readHistory = (api: ApiClient, query: { readonly siteId?: string | null; readonly itemId?: string | null; readonly colourId?: string | null; readonly kind?: ActKind | null; readonly q?: string; readonly cursor?: string | null }, signal?: AbortSignal): Promise<HistoryPage> =>
  api.get('/inventory/now/history', { query: { siteId: query.siteId ?? undefined, itemId: query.itemId ?? undefined, itemColourId: query.itemId ? (query.colourId ?? undefined) : undefined, kind: query.kind ?? undefined, q: query.q?.trim() || undefined, cursor: query.cursor ?? undefined }, schema: historySchema, signal })

export interface GiveBody {
  readonly siteId: string
  readonly itemId: string
  readonly itemColourId: string | null
  readonly orderId?: string
  readonly workOrderId?: string
  readonly quantity?: string
  readonly hideIds?: readonly string[]
  readonly overReason?: string
  readonly shadeReason?: string
}
const gaveSchema = z.object({ actId: z.string(), given: z.string(), over: z.string(), uom, hides: z.number(), workOrders: z.array(z.string()) })
export type Gave = z.infer<typeof gaveSchema>
export const give = (api: ApiClient, body: GiveBody, idempotencyKey: string): Promise<Gave> => api.post('/inventory/now/give', { body, schema: gaveSchema, idempotencyKey })

export interface MoveBody {
  readonly siteId: string
  readonly itemId: string
  readonly itemColourId: string | null
  readonly fromLocationId: string
  readonly toLocationId: string
  readonly quantity?: string
  readonly hideIds?: readonly string[]
  readonly lotId?: string
  readonly onHold?: boolean
  readonly override?: OverrideInput
}
const movedSchema = z.object({ actId: z.string(), moved: z.string(), hides: z.number().nullable(), to: place })
export type Moved = z.infer<typeof movedSchema>
export const move = (api: ApiClient, body: MoveBody, idempotencyKey: string): Promise<Moved> => api.post('/inventory/now/move', { body, schema: movedSchema, idempotencyKey })

const countWindow = z.object({
  site: place,
  place: place.nullable(),
  item: z.object({ id: z.string(), name: z.string(), colour: z.string().nullable() }).nullable(),
  lines: z.array(
    z.object({
      locationId: z.string(),
      place: z.string(),
      item: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string(), baseUom: uom }),
      colour: colour.nullable(),
      lot: z.object({ id: z.string(), code: z.string() }).nullable(),
      hide: z.object({ id: z.string(), code: z.string() }).nullable(),
      owner: z.string().nullable(),
      onHold: z.boolean(),
      says: z.string(),
    }),
  ),
  tooMany: z.boolean(),
  countedBy: z.array(z.string()),
  mayCorrect: z.boolean(),
})
export type CountWindow = z.infer<typeof countWindow>
export type CountRow = CountWindow['lines'][number]
/** What is counted: a place with all that lies there, or one material wherever it lies. */
export type CountScope = { readonly siteId: string; readonly placeId: string } | { readonly siteId: string; readonly itemId: string; readonly colourId: string | null }
export const readCount = (api: ApiClient, scope: CountScope): Promise<CountWindow> =>
  api.get('/inventory/now/count', { query: 'placeId' in scope ? { siteId: scope.siteId, locationId: scope.placeId } : { siteId: scope.siteId, itemId: scope.itemId, itemColourId: scope.colourId ?? 'none' }, schema: countWindow })
export interface CountBody {
  readonly siteId: string
  readonly locationId?: string
  readonly itemId?: string
  readonly itemColourId?: string
  readonly noColour?: true
  readonly lines: readonly { readonly locationId: string; readonly itemId: string; readonly itemColourId: string | null; readonly lotId: string | null; readonly hideId: string | null; readonly says: string; readonly counted: string }[]
}
const countedSchema = z.object({ count: z.object({ id: z.string(), number: z.string() }), lines: z.number(), differences: z.number(), waits: z.enum(['SECOND_PERSON', 'CORRECTION']).nullable(), actId: z.string().nullable() })
export type Counted = z.infer<typeof countedSchema>
export const writeCount = (api: ApiClient, body: CountBody, idempotencyKey: string): Promise<Counted> => api.post('/inventory/now/count', { body, schema: countedSchema, idempotencyKey })

const backSchema = z.object({ actId: z.string(), kind: z.enum(ACT_KINDS), moves: z.number(), count: z.object({ id: z.string(), number: z.string() }).nullable(), waits: z.object({ id: z.string(), number: z.string() }).nullable() })
export type TookBack = z.infer<typeof backSchema>
export const takeActBack = (api: ApiClient, actId: string, note: string | null, idempotencyKey: string): Promise<TookBack> => api.post(`/inventory/now/acts/${encodeURIComponent(actId)}/back`, { body: note ? { note } : {}, schema: backSchema, idempotencyKey })
