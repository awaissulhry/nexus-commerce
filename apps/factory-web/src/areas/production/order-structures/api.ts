import { z } from 'zod'
import { browserAddress } from '../../../lib/api/browser-address'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { pictureSchema } from '../../../lib/people-picture/schema'

/**
 * owb-ss8 (S3 web B; the server Shape of owb-ss6, FIXED) — Production › Order structures: the structures, the rules (one list read from
 * the top, the first that fits wins; "Try an order" reads them in the web — model.tryOf, owb-ss-lm4), one order by hand, and the rules
 * that name one customer. Answers checked (zod).
 * The fixed last line "Everything else → the normal way" is the web's (never stored). A rule names a customer or any, a category
 * (`Style.productType`) or any. The customer never reads any of it (office routes only).
 */

const count = z.number().int().min(0)

/**
 * owr-s3-5 step 3 (R6 B6; prototype rules.js planModal "1 · The route"; server owr-s3-4 on BASE's wave 1: OrderStructure.routeKind,
 * routeTemplateId, OrderStructureStep) — where the steps of a structure's orders come from: PRODUCT, "as the product says" (each line's
 * own route, the default) · TEMPLATE, a ready-made route · OWN, its own steps (built in the route builder). A line keeps what it took at
 * the first print.
 */
export const STRUCTURE_ROUTE_KINDS = ['PRODUCT', 'TEMPLATE', 'OWN'] as const
export type StructureRouteKind = (typeof STRUCTURE_ROUTE_KINDS)[number]

export const structureRouteSchema = z.object({
  kind: z.enum(STRUCTURE_ROUTE_KINDS),
  /** The ready-made route (TEMPLATE only); `closed`: closed since it was named (the route stays, the window says it). */
  template: z.object({ id: z.string(), name: z.string(), closed: z.boolean() }).nullable(),
  /** The steps in their order: the template's (TEMPLATE) or its own (OWN); none for PRODUCT. Minutes as decimal text; null: not typed. */
  steps: z.array(z.object({ departmentId: z.string(), minutes: z.string().nullable() })),
})
export type StructureRoute = z.infer<typeof structureRouteSchema>

/** The route as a structure write sends it (owr-s3-4): the kind, the ready-made route, or its own steps. */
export type StructureRouteBody = { readonly kind: 'PRODUCT' } | { readonly kind: 'TEMPLATE'; readonly templateId: string } | { readonly kind: 'OWN'; readonly steps: readonly { readonly departmentId: string; readonly minutes?: string }[] }

export const structureRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * Its teams. owr-a-f8c — `takesOrders`: Confirm gives this team to an order (a team of its company, ACTIVE and taking orders); false:
   * named, never given (closed, or taking no orders). Absent from an older server.
   */
  teams: z.array(z.object({ id: z.string(), name: z.string(), picture: pictureSchema, takesOrders: z.boolean().optional() })),
  /** Its office people; `role` = the names of the office roles they hold (owb-ss-lm4c; absent from an older server). */
  people: z.array(z.object({ userId: z.string(), name: z.string(), role: z.string().optional() })),
  note: z.string().nullable(),
  closed: z.boolean(),
  usedByRules: count,
  /** The open orders that follow it now (owb-ss-lm4: absent until the server counts them). */
  openOrders: z.object({ count, orders: z.array(z.object({ id: z.string(), number: z.string() })) }).optional(),
  /** owr-s3-5 (owr-s3-4): its route; absent from an older server: "as the product says". */
  route: structureRouteSchema.optional(),
  version: z.number().int(),
})
export type StructureRow = z.infer<typeof structureRowSchema>

export const ruleRowSchema = z.object({
  id: z.string(),
  sortOrder: z.number().int(),
  party: z.object({ id: z.string(), name: z.string() }).nullable(),
  category: z.string().nullable(),
  structure: z.object({ id: z.string(), name: z.string(), closed: z.boolean() }),
  active: z.boolean(),
  note: z.string().nullable(),
  closed: z.boolean(),
  dead: z.boolean(),
  deadBecause: z.object({ ruleId: z.string() }).nullable(),
  fitsNow: z.object({ count, orders: z.array(z.object({ id: z.string(), number: z.string() })) }),
  version: z.number().int(),
})
export type RuleRow = z.infer<typeof ruleRowSchema>

const structuresSchema = z.object({ structures: z.array(structureRowSchema), may: z.object({ manage: z.boolean() }) })
// owb-ss-lm4: `byHand` (open orders chosen by hand) and `normalNow` (open orders that go the normal way) — absent until the server counts them.
const rulesSchema = z.object({ rules: z.array(ruleRowSchema), neverUsed: count, byHand: count.nullish(), normalNow: count.nullish(), may: z.object({ write: z.boolean() }) })
export type StructuresRead = z.infer<typeof structuresSchema>
export type RulesRead = z.infer<typeof rulesSchema>

const seg = (value: string): string => encodeURIComponent(value)

