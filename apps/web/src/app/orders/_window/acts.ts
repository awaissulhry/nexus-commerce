/**
 * Every press on an order that changes something, as one call with its answer in words. Orders, the order window, Outbound,
 * Messages and Today press the same ones. A refusal is always the server's own sentence; nothing here decides.
 */
import type { BuyerDecision } from '@nexus/shared/buyers'
import type { InvoiceBuyer, OrderChoices } from '@nexus/shared/orders'
import { commandKeyFor } from '@/lib/command-key'
import type { Kept } from '../_lib/words'
import { get, send, type Answer } from '../../messages/_lib/api'

const QUEUE = '/fulfillment/outbound/orders'
const at = encodeURIComponent
interface Moved { held?: number; released?: number; woken?: number; snoozed?: number; /** Released orders whose hold can be put back as it was. */ undo?: string[]; skipped?: Array<{ orderId?: string; reason: string; detail?: string }> }
/** null = done; else why not. */
export type Problem = string | null

const moved = (answer: Answer<Moved>, field: 'held' | 'released' | 'woken' | 'snoozed'): Problem =>
  answer.error ?? (answer.data?.[field] ? null : answer.data?.skipped?.find((s) => s.detail)?.detail ?? 'Nothing was changed.')

export const hold = async (ids: readonly string[], reason: string, until: string | null): Promise<Problem> =>
  until ? moved(await send<Moved>('POST', `${QUEUE}/snooze`, { orderIds: ids, hold: true, reason, until }), 'snoozed') : moved(await send<Moved>('POST', `${QUEUE}/hold`, { orderIds: ids, reason }), 'held')
/** Many at once: how many changed, and why the others did not. */
export interface Many { done: number; not: string[]; error: string | null }
/** `ids`: the orders that this press put on hold. One that was on hold before is not in it: an Undo must not release it. */
export interface Held extends Many { ids: string[]; skipped: Array<{ orderId: string; reason: string; detail?: string }> }
const many = (answer: Answer<Moved>, field: 'held' | 'released' | 'snoozed'): Many => ({ done: answer.data?.[field] ?? 0, not: [...new Set((answer.data?.skipped ?? []).flatMap((one) => one.detail ?? []))], error: answer.error })
const heldOf = (ids: readonly string[], answer: Answer<Moved>, field: 'held' | 'snoozed'): Held => {
  const skipped = (answer.data?.skipped ?? []).flatMap((one) => (one.orderId ? [{ orderId: one.orderId, reason: one.reason, ...(one.detail ? { detail: one.detail } : {}) }] : []))
  const left = new Set(skipped.map((one) => one.orderId))
  return { ...many(answer, field), ids: answer.data ? ids.filter((id) => !left.has(id)) : [], skipped }
}
/** Until Release: the parcels of these orders, and an order without a parcel that is late. */
export const holdOpen = async (ids: readonly string[], reason: string): Promise<Held> => heldOf(ids, await send<Moved>('POST', `${QUEUE}/hold`, { orderIds: ids, reason }), 'held')
/** Until a time, at the latest 2 hours before the ship-by of each. `until` null = each as long as that. */
export const holdUntil = async (ids: readonly string[], reason: string, until: string | null): Promise<Held> => heldOf(ids, await send<Moved>('POST', `${QUEUE}/snooze`, { orderIds: ids, hold: true, reason, ...(until ? { until } : {}) }), 'snoozed')
export const holdMany = (ids: readonly string[], reason: string, until: string | null): Promise<Held> => (until ? holdUntil(ids, reason, until) : holdOpen(ids, reason))
/** `undo` = the released orders whose hold can come back exactly: the same reason, the same end. */
export const releaseMany = async (ids: readonly string[]): Promise<Many & { undo: string[] }> => { const answer = await send<Moved>('POST', `${QUEUE}/release`, { orderIds: ids }); return { ...many(answer, 'released'), undo: answer.data?.undo ?? [] } }
export const putHoldsBack = async (ids: readonly string[]): Promise<Problem> => {
  const answer = await send<Moved>('POST', `${QUEUE}/release/undo`, { orderIds: ids }, { key: commandKeyFor(`release-undo:${[...ids].sort().join()}`) })
  const not = answer.data?.skipped ?? []
  return answer.error ?? (not.length ? `${not.length} of ${ids.length}: ${not.find((one) => one.detail)?.detail ?? 'it cannot come back as it was.'}` : null)
}
/** Before a button for many orders: which of them wait for a person, and why. `go` = the ones it works on without a question. */
export type AskAct = 'release' | 'shipped'
export interface AskAnswer { lines: Array<{ id: string; number: string; buyer: string | null; why: string; /** false = the press cannot do it, whatever a person says. */ can: boolean }>; go: string[]; closed: number; stockKnown: boolean }
export const askBefore = (what: AskAct, ids: readonly string[]) => send<AskAnswer>('POST', '/orders/bulk-ask', { act: what, orderIds: ids })
/** A wait, a hold or "put aside": whatever it is, it ends. */
export async function release(ids: readonly string[], shipAnyway = false): Promise<Problem> {
  const first = moved(await send<Moved>('POST', `${QUEUE}/release`, { orderIds: ids, ...(shipAnyway ? { shipAnyway: true } : {}) }), 'released')
  if (!first || shipAnyway) return first
  return (await wake(ids)) === null ? null : first
}
export const wake = async (ids: readonly string[]): Promise<Problem> => moved(await send<Moved>('POST', `${QUEUE}/wake`, { orderIds: ids }), 'woken')
export const shipPart = async (id: string): Promise<Problem> => (await send('POST', `${QUEUE}/${at(id)}/ship-what-we-have`, {})).error
export const letAmazonShip = async (id: string, speed: string): Promise<Problem> => (await send('POST', '/stock/mcf/create', { orderId: id, shippingSpeed: speed })).error
/** The order is cancelled, and Amazon still sends it. `shipment` = its row on Multi-Channel. Amazon answers now: done, or too late. */
export const cancelAtAmazon = async (shipment: string): Promise<Problem> => {
  const answer = await send('POST', `/stock/mcf/${at(shipment)}/cancel`, { reason: 'The order was cancelled on its channel' })
  if (answer.error === null) return null
  if (answer.code === 'AMAZON_REFUSED') return 'Too late: Amazon says that the parcel is on its way out. When it comes back, make a return for it.'
  if (answer.code === 'HANDBACK_FAILED') return 'Amazon cancelled it. Its pieces could not be given back in Nexus: look at them under Outbound › Multi-Channel.'
  return `It is not cancelled at Amazon. ${answer.error}`
}
export const createParcel = async (id: string): Promise<Problem> => {
  const answer = await send<{ created?: number; errors?: Array<{ reason: string }> }>('POST', '/fulfillment/shipments/bulk-create', { orderIds: [id] })
  return answer.error ?? (answer.data?.created ? null : answer.data?.errors?.[0]?.reason ?? 'No parcel was made.')
}

