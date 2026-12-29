import { z } from 'zod'
import type { DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import type { ApiClient } from '../../../../lib/api/client'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../../shared/task-api'

/**
 * Goods without a PO's calls (B-W2b-300; apps/factory-api modules/inventory/unplanned, contract.ts; inventory.receive at the
 * device's site): where they wait and the suppliers to pick, the materials found by a typed code, the goods taken in with ONE
 * call (the receipt takes its number from the office: online only), the receipt read again. The DDT photo goes through Receive
 * goods' own `uploadDdtPhoto` (the receipt's photo route). No field carries money or a person.
 */

const place = z.object({ id: z.string(), code: z.string(), name: z.string() })
const tracking = z.enum(['NONE', 'LOT', 'HIDE'])

const start = z.object({
  serverTime: z.string(),
  holding: place.nullable(),
  suppliers: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
})
export type UnplannedStart = z.infer<typeof start>

const material = z.object({ id: z.string(), code: z.string(), name: z.string(), tracking, baseUom: z.string(), purchaseUom: z.string(), colours: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })) })
export type Material = z.infer<typeof material>

const receipt = z.object({
  id: z.string(),
  number: z.string(),
  state: z.enum(['WAITING', 'ORDER_NAMED', 'KEPT', 'SENT_BACK']),
  supplier: z.object({ id: z.string(), name: z.string() }),
  holding: place.nullable(),
  supplierDdtNumber: z.string().nullable(),
  supplierDdtDate: z.string().nullable(),
  receivedAt: z.string(),
  buyerAsked: z.boolean(),
  ddtPhotos: z.number(),
  lines: z.array(z.object({ id: z.string(), seq: z.number(), label: z.string(), item: z.object({ id: z.string(), code: z.string(), name: z.string(), tracking }), colour: z.object({ code: z.string(), name: z.string() }).nullable(), quantity: z.string(), uom: z.string(), hideCount: z.number().nullable() })),
})
export type UnplannedReceipt = z.infer<typeof receipt>

export function fetchStart(api: ApiClient, q?: string): Promise<TaskOutcome<UnplannedStart>> {
  return floorRead(api, '/inventory/receiving/unplanned/start', { query: { q: q?.trim() || undefined }, schema: start })
}

export function fetchMaterials(api: ApiClient, q: string): Promise<TaskOutcome<Material[]>> {
  return floorRead(api, '/inventory/receiving/unplanned/items', { query: { q: q.trim() }, schema: z.object({ items: z.array(material) }) }).then((answer) => (answer.ok ? { ok: true, value: answer.value.items } : answer))
}

/** "Written at the door": words about a supplier or a material nobody here may add (apps/factory-api inventory/door-notes). */
export interface WordsBody {
  readonly supplierName: string
  readonly supplierId: string | null
  readonly lines: readonly { readonly name: string; readonly itemId: string | null; readonly itemColourId: string | null; readonly kind: DoorKind | null; readonly uom: Uom | null; readonly quantity: string; readonly hides: number | null }[]
  readonly paper: string | null
}
const written = z.object({ note: z.object({ id: z.string(), version: z.number(), supplier: z.object({ name: z.string() }), lines: z.array(z.object({ name: z.string(), quantity: z.string(), uom: z.string().nullable(), hides: z.number().nullable() })) }), asked: z.string().nullable() })
export type Written = z.infer<typeof written>
export const writeWords = (api: ApiClient, body: WordsBody, key: string): Promise<TaskOutcome<Written>> => floorWrite(api, 'POST', '/inventory/door-notes', { body, schema: written, idempotencyKey: key })
export const takeWordsBack = (api: ApiClient, note: Pick<Written['note'], 'id' | 'version'>, key: string): Promise<TaskOutcome<unknown>> => floorWrite(api, 'POST', `/inventory/door-notes/${seg(note.id)}/back`, { body: { version: note.version }, schema: z.object({ note: z.object({ id: z.string() }) }), idempotencyKey: key })

export interface UnplannedBody {
  readonly supplierId: string
  readonly holdingLocationId?: string
  readonly placeCode?: string
  readonly supplierDdtNumber?: string | null
  readonly supplierDdtDate?: string | null
  readonly note?: string | null
  readonly lines: readonly { readonly itemId: string; readonly itemColourId: string | null; readonly quantity: string; readonly hideCount?: number | null }[]
}

/** POST /inventory/receiving/unplanned with the screen's key (kept while the body is the same: a retry is answered, never taken in twice). */
export function postUnplanned(api: ApiClient, body: UnplannedBody, key: string): Promise<TaskOutcome<UnplannedReceipt>> {
  return floorWrite(api, 'POST', '/inventory/receiving/unplanned', { body, schema: z.object({ receipt }), idempotencyKey: key }).then((answer) => (answer.ok ? { ok: true, value: answer.value.receipt } : answer))
}

export function fetchUnplanned(api: ApiClient, receiptId: string): Promise<TaskOutcome<UnplannedReceipt>> {
  return floorRead(api, `/inventory/receiving/unplanned/${seg(receiptId)}`, { schema: z.object({ receipt }) }).then((answer) => (answer.ok ? { ok: true, value: answer.value.receipt } : answer))
}
