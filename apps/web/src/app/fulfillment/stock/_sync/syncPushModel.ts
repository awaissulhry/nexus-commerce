/**
 * ISR v2 ST-15 — Push health (board S19), as pure functions. No React: the tests import it in Node.
 *
 * The control tower's rows (one per SKU, a cell per channel × market) are read whole, then filtered here, so the status
 * counts follow the search and the Channel filter, the Status filter takes several statuses, and a Channel filter shows
 * only that channel's cells (the old page showed every cell). Every word of the old page's confirms is kept.
 */
import type { Tone } from '@/design-system/primitives'
import { channelWord, marketCode, type Row } from './syncModel'
import { NEEDS_YOU, PUSH_STATUSES, type PushStatus } from './syncParams'

export type { PushStatus }

export interface TowerCell {
  channelListingId: string
  channel: string
  marketplace: string | null
  status: PushStatus
  lastSyncedAt: string | null
  quantity: number | null
  offerActive: boolean
}

export interface TowerRow {
  sku: string
  productId: string
  negativeAvailable: boolean
  isParent?: boolean
  parentId?: string | null
  parentSku?: string | null
  name?: string | null
  imageUrl?: string | null
  variant?: string | null
  parentName?: string | null
  parentImageUrl?: string | null
  channels: TowerCell[]
  worstStatus: PushStatus
}

export interface ControlTowerPage { rows: TowerRow[]; total: number; summary: Record<string, number> }

export type DeltaAnswer =
  | { sku: string; channel: string; marketplace: string | null; currentPublishedQty: number | null; fbaManaged: true; note?: string }
  | {
      sku: string; channel: string; marketplace: string | null; currentPublishedQty: number | null; fbaManaged: false
      targetQty: number; wouldClamp: boolean; warehouseAvailable: number; stockBuffer: number
    }

export const STATUS_WORDS: Record<PushStatus, string> = {
  DEAD: 'Dead', FAILED: 'Failed', CLAMPED: 'Clamped', PENDING: 'Pending', IN_SYNC: 'In sync', UNKNOWN: 'Unknown',
}
export const STATUS_TONE: Record<PushStatus, Tone> = {
  DEAD: 'danger', FAILED: 'warning', CLAMPED: 'warning', PENDING: 'info', IN_SYNC: 'success', UNKNOWN: 'neutral',
}
const RANK: Record<PushStatus, number> = { DEAD: 0, FAILED: 1, CLAMPED: 2, PENDING: 3, IN_SYNC: 4, UNKNOWN: 5 }

/** Worst wins: Dead › Failed › Clamped › Pending › In sync › Unknown (none = Unknown). */
export function worstOf(statuses: readonly PushStatus[]): PushStatus {
  return statuses.reduce<PushStatus>((w, s) => (RANK[s] < RANK[w] ? s : w), 'UNKNOWN')
}

export const isNeedsYou = (statuses: readonly string[]): boolean =>
  statuses.length === NEEDS_YOU.length && NEEDS_YOU.every((s) => statuses.includes(s))

/** "Status: Dead, Failed, Clamped" — the chip's words; empty = every status. */
export const statusChipWords = (statuses: readonly PushStatus[]): string =>
  statuses.length === 0 || statuses.length === PUSH_STATUSES.length ? 'All' : statuses.map((s) => STATUS_WORDS[s]).join(', ')

/** The cells a row shows: every cell, or only the picked channels' cells. */
export const shownCells = (r: TowerRow, channels: readonly string[]): TowerCell[] =>
  channels.length ? r.channels.filter((c) => channels.includes(c.channel)) : r.channels

/** A row's status under the Channel filter: the worst of the cells shown (Unknown when it has none there). */
export const rowStatus = (r: TowerRow, channels: readonly string[]): PushStatus => worstOf(shownCells(r, channels).map((c) => c.status))

/** The rows under the Channel filter (a row with no cell in the picked channels drops out). */
export function inChannels(rows: readonly TowerRow[], channels: readonly string[]): TowerRow[] {
  return channels.length ? rows.filter((r) => r.channels.some((c) => channels.includes(c.channel))) : [...rows]
}

/** The rows under the Channel and the Status filters (empty Status = every status). */
export function filterTower(rows: readonly TowerRow[], f: { channels: readonly string[]; statuses: readonly PushStatus[] }): TowerRow[] {
  return inChannels(rows, f.channels).filter((r) => !f.statuses.length || f.statuses.includes(rowStatus(r, f.channels)))
}

