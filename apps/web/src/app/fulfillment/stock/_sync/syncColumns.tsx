'use client'

/**
 * ISR v2 ST-13 — the grid columns of the Stock sync page (boards S13 Products, S13a Listings) and their cells. Every
 * column header carries its old help text (COLUMN_HELP), every mode its MODE_HELP; FBA rows show "—" and
 * "Amazon-managed", an Inactive row its note.
 */
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronRight } from 'lucide-react'
import type { Column } from '@/design-system/grid/datagrid'
import { Button, Pill } from '@/design-system/primitives'
import { Thumbnail } from '@/app/_shared/grid-lens'
import Link from '@/lib/workspaces/Link'
import { TipText } from '../sync-control/SyncTip'
import { endsAtWords } from '../sync-control/SyncActionDialog'
import { COLUMN_HELP, CONTROL_HELP, INACTIVE_NOTE, MODE_HELP, MODE_LABEL, MODE_TONE } from '../sync-control/sync-control-shared'
import { OLD_PAGES } from './syncApi'
import {
  MODE_BAR_TONE, channelWord, hasDrift, inStockWords, marketCode, modeParts, modeWords,
  type Mode, type ProductMaster, type Row,
} from './syncModel'
import s from './sync.module.css'

/** A column header with its old help text on hover (no help cursor). */
export function Hdr({ k, label }: { k: string; label: string }) {
  return <TipText help={COLUMN_HELP[k] ?? ''}>{label}</TipText>
}

export function ModePill({ mode }: { mode: Mode }) {
  return <TipText help={MODE_HELP[mode] ?? ''}><Pill tone={MODE_TONE[mode]}>{MODE_LABEL[mode]}</Pill></TipText>
}

/** Mode pill + "until 21 Dec, 09:00" + the Inactive note. */
export function ModeCell({ row }: { row: Pick<Row, 'mode' | 'endsAt'> }) {
  const until = endsAtWords(row.endsAt)
  return (
    <span className={s.twoLine}>
      <ModePill mode={row.mode} />
      {until && <span className={s.endsAt}>{until}</span>}
      {row.mode === 'CLOSED' && <span className={s.inactiveNote}>{INACTIVE_NOTE}</span>}
    </span>
  )
}

/** The rows-by-mode bar with its words under it ("Follow 70 · Pinned 2 · FBA 18"). Colour never alone. */
export function ModeBar({ byMode, words = true }: { byMode: Record<string, number>; words?: boolean }) {
  const parts = modeParts(byMode)
  return (
    <span className={s.modeCell}>
      <span className={s.modeBar} aria-hidden>
        {parts.map((p) => <span key={p.mode} className={s[`tone_${MODE_BAR_TONE[p.mode]}`]} style={{ flexGrow: p.value }} />)}
      </span>
      {words && <span>{modeWords(byMode) || 'No rows'}</span>}
    </span>
  )
}

const dash = '—'
const qty = (r: Row, v: number | null) => (r.mode === 'FBA' ? dash : v ?? dash)

/** Live, with "+2" in amber when it differs from the intended number. */
function LiveCell({ r }: { r: Row }) {
  if (r.mode === 'FBA') return <span className={s.num}>{dash}</span>
  const diff = r.intendedQty != null && r.liveQty != null ? r.liveQty - r.intendedQty : 0
  return <span className={s.num}>{r.liveQty ?? dash}{diff !== 0 && <span className={s.liveDiff}>{diff > 0 ? `+${diff}` : diff}</span>}</span>
}

const routedWords = (r: Row) => (r.mode === 'FBA' ? 'Amazon-managed' : r.routedLocations.join(', ') || (r.mode === 'FOLLOW' ? '' : dash))

// ── Listings view (S13a) ──

