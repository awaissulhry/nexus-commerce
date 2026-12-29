/** RPT.15 — client contract for read-only, expiring share links. */
import { getBackendUrl } from '@/lib/backend-url'
import type { HiddenHere } from './MoneyHidden'

export interface ShareLink {
  id: string
  reportId: string
  label: string | null
  expiresAt: string
  revokedAt: string | null
  isExpired: boolean
  isActive: boolean
  viewCount: number
  lastViewedAt: string | null
  createdAt: string
  /** What this link does not show, and why. */
  hidden?: HiddenHere | null
  /** It is over before its day, and why. */
  over?: string | null
}

const base = () => `${getBackendUrl()}/api/advertising/reporting/shares`

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  })
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`)
  return body as T
}

/** "5 January 2027": the day of an address or of a stamp, in words. */
export const dayInWords = (day: string): string => new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
/** How many of the lines stand there. `total`: the row of sums under them counts all lines, not only these. */
export const linesInWords = (shown: number, all: number, total: boolean): string => (shown < all ? `The first ${shown.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')} rows${total ? ', the total counts all of them' : ''}` : `${all.toLocaleString('en-GB')} row${all === 1 ? '' : 's'}`)

export async function listShareLinks(): Promise<ShareLink[]> {
  const r = await call<{ items: ShareLink[] }>(base())
  return r.items
}

/**
 * The response carries the raw token, and this is the ONLY time it exists
 * outside the recipient's URL bar — the server stores just a hash and genuinely
 * cannot reproduce it. The caller must show it immediately or lose it.
 */
export async function createShareLink(input: {
  reportId: string
  query: Record<string, unknown>
  label?: string
  ttlDays?: number
}): Promise<{ link: ShareLink; token: string; note: string }> {
  return call(base(), { method: 'POST', body: JSON.stringify(input) })
}

export async function revokeShareLink(id: string): Promise<ShareLink> {
  const r = await call<{ link: ShareLink }>(`${base()}/${id}`, { method: 'DELETE' })
  return r.link
}

/** It becomes the link of the person who presses, and shows what they may see. */
export async function showMoneyInLink(id: string): Promise<void> { await call(`${base()}/${id}/show-money`, { method: 'POST' }) }

/** What stands there for a link that was never one, is over, or was taken back: always the same, so that nobody who guesses learns something. */
export const NO_LINK = 'This link is not valid, or has expired'

/** The public read. No credentials — that is the entire point of the feature. */
export async function fetchSharedReport(token: string, signal?: AbortSignal) {
  const res = await fetch(
    `${getBackendUrl()}/api/advertising/reporting/public/share/${encodeURIComponent(token)}`,
    { signal },
  )
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(res.status === 404 ? NO_LINK : (body as { error?: string } | null)?.error ?? 'This report cannot be shown now. Try again in a few minutes.')
  return body as {
    reportId: string
    title: string
    label: string | null
    expiresAt: string
    result: {
      columns: Array<{ id: string; label: string; format?: string; align?: string; hidden?: boolean }>
      rows: Array<Record<string, unknown>>
      totals?: Record<string, unknown> | null
      total: number
    }
  }
}

/**
 * Deliberately OUTSIDE /marketing/ads. Everything under that path is wrapped by
 * the ads layout, which renders the console sidebar — showing an external
 * recipient our whole internal navigation. A share page gets its own bare route.
 */
export function shareUrl(token: string): string {
  if (typeof window === 'undefined') return ''
  return `${window.location.origin}/shared/report/${token}`
}