export const answerCancel = async (id: string, cancelled: boolean): Promise<Problem> => (await send('POST', `/orders/${at(id)}/cancel/answer`, { cancelled })).error
/** Cancelled in Nexus, but the channel says it shipped. `pieces` came back on sale at the cancel; `shared`: more of them, in stock two businesses share. */
export interface Went { part: boolean; pieces: number; shared: number }
export const readWent = (id: string) => get<{ went: Went | null }>(`/orders/${at(id)}/cancel`)
/** A person saw it there. `took` left the stock now; `look` = pieces nobody but a person can count. */
export const sayItShipped = (id: string, takePieces: boolean) => send<{ part: boolean; took: number; look: number }>('POST', `/orders/${at(id)}/cancel/answer`, { cancelled: false, takePieces }, { key: commandKeyFor(`it-shipped:${id}`) })
export const putPiecesBack = async (id: string): Promise<Problem> => (await send('POST', `/orders/${at(id)}/cancel/answer/undo`, undefined, { key: commandKeyFor(`it-shipped-undo:${id}`) })).error
/** An order that a channel sent and Nexus could not take in: ask the channel once more, now; or a person did it by hand. */
export const againNotTaken = (id: string) => send<{ state: 'IN' | 'STILL' | 'NO_ANSWER' | 'CANNOT'; words: string }>('POST', `/orders/not-taken/${at(id)}/again`)
export const byHandNotTaken = async (id: string): Promise<Problem> => (await send('POST', `/orders/not-taken/${at(id)}/by-hand`)).error
export const undoByHand = async (id: string): Promise<Problem> => (await send('POST', `/orders/not-taken/${at(id)}/by-hand/undo`, undefined, { key: commandKeyFor(`by-hand-undo:${id}`) })).error
export const lookAtChange = (id: string) => send<{ state: string; words: string }>('POST', `/orders/${at(id)}/change-size/look`)
export interface SizePress { lineId: string; toProductId: string; fromProductId: string | null; way: string | null; tookOut?: boolean }
export interface SizeAnswer { state: 'DONE' | 'NOT_SURE'; changeId: string; words: string }
/** One key per press: a lost answer never sends another size twice. */
export const changeSize = (id: string, press: SizePress) => send<SizeAnswer>('POST', `/orders/${at(id)}/change-size`, press, { key: commandKeyFor(`change-size:${id}:${press.lineId}:${press.toProductId}`) })
export const undoSize = (id: string, changeId: string, tookOut?: boolean) => send<SizeAnswer>('POST', `/orders/${at(id)}/change-size/${at(changeId)}/undo`, { ...(tookOut ? { tookOut } : {}) }, { key: commandKeyFor(`change-size-undo:${id}:${changeId}`) })

