'use client'

/**
 * ISR v2 RE-7 — one way to send a Health / Insights command: JSON POST with one Idempotency-Key per press
 * (`lib/command-key`), the answer read once. A 409 comes back as the server's own sentence (the one inline banner,
 * Addendum 1); any other failure as the server's words; no answer at all says so (never "done").
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

export type WriteResult =
  | { kind: 'ok'; status: number; body: unknown }
  | { kind: 'conflict'; sentence: string }
  | { kind: 'failed'; words: string }

function serverWords(body: unknown, status: number): string {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  return typeof e === 'string' && e.trim() ? e.trim() : `Nexus answered ${status}.`
}

export async function postCommand(name: string, path: string, body: unknown = {}): Promise<WriteResult> {
  try {
    const res = await sendCommand(commandKeyFor(name), `${getBackendUrl()}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    if (res.conflict) return { kind: 'failed', words: commandConflictMessage(res.conflict, 'run') }
    const status = res.response.status
    if (status === 409) {
      const e = res.body && typeof res.body === 'object' ? (res.body as { error?: unknown }).error : undefined
      return { kind: 'conflict', sentence: typeof e === 'string' && e.trim() ? e.trim() : 'Someone changed this first. Nothing was run.' }
    }
    if (status === 403) return { kind: 'failed', words: 'Your role cannot do this. Nothing was run.' }
    if (!res.response.ok) return { kind: 'failed', words: serverWords(res.body, status) }
    return { kind: 'ok', status, body: res.body }
  } catch {
    return { kind: 'failed', words: 'Not sure if it ran: Nexus did not answer. Press again: the same request never runs twice.' }
  }
}

/** A plain GET read on demand (the backtest, a new-listing estimate): the body, or the server's words. */
export async function readOnce<T>(path: string): Promise<{ ok: true; body: T } | { ok: false; words: string }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
    const body = (await res.json().catch(() => null)) as T | null
    if (!res.ok || body == null) return { ok: false, words: serverWords(body, res.status) }
    return { ok: true, body }
  } catch {
    return { ok: false, words: 'Nexus did not answer.' }
  }
}
