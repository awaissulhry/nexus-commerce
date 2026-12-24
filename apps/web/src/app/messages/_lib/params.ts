/**
 * Messages — what stands in the address: `?view=&chat=&step=&q=&channel=&market=&sort=`. Back and forward work, a copied
 * address opens the same chat, and an order page opens its chat with `?order=<orderId>`. Pure.
 */
import { THREAD_SORTS, THREAD_VIEWS, type ThreadSort, type ThreadView } from '@nexus/shared/messages'

export type Step = 'list' | 'chat' | 'order'
export interface ChatsAddress {
  view: ThreadView
  sort: ThreadSort | null
  q: string
  /** "AMAZON" or "AMAZON:IT". */
  place: string | null
  chat: string | null
  /** Phone only: which of the three is on the screen. */
  step: Step
  /** From an order: open (or make) the chat of this order. */
  order: string | null
}

export function readAddress(search: { get(name: string): string | null }): ChatsAddress {
  const chat = search.get('chat') || null
  const step = search.get('step')
  const channel = search.get('channel')?.toUpperCase()
  const market = search.get('market')?.toUpperCase()
  return {
    view: THREAD_VIEWS.find((v) => v === search.get('view')) ?? 'answer',
    sort: THREAD_SORTS.find((v) => v === search.get('sort')) ?? null,
    q: search.get('q') ?? '',
    place: channel ? (market ? `${channel}:${market}` : channel) : null,
    chat,
    step: !chat ? 'list' : step === 'order' ? 'order' : 'chat',
    order: search.get('order') || null,
  }
}

/** The query without "?", "" when everything stands as on a first visit. */
export function writeAddress(at: ChatsAddress): string {
  const params = new URLSearchParams()
  if (at.view !== 'answer') params.set('view', at.view)
  const [channel, market] = at.place?.split(':') ?? []
  if (channel) params.set('channel', channel)
  if (market) params.set('market', market)
  if (at.q.trim()) params.set('q', at.q.trim())
  if (at.sort) params.set('sort', at.sort)
  if (at.chat) params.set('chat', at.chat)
  if (at.chat && at.step === 'order') params.set('step', 'order')
  if (at.order) params.set('order', at.order)
  return params.toString()
}

/** The list's own order when nobody picked one: the most urgent on top while they wait for us, else the newest. */
export const sortOf = (at: Pick<ChatsAddress, 'view' | 'sort'>): ThreadSort => at.sort ?? (at.view === 'answer' ? 'urgent' : 'newest')

export function listQuery(at: Pick<ChatsAddress, 'view' | 'sort' | 'q' | 'place'>, cursor?: string | null): Record<string, string | null> {
  const [channel, market] = at.place?.split(':') ?? []
  return { view: at.view, sort: sortOf(at), channel: channel ?? null, market: market ?? null, q: at.q.trim() || null, cursor: cursor ?? null }
}

// ── "Contact buyer" on an order ─────────────────────────────────────

const START = 'nexus:messages:start:'
/** The words the box starts with stay in this tab, never in the address. */
export function leaveStart(orderId: string, text: string): void {
  try { if (text.trim()) window.sessionStorage.setItem(START + orderId, text) } catch { /* The box then starts empty. */ }
}
export function takeStart(orderId: string): string {
  try {
    const text = window.sessionStorage.getItem(START + orderId) ?? ''
    window.sessionStorage.removeItem(START + orderId)
    return text
  } catch { return '' }
}
export const chatOfOrderHref = (orderId: string): string => `/messages?order=${encodeURIComponent(orderId)}`