export const getStructures = (api: ApiClient, signal?: AbortSignal) => api.get('/production/order-structures', { schema: structuresSchema, signal })
export const createStructure = (api: ApiClient, body: { name: string; teamIds: string[]; peopleUserIds: string[]; note?: string; route?: StructureRouteBody }) =>
  api.post('/production/order-structures', { body, schema: structureRowSchema, idempotencyKey: newIdempotencyKey() })
export const patchStructure = (api: ApiClient, id: string, body: { version: number; name?: string; teamIds?: string[]; peopleUserIds?: string[]; note?: string; route?: StructureRouteBody }) =>
  api.request('PATCH', `/production/order-structures/${seg(id)}`, { body, schema: structureRowSchema, idempotencyKey: newIdempotencyKey() })
export const closeStructure = (api: ApiClient, id: string, open: boolean) => api.post(`/production/order-structures/${seg(id)}/${open ? 'reopen' : 'close'}`, { body: {}, idempotencyKey: newIdempotencyKey() })

export const getRules = (api: ApiClient, signal?: AbortSignal) => api.get('/production/structure-rules', { schema: rulesSchema, signal })
export const createRule = (api: ApiClient, body: { partyId: string | null; category: string | null; structureId: string; note?: string; place?: number }) =>
  api.post('/production/structure-rules', { body, schema: ruleRowSchema, idempotencyKey: newIdempotencyKey() })
export const patchRule = (api: ApiClient, id: string, body: { version: number; partyId?: string | null; category?: string | null; structureId?: string; active?: boolean; note?: string }) =>
  api.request('PATCH', `/production/structure-rules/${seg(id)}`, { body, schema: ruleRowSchema, idempotencyKey: newIdempotencyKey() })
export const orderRules = (api: ApiClient, ids: readonly string[]) =>
  api.request('PUT', '/production/structure-rules/order', { body: { ids }, schema: z.object({ rules: z.array(ruleRowSchema) }), idempotencyKey: newIdempotencyKey() })
/**
 * owr-s3-5 step 3 (walk 122, PL-walks G5; prototype rules.js ruleModal "What this rule does now"; server owr-s3-4) — what a rule as drafted
 * would do NOW, before it is saved: the open orders (and lines) it would take, and the lines that would change their structure (from →
 * to; a null name = the normal way). Orders in work are never counted: they keep what they started with. `ruleId`: the rule being changed
 * (read as if it were changed); none: a new rule, placed where the API would place it.
 */
export const rulePreviewSchema = z.object({
  fits: z.object({ count, lines: count, orders: z.array(z.object({ id: z.string(), number: z.string() })) }),
  changes: z.array(
    z.object({
      orderId: z.string(),
      orderNumber: z.string(),
      lineId: z.string(),
      label: z.string(),
      from: z.object({ structureId: z.string().nullable(), name: z.string().nullable() }),
      to: z.object({ structureId: z.string().nullable(), name: z.string().nullable() }),
    }),
  ),
})
export type RulePreview = z.infer<typeof rulePreviewSchema>

export const previewRule = (api: ApiClient, terms: { ruleId: string | null; partyId: string | null; category: string | null; structureId: string }, signal?: AbortSignal) =>
  api.get('/production/structure-rules/preview', { query: { ruleId: terms.ruleId ?? undefined, partyId: terms.partyId ?? undefined, category: terms.category ?? undefined, structureId: terms.structureId }, schema: rulePreviewSchema, signal })

export const closeRule = (api: ApiClient, id: string, open: boolean) => api.post(`/production/structure-rules/${seg(id)}/${open ? 'reopen' : 'close'}`, { body: {}, idempotencyKey: newIdempotencyKey() })

/** Where a line's structure comes from; BEFORE is the web's own (owb-ss-lm4d): a line of an order in work that kept nothing — the server never sends it. */
export const STRUCTURE_FROM = ['RULE', 'ORDER', 'NORMAL', 'BEFORE'] as const
export type StructureFrom = (typeof STRUCTURE_FROM)[number]

const whenSchema = z.object({ party: z.object({ id: z.string(), name: z.string() }).nullable(), category: z.string().nullable() })

const keptSchema = z.object({
  name: z.string().nullable(),
  when: whenSchema.nullable(),
  teams: z.array(z.object({ id: z.string(), name: z.string(), picture: pictureSchema.nullable() })),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  /** owr-s3-fin1 (prototype rules.js:85 planKeptHTML `snap.steps`): the route's steps the line kept, each its department, in order; none (or absent from an older server): as the product says. */
  steps: z.array(z.object({ departmentId: z.string() })).optional(),
})

