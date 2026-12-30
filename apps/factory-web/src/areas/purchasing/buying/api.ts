import { z } from 'zod'
import { GOING_HOWS, type GoingHow, type OrderBack, type OrderHow } from '@nexus/factory-domain/purchasing/order-now/order-now'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { REQUEST_KINDS } from '@nexus/factory-domain/purchasing/requests/requests'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import type { ApiClient } from '../../../lib/api/client'

/**
 * The calls of Buying (apps/factory-api modules/purchasing/order-now, modules/planning/always): the "Order from …" window's facts, the
 * press that makes an order and lets it go, its Undo, the tab "Ordered", the numbers on the tabs, the number a material is wanted in
 * always, and who may do what the reader may not. Prices are missing for a person without the cost right. Unknown fields are dropped.
 */

const uom = z.enum(UOMS)
export type Uom = z.infer<typeof uom>
const named = z.object({ id: z.string(), code: z.string(), name: z.string() })
const thing = {
  item: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string() }),
  colour: named.nullable(),
  uom,
  uoms: z.array(uom),
  supplierCode: z.string().nullable(),
  unitPrice: z.string().nullable().optional(),
  priceFrom: z.enum(['AGREED', 'LAST', 'USUAL']).nullable(),
}

const windowSchema = z.object({
  companyName: z.string(),
  site: named,
  supplier: named,
  currency: z.string(),
  language: z.enum(['it', 'en']),
  contact: z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }).nullable(),
  mail: z.object({ ready: z.boolean(), why: z.enum(['NO_MAILBOX', 'NO_CONTACT', 'NO_ADDRESS']).nullable() }),
  needDate: z.string().nullable(),
  neededOn: z.string().nullable(),
  usualDays: z.number().nullable(),
  making: z.object({ promised: z.string(), days: z.number() }).nullable(),
  potential: z.object({ of: z.enum(['PARTY', 'SUPPLIER']), mayApprove: z.boolean(), version: z.number() }).nullable(),
  lines: z.array(z.object({ request: z.object({ kind: z.enum(REQUEST_KINDS), id: z.string(), version: z.number() }), ...thing, quantity: z.string(), needDate: z.string(), orders: z.array(z.string()), always: z.string().nullable(), askedBy: z.string().nullable(), replacement: z.object({ supplier: z.string().nullable() }).nullable() })),
  held: z.array(z.object({ requestId: z.string(), message: z.string() })),
})
export type OrderWindowFacts = z.infer<typeof windowSchema>

export interface OrderPlace {
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string
}
export type RequestRef = { readonly kind: (typeof REQUEST_KINDS)[number]; readonly id: string }

export const readOrderWindow = (api: ApiClient, body: OrderPlace & { readonly requests: readonly RequestRef[] }, signal?: AbortSignal): Promise<OrderWindowFacts> => api.post('/purchasing/order-now/window', { body, schema: windowSchema, signal })

const thingSchema = z.object({ ...thing, sold: z.boolean() })
export type OrderThing = z.infer<typeof thingSchema>
export const findThings = async (api: ApiClient, query: { readonly companyId: string; readonly supplierId: string; readonly q: string; readonly itemId?: string }, signal?: AbortSignal): Promise<OrderThing[]> =>
  (await api.get('/purchasing/order-now/things', { query: { ...query, q: query.q.trim() || undefined }, schema: z.object({ things: z.array(thingSchema) }), signal })).things

const orderHead = z.object({ id: z.string(), number: z.string(), status: z.string(), version: z.number() })
const pressed = z.object({
  order: orderHead,
  going: z.object({ how: z.enum(GOING_HOWS), goesAt: z.string() }).nullable(),
  waitsForYes: z.object({ approver: z.string().nullable() }).nullable(),
  chat: z.object({ digits: z.string().nullable(), text: z.string() }).nullable(),
})
export type Pressed = z.infer<typeof pressed>

