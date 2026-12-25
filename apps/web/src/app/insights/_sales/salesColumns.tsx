'use client'

/** The columns of the sales table, for each way to group it. */
import { Link2 } from 'lucide-react'
import { DetailPopover, Sparkline } from '@/design-system/components'
import { IdentityCell, numericColumn, SkuTag, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import type { SalesGroup, SalesRow } from '../_lib/answers'
import { count, dayWithName, dayWords, euros, euros0, NO_RATE, NOT_KNOWN, pct, plural, roomFor, shortTitle, signed } from '../_lib/words'
import { Change, ChannelName, Euros, productHref } from '../_parts/parts'
import f from '../_parts/insights.module.css'
import s from './sales.module.css'

export interface TableRow extends SalesRow { most: number; total?: boolean }

/** What a row is called: "Thu 24 Dec", "09:00", "Outerwear", "Storm Touring Jacket, M". */
export function rowName(r: Pick<TableRow, 'key' | 'name' | 'sub' | 'total'>, by: SalesGroup): string {
  if (r.total) return r.name
  if (r.key === '') return NOT_KNOWN
  if (by === 'day') return `${dayWithName(r.key).split(' ')[0]} ${dayWords(r.key)}`
  if (by === 'hour') return `${r.key}:00`
  if (by === 'type') return /^[A-Z0-9_ ]+$/.test(r.name) ? r.name.charAt(0) + r.name.slice(1).toLowerCase().replace(/_/g, ' ') : r.name
  if (by === 'size') return r.sub ? `${shortTitle(r.name)}, ${r.sub}` : shortTitle(r.name)
  return by === 'product' ? shortTitle(r.name) : r.name
}

type P = ICellRendererParams<TableRow>
const right = numericColumn as ColDef<TableRow>

function Together({ row }: { row: TableRow }) {
  if (!row.together.length) return null
  return (
    <DetailPopover trigger={<><Link2 size={12} aria-hidden />{row.together.length}</>} triggerLabel={`${plural(row.together.length, 'product')} bought together with ${row.name}`} triggerClassName={s.with} label="Bought together" hoverDelay={0}>
      <div className={s.together}><b>Bought in the same order</b><ul>{row.together.map((t) => <li key={t.name}>{shortTitle(t.name)}: {plural(t.orders, 'order')}</li>)}</ul></div>
    </DetailPopover>
  )
}

/**
 * `rows`: all rows and their sum. Each column of numbers is as wide as its longest one. `laptop`: beside the map of sizes there is
 * less room; the two small pictures (the bar of the sales, the line per day) go, so that every number is in sight.
 */
export function salesColumns(by: SalesGroup, versus: string, rows: readonly Pick<TableRow, 'sales' | 'orders' | 'pieces' | 'perPiece' | 'noRate' | 'change'>[], laptop = false): ColDef<TableRow>[] {
  const salesOf = (r: (typeof rows)[number]) => (r.noRate ? NO_RATE : euros(r.sales))
  const room = (least: number, write: (r: (typeof rows)[number]) => string) => roomFor(rows.map(write), least, 26)
  const photo = by === 'product' || by === 'size'
  const inTime = by === 'day' || by === 'hour'
  const head = { product: 'Product', size: 'Size', channel: 'Channel', market: 'Market', brand: 'Brand', type: 'Type', day: 'Day', hour: 'Hour', sentby: 'Sent by' }[by]
  return [
    {
      colId: 'name', headerName: head, flex: 1, minWidth: photo && !laptop ? 176 : 140, valueGetter: (p) => p.data && (inTime ? p.data.key : rowName(p.data, by)),
      cellRenderer: (p: P) => {
        const r = p.data!
        const name = rowName(r, by)
        if (r.total) return <b>{name}</b>
        if (by === 'channel') return <ChannelName channel={r.key} name={name} />
        if (!photo) return name
        const href = productHref(r.productId)
        return <IdentityCell image={r.photo} title={href ? <Link className={f.name} href={href} title={r.name}>{name}</Link> : <span className={f.name} title={r.name}>{name}</span>} sub={<>{r.sku && <SkuTag>{r.sku}</SkuTag>}{by === 'product' && r.sub ? ` · ${r.sub}` : ''}{r.together.length > 0 && <> <Together row={r} /></>}</>} />
      },
    },
    {
      colId: 'sales', headerName: 'Sales', width: laptop ? room(84, salesOf) : Math.max(142, room(0, salesOf) + 30), valueGetter: (p) => p.data?.sales, ...right, cellRenderer: (p: P) => (
        <span className={s.barCell}>{!laptop && !p.data!.total && <span className={s.barTrack} aria-hidden><span className={s.bar} style={{ width: p.data!.sales > 0 ? `${Math.max(2, (p.data!.sales / p.data!.most) * 100)}%` : 0 }} /></span>}<b><Euros cents={p.data!.sales} noRate={p.data!.noRate} /></b></span>),
    },
    ...(versus ? [{ colId: 'change', headerName: versus, width: room(78, (r) => signed(r.change ?? 0)), valueGetter: (p: { data?: TableRow }) => p.data?.change ?? null, ...right, cellRenderer: (p: P) => (p.data!.noRate || (p.data!.sales === 0 && p.data!.change === null) ? <span className={f.quiet}>—</span> : p.data!.total && p.data!.change === null ? '' : <Change value={p.data!.change} />) }] : []),
    ...(photo ? [] : [{ colId: 'orders', headerName: 'Orders', width: room(70, (r) => count(r.orders)), valueGetter: (p: { data?: TableRow }) => p.data?.orders, valueFormatter: (p: { value?: unknown }) => count(Number(p.value ?? 0)), ...right }]),
    { colId: 'pieces', headerName: 'Pieces', width: room(64, (r) => count(r.pieces)), valueGetter: (p) => p.data?.pieces, valueFormatter: (p) => count(Number(p.value ?? 0)), ...right },
    { colId: 'avg', headerName: 'Per piece', width: room(82, (r) => (r.perPiece === null ? '' : euros(r.perPiece))), valueGetter: (p) => p.data?.perPiece, valueFormatter: (p) => (p.value == null ? '—' : euros(p.value as number)), ...right },
    ...(photo ? [
      {
        colId: 'back', headerName: 'Sent back', headerTooltip: 'Pieces sent back of the pieces sold in the last 90 days. Fewer than 8 sold: too few to say.', width: 82, valueGetter: (p: { data?: TableRow }) => p.data?.sentBackPercent, ...right,
        cellRenderer: (p: P) => { const v = p.data!.sentBackPercent; return v === null ? <span className={f.quiet} title="Too few pieces to say">—</span> : <span className={s.back} data-tone={v >= 15 ? 'bad' : v >= 10 ? 'warn' : undefined}>{Math.round(v)} %</span> },
      },
      {
        colId: 'days', headerName: 'Stock for', headerTooltip: 'How long the stock lasts at the pace of the last 30 days', width: 100, valueGetter: (p: { data?: TableRow }) => p.data?.stockDays, ...right,
        cellRenderer: (p: P) => { const r = p.data!; return r.total ? '' : <span className={s.stock}>{r.soonGone.length > 0 && <span className={s.short} title={`Gone in 7 days: ${r.soonGone.join(', ')}`}>{by === 'size' ? '' : `${r.soonGone.slice(0, 2).join(', ')}${r.soonGone.length > 2 ? ` +${r.soonGone.length - 2}` : ''} `}soon gone</span>}<span title={r.stock === null ? undefined : `${plural(r.stock, 'piece')} in stock`}>{r.stockDays === null ? (r.stock === null ? '—' : `${count(r.stock)} in stock`) : `${r.stockDays > 365 ? '365+' : r.stockDays} days`}</span></span> },
      },
    ] : [{ colId: 'share', headerName: 'Share', width: 80, valueGetter: (p: { data?: TableRow }) => p.data?.share, valueFormatter: (p: { value?: unknown }) => pct(Number(p.value ?? 0)), ...right }]),
    ...(inTime || laptop ? [] : [{ colId: 'line', headerName: 'Per day', width: 90, sortable: false, cellRenderer: (p: P) => (p.data!.line.length > 1 ? <Sparkline values={p.data!.line} label={`${rowName(p.data!, by)}, sales`} shape="line" width={72} height={22} domain={[0, null]} format={euros0} /> : null) }]),
  ]
}