export const orderStructureSchema = z.object({
  orderId: z.string(),
  /** The order's head (owb-ss-lm4b; absent from an older server). */
  order: z.object({ number: z.string(), subject: z.string().nullable().optional(), status: z.string(), party: z.object({ id: z.string(), name: z.string() }) }).optional(),
  printed: z.boolean(),
  /** The work started: a first print, or past Confirmed (owb-ss-lm4d; an older answer: its first print). */
  started: z.boolean().optional(),
  byHand: z.object({ structureId: z.string().nullable(), why: z.string(), by: z.string(), at: z.string() }).nullable(),
  lines: z.array(
    z.object({
      salesOrderLineId: z.string(),
      label: z.string(),
      /** Its style's product type (what a rule reads; owb-ss-lm4b). */
      category: z.string().nullable().optional(),
      structure: z.object({ id: z.string(), name: z.string() }).nullable(),
      rule: z.object({ id: z.string() }).nullable(),
      from: z.enum(STRUCTURE_FROM).catch('NORMAL'),
      why: z.string(),
      kept: z.boolean(),
      /** What a kept line kept at the first print (owb-ss-lm4c): name and rule's when as they were, teams, people; absent from an older server. */
      keptAs: keptSchema.nullish(),
      /**
       * Its garment picture's small preview (owb-ss-lm4e; null: none or no files.read; absent from an older server). owb-ss-lm4f: the
       * address as the browser opens it (browserAddress: the local store's `/local-files?token=…` path through this app's `/api`), as the
       * record-picture batch read does.
       */
      picture: z
        .object({ url: z.string(), expiresAt: z.string() })
        .transform((small) => ({ url: browserAddress(small.url), expiresAt: small.expiresAt }))
        .nullish(),
    }),
  ),
  may: z.object({ change: z.boolean() }),
})
export type OrderStructure = z.infer<typeof orderStructureSchema>
export type KeptAs = z.infer<typeof keptSchema>

export const getOrderStructure = (api: ApiClient, orderId: string, signal?: AbortSignal) => api.get(`/production/orders/${seg(orderId)}/structure`, { schema: orderStructureSchema, signal })
export const putOrderStructure = (api: ApiClient, orderId: string, body: { structureId: string | null; why: string }) =>
  api.request('PUT', `/production/orders/${seg(orderId)}/structure`, { body, schema: orderStructureSchema, idempotencyKey: newIdempotencyKey() })
export const backToRules = (api: ApiClient, orderId: string) => api.request('DELETE', `/production/orders/${seg(orderId)}/structure`, { schema: orderStructureSchema, idempotencyKey: newIdempotencyKey() })

const customerRulesSchema = z.object({ rules: z.array(ruleRowSchema), may: z.object({ write: z.boolean() }) })
export type CustomerRules = z.infer<typeof customerRulesSchema>
export const getCustomerRules = (api: ApiClient, partyId: string, signal?: AbortSignal) => api.get(`/production/customers/${seg(partyId)}/structure-rules`, { schema: customerRulesSchema, signal })

/** The office people a structure may name (its own read, under production.structures.manage: active office users, by name, each with its role word). */
export const officePeople = (api: ApiClient, signal?: AbortSignal) =>
  api.get('/production/order-structures/people', { schema: z.object({ people: z.array(z.object({ id: z.string(), name: z.string(), role: z.string().optional() })) }), signal }).then((answer) => answer.people)

/** The kinds of change "Changes" names (the server's STRUCTURE_CHANGE_KINDS). */
export const CHANGE_KINDS = ['RULE_ADDED', 'RULE_CHANGED', 'RULE_ON', 'RULE_OFF', 'RULE_MOVED', 'RULE_CLOSED', 'RULE_REOPENED', 'STRUCTURE_ADDED', 'STRUCTURE_CHANGED', 'STRUCTURE_CLOSED', 'STRUCTURE_REOPENED', 'ORDER_BY_HAND', 'ORDER_BACK'] as const

const named = z.object({ id: z.string(), name: z.string() })
export const changeSchema = z.object({
  id: z.string(),
  at: z.string(),
  who: z.object({ face: z.string(), name: z.string().nullable() }),
  kind: z.enum(CHANGE_KINDS),
  place: z.number().int().nullable(),
  when: whenSchema.nullable(),
  wasWhen: whenSchema.nullable(),
  structure: named.nullable(),
  wasStructure: named.nullable(),
  order: z.object({ id: z.string(), number: z.string() }).nullable(),
})
export type StructureChange = z.infer<typeof changeSchema>
const changesSchema = z.object({ changes: z.array(changeSchema), count })
export type ChangesRead = z.infer<typeof changesSchema>

/** "Changes" (owb-ss-lm4c; prototype rulesPage): who changed a rule, a structure or one order by hand, and when — the newest, and how many. */
export const getChanges = (api: ApiClient, signal?: AbortSignal) => api.get('/production/order-structures/changes', { schema: changesSchema, signal })

/**
 * owr-s3-fin3 (finish audit row 21; prototype rules.js:130) — the routes made on ONE product for ONE customer, read before these rules
 * (the page's last note): each CUSTOMER route of a product's current revision the reader may see, with its product and its customer.
 */
export const customerRouteSchema = z.object({
  id: z.string(),
  name: z.string(),
  style: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  revisionId: z.string(),
  party: z.object({ id: z.string(), name: z.string() }),
})
export type CustomerRoute = z.infer<typeof customerRouteSchema>
const customerRoutesSchema = z.object({ routes: z.array(customerRouteSchema) })

export const getCustomerRoutes = (api: ApiClient, signal?: AbortSignal) => api.get('/production/order-structures/customer-routes', { schema: customerRoutesSchema, signal }).then((answer) => answer.routes)