/** The status strip: one count per status over the rows the search and Channel filter leave (counts follow the filters). */
export function statusCounts(rows: readonly TowerRow[], channels: readonly string[]): Record<PushStatus, number> {
  const out = Object.fromEntries(PUSH_STATUSES.map((s) => [s, 0])) as Record<PushStatus, number>
  for (const r of inChannels(rows, channels)) out[rowStatus(r, channels)]++
  return out
}

/** "3 %" — a share in whole per cent (0 % when there is nothing). */
export const pct = (n: number, of: number): string => `${of > 0 ? Math.round((n / of) * 100) : 0} %`

/** The channels that get a column: the board's order, those any row lists (or the picked ones). */
export function towerChannels(rows: readonly TowerRow[], picked: readonly string[]): string[] {
  const seen = new Set(rows.flatMap((r) => r.channels.map((c) => c.channel)))
  const order = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']
  const all = [...order.filter((c) => seen.has(c)), ...[...seen].filter((c) => !order.includes(c)).sort()]
  return picked.length ? all.filter((c) => picked.includes(c)) : all
}

/** The FBA listings (from the sync rows: mode FBA), keyed product · channel · market — their cells offer no write. */
export function fbaKeys(rows: readonly Pick<Row, 'productId' | 'channel' | 'marketplace' | 'mode'>[]): Set<string> {
  const out = new Set<string>()
  for (const r of rows) if (r.mode === 'FBA' && r.productId) out.add(cellKey(r.productId, r.channel, r.marketplace))
  return out
}
export const cellKey = (productId: string, channel: string, marketplace: string | null): string =>
  `${productId}|${channel.toUpperCase()}|${(marketplace ?? '').toUpperCase()}`

/** "Shopify" or "Amazon IT". */
export const whereWords = (channel: string, marketplace: string | null): string => {
  const m = marketplace ? marketCode(marketplace) : ''
  return m && m !== 'GLOBAL' ? `${channelWord(channel)} ${m}` : channelWord(channel)
}

// ── One row per product, its variants under it ──

export interface TowerItem {
  key: string
  productId: string
  sku: string
  name: string
  imageUrl: string | null
  /** The listed SKU this row is; null = a family (its variants are in `kids`). */
  row: TowerRow | null
  /** A variant shown alone (the filters left one): the family it belongs to. */
  of: string | null
  kids: TowerItem[]
  rollup: Array<{ channel: string; status: PushStatus }>
}

/** A variant's words ("Black · L"), else its name, else its SKU. */
const towerName = (r: TowerRow) => r.variant || r.name || r.sku

/**
 * The rows as the grid draws them: a family with its listed variants under it (the worst status per channel), a standalone
 * SKU as it is. A family with one row left is that row. Made over ALL rows, then paged: a page never cuts a family.
 */
export function towerItems(rows: readonly TowerRow[], channels: readonly string[]): TowerItem[] {
  const groups = new Map<string, TowerRow[]>()
  for (const r of rows) {
    const key = r.isParent ? r.productId : r.parentId ?? r.productId
    const g = groups.get(key)
    if (!g) groups.set(key, [r])
    else if (r.isParent) g.unshift(r)
    else g.push(r)
  }
  const line = (r: TowerRow, key: string, name: string, of: string | null): TowerItem => ({
    key, productId: r.productId, sku: r.sku, name, imageUrl: r.imageUrl ?? r.parentImageUrl ?? null, row: r, of, kids: [], rollup: [],
  })
  return [...groups].map(([id, members]) => {
    const first = members[0]!
    if (members.length === 1) {
      const name = [first.parentName && first.variant ? first.parentName : first.name || first.sku, first.variant].filter(Boolean).join(' · ')
      return line(first, `p:${first.productId}`, name, first.isParent ? null : first.parentSku ?? null)
    }
    const byChannel = new Map<string, PushStatus[]>()
    for (const m of members) for (const c of shownCells(m, channels)) byChannel.set(c.channel, [...(byChannel.get(c.channel) ?? []), c.status])
    return {
      key: `f:${id}`, productId: id, row: null, of: null,
      sku: first.isParent ? first.sku : first.parentSku ?? first.sku,
      name: (first.isParent ? first.name : first.parentName) || first.parentSku || first.sku,
      imageUrl: (first.isParent ? first.imageUrl : first.parentImageUrl) ?? members.find((m) => m.imageUrl)?.imageUrl ?? null,
      kids: members.map((m) => line(m, `k:${m.productId}`, m.isParent ? 'The product’s own listings' : towerName(m), null)),
      rollup: [...byChannel].map(([channel, st]) => ({ channel, status: worstOf(st) })),
    }
  })
}

