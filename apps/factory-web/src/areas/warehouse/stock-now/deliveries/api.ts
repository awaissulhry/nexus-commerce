import { z } from 'zod'
import type { DeliveryAsk, DeliveryTell, NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import { DOOR_KINDS, type DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * The calls of Stock › Deliveries (apps/factory-api modules/inventory/deliveries): what comes and what came, the window "It came…", the press
 * that puts it in stock, its way back, goods without an order, a customer's own material. No money in any of them. Unknown fields are dropped.
 */
const uom = z.enum(UOMS)
export type Uom = z.infer<typeof uom>
const place = z.object({ id: z.string(), code: z.string(), name: z.string() })
export type Place = z.infer<typeof place>
const named = z.object({ id: z.string(), name: z.string() })
const thing = z.object({ name: z.string(), kind: z.string(), colour: z.string().nullable(), quantity: z.string(), uom, hides: z.number().nullable() })
export type Thing = z.infer<typeof thing>

const comingSchema = z.object({
  purchaseOrderId: z.string(),
  number: z.string(),
  version: z.number(),
  companyId: z.string(),
  site: place,
  supplier: named,
  things: z.number(),
  first: z.array(thing),
  day: z.string(),
  dayFrom: z.enum(['THEY_SAID', 'WANTED']),
  daysLate: z.number(),
  partly: z.boolean(),
  waiting: z.array(z.string()).nullable(),
  onTheWay: z.object({ parcels: z.number().nullable(), note: z.string().nullable(), carrier: z.string().nullable(), expected: z.string().nullable() }).nullable(),
  mayReceive: z.boolean(),
})
export type Coming = z.infer<typeof comingSchema>
const customerSchema = z.object({ orderId: z.string(), number: z.string(), companyId: z.string(), customer: named, things: z.number(), first: z.array(thing), wantedBy: z.string().nullable(), saidAll: z.object({ at: z.string(), by: z.string().nullable() }).nullable(), waits: z.boolean(), mayReceive: z.boolean() })
export type FromCustomer = z.infer<typeof customerSchema>
const cameSchema = z.object({
  receiptId: z.string(),
  number: z.string(),
  version: z.number(),
  companyId: z.string(),
  site: place,
  from: named,
  fromCustomer: z.boolean(),
  order: z.object({ id: z.string(), number: z.string(), takenBack: z.enum(['WAITS', 'GOES', 'STAYS']) }).nullable(),
  things: z.number(),
  first: z.array(thing),
  at: z.string(),
  by: z.string().nullable(),
  places: z.array(z.string()),
  state: z.enum(['IN_STOCK', 'WAITS_CHECK', 'NOT_GOOD', 'WAITS_YES', 'NO_ORDER']),
  notGood: z.number(),
  badDelivery: z.object({ id: z.string(), number: z.string(), status: z.string() }).nullable(),
  mayTakeBack: z.boolean(),
  /** Nobody said yet what these goods cost, and this person may know. */
  asksWorth: z.boolean(),
})
export type Came = z.infer<typeof cameSchema>
const listSchema = z.object({ asOf: z.string(), today: z.string(), coming: z.array(comingSchema), moreComing: z.boolean(), fromCustomers: z.array(customerSchema), came: z.array(cameSchema) })
export type Deliveries = z.infer<typeof listSchema>

export function readDeliveries(api: ApiClient, query: { readonly siteId?: string | null; readonly q?: string }, signal?: AbortSignal): Promise<Deliveries> {
  return api.get('/inventory/deliveries', { query: { siteId: query.siteId || undefined, q: query.q?.trim() || undefined }, schema: listSchema, signal })
}

const countsSchema = z.object({ deliveries: z.number(), counts: z.number() })
export type StockCounts = z.infer<typeof countsSchema>
export const readStockCounts = (api: ApiClient, signal?: AbortSignal): Promise<StockCounts> => api.get('/inventory/deliveries/counts', { schema: countsSchema, signal })

// ---- "It came…" ----
const windowLine = z.object({
  purchaseOrderLineId: z.string(),
  seq: z.number(),
  item: z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string(), tracking: z.string(), baseUom: uom }),
  colour: named.nullable(),
  supplierCode: z.string().nullable(),
  uom,
  ordered: z.string(),
  open: z.string(),
  cameBefore: z.string(),
  hides: z.number().nullable(),
  countsHides: z.boolean(),
  toleranceFrom: z.enum(['LINE', 'RULE', 'LEATHER', 'NONE']),
  overPct: z.string().nullable(),
  underPct: z.string().nullable(),
  waitsTest: z.boolean(),
  oneDyeBatch: z.boolean(),
  place: place.extend({ why: z.enum(['LAST', 'USUAL', 'STORE']) }).nullable(),
})
export type DueLine = z.infer<typeof windowLine>
const windowSchema = z.object({
  order: z.object({ id: z.string(), number: z.string(), version: z.number(), companyId: z.string(), site: place }),
  supplier: named,
  notice: z.object({ id: z.string(), parcels: z.number().nullable(), note: z.string().nullable(), ddtNumber: z.string().nullable(), ddtDate: z.string().nullable() }).nullable(),
  lines: z.array(windowLine),
  places: z.array(place),
  holdPlace: z.string().nullable(),
  grades: z.array(z.string()),
  contact: z.object({ id: z.string(), name: z.string(), email: z.string() }).nullable(),
  language: z.enum(['it', 'en']),
  mail: z.object({ ready: z.boolean(), why: z.enum(['NO_MAILBOX', 'NO_CONTACT', 'NO_COMPANY']).nullable() }),
  may: z.object({ tell: z.boolean(), takeBack: z.boolean(), photos: z.boolean(), letter: z.boolean() }),
})
export type DeliveryFacts = z.infer<typeof windowSchema>
export const readDeliveryWindow = (api: ApiClient, purchaseOrderId: string): Promise<DeliveryFacts> => api.get('/inventory/deliveries/window', { query: { purchaseOrderId }, schema: windowSchema })