export const decide = async (buyerId: string, decision: BuyerDecision | null): Promise<Problem> => (await send('PUT', `/buyers/${at(buyerId)}/decision`, { decision })).error
export interface TaxForm { fiscalKind: 'B2B' | 'B2C'; partitaIva: string; codiceFiscale: string; codiceDestinatario: string; pecEmail: string }
export const saveTax = (path: string, tax: Partial<TaxForm> & { buyer?: InvoiceBuyer; orderId?: string }) => send<{ orders: number }>('PUT', path, tax)

export interface Invoiced { newlyIssued: number; alreadyIssued: number; failed: number; errors: Array<{ orderId: string; error: string }> }
export const makeInvoices = (ids: readonly string[]) => send<Invoiced>('POST', '/orders/bulk-issue-invoices', { orderIds: ids }, { key: commandKeyFor(`orders:Issue invoices:${[...ids].sort().join(',')}`) })
export interface ReviewsAsked { results?: Array<{ outcome: 'sent' | 'waiting' | 'not_sent' | 'failed' | 'held'; words: string }>; words?: string }
export const askReviews = (ids: readonly string[]) => send<ReviewsAsked>('POST', '/orders/bulk-request-reviews', { orderIds: ids }, { key: commandKeyFor(`orders:Request reviews:${[...ids].sort().join(',')}`) })
/** `untaken`: pieces that left with a marked order, and that did not go out of the stock. */
export interface MarkedShipped { updated: number; refused: Array<{ orderId: string; reason: string }>; untaken: Array<{ orderId: string; sku: string | null; units: number }> }
export const markShipped = (ids: readonly string[]) => send<MarkedShipped>('POST', '/orders/bulk-mark-shipped', { orderIds: ids })
export const toTrash = (ids: readonly string[]) => send('POST', '/orders/bulk-soft-delete', { ids }, { key: commandKeyFor(`orders:Move to Trash:${[...ids].sort().join(',')}`) })
export const fromTrash = (ids: readonly string[]) => send('POST', '/orders/bulk-restore', { ids }, { key: commandKeyFor(`orders:Restore:${[...ids].sort().join(',')}`) })
export const deleteForGood = (ids: readonly string[]) => send<{ purged?: number; kept?: Kept[] }>('POST', '/orders/bulk-hard-delete', { ids })
export interface Tagged { tag: { id: string; name: string; colour: string | null } | null; orders: string[] }
export const tagOrders = (ids: readonly string[], name: string, on: boolean) => send<Tagged>('POST', '/orders/bulk-tag', { orderIds: ids, name, on })
/** The tags orders have now, the most used first. */
export const orderTags = async (): Promise<string[]> => ((await get<OrderChoices>('/orders/all/choices')).data?.tags ?? []).map((tag) => tag.label)

export const addNote = async (id: string, body: string): Promise<Problem> => (await send('POST', `/orders/${at(id)}/notes`, { body }, { key: commandKeyFor(`order-note-add:${id}:${body}`) })).error
export const changeNote = async (id: string, noteId: string, what: 'pin' | 'unpin' | 'delete'): Promise<Problem> =>
  (await send(what === 'delete' ? 'DELETE' : 'PATCH', `/orders/${at(id)}/notes/${at(noteId)}`, what === 'delete' ? undefined : { pinned: what === 'pin' }, { key: commandKeyFor(`order-note-${what}:${id}:${noteId}`) })).error
export const channelsAddress = async (id: string): Promise<Problem> => (await send('DELETE', `/orders/${at(id)}/ship-to`)).error
export const markDelivered = async (id: string): Promise<Problem> => (await send('POST', `/orders/${at(id)}/mark-delivered`, { deliveredAt: new Date().toISOString() })).error

// ── A buyer ─────────────────────────────────────────────────────────
export const buyerTags = async (id: string, tags: readonly string[]): Promise<Problem> => (await send('PATCH', `/customers/${at(id)}/tags`, { tags })).error
export const joinBuyers = async (into: string, id: string): Promise<Problem> => (await send('POST', '/buyers/join', { into, ids: [id] })).error
export const takeApart = async (id: string): Promise<Problem> => (await send('POST', `/buyers/${at(id)}/apart`)).error
export const addBuyerNote = async (id: string, body: string): Promise<Problem> => (await send('POST', `/customers/${at(id)}/notes`, { body }, { key: commandKeyFor(`buyer-note-add:${id}:${body}`) })).error
export const changeBuyerNote = async (id: string, noteId: string, what: 'pin' | 'unpin' | 'delete'): Promise<Problem> =>
  (await send(what === 'delete' ? 'DELETE' : 'PATCH', `/customers/${at(id)}/notes/${at(noteId)}`, what === 'delete' ? undefined : { pinned: what === 'pin' })).error
/** Counts their orders, the money and the risk again. */
export const countAgain = async (id: string): Promise<Problem> => (await send('POST', `/customers/${at(id)}/recompute-risk`)).error ?? (await send('POST', `/customers/${at(id)}/refresh-cache`)).error