/** The listings a push may name on this row: the cells shown, never an Amazon-managed (FBA) one. A family: its variants'. */
export function pushable(item: TowerItem, channels: readonly string[], fba: ReadonlySet<string>): TowerCell[] {
  if (!item.row) return item.kids.flatMap((k) => pushable(k, channels, fba))
  const { productId } = item.row
  return shownCells(item.row, channels).filter((c) => !fba.has(cellKey(productId, c.channel, c.marketplace)))
}

/** What the ticked rows push: each listing once, also when a family and its variant are both ticked. */
export function tickedPush(items: readonly TowerItem[], ticked: ReadonlySet<string>, channels: readonly string[], fba: ReadonlySet<string>): { rows: number; listingIds: string[] } {
  const ids = new Set<string>()
  let rows = 0
  const take = (i: TowerItem) => { rows += 1; for (const c of pushable(i, channels, fba)) ids.add(c.channelListingId) }
  for (const i of items) {
    if (ticked.has(i.key)) { take(i); continue }
    for (const k of i.kids) if (ticked.has(k.key)) take(k)
  }
  return { rows, listingIds: [...ids] }
}

/** The most listings one push takes (POST /listings/bulk-action). */
export const PUSH_MAX = 1000
const listingsWords = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'listing' : 'listings'}`
export const pushTickWords = (t: { rows: number; listingIds: readonly string[] }): string =>
  `${t.rows} ${t.rows === 1 ? 'row' : 'rows'} ticked · ${listingsWords(t.listingIds.length)}`
export const resyncManyWords = (n: number) => ({
  title: `Push now · ${listingsWords(n)}?`,
  description: `This marks ${listingsWords(n)} as PENDING and re-queues them for channel sync. The published quantities will be recalculated on the next sync run. Amazon-managed (FBA) listings are left out.`,
})

// ── Push problems by channel (the rows the filters leave, now) ──

export interface ChannelProblems { channel: string; dead: number; failed: number; clamped: number; total: number }

export function problemsByChannel(rows: readonly TowerRow[], channels: readonly string[]): ChannelProblems[] {
  return channels.map((channel) => {
    const cells = rows.flatMap((r) => r.channels.filter((c) => c.channel === channel))
    const dead = cells.filter((c) => c.status === 'DEAD').length
    const failed = cells.filter((c) => c.status === 'FAILED').length
    const clamped = cells.filter((c) => c.status === 'CLAMPED').length
    return { channel, dead, failed, clamped, total: dead + failed + clamped }
  })
}

/** "1 dead · 3 clamped" · "1 failed" · "0". */
export function problemWords(p: ChannelProblems): string {
  const parts = [p.dead ? `${p.dead} dead` : '', p.failed ? `${p.failed} failed` : '', p.clamped ? `${p.clamped} clamped` : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : '0'
}

// ── The confirms (the old page's words) ──

export const resyncWords = (label: string) => ({
  title: `Push now · ${label}?`,
  description: 'This marks the listing as PENDING and re-queues it for channel sync. The published quantity will be recalculated on the next sync run.',
})

export const suppressWords = (label: string, activate: boolean) => ({
  title: `${activate ? 'Activate' : 'Suppress'} ${label}?`,
  description: activate
    ? `This re-enables outbound pushes for ${label}. The next sync run will push the current quantity.`
    : `This suppresses outbound pushes for ${label}. No quantity updates will be sent until re-activated.`,
  note: 'It turns the offer off or on (not a stock number).',
})

export function retryWords(channel: string | null, rows: number | null) {
  const where = channel ? ` on ${channelWord(channel)}` : ''
  return {
    title: `Retry failed pushes${where}?`,
    subtitle: channel
      ? `Re-queues every FAILED and dead-letter sync job of ${channelWord(channel)}`
      : 'Re-queues every FAILED and dead-letter sync job, all channels',
    description: `${rows == null ? '' : `${rows} ${rows === 1 ? 'row' : 'rows'}. `}${channel
      ? `This re-enqueues every failed and dead-lettered ${channelWord(channel)} sync job. It is not limited to the SKUs on this page.`
      : 'This re-enqueues every failed and dead-lettered sync job across all channels. It is not limited to the SKUs on this page.'} Held price changes are skipped and counted.`,
    confirm: rows == null ? 'Retry failed' : `Retry ${rows}`,
  }
}

/** The retry's answer, with the held rows it skipped (the old page dropped `heldSkipped`). */
export function retryResultWords(channel: string | null, body: { count?: number; heldSkipped?: number; note?: string } | null): string {
  const n = body?.count ?? 0
  const base = `Re-enqueued ${n} sync job${n !== 1 ? 's' : ''}${channel ? ` · ${channelWord(channel)}` : ''}.`
  return body?.heldSkipped ? `${base} ${body.heldSkipped} held skipped: ${body.note ?? ''}`.trim() : base
}

// ── The preview (read only) ──

export interface DeltaLine { key: string; label: string; value: number | null; strong?: boolean }

export function deltaLines(d: DeltaAnswer, where: string): DeltaLine[] {
  if (d.fbaManaged) return [{ key: 'live', label: `Live on ${where} now`, value: d.currentPublishedQty }]
  return [
    { key: 'available', label: 'Available (own warehouses)', value: d.warehouseAvailable },
    { key: 'buffer', label: '− Buffer', value: d.stockBuffer },
    { key: 'target', label: '= Target', value: d.targetQty, strong: true },
    { key: 'live', label: `Live on ${where} now`, value: d.currentPublishedQty },
  ]
}

/** The preview's one sentence: what Push now would change (null when it would send the same number). */
export function deltaSentence(d: DeltaAnswer, where: string): { title: string; body: string; tone: Tone } | null {
  if (d.fbaManaged) return { title: 'Amazon-managed (FBA)', body: d.note ?? 'Published quantity is owned by Amazon FBA — no FBM delta applies to this listing.', tone: 'info' }
  const live = d.currentPublishedQty
  if (live == null) return { title: `The push would set ${where} to ${d.targetQty}`, body: 'Nexus has no published number for this listing yet.', tone: 'info' }
  if (d.wouldClamp) {
    return {
      title: `The push would lower ${where} from ${live} to ${d.targetQty} (clamp)`,
      body: `${where} shows ${live - d.targetQty} more than stock can back. Push now sends ${d.targetQty}.`,
      tone: 'warning',
    }
  }
  if (d.targetQty > live) return { title: `The push would raise ${where} from ${live} to ${d.targetQty}`, body: `Push now sends ${d.targetQty}.`, tone: 'info' }
  return null
}

// ── Live alerts (the control tower banner's six events) ──

export interface PushAlert { id: string; type: string; tone: 'warning' | 'danger' | 'info'; title: string; body: string; at: number }

const num = (v: unknown) => (v == null ? '?' : String(v))

/** One live event in words (the old banner's fields); null for an event this tab does not show. */
export function alertWords(type: string, d: Record<string, unknown>): Omit<PushAlert, 'id' | 'at'> | null {
  switch (type) {
    case 'sync.oversell.clamped':
      return { type, tone: 'warning', title: `Oversell clamped · ${num(d.sku)} on ${channelWord(String(d.channel ?? ''))}`, body: `pushed ${num(d.clampedTo)} instead of ${num(d.requested)}.` }
    case 'sync.latency.breach':
      return { type, tone: 'warning', title: `Latency breach · ${channelWord(String(d.channel ?? ''))} pushes are slow`, body: `p95 ${num(d.p95Ms)} ms (threshold ${num(d.thresholdMs)} ms).` }
    case 'sync.realtime.degraded':
      return { type, tone: 'danger', title: 'Realtime degraded', body: `${num(d.reason)}.` }
    case 'sync.reconcile.drift':
      return { type, tone: 'warning', title: `Reconcile drift · ${num(d.marketplace ?? d.channel)}`, body: `${num(d.metric)} off by ${num(d.driftPct)} %.` }
    case 'sync.drift.cumulative':
      return { type, tone: 'warning', title: `Cumulative drift · ${channelWord(String(d.channel ?? ''))}`, body: `${num(d.absDriftUnits)} units in ${num(d.windowHours)} h.` }
    case 'sync.conflict.stale':
      return { type, tone: 'info', title: 'Stale conflicts', body: `${num(d.count)} unresolved older than ${num(d.olderThanDays)} d.` }
    default:
      return null
  }
}
export const ALERT_TYPES = ['sync.oversell.clamped', 'sync.latency.breach', 'sync.realtime.degraded', 'sync.reconcile.drift', 'sync.drift.cumulative', 'sync.conflict.stale'] as const
export const MAX_ALERTS = 5

/** The newest first, at most five. */
export const addAlert = (list: readonly PushAlert[], next: PushAlert): PushAlert[] => [next, ...list].slice(0, MAX_ALERTS)