export interface CameBody {
  readonly purchaseOrderId: string
  readonly version: number
  readonly lines: readonly {
    readonly purchaseOrderLineId: string
    readonly came?: string
    readonly hides?: readonly { readonly area: string; readonly supplierCode?: string | null; readonly grade?: string | null; readonly notGood?: { readonly fault: NotGoodFault; readonly word?: string | null } }[]
    readonly sum?: { readonly area: string; readonly hides: number }
    readonly locationId?: string | null
    readonly theirLot?: string | null
    readonly notGood?: { readonly fault: NotGoodFault; readonly quantity: string; readonly word?: string | null }
    readonly moreReason?: string | null
  }[]
  readonly supplierDdtNumber?: string | null
  readonly supplierDdtDate?: string | null
  readonly shipNoticeId?: string
  readonly tell: DeliveryTell
  readonly ask: DeliveryAsk
  readonly contactId?: string | null
  readonly word?: string | null
  readonly photos: number
  readonly override?: OverrideInput
}
const cameAnswer = z.object({
  receipt: z.object({ id: z.string(), number: z.string(), version: z.number(), status: z.string() }),
  order: z.object({ id: z.string(), number: z.string(), done: z.boolean() }),
  things: z.number(),
  hides: z.number(),
  places: z.array(z.string()),
  onHold: z.array(z.object({ name: z.string(), quantity: z.string(), uom, place: z.string() })),
  missing: z.array(z.object({ name: z.string(), quantity: z.string(), uom })),
  badDelivery: z.object({ id: z.string(), number: z.string(), version: z.number() }).nullable(),
  telling: z.object({ how: z.enum(['MAIL', 'OUTSIDE']), goesAt: z.string() }).nullable(),
  waitsForYes: z.boolean(),
  tags: z.object({ printing: z.number(), printer: z.string().nullable() }),
  notes: z.array(z.object({ code: z.string(), message: z.string() })),
})
export type CameAnswer = z.infer<typeof cameAnswer>
export const putInStock = (api: ApiClient, body: CameBody, idempotencyKey: string): Promise<CameAnswer> => api.post('/inventory/deliveries', { body, schema: cameAnswer, idempotencyKey })

