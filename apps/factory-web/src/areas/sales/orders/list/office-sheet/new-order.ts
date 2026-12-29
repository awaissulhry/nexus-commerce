import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import type { SheetColumnId } from '../../../../../lib/orders-sheet/model'
import { partyRowSchema, type PartyRow } from '../../../quotes/api'
import { createOfficeDraft, officeDraftPort } from '../../draft/api'
import { partyFromAddress } from '../../model'

/**
 * FR-11 (fix round 2026-12-21, R2 #6) — `?new=1&party=<id>`, the door of a customer's page ("New order" on the customer's band) and of
 * the draft start ("Type a catalogue order now"): the New order window opens with THAT customer chosen. Pure, beside the window:
 *   - the window opens at once for a person who may (orders.manage), with the address's customer, or none;
 *   - the chosen customer is only READ (GET /parties/:id, under parties.view's own wall — the same right as the window's search; a customer
 *     the person does not reach answers 404, and the window says it could not be read and searches as before);
 *   - nothing is written until the person presses "Start the order": a reload of the address opens the window again, never a second draft.
 */

export interface NewOrderWindow {
  readonly kind: 'pick'
  readonly seed: { readonly column: SheetColumnId; readonly value: string }
  /** The customer the door chose (a valid id), or null: the person picks one. */
  readonly party: string | null
  /** The product the door names ("Order it…" on a product's page): it stands in the first line of the new order. Absent: none. */
  readonly product?: string
}

/** The window `?new=1` opens (null: none — no `new=1`, or a person who may not start an order). */
export function newOrderWindowOf(params: { get(name: string): string | null } | null, manage: boolean): NewOrderWindow | null {
  if (params?.get('new') !== '1' || !manage) return null
  const product = params.get('product')?.trim().toLowerCase() ?? ''
  return { kind: 'pick', seed: { column: 'customer', value: '' }, party: partyFromAddress(params), ...(UUID.test(product) ? { product } : {}) }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The new order, with the door's product in its first line: its id. The order is made first; a product that cannot be read, or not be ordered,
 * leaves it without a line (the person picks one there), never without the order.
 */
export async function startOrderOf(api: ApiClient, body: Parameters<typeof createOfficeDraft>[1], product: string | undefined): Promise<string> {
  const { request } = await createOfficeDraft(api, body)
  if (product) {
    try {
      const { style } = await api.get(`/product/styles/${encodeURIComponent(product)}`, { schema: z.object({ style: z.object({ code: z.string(), name: z.string().nullable() }) }) })
      await officeDraftPort(api).addCustomLine(request.id, { version: request.version, line: { kind: 'DESCRIBED', description: style.name?.trim() || style.code, styleId: product } }, newIdempotencyKey())
    } catch {
      return request.id
    }
  }
  return request.id
}

/** The window's customer: none asked (search), being read, read (chosen), or not read (search, with why). */
export type ChosenCustomer = { readonly state: 'none' } | { readonly state: 'reading' } | { readonly state: 'found'; readonly party: PartyRow } | { readonly state: 'unread' }

/** Where the window starts: with a customer from the door it reads it first. */
export const chosenStartOf = (party: string | null | undefined): ChosenCustomer => (party ? { state: 'reading' } : { state: 'none' })

/** Whether the window searches the customers (no customer chosen, or the door's could not be read). */
export const searches = (chosen: ChosenCustomer): boolean => chosen.state === 'none' || chosen.state === 'unread'

/**
 * The door's customer, read — one GET, never a write. Any refusal (not reached, gone, offline) is `unread`: the window then says so and
 * searches. An abort is no answer (the window closed).
 */
export async function readChosenCustomer(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<ChosenCustomer | null> {
  try {
    const answer = await api.get(`/parties/${encodeURIComponent(partyId)}`, { schema: z.object({ party: partyRowSchema }), signal })
    return { state: 'found', party: answer.party }
  } catch {
    return signal?.aborted ? null : { state: 'unread' }
  }
}

/** The one customer the typed words name: the answer is of these words, and holds one. Nothing typed, or several: nobody is guessed. */
export const onlyOf = <Row>(found: readonly Row[] | null, foundFor: string, typed: string): Row | null => (typed.trim() !== '' && foundFor === typed && found?.length === 1 ? found[0]! : null)