export interface OrderNowBody extends OrderPlace {
  readonly contactId?: string | null
  readonly lines: readonly { readonly request?: RequestRef & { readonly version: number }; readonly itemId?: string; readonly itemColourId?: string | null; readonly quantity: string; readonly uom: Uom; readonly unitPrice?: string | null }[]
  readonly needDate: string
  readonly note?: string | null
  readonly how: OrderHow | 'LATER'
  readonly override?: OverrideInput
}
export const orderNow = (api: ApiClient, body: OrderNowBody, idempotencyKey: string): Promise<Pressed> => api.post('/purchasing/order-now', { body, schema: pressed, idempotencyKey })

const orderPath = (id: string): string => `/purchasing/orders/${encodeURIComponent(id)}`
export const goNow = (api: ApiClient, order: { readonly id: string; readonly version: number }, how: GoingHow, override: OverrideInput | undefined, idempotencyKey: string): Promise<Pressed> =>
  api.post(`${orderPath(order.id)}/go`, { body: { version: order.version, how, ...(override ? { override } : {}) }, schema: pressed, idempotencyKey })
export const orderBack = (api: ApiClient, id: string, back: OrderBack, idempotencyKey: string) => api.post(`${orderPath(id)}/back`, { body: { back }, schema: z.object({ order: orderHead, things: z.number() }), idempotencyKey })

const firstThings = z.array(z.object({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: z.string(), uom, hides: z.number().nullable() }))
const chatSchema = z.object({ digits: z.string().nullable(), text: z.string() })
/** The text of an order that went by WhatsApp, and whose chat it is. */
export const readChat = (api: ApiClient, orderId: string) => api.get(`/purchasing/orders/${encodeURIComponent(orderId)}/chat`, { schema: chatSchema })

const orderedRow = z.object({
  id: z.string(),
  number: z.string(),
  version: z.number(),
  status: z.string(),
  state: z.enum(['NOT_SENT', 'WAITS_YES', 'WAITS_THEM', 'THEY_CHANGED', 'THEY_SAID_NO', 'COMES']),
  /** Written for goods that are here already: never sent to the supplier. */
  goodsHere: z.boolean().optional(),
  companyId: z.string(),
  site: named,
  supplier: z.object({ id: z.string(), name: z.string() }),
  things: z.number(),
  first: firstThings,
  sentAt: z.string().nullable(),
  mailed: z.boolean(),
  /** Ordered in a chat, no answer yet: the chat and its text can be opened once more. */
  chat: z.boolean(),
  answerBy: z.string().nullable(),
  comes: z.object({ day: z.string(), from: z.enum(['THEY_SAID', 'WANTED']) }).nullable(),
  daysLate: z.number(),
  partly: z.boolean(),
  waiting: z.array(z.string()).nullable(),
  netAmount: z.number().optional(),
  currency: z.string(),
})
export type OrderedRow = z.infer<typeof orderedRow>
const cameRow = z.object({ id: z.string(), number: z.string(), supplier: z.object({ id: z.string(), name: z.string() }), things: z.number(), first: firstThings, cameOn: z.string(), waitsTest: z.boolean(), invoice: z.boolean().nullable() })
export type CameRow = z.infer<typeof cameRow>
const orderedSchema = z.object({ asOf: z.string(), today: z.string(), orders: z.array(orderedRow), more: z.boolean(), came: z.array(cameRow), /** `came` is only the newest of them. */ cameMore: z.boolean() })
export type Ordered = z.infer<typeof orderedSchema>
export const readOrdered = (api: ApiClient, query: { readonly q?: string | undefined }, signal?: AbortSignal): Promise<Ordered> => api.get('/purchasing/ordered', { query: { q: query.q?.trim() || undefined }, schema: orderedSchema, signal })

const countsSchema = z.object({ toBuy: z.number(), ordered: z.number(), bad: z.number() })
export type BuyingCounts = z.infer<typeof countsSchema>
export const readBuyingCounts = (api: ApiClient, signal?: AbortSignal): Promise<BuyingCounts> => api.get('/purchasing/buying/counts', { schema: countsSchema, signal })