const backAnswer = z.object({ waitsAgain: z.string().nullable(), receipt: z.object({ id: z.string(), number: z.string() }), told: z.object({ id: z.string(), number: z.string() }).nullable() })
export type BackAnswer = z.infer<typeof backAnswer>
export const takeBack = (api: ApiClient, receiptId: string, reason: string | null, idempotencyKey: string): Promise<BackAnswer> => api.post(`/inventory/deliveries/${encodeURIComponent(receiptId)}/back`, { body: reason ? { reason } : {}, schema: backAnswer, idempotencyKey })

/** May the delivery still be taken back, and if not what used its goods (the receipt's own record says it). */
const reversalSchema = z.object({
  receipt: z.object({
    reversal: z.object({ possible: z.boolean(), blockers: z.array(z.object({ code: z.enum(['ISSUED', 'MOVED', 'LEFT_STOCK', 'ADDED']), where: z.string(), items: z.array(z.object({ code: z.string() })) })) }).nullable(),
  }),
})
export type Used = z.infer<typeof reversalSchema>['receipt']['reversal']
export const readUsed = (api: ApiClient, receiptId: string): Promise<Used> => api.get(`/inventory/receipts/${encodeURIComponent(receiptId)}`, { schema: reversalSchema }).then((answer) => answer.receipt.reversal)

// ---- goods without an order ----
const looseSchema = z.object({
  may: z.object({ keep: z.boolean(), newSupplier: z.boolean(), newMaterial: z.boolean(), photos: z.boolean(), takeBack: z.boolean() }),
  places: z.array(place),
  usual: z.array(z.object({ kind: z.enum(DOOR_KINDS), placeId: z.string() })),
  site: place,
  waitsAt: place.nullable(),
  suppliers: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), openOrders: z.array(z.object({ id: z.string(), number: z.string() })) })),
  items: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), kind: z.string(), tracking: z.string(), baseUom: uom, uoms: z.array(uom), placeId: z.string().nullable(), colours: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })) })),
})
export type LooseChoices = z.infer<typeof looseSchema>
export type LooseItem = LooseChoices['items'][number]
export const readLoose = (api: ApiClient, siteId: string, q: string): Promise<LooseChoices> => api.get('/inventory/deliveries/without-order', { query: { siteId, q: q.trim() || undefined }, schema: looseSchema })
export interface LooseBody {
  readonly doorNoteId?: string
  readonly siteId: string
  readonly supplierId?: string
  readonly newSupplier?: { readonly name: string }
  readonly keep: boolean
  readonly supplierDdtNumber?: string | null
  readonly note?: string | null
  readonly lines: readonly {
    readonly itemId?: string
    readonly newItem?: { readonly name: string; readonly kind: DoorKind; readonly uom: Uom }
    readonly itemColourId?: string | null
    readonly quantity: string
    readonly uom?: Uom
    readonly hideCount?: number | null
    readonly hideAreas?: readonly string[]
    readonly locationId?: string
  }[]
}
const looseAnswer = z.object({
  receipt: z.object({ id: z.string(), number: z.string() }),
  inStock: z.boolean(),
  waitsAt: z.string().nullable(),
  buyer: z.string().nullable(),
  made: z.object({ supplier: z.boolean(), materials: z.array(z.string()) }),
  places: z.array(z.string()),
  hides: z.number(),
  waitsCheck: z.array(z.string()),
  tags: z.object({ printing: z.number(), printer: z.string().nullable() }),
})
export type LooseAnswer = z.infer<typeof looseAnswer>
export const takeInLoose = (api: ApiClient, body: LooseBody, idempotencyKey: string): Promise<LooseAnswer> => api.post('/inventory/deliveries/without-order', { body, schema: looseAnswer, idempotencyKey })

