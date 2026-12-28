/**
 * Outbound › Shipping rules — the one place the new list names `/api/fulfillment/shipping-rules`
 * (apps/api/src/routes/fulfillment.routes.ts, "O.16: Shipping rules CRUD"). GET answers `{ items }` in priority order;
 * POST answers the created rule; PATCH `:id` the updated one; DELETE `:id` `{ ok: true }`; errors `{ error }`.
 *
 * Plain fetch, not sendCommand: these routes are not in the API's COMMAND_SCOPES (apps/api/src/lib/command-idempotency.ts)
 * and take no Idempotency-Key. A second press after a lost answer is safe for PATCH and DELETE (same end state); a lost
 * POST answer is followed by a re-read, so a doubled copy would show in the list. Reads need inventory.view, writes
 * inventory.adjust (permissions-manifest: `/api/fulfillment` RW). The test is a POST (simulate: nothing is written) and
 * so needs inventory.adjust too; its orders come from the ship queue's read (`outbound/pending-orders`).
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import type { RerunPreview, RerunResult, rerunBody } from './rerunModel'
import type { SaveBody, SimulateAnswer, TestOrder } from './ruleForm'
import type { RuleTag, ShippingRule } from './rulesModel'

const RULES_PATH = '/api/fulfillment/shipping-rules'

export interface Answer<T> { ok: boolean; status: number | null; body: (T & { error?: unknown }) | null }

async function call<T>(path: string, init?: RequestInit): Promise<Answer<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    const body = (await res.json().catch(() => null)) as Answer<T>['body']
    return { ok: res.ok, status: res.status, body }
  } catch (e) {
    if (init?.signal?.aborted) throw e
    return { ok: false, status: null, body: null }
  }
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const one = (id: string) => `${RULES_PATH}/${encodeURIComponent(id)}`

export const readRules = (signal?: AbortSignal) => call<{ items: ShippingRule[]; tags?: RuleTag[] }>(RULES_PATH, { signal })

export type RulePatch = Partial<Pick<ShippingRule, 'priority' | 'isActive'>> | SaveBody
export const patchRule = (id: string, patch: RulePatch) => call<ShippingRule>(one(id), json('PATCH', patch))

export const createRule = (body: Partial<ShippingRule> | (SaveBody & { priority: number; isActive: boolean })) => call<ShippingRule>(RULES_PATH, json('POST', body))

export const deleteRule = (id: string) => call<{ ok: boolean }>(one(id), { method: 'DELETE' })

/** The orders to test with: the ship queue, due first (`{ items, total }`). */
export const readTestOrders = (pageSize: number, signal?: AbortSignal) =>
  call<{ items: TestOrder[]; total: number }>(`/api/fulfillment/outbound/pending-orders?pageSize=${pageSize}`, { signal })

/** The rules walked against one order, as at shipment create; nothing is saved. */
export const simulateRules = (orderId: string, signal?: AbortSignal) =>
  call<SimulateAnswer>(`${RULES_PATH}/simulate`, { ...json('POST', { orderId }), signal })

/**
 * The services Sendcloud offers (to Italy, as Carriers › Services reads them: GET /api/fulfillment/carriers/SENDCLOUD/services
 * → `{ items: [{ externalId, name, … }] }`), for the editor's Service select.
 */
/** Sendcloud's services to one ship-to country (the rule's own, audit r2; Italy when the rule names none). */
export const readSendcloudServices = (country: string, signal?: AbortSignal) =>
  call<{ items: { externalId: string; name: string }[] }>(`/api/fulfillment/carriers/SENDCLOUD/services?toCountry=${encodeURIComponent(country)}`, { signal })

/** What the rules of today would change on the open shipments. Reads only; needs outbound.manage, as the write does. */
export const readRerun = (signal?: AbortSignal) => call<RerunPreview>('/api/fulfillment/shipments/rules-rerun', { signal })

/** The ticked shipments, keyed: a press after a lost answer reads what the first one did. `status` null = no answer came. */
export async function applyRerun(key: string, body: ReturnType<typeof rerunBody>): Promise<Answer<RerunResult>> {
  try {
    const r = await sendCommand<RerunResult & { error?: unknown }>(commandKeyFor(key), `${getBackendUrl()}/api/fulfillment/shipments/rules-rerun`, { ...json('POST', body), cache: 'no-store' })
    return { ok: r.response.ok, status: r.response.status, body: r.body }
  } catch {
    return { ok: false, status: null, body: null }
  }
}
