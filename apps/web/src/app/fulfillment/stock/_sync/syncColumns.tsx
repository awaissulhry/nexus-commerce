'use client'

/**
 * ISR v2 ST-13 — the grid columns of the Stock sync page (boards S13 Products, S13a Listings) and their cells. Every
 * column header carries its old help text (COLUMN_HELP), every mode its MODE_HELP; FBA rows show "—" and
 * "Amazon-managed", an Inactive row its note.
 */
import { AlertTriangle, ArrowRight, Check } from 'lucide-react'
import type { Column } from '@/design-system/grid/datagrid'
import { Button, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { Tip, TipText } from '../sync-control/SyncTip'
import { endsAtWords } from '../sync-control/SyncActionDialog'
import { COLUMN_HELP, CONTROL_HELP, INACTIVE_NOTE, MODE_HELP, MODE_LABEL, MODE_TONE } from '../sync-control/sync-control-shared'
import { OLD_PAGES } from './syncApi'
import {
  MODE_BAR_TONE, channelWord, inStockWords, marketCode, listingName, modeParts, modeWords, productTick, productTickable, syncTotal, variantName,
  variantTick, variantTickable, type Mode, type ProductMaster, type Row, type SyncVariant,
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
  return <span className={s.twoLine}><ModePill mode={row.mode} />{modeNote(row)}</span>
}

/** Under the mode: when it ends, or why an Inactive row stays as it is. A phone card gives it its own line. */
export function modeNote(row: Pick<Row, 'mode' | 'endsAt'>) {
  const until = endsAtWords(row.endsAt)
  if (!until && row.mode !== 'CLOSED') return null
  return (
    <>
      {until && <span className={s.endsAt}>{until}</span>}
      {row.mode === 'CLOSED' && <span className={s.inactiveNote}>{INACTIVE_NOTE}</span>}
    </>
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

/** A listing's product: photo, name (with its variant), SKU and item id. */
function ListingIdentity({ r }: { r: Row }) {
  const name = listingName(r)
  return (
    <RowIdentity row={r} image={r.imageUrl} sku={r.sku} sub={r.itemId ? <span className={s.sub}> #{r.itemId}</span> : undefined}
      title={r.productId ? <Link href={OLD_PAGES.productEditor(r.productId)} target="_blank" rel="noopener" className="nds-cell-title-link" title={name}>{name}</Link> : <span title={name}>{name}</span>} />
  )
}

export const LISTING_COLUMNS: Array<Column<Row>> = [
  {
    key: 'sku', label: <Hdr k="sku" label="Product · SKU (#item id)" />, sticky: true, width: 320, sortable: true, sortValue: (r) => r.sku, prefsLabel: 'Product · SKU (#item id)',
    render: (r) => <ListingIdentity r={r} />,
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

// ── Products view (S13): a product, and its variants under it in the same columns ──

export interface ProductRow {
  key: string
  m: ProductMaster
  /** Set on a variant's row. */
  v: SyncVariant | null
  kids: ProductRow[]
}

/** One row per product with its variants ready under it (the chevron shows them). */
export const productRows = (products: readonly ProductMaster[]): ProductRow[] => products.map((m) => ({
  key: productTick(m.masterId), m, v: null,
  kids: m.variants.map((v) => ({ key: variantTick(m.masterId, v.id), m, v, kids: [] })),
}))

export const productRowTickable = (r: ProductRow): boolean => (r.v ? variantTickable(r.v) : productTickable(r.m))

const lst = (n: number) => `${n} ${n === 1 ? 'listing' : 'listings'}`
export const productRowName = (r: ProductRow): string => (r.v ? variantName(r.v) : r.m.name)
export const productRowHref = (r: ProductRow): string => OLD_PAGES.productEditor(r.v && !r.v.own ? r.v.id : r.m.masterId)

function ProductCell({ r, tree }: { r: ProductRow; tree: ChildRowsControl<ProductRow> }) {
  const name = productRowName(r)
  return (
    // .nameCell: a long name ends in "…", not through a letter.
    <div className={s.nameCell}>
      <RowIdentity tree={tree} row={r} image={r.v ? r.v.imageUrl : r.m.imageUrl} fallbackImage={r.m.imageUrl} sku={r.v ? r.v.sku : r.m.sku}
        title={(
          <Tip help={`${name} — ${CONTROL_HELP.productLink}`} style={{ minWidth: 0 }}>
            <Link href={productRowHref(r)} target="_blank" rel="noopener" className="nds-cell-title-link">{name}</Link>
          </Tip>
        )} />
    </div>
  )
}

function DriftCell({ n }: { n: number }) {
  return n > 0
    ? <span className={s.drift}><AlertTriangle size={13} aria-hidden />{n}</span>
    : <span className={s.inStep}><Check size={13} aria-hidden />in step</span>
}

export function productColumns(tree: ChildRowsControl<ProductRow>): Array<Column<ProductRow>> {
  // Together with the tick box 1,146 px: Drift and Buffer are in sight on a 1280 screen too. A wider one gives every column its share.
  return [
    {
      key: 'product', label: <Hdr k="product" label="Product" />, sticky: true, width: 288, prefsLabel: 'Product', prefsLocked: true,
      render: (r) => <ProductCell r={r} tree={tree} />,
    },
    {
      key: 'scope', label: <Hdr k="scope" label="Scope" />, width: 132, prefsLabel: 'Scope',
      render: (r) => r.v ? <span className={s.sub}>{lst(r.v.listingCount)} · {r.v.rollup.channels.length} ch</span> : (
        <span className={s.twoLine}>
          {r.m.family && <span><Pill tone="neutral">{r.m.family.label}</Pill></span>}
          <span className={s.sub}>{r.m.variantCount} var · {r.m.listingCount} lst · {r.m.rollup.channels.length} ch</span>
        </span>
      ),
    },
    { key: 'sync', label: <Hdr k="sync" label="Sync rollup" />, width: 170, prefsLabel: 'Sync rollup', render: (r) => <ModeBar byMode={(r.v ?? r.m).rollup.modeCounts} /> },
    {
      key: 'intended', label: <Hdr k="intended" label="Intended" />, align: 'right', width: 84, prefsLabel: 'Intended',
      render: (r) => <span className={s.num}>{syncTotal(r.v ?? r.m, 'intendedTotal') ?? dash}</span>,
    },
    {
      key: 'live', label: <Hdr k="live" label="Live" />, align: 'right', width: 64, prefsLabel: 'Live',
      render: (r) => <span className={s.num}>{syncTotal(r.v ?? r.m, 'liveTotal') ?? dash}</span>,
    },
    { key: 'stock', label: <Hdr k="stock" label="In stock" />, width: 158, prefsLabel: 'In stock', render: (r) => <span className={s.small}>{r.v ? `pool ${r.v.pool}` : inStockWords(r.m)}</span> },
    { key: 'drift', label: <Hdr k="drift" label="Drift" />, width: 84, prefsLabel: 'Drift', render: (r) => <DriftCell n={(r.v ?? r.m).rollup.driftCount} /> },
    { key: 'buffer', label: <Hdr k="buffer" label="Buffer" />, align: 'right', width: 66, prefsLabel: 'Buffer', render: (r) => <span className={s.num}>{(r.v ?? r.m).rollup.maxBuffer || dash}</span> },
    {
      key: 'open', label: '', align: 'right', width: 56, stickyRight: true, prefsLabel: 'Open the sync page',
      render: (r) => !r.v && r.m.listingCount > 0 ? (
        <TipText help={CONTROL_HELP.openProductTab}>
          <Button asChild size="xs" variant="ghost">
            <Link href={OLD_PAGES.product(r.m.masterId)} aria-label={`Open the stock sync of ${r.m.sku}`}><ArrowRight size={14} aria-hidden /></Link>
          </Button>
        </TipText>
      ) : null,
    },
  ]
}

export const PRODUCT_COLUMN_KEYS = ['product', 'scope', 'sync', 'intended', 'live', 'stock', 'drift', 'buffer', 'open']
export const LISTING_COLUMN_KEYS = LISTING_COLUMNS.map((c) => c.key)