// ---- written at the door ----
const noteSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(['WAITING', 'USED', 'SENT_BACK', 'TAKEN_BACK']),
  site: place,
  supplier: z.object({ id: z.string().nullable(), name: z.string() }),
  lines: z.array(z.object({ name: z.string(), itemId: z.string().nullable(), itemColourId: z.string().nullable(), kind: z.enum(DOOR_KINDS).nullable(), uom: uom.nullable(), quantity: z.string(), hides: z.number().nullable() })),
  paper: z.string().nullable(),
  word: z.string().nullable(),
  writtenAt: z.string(),
  by: z.string().nullable(),
  mine: z.boolean(),
  photos: z.array(z.string()),
  receipt: z.object({ id: z.string(), number: z.string() }).nullable(),
  endedAt: z.string().nullable(),
  endedBy: z.string().nullable(),
  endedWord: z.string().nullable(),
  may: z.object({ use: z.boolean(), close: z.boolean() }),
})
export type DoorNote = z.infer<typeof noteSchema>
const oneNote = z.object({ note: noteSchema })
const notePath = (id: string) => `/inventory/door-notes/${encodeURIComponent(id)}`
export const readNotes = (api: ApiClient): Promise<readonly DoorNote[]> => api.get('/inventory/door-notes', { schema: z.object({ notes: z.array(noteSchema) }) }).then((answer) => answer.notes)
export const readNote = (api: ApiClient, id: string): Promise<DoorNote> => api.get(notePath(id), { schema: oneNote }).then((answer) => answer.note)
export interface NoteBody {
  readonly siteId: string
  readonly supplierName: string
  readonly supplierId?: string | null
  readonly lines: readonly { readonly name: string; readonly itemId?: string | null; readonly itemColourId?: string | null; readonly kind?: DoorKind | null; readonly uom?: Uom | null; readonly quantity: string; readonly hides?: number | null }[]
  readonly paper?: string | null
  readonly word?: string | null
}
export const writeNote = (api: ApiClient, body: NoteBody, idempotencyKey: string): Promise<{ note: DoorNote; asked: string | null }> => api.post('/inventory/door-notes', { body, schema: oneNote.extend({ asked: z.string().nullable() }), idempotencyKey })
export const closeNote = (api: ApiClient, note: Pick<DoorNote, 'id' | 'version'>, word: string, idempotencyKey: string): Promise<unknown> => api.post(`${notePath(note.id)}/close`, { body: { version: note.version, word }, schema: oneNote, idempotencyKey })
export const takeNoteBack = (api: ApiClient, note: Pick<DoorNote, 'id' | 'version'>, idempotencyKey: string): Promise<unknown> => api.post(`${notePath(note.id)}/back`, { body: { version: note.version }, schema: oneNote, idempotencyKey })

// ---- a customer's own material ----
const customerWindow = z.object({
  order: z.object({ id: z.string(), number: z.string(), companyId: z.string() }),
  customer: named,
  site: place,
  lines: z.array(z.object({ item: z.object({ id: z.string(), code: z.string(), name: z.string(), tracking: z.string() }), colour: named.nullable(), uom, open: z.string(), came: z.boolean(), place: place.nullable() })),
  places: z.array(place),
})
export type CustomerFacts = z.infer<typeof customerWindow>
export const readCustomerWindow = (api: ApiClient, orderId: string): Promise<CustomerFacts> => api.get('/inventory/deliveries/from-customer', { query: { orderId }, schema: customerWindow })
export interface CustomerBody {
  readonly siteId: string
  readonly partyId: string
  readonly orderId: string
  readonly locationId: string
  readonly supplierDdtNumber?: string | null
  /** Nothing more comes for the order. */
  readonly thatIsAll?: boolean
  readonly lines: readonly { readonly itemId: string; readonly itemColourId?: string | null; readonly quantity: string; readonly uom: Uom }[]
}
export const takeInFromCustomer = (api: ApiClient, body: CustomerBody, idempotencyKey: string): Promise<{ id: string; number: string }> =>
  api.post('/inventory/receipts/customer', { body, schema: z.object({ receipt: z.object({ id: z.string(), number: z.string() }) }), idempotencyKey }).then((answer) => answer.receipt)
/** "That is all, go on" without goods today, or taken back: it is still to come. */
export const sayAll = (api: ApiClient, orderId: string, all: boolean, idempotencyKey: string): Promise<{ materials: number }> => api.post('/inventory/receipts/customer/all', { body: { orderId, all }, schema: z.object({ materials: z.number() }), idempotencyKey })
