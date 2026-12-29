'use client'

/** Buying — every read and every press of the pages. A refusal is thrown with the server's own sentence. */
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'
import { commandConflict, IDEMPOTENCY_KEY_HEADER, type CommandKey } from '@/lib/command-key'
import { answerWords, isNoRight, NO_RIGHT_WORDS } from '../../_lib/readErrorWords'
import type { Plan, PlanAsk, SendResult } from './types'

export const ORDERS_API = '/api/fulfillment/purchase-orders'
export const SUPPLIERS_API = '/api/fulfillment/suppliers'
export const PROJECTS_API = '/api/fulfillment/development/projects'

export class BuyingRefusal extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null, readonly body: Record<string, unknown> | null) { super(message) }
}
/** The words of the right that is missing, in place of the gate's "Access denied". */
export const plainWords = (words: string | null) => (isNoRight(words) ? NO_RIGHT_WORDS : words)
export const wordsOf = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Nexus did not answer. Try again.')

export async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response
  const form = typeof FormData !== 'undefined' && body instanceof FormData
  try {
    res = await fetch(`${getBackendUrl()}${path}`, {
      method, cache: 'no-store', signal: init.signal, headers: { ...(body === undefined || form ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') throw error
    throw new BuyingRefusal('Nexus did not answer. Try again.', null, null, null)
  }
  const answer = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throw new BuyingRefusal(plainWords(answerWords(res.status, answer))!, res.status, typeof answer?.code === 'string' ? answer.code : null, answer)
  return answer as T
}

export const readPlan = (ask: PlanAsk, signal?: AbortSignal) => request<Plan>('POST', `${ORDERS_API}/plan`, ask, { signal })

/** One key for one press: pressed again after no answer, the server gives its first one. `reused`: what to say when that one carried something else. */
export async function requestOnce<T>(key: CommandKey, path: string, input: unknown, reused: string): Promise<T> {
  const sent = key.take()
  try {
    const answer = await request<T>('POST', path, input, { headers: { [IDEMPOTENCY_KEY_HEADER]: sent } })
    key.settle(sent, 200, answer)
    return answer
  } catch (error) {
    if (error instanceof BuyingRefusal && error.status !== null) {
      key.settle(sent, error.status, error.body)
      const conflict = commandConflict(error.status, error.body)
      if (conflict === 'running') throw new BuyingRefusal('Your press is still running. Wait a few seconds, then press again: nothing is sent twice.', error.status, error.code, error.body)
      if (conflict === 'reused') throw new BuyingRefusal(reused, error.status, error.code, error.body)
    }
    throw error
  }
}
/** The two buttons of the Order window. */
export const placeOrders = async (key: CommandKey, input: unknown): Promise<SendResult[]> =>
  (await requestOnce<{ results: SendResult[] }>(key, `${ORDERS_API}/place`, input, 'An earlier press, with other numbers, reached Nexus. Look at Purchase orders first. If you press again, these numbers go out as a new order.')).results
/** A file of the server in a new tab: the PDF, a paper. */
export { fileUrl }
export const openFile = (href: string) => { window.open(fileUrl(href), '_blank', 'noopener') }
