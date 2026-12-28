/**
 * ISR v2 ST-6 — the Transfers page's writes and on-demand reads. Each press is ONE command with its own Idempotency-Key
 * (lib/command-key): the key lives in a slot named for the press (`transfer-ship:<id>`, `transfer-create:<form run>`),
 * so a retry after a lost answer sends the same key (the server runs it once) and the next press after an answer is new.
 *
 *   step(verb, t, body)        POST /api/stock/transfer-orders/:id/<ready|ship|receive|undo-receipt|close|cancel>, body carries the
 *                              version read (compare-and-swap); PATCH /:id for "Move 3 instead" (verb edit)
 *   create(run, body)          POST /api/stock/transfer-orders (a draft)
 *   readLastReceipt(id)        GET /api/stock/transfer-orders/:id/last-receipt (what Undo would do)
 *   cutover(inbound, source)   POST /api/stock/transfer-orders/inbound-cutover/:inboundId
 *   readTransfer(id)           GET /api/stock/transfer-orders/:id (a transfer not on the rows read)
 *   readTransferByNumber(nr)   GET /api/stock/transfer-orders/by-number/:number (an older TR number: SK-4a)
 *   transfersSearchUrl(q)      GET /api/stock/transfer-orders?q= (the search on the server: number, reference, SKU)
 *   findProducts(q)            GET /api/stock/by-product?search= (sizes, with their stock per location)
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, forgetCommandKeys, sendCommand } from '@/lib/command-key'
import { READ_LIMIT, resultOf, searchWord, type ApiTransfer, type LastReceipt, type PickProduct, type RefusalContext, type Verb, type WriteResult } from './transferModel'

const BASE = '/api/stock/transfer-orders'

/** The reads the screen polls, kept here beside the sender so every transfer-orders address lives in one file. */
export const TRANSFERS_READ_URL = `${BASE}?limit=${READ_LIMIT}`
export const CUTOVER_READ_URL = `${BASE}/inbound-cutover`

/**
 * SK-4a — the search on the server, beside the newest-200 read, so an older transfer is found. The server matches ONE
 * word (number, reference or a line SKU contains it): the longest typed word is sent, and the page's own filter then
 * keeps the rows that match every word. null when nothing is typed.
 */
export function transfersSearchUrl(q: string): string | null {
  const word = searchWord(q)
  return word ? `${BASE}?limit=${READ_LIMIT}&q=${encodeURIComponent(word)}` : null
}

async function send(slot: string, method: 'POST' | 'PATCH', path: string, body: unknown, ctx: RefusalContext): Promise<WriteResult> {
  try {
    const { response, body: answer } = await sendCommand(commandKeyFor(slot), `${getBackendUrl()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return resultOf(response.status, answer, ctx)
  } catch {
    return resultOf(0, null, ctx)
  }
}

export type StepVerb = Exclude<Verb, 'create' | 'cutover'>

/** One step of a transfer. `body` already carries the version (`stepBody`). */
export async function step(verb: StepVerb, t: ApiTransfer, body: Record<string, unknown>): Promise<WriteResult> {
  const ctx: RefusalContext = { verb, transfer: t }
  const result = verb === 'edit'
    ? await send(`transfer-edit:${t.id}`, 'PATCH', `${BASE}/${encodeURIComponent(t.id)}`, body, ctx)
    : await send(`transfer-${verb}:${t.id}`, 'POST', `${BASE}/${encodeURIComponent(t.id)}/${verb}`, body, ctx)
  // A step that ran moves the transfer on: a key kept for another step of it would replay an old answer.
  if (result.kind === 'ok') forgetCommandKeys(`transfer-`)
  return result
}

/** A new draft; `run` names the dialog's press (a double click sends one key: one draft). */
export async function create(run: string, body: Record<string, unknown>, sourceCode?: string): Promise<WriteResult> {
  return send(`transfer-create:${run}`, 'POST', BASE, body, { verb: 'create', sourceCode })
}

export async function cutover(inboundId: string, sourceLocationId: string, version: number): Promise<WriteResult> {
  return send(`transfer-cutover:${inboundId}`, 'POST', `${BASE}/inbound-cutover/${encodeURIComponent(inboundId)}`, { sourceLocationId, version }, { verb: 'cutover' })
}

export async function readTransfer(id: string, signal?: AbortSignal): Promise<ApiTransfer | null> {
  const res = await fetch(`${getBackendUrl()}${BASE}/${encodeURIComponent(id)}`, { cache: 'no-store', signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`The transfer read answered ${res.status}.`)
  const body = (await res.json()) as { transfer?: ApiTransfer }
  return body.transfer ?? null
}

export async function readLastReceipt(id: string, signal?: AbortSignal): Promise<LastReceipt> {
  const res = await fetch(`${getBackendUrl()}${BASE}/${encodeURIComponent(id)}/last-receipt`, { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`The read of the last receipt answered ${res.status}.`)
  return ((await res.json()) as { receipt: LastReceipt }).receipt
}

/** One transfer by its number (TR-000123), however old. null = no such transfer. */
export async function readTransferByNumber(number: string, signal?: AbortSignal): Promise<ApiTransfer | null> {
  const res = await fetch(`${getBackendUrl()}${BASE}/by-number/${encodeURIComponent(number)}`, { cache: 'no-store', signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`The transfer read answered ${res.status}.`)
  const body = (await res.json()) as { transfer?: ApiTransfer }
  return body.transfer ?? null
}

export async function findProducts(q: string, signal?: AbortSignal): Promise<PickProduct[]> {
  const params = new URLSearchParams({ search: q, pageSize: '12' })
  const res = await fetch(`${getBackendUrl()}/api/stock/by-product?${params}`, { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`The product search answered ${res.status}.`)
  const body = (await res.json()) as { products?: PickProduct[] }
  return (body.products ?? []).map((p) => ({
    id: p.id, sku: p.sku, name: p.name, thumbnailUrl: p.thumbnailUrl ?? null,
    stockLevels: (p.stockLevels ?? []).map((l) => ({ locationId: l.locationId, quantity: l.quantity, reserved: l.reserved, available: l.available })),
  }))
}