// ---- "you want 20 always" -----------------------------------------------------------------------------------------------------------

const alwaysSchema = z.object({
  site: named,
  item: z.object({ id: z.string(), code: z.string(), name: z.string(), baseUom: uom, colours: z.array(named) }),
  numbers: z.array(z.object({ colour: named.nullable(), always: z.string().nullable(), upTo: z.string().nullable() })),
  may: z.boolean(),
})
export type AlwaysNumbers = z.infer<typeof alwaysSchema>
/** Of the material at the plant, for all its colours: the question names no colour (the server refuses a word it does not know). */
export const readAlways = (api: ApiClient, { siteId, itemId }: { readonly siteId: string; readonly itemId: string }, signal?: AbortSignal): Promise<AlwaysNumbers> =>
  api.get('/planning/always', { query: { siteId, itemId }, schema: alwaysSchema, signal })
export const setAlways = (api: ApiClient, body: { readonly siteId: string; readonly itemId: string; readonly itemColourId: string | null; readonly always: string | null; readonly upTo?: string | null }, idempotencyKey: string): Promise<AlwaysNumbers> =>
  api.request('PUT', '/planning/always', { body, schema: alwaysSchema, idempotencyKey })

/** Writes the supplier a material is usually bought from on the material (its version read right before). */
export async function rememberSupplier(api: ApiClient, itemId: string, supplierId: string, idempotencyKey: string): Promise<void> {
  const path = `/product/materials/${encodeURIComponent(itemId)}`
  const { material } = await api.get(path, { schema: z.object({ material: z.object({ version: z.number() }) }) })
  await api.request('PATCH', path, { body: { version: material.version, defaultSupplierId: supplierId }, schema: z.unknown(), idempotencyKey })
}

// ---- whether the app looks by itself -------------------------------------------------------------------------------------------------

/** When the plan of a site runs by itself ("05:00"), or null: only when somebody runs it. */
export const readRunTime = async (api: ApiClient, siteId: string, signal?: AbortSignal): Promise<string | null> =>
  (await api.get(`/planning/settings/${encodeURIComponent(siteId)}`, { schema: z.object({ settings: z.object({ scheduledRunTime: z.string().nullable() }) }), signal })).settings.scheduledRunTime

/** POST /planning/runs: count now. */
export const countNow = (api: ApiClient, siteId: string, idempotencyKey: string): Promise<unknown> => api.post('/planning/runs', { body: { siteId }, schema: z.unknown(), idempotencyKey })

// ---- asking the person who may --------------------------------------------------------------------------------------------------------

export type WhoAct = 'BUY' | 'SALES' | 'REPAIR_PRICE' | 'REPAIR_SEND'
export const whoMay = async (api: ApiClient, query: { readonly act: WhoAct; readonly companyId: string; readonly siteId?: string | undefined }, signal?: AbortSignal) =>
  (await api.get('/purchasing/who-may', { query, schema: z.object({ people: z.array(z.object({ id: z.string(), name: z.string() })) }), signal })).people

const taskSchema = z.object({ task: z.object({ id: z.string(), version: z.number() }) })
export const askWithTask = async (api: ApiClient, body: { readonly title: string; readonly description: string | null; readonly companyId?: string | undefined; readonly assigneeId: string; /** The record it is about: the task opens it. */ readonly record?: { readonly type: string; readonly id: string } | undefined }, idempotencyKey: string) => (await api.post('/tasks', { body, schema: taskSchema, idempotencyKey })).task
export const takeTaskBack = (api: ApiClient, task: { readonly id: string; readonly version: number }, idempotencyKey: string): Promise<unknown> => api.post(`/tasks/${encodeURIComponent(task.id)}/status`, { body: { version: task.version, status: 'CANCELLED' }, schema: taskSchema, idempotencyKey })