export const LISTING_COLUMNS: Array<Column<Row>> = [
  {
    key: 'sku', label: <Hdr k="sku" label="SKU (#item id)" />, sticky: true, width: 260, sortable: true, sortValue: (r) => r.sku, prefsLabel: 'SKU (#item id)',
    render: (r) => <span className={s.mono}>{r.sku}{r.itemId ? <span className={s.sub}> #{r.itemId}</span> : null}</span>,
  },
  { key: 'channel', label: <Hdr k="channel" label="Channel" />, width: 90, sortable: true, sortValue: (r) => r.channel, prefsLabel: 'Channel', render: (r) => channelWord(r.channel) },
  { key: 'market', label: <Hdr k="market" label="Market" />, width: 80, sortable: true, sortValue: (r) => r.marketplace, prefsLabel: 'Market', render: (r) => marketCode(r.marketplace) },
  { key: 'lane', label: <Hdr k="lane" label="Lane" />, width: 80, prefsLabel: 'Lane', render: (r) => (r.lane === 'SHARED' ? 'Shared' : 'Listing') },
  { key: 'mode', label: <Hdr k="mode" label="Mode" />, width: 230, sortable: true, sortValue: (r) => r.mode, prefsLabel: 'Mode', render: (r) => <ModeCell row={r} /> },
  {
    key: 'intended', label: <Hdr k="intended" label="Intended" />, align: 'right', width: 90, sortable: true, prefsLabel: 'Intended',
    sortValue: (r) => (r.mode === 'FBA' ? -1 : r.intendedQty ?? -1), render: (r) => <span className={s.num}>{qty(r, r.intendedQty)}</span>,
  },
  {
    key: 'live', label: <Hdr k="live" label="Live" />, align: 'right', width: 80, sortable: true, prefsLabel: 'Live',
    sortValue: (r) => (r.mode === 'FBA' ? -1 : r.liveQty ?? -1), render: (r) => <LiveCell r={r} />,
  },
  { key: 'buffer', label: <Hdr k="buffer" label="Buffer" />, align: 'right', width: 80, prefsLabel: 'Buffer', render: (r) => <span className={s.num}>{r.mode === 'FBA' ? dash : r.buffer}</span> },
  { key: 'routed', label: <Hdr k="routedFrom" label="Routed from" />, prefsLabel: 'Routed from', render: (r) => <span className={s.small}>{routedWords(r)}</span> },
]

// ── Products view (S13) ──

export type ProductRow =
  | { key: string; kind: 'master'; m: ProductMaster }
  | { key: string; kind: 'child'; c: Row }
  | { key: string; kind: 'more'; m: ProductMaster }

/** The products, with the listings of the expanded ones under them, and a "Showing 5 of 31" row under a big family. */
export function productRows(products: readonly ProductMaster[], expanded: ReadonlySet<string>): ProductRow[] {
  const out: ProductRow[] = []
  for (const m of products) {
    out.push({ key: `m:${m.masterId}`, kind: 'master', m })
    if (!expanded.has(m.masterId)) continue
    m.children.forEach((c, i) => out.push({ key: `c:${m.masterId}:${c.lane}:${c.channel}:${c.marketplace}:${c.sku}:${c.itemId ?? i}:${i}`, kind: 'child', c }))
    if (m.childrenOmitted) out.push({ key: `more:${m.masterId}`, kind: 'more', m })
  }
  return out
}

/** A product's Intended / Live: the sum over its listings when all of them are on the page, else null. */
function productSum(m: ProductMaster, pick: (r: Row) => number | null): number | null {
  if (m.childrenOmitted) return null
  let sum = 0
  for (const c of m.children) if (c.mode !== 'FBA') sum += pick(c) ?? 0
  return sum
}

function MasterCell({ m, expanded, onToggle }: { m: ProductMaster; expanded: boolean; onToggle: () => void }) {
  const variants = Math.max(0, m.variantCount - 1)
  return (
    <span className={s.product}>
      {m.listingCount > 0 ? (
        <TipText help={expanded ? 'Hide this product’s listings.' : CONTROL_HELP.expandRow}>
          <Button size="xs" variant="ghost" aria-expanded={expanded} aria-label={expanded ? `Hide the listings of ${m.sku}` : `Show the listings of ${m.sku}`}
            onClick={(e) => { e.stopPropagation(); onToggle() }}>
            {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          </Button>
        </TipText>
      ) : <span style={{ width: 28 }} aria-hidden />}
      <Thumbnail src={m.imageUrl} alt={m.name} />
      <span className={s.productText}>
        <TipText help={`${m.name} — ${CONTROL_HELP.productLink}`}>
          <Link href={OLD_PAGES.productEditor(m.masterId)} target="_blank" rel="noopener" className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>{m.name}</Link>
        </TipText>
        <span className={s.mono}>{m.sku}{variants > 0 ? <span className={s.sub}> +{variants}</span> : null}</span>
      </span>
      {m.listingCount > 0 && (
        <TipText help={CONTROL_HELP.openProductTab}>
          <Button asChild size="xs" variant="ghost">
            <Link href={OLD_PAGES.product(m.masterId)} aria-label={`Open the stock sync of ${m.sku}`} onClick={(e) => e.stopPropagation()}><ArrowRight size={14} aria-hidden /></Link>
          </Button>
        </TipText>
      )}
    </span>
  )
}

function ChildCell({ c }: { c: Row }) {
  return (
    <span className={s.child}>
      <span className={s.mono}>{c.sku}</span>
      <span className={s.small}>{channelWord(c.channel)} {marketCode(c.marketplace)}{c.itemId ? ` · #${c.itemId}` : ''} · {c.lane === 'SHARED' ? 'Shared' : 'Listing'}</span>
    </span>
  )
}

function MoreCell({ m }: { m: ProductMaster }) {
  return (
    <span className={s.more}>
      Showing {m.children.length} of {m.listingCount} listings ·{' '}
      <TipText help={CONTROL_HELP.openAllListings}>
        <Link href={OLD_PAGES.product(m.masterId)} className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>open all <ArrowRight size={12} aria-hidden /></Link>
      </TipText>
    </span>
  )
}

function DriftCell({ n }: { n: number }) {
  return n > 0
    ? <span className={s.drift}><AlertTriangle size={13} aria-hidden />{n}</span>
    : <span className={s.inStep}><Check size={13} aria-hidden />in step</span>
}

export function productColumns(expanded: ReadonlySet<string>, toggle: (masterId: string) => void): Array<Column<ProductRow>> {
  return [
    {
      key: 'product', label: <Hdr k="product" label="Product" />, sticky: true, width: 380, prefsLabel: 'Product', prefsLocked: true,
      render: (r) => r.kind === 'master' ? <MasterCell m={r.m} expanded={expanded.has(r.m.masterId)} onToggle={() => toggle(r.m.masterId)} />
        : r.kind === 'more' ? <MoreCell m={r.m} /> : <ChildCell c={r.c} />,
    },
    {
      key: 'scope', label: <Hdr k="scope" label="Scope" />, width: 150, prefsLabel: 'Scope',
      render: (r) => r.kind === 'master' ? (
        <span className={s.twoLine}>
          {r.m.family && <span><Pill tone="neutral">{r.m.family.label}</Pill></span>}
          <span className={s.sub}>{r.m.variantCount} var · {r.m.listingCount} lst · {r.m.rollup.channels.length} ch</span>
        </span>
      ) : null,
    },
    {
      key: 'sync', label: <Hdr k="sync" label="Sync rollup" />, width: 260, prefsLabel: 'Sync rollup',
      render: (r) => r.kind === 'master' ? <ModeBar byMode={r.m.rollup.modeCounts} /> : r.kind === 'child' ? <ModeCell row={r.c} /> : null,
    },
    {
      key: 'intended', label: <Hdr k="intended" label="Intended" />, align: 'right', width: 90, prefsLabel: 'Intended',
      render: (r) => r.kind === 'master' ? <span className={s.num}>{productSum(r.m, (c) => c.intendedQty) ?? dash}</span>
        : r.kind === 'child' ? <span className={s.num}>{qty(r.c, r.c.intendedQty)}</span> : null,
    },
    {
      key: 'live', label: <Hdr k="live" label="Live" />, align: 'right', width: 80, prefsLabel: 'Live',
      render: (r) => r.kind === 'master' ? <span className={s.num}>{productSum(r.m, (c) => c.liveQty) ?? dash}</span>
        : r.kind === 'child' ? <LiveCell r={r.c} /> : null,
    },
    {
      key: 'stock', label: <Hdr k="stock" label="In stock" />, width: 200, prefsLabel: 'In stock',
      render: (r) => r.kind === 'master' ? <span className={s.small}>{inStockWords(r.m)}</span>
        : r.kind === 'child' ? <span className={s.small}>{r.c.mode === 'FBA' ? 'from Amazon-managed' : r.c.routedLocations.length ? `from ${r.c.routedLocations.join(', ')}` : ''}</span> : null,
    },
    {
      key: 'drift', label: <Hdr k="drift" label="Drift" />, width: 90, prefsLabel: 'Drift',
      render: (r) => r.kind === 'master' ? <DriftCell n={r.m.rollup.driftCount} />
        : r.kind === 'child' && hasDrift(r.c) ? <span className={s.drift}><AlertTriangle size={13} aria-label="Drift" /></span> : null,
    },
    {
      key: 'buffer', label: <Hdr k="buffer" label="Buffer" />, align: 'right', width: 80, prefsLabel: 'Buffer',
      render: (r) => r.kind === 'master' ? <span className={s.num}>{r.m.rollup.maxBuffer || dash}</span>
        : r.kind === 'child' ? <span className={s.num}>{r.c.mode === 'FBA' ? dash : r.c.buffer}</span> : null,
    },
  ]
}

export const PRODUCT_COLUMN_KEYS = ['product', 'scope', 'sync', 'intended', 'live', 'stock', 'drift', 'buffer']
export const LISTING_COLUMN_KEYS = LISTING_COLUMNS.map((c) => c.key)
