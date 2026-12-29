/** Activity — what the address says is on the screen, and how a saved search of the old log pages reads here. Pure. */
export const KINDS = ['all', 'push', 'call', 'incoming', 'errors', 'job', 'live'] as const
export type KindPick = (typeof KINDS)[number]
export interface View {
  kind: KindPick
  /** `wait`, `ok`, `failed`, `refused`, `bad`, `slow`, `off`, or empty. */
  state: string
  hours: number
  /** `a:<account>` or a channel's code; empty = all. */
  from: string
  q: string
  product: string
  listing: string
  /** One problem of one account ("Open 5"), and its words. */
  problem: string
  about: string
  page: number
  size: number
}
export const HOURS = [1, 24, 24 * 7, 24 * 30] as const
export const SIZES = [25, 50, 100, 200] as const
type Params = { get: (key: string) => string | null }
const oneOf = <T,>(list: readonly T[], value: T, otherwise: T): T => (list.includes(value) ? value : otherwise)

/** Links to the old log pages name their filters in another way (`productId`, `since=30d`, `success=false`, `tab=dead`): they keep their meaning. */
const SINCE: Record<string, number> = { '1h': 1, '24h': 24, '7d': 168, '30d': 720 }
export function viewOf(p: Params): View {
  const account = p.get('account'), kind = p.get('kind')
  const state = p.get('state') ?? (p.get('success') === 'false' || p.get('tab') === 'dead' || p.get('processed') === 'false' ? 'bad' : p.get('success') === 'true' ? 'ok' : '')
  const hours = Number(p.get('hours')) || SINCE[p.get('since') ?? p.get('window') ?? ''] || 24
  return {
    kind: oneOf(KINDS, (kind || 'all') as KindPick, 'all'), state, hours: oneOf<number>(HOURS, hours, 24), from: account ? `a:${account}` : p.get('channel') ?? '', q: p.get('q') ?? p.get('orderId') ?? p.get('requestId') ?? p.get('operation') ?? '', product: p.get('product') ?? p.get('productId') ?? '', listing: p.get('listing') ?? p.get('listingId') ?? '',
    problem: account ? p.get('problem') ?? '' : '', about: p.get('about') ?? '', page: Math.max(1, Math.trunc(Number(p.get('page'))) || 1), size: oneOf<number>(SIZES, Number(p.get('size')), 25),
  }
}
/** The words of the address; what is as always stays away. */
export function paramsOf(v: View): Record<string, string> {
  const all: Record<string, string> = {
    kind: v.kind === 'all' ? '' : v.kind, state: v.state, hours: v.hours === 24 ? '' : String(v.hours), account: v.from.startsWith('a:') ? v.from.slice(2) : '', channel: v.from.startsWith('a:') ? '' : v.from, q: v.q, product: v.product, listing: v.listing,
    problem: v.problem, about: v.problem ? v.about : '', page: v.page > 1 ? String(v.page) : '', size: v.size === 25 ? '' : String(v.size),
  }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== ''))
}
/** What the server is asked. Live is everything of the last hour. */
export function askOf(v: View): Record<string, string> {
  const { page, size, about: _about, ...rest } = paramsOf(v)
  return { ...rest, ...(v.kind === 'live' ? { kind: '', hours: '1' } : { hours: String(v.hours) }), page: page ?? '1', pageSize: size ?? String(v.size) }
}
export const filtersOf = (v: View): number => [v.state, v.from, v.q, v.product, v.listing, v.problem].filter(Boolean).length + (v.hours === 24 ? 0 : 1)

/** A search that somebody saved on an old log page still works: its words are the words of this page. */
export function savedParams(search: { surface: string; filters: Record<string, string> }): Record<string, string> {
  const f = search.filters
  if (search.surface === 'activity') return f
  const words = f.operation ?? f.requestId ?? f.orderId ?? f.eventType ?? f.errorType ?? ''
  const hours = /^(\d+)h$/.exec(f.window ?? f.since ?? '')?.[1] ?? ({ '7d': '168', '30d': '720' } as Record<string, string>)[f.window ?? f.since ?? ''] ?? ''
  const state = f.success === 'false' || f.processed === 'false' || f.status === 'failed' ? 'bad' : f.success === 'true' || f.processed === 'true' ? 'ok' : ''
  const made = { kind: search.surface === 'errors' ? 'errors' : search.surface === 'webhooks' ? 'incoming' : 'call', channel: f.channel ?? '', state, q: words, product: f.productId ?? '', hours }
  return Object.fromEntries(Object.entries(made).filter(([, value]) => value !== ''))
}
