'use client'

/** Suppliers › All suppliers — the columns of the list, its file, and the fields of a phone card. */
import type { MutableRefObject, ReactNode } from 'react'
import { actionsColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import { Thumbs, TwoLines } from '../_buying/cells'
import { amount, daysFromToday, inEuroWords, LANGUAGES, plural, relativeDay, sideBySide, type Tone } from '../_buying/buyingWords'
import type { SupplierRow } from '../_buying/types'
import type { SupplierSort, SuppliersState, SupplierTab } from './suppliersParams'
import s from '../_buying/buying.module.css'

export const COLUMN_SPECS = [
  { key: 'name', label: 'Supplier', locked: true }, { key: 'contact', label: 'Contact' }, { key: 'lead', label: 'Lead time' }, { key: 'time', label: 'On time' }, { key: 'spend', label: 'Spend 12 months' }, { key: 'open', label: 'Open orders' },
  { key: 'products', label: 'Products' }, { key: 'minimum', label: 'Minimum' }, { key: 'follow', label: 'Follow-up' }, { key: 'state', label: 'State' },
]
export const DEFAULT_COLUMNS = COLUMN_SPECS.map((c) => c.key)
export const STATE: Record<SupplierRow['state'], { words: string; tone: Tone }> = { active: { words: 'Active', tone: 'success' }, new: { words: 'New', tone: 'info' }, paused: { words: 'Paused', tone: 'neutral' } }
export const SupplierState = ({ state, size = 'sm' }: { state: SupplierRow['state']; size?: 'sm' | 'md' }) => <Pill size={size} dot tone={STATE[state].tone}>{STATE[state].words}</Pill>

export const lateWords = (r: Pick<SupplierRow, 'lateByDays' | 'finished'>) => (r.lateByDays == null ? 'no history' : r.lateByDays > 0 ? `+${r.lateByDays} late` : 'never late')
export const followTone = (dueDate: string) => { const d = daysFromToday(dueDate); return d < 0 ? 'bad' as const : d === 0 ? 'warn' as const : null }
export function Follow({ f }: { f: SupplierRow['followUp'] }) {
  if (!f) return <span className={s.muted}>None</span>
  const tone = followTone(f.dueDate)
  return <span className={s.stack}><span className={tone ? `${tone === 'bad' ? s.bad : s.warn} ${s.strong}` : undefined}>{relativeDay(f.dueDate)}</span><span className={s.sub} title={f.words}>{f.words}</span></span>
}
/** One amount and its second line: the currency they are paid in, then euro. */
const Spend = ({ r }: { r: SupplierRow }) => { const own = r.spend.byCurrency; return <TwoLines right hidden={own[0]?.cents === undefined && own.length > 0} first={own.length ? sideBySide(own, 'whole') : amount(0, r.currency, 'whole')} second={own.length > 1 ? inEuroWords(r.spend.euroCents, 'x') : inEuroWords(r.spend.euroCents, own[0]?.currency ?? 'EUR')} /> }

export interface SupplierVerbs { open: (id: string, tab?: SupplierTab) => void; order: (ids: string[]) => void; mayOrder: string | null }
export const orderHeld = (r: SupplierRow, held: string | null) => held ?? (r.state === 'paused' ? 'This supplier is paused' : null)
export const mailHeld = (r: SupplierRow) => (r.email ? null : 'No e-mail address yet')

export function supplierColumns(verbs: MutableRefObject<SupplierVerbs>): ColDef<SupplierRow>[] {
  const col = (colId: string, headerName: string, width: number, draw: (r: SupplierRow) => ReactNode, extra: ColDef<SupplierRow> = {}): ColDef<SupplierRow> =>
    ({ colId, headerName, width, minWidth: width, sortable: false, suppressHeaderMenuButton: true, cellRenderer: ({ data }: ICellRendererParams<SupplierRow>) => (data ? draw(data) : null), ...extra })
  return [
    col('name', 'Supplier', 190, (r) => <span className={s.stack}><Button variant="link" inline title={r.name} onClick={() => verbs.current.open(r.id)}><b className={s.cut}>{r.name}</b></Button><span className={s.sub}>{[r.country, r.currency].filter(Boolean).join(' · ')}</span></span>, { flex: 1.5, pinned: 'left' }),
    col('contact', 'Contact', 100, (r) => <span className={s.stack}><span>{r.contact ?? <span className={s.muted}>Not known</span>}</span><span className={`${s.sub} ${r.email ? '' : s.bad}`} title={r.email ?? undefined}>{r.email ? LANGUAGES[r.language] : 'No e-mail'}</span></span>),
    col('lead', 'Lead time', 92, (r) => <span className={s.stack}><b>{plural(r.days, 'day')}</b><span className={`${s.sub} ${r.lateByDays ? (r.lateByDays > 4 ? s.bad : s.warn) : ''}`}>{lateWords(r)}</span></span>),
    col('time', 'On time', 92, (r) => <span className={s.stack}><span className={r.onTimePercent == null ? s.muted : r.onTimePercent < 70 ? s.bad : r.onTimePercent < 90 ? s.warn : s.good}>{r.onTimePercent == null ? 'Not known' : `${r.onTimePercent} %`}</span><span className={s.sub}>{plural(r.finished, 'order')}</span></span>),
    col('spend', 'Spend 12 mo.', 112, (r) => <Spend r={r} />, { type: 'rightAligned' }),
    col('open', 'Open orders', 114, (r) => <span className={`${s.stack} ${s.right}`}><b>{r.openOrders.count}</b><span className={`${s.sub} ${r.openOrders.late ? s.bad : ''}`}>{r.openOrders.count ? `${sideBySide(r.openOrders.byCurrency, 'whole')}${r.openOrders.late ? ' · late' : ''}` : 'none'}</span></span>, { type: 'rightAligned' }),
    col('products', 'Products', 116, (r) => (r.productCount ? <Thumbs products={r.products} count={r.productCount} max={2} /> : <span className={s.sub}>None yet</span>)),
    col('minimum', 'Minimum', 94, (r) => (r.minOrderCents == null ? <span className={s.muted}>{amount(r.minOrderCents)}</span> : amount(r.minOrderCents, r.currency, 'whole')), { type: 'rightAligned' }),
    col('follow', 'Follow-up', 150, (r) => <Follow f={r.followUp} />, { flex: 1 }),
    col('state', 'State', 86, (r) => <SupplierState state={r.state} />),
    { ...actionsColumn<SupplierRow>({ primary: [
      { id: 'mail', label: 'Message', onClick: (r) => verbs.current.open(r.id, 'messages'), disabled: mailHeld, ariaLabel: (r) => `Message to ${r.name}` },
      { id: 'order', label: 'Order', tone: 'primary', onClick: (r) => verbs.current.order([r.id]), disabled: (r) => orderHeld(r, verbs.current.mayOrder), ariaLabel: (r) => `Order from ${r.name}` },
    ] }) as ColDef<SupplierRow> },
  ]
}
export const CARD_COLUMNS: ColDef<SupplierRow>[] = [['name', 'Supplier'], ['who', 'Contact'], ['lead', 'Lead time'], ['spend', 'Spend'], ['follow', 'Follow-up'], ['do', 'Do']].map(([colId, headerName]) => ({ colId, headerName, valueGetter: colId === 'name' ? (x) => x.data?.name ?? '' : undefined }))

/** The rows of the filters on screen. The server's order is "highest spend first" (it knows who may see money). */
export function pickSuppliers(rows: readonly SupplierRow[], f: Pick<SuppliersState, 'q' | 'country' | 'state' | 'sort'>): SupplierRow[] {
  const q = f.q.trim().toLowerCase()
  const found = rows.filter((r) => (!f.country.length || f.country.includes(r.countryCode ?? '')) && (!f.state || r.state === f.state) && (!q || [r.name, r.contact, r.country, r.email].some((v) => v?.toLowerCase().includes(q))))
  const by: Record<SupplierSort, ((a: SupplierRow, b: SupplierRow) => number) | null> = {
    spend: null, name: (a, b) => a.name.localeCompare(b.name), open: (a, b) => b.openOrders.count - a.openOrders.count, late: (a, b) => (b.lateByDays ?? -1) - (a.lateByDays ?? -1), follow: (a, b) => (a.followUp ? Date.parse(a.followUp.dueDate) : Infinity) - (b.followUp ? Date.parse(b.followUp.dueDate) : Infinity),
  }
  const sort = by[f.sort]
  return sort ? [...found].sort(sort) : found
}
const cell = (v: unknown) => { const x = v == null ? '' : String(v); return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : /^[=+\-@]/.test(x) ? `'${x}` : x }
/** The file of "Export CSV": what is on screen. */
export const suppliersCsv = (rows: readonly SupplierRow[]) => [
  ['Supplier', 'Country', 'Contact', 'E-mail', 'Language', 'Currency', 'Days', 'Late by (days)', 'On time %', 'Finished orders', 'Spend 12 months', 'Open orders', 'Products', 'Minimum order', 'Next follow-up', 'State'],
  ...rows.map((r) => [r.name, r.country, r.contact, r.email, LANGUAGES[r.language], r.currency, r.days, r.lateByDays, r.onTimePercent, r.finished, sideBySide(r.spend.byCurrency), r.openOrders.count, r.productCount, r.minOrderCents == null ? amount(r.minOrderCents) : (r.minOrderCents / 100).toFixed(2), r.followUp ? `${r.followUp.dueDate.slice(0, 10)} ${r.followUp.words}` : '', STATE[r.state].words]),
].map((row) => row.map(cell).join(',')).join('\n')
