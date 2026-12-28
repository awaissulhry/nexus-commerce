'use client'

/**
 * Product × size with the NUMBER in every cell (the design system's `Heatmap` has colour only). One switch: sold, sent back,
 * days of stock. In "Sold" two small marks say where a size is a problem, so one look answers all three questions. One tab
 * stop; the arrows move; Enter or a press opens the size's line under the map.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { PackageX, Undo2 } from 'lucide-react'
import { EmptyState, Thumbnail } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import type { SizeCell, SizeRow, SizesAnswer } from '../_lib/answers'
import { soldShade } from '../_lib/model'
import type { Read } from '../_lib/useAnswer'
import { dayWords, euros, plural, shortTitle } from '../_lib/words'
import { productHref } from '../_parts/parts'
import f from '../_parts/insights.module.css'
import s from './sizeMap.module.css'

export type SizeMode = 'sold' | 'back' | 'days'
const BACK_HIGH = 15, BACK_MID = 10, SOON = 7, LOW = 21
const FIRST_ROWS = 16
const MOST_FIRST_ROWS = 40
const MIN_COLUMNS = 6

/** Everything about a size in one sentence: the tip, the screen reader's words and the line under the map. */
export function cellWords(c: SizeCell): string {
  const back = c.backPercent === null ? 'too few to say how many come back' : c.back ? `${Math.round(c.backPercent)} % sent back${c.backWhy ? ` ("too ${c.backWhy}")` : ''}` : 'none sent back'
  const stock = c.stock === 0 ? 'sold out' : c.stockDays === null ? `${c.stock} in stock, nothing sold in 30 days` : `${c.stock} in stock, for ${plural(c.stockDays, 'day')}`
  const coming = !c.coming ? '' : c.coming.lateDays ? `, ${c.coming.pieces} on the way but ${plural(c.coming.lateDays, 'day')} late` : `, ${c.coming.pieces} on the way${c.coming.day ? ` for ${dayWords(c.coming.day)}` : ''}`
  return `${plural(c.sold, 'piece')} sold in 30 days, ${back}, ${stock}${coming}`
}

function look(c: SizeCell, mode: SizeMode, best: number): { text: string; tone: string } {
  if (mode === 'sold') return { text: String(c.sold), tone: `s${soldShade(c.sold, best)}` }
  if (mode === 'back') return { text: c.backPercent === null ? '—' : `${Math.round(c.backPercent)}`, tone: c.backPercent === null ? 'few' : c.backPercent >= BACK_HIGH ? 'bad' : c.backPercent >= BACK_MID ? 'warn' : 'ok' }
  return { text: c.stock === 0 ? '0' : c.stockDays === null ? '—' : c.stockDays > 180 ? '180+' : String(c.stockDays), tone: c.stockDays === null ? (c.stock === 0 && c.soldLong > 0 ? 'bad' : 'few') : c.stockDays <= SOON ? 'bad' : c.stockDays < LOW ? 'warn' : 'ok' }
}

const LEGEND: Record<SizeMode, ReactNode> = {
  sold: <><span className={s.key} data-tone="s1" />less <span className={s.key} data-tone="s4" />more of its product <span className={s.mark} data-kind="back"><Undo2 size={10} aria-hidden /></span>comes back often <span className={s.mark} data-kind="out"><PackageX size={10} aria-hidden /></span>gone in 7 days</>,
  back: <>in % of the sold, 90 days <span className={s.key} data-tone="bad" />15 or more <span className={s.key} data-tone="warn" />10 to 14 <span className={s.key} data-tone="few" />too few to say</>,
  days: <><span className={s.key} data-tone="bad" />7 days or less <span className={s.key} data-tone="warn" />under 3 weeks <span className={s.key} data-tone="few" />does not sell</>,
}

interface Block { sizes: string[]; rows: SizeRow[] }
/** Heads with their rows, the best sellers first; the rows of one head stay together. */
function blocksOf(a: SizesAnswer, most: number): Block[] {
  const shown = new Set(a.rows.slice(0, most).map((r) => r.groupId))
  const byId = new Map(a.rows.map((r) => [r.groupId, r]))
  return a.scales.map((scale) => {
    const rows = scale.groupIds.filter((id) => shown.has(id)).map((id) => byId.get(id)!)
    // A head of the whole shop can hold sizes that none of the shown products has.
    const used = new Set(rows.flatMap((r) => r.cells.map((c) => c.size)))
    return { sizes: scale.sizes.filter((size) => used.has(size)), rows }
  }).filter((b) => b.rows.length > 0)
}

export function SizeMap({ read, mode, onMode, touch, start }: { read: Read<SizesAnswer> & { again: () => void }; mode: SizeMode; onMode: (mode: SizeMode) => void; touch: boolean; start: string | null }) {
  const root = useRef<HTMLDivElement>(null)
  const mayOpen = useMayOpen()
  const [all, setAll] = useState(false)
  const [at, setAt] = useState<[number, number]>([0, 0])
  const [open, setOpen] = useState<string | null>(start)
  const rows = read.data?.rows ?? []
  const startRow = start ? rows.findIndex((r) => r.cells.some((c) => c.productId === start)) : -1
  // What sold in 30 days shows at once; the rest after a press.
  const sold = Math.min(MOST_FIRST_ROWS, rows.filter((r) => r.sold > 0).length)
  const blocks = useMemo(() => (read.data ? blocksOf(read.data, all ? Infinity : Math.max(FIRST_ROWS, sold, startRow + 1)) : []), [read.data, all, sold, startRow])
  const flat = blocks.flatMap((b) => b.rows.map((row) => ({ row, sizes: b.sizes })))
  const columns = Math.max(MIN_COLUMNS, ...blocks.map((b) => Math.min(8, b.sizes.length)))

  // "See sizes" on Overview names the size: it is on the screen and open.
  const landed = useRef(false)
  useEffect(() => {
    if (landed.current || !start || !root.current) return
    const cell = root.current.querySelector<HTMLElement>(`[data-id="${CSS.escape(start)}"]`)
    if (!cell) return
    landed.current = true
    cell.scrollIntoView({ block: 'center' })
    cell.focus({ preventScroll: true })
  }, [start, blocks])

  const move = (r: number, c: number, step: number) => {
    const row = Math.min(Math.max(r, 0), flat.length - 1)
    let col = Math.min(Math.max(c, 0), flat[row].sizes.length - 1)
    const has = (i: number) => flat[row].row.cells.some((x) => x.size === flat[row].sizes[i])
    while (!has(col) && step !== 0 && col + step >= 0 && col + step < flat[row].sizes.length) col += step
    if (!has(col)) { const near = flat[row].sizes.map((_, i) => i).filter(has).sort((a, b) => Math.abs(a - col) - Math.abs(b - col))[0]; if (near === undefined) return; col = near }
    setAt([row, col])
    root.current?.querySelector<HTMLElement>(`[data-at="${row}-${col}"]`)?.focus()
  }
  const onKey = (e: KeyboardEvent, r: number, c: number, id: string) => {
    const go: Record<string, () => void> = { ArrowRight: () => move(r, c + 1, 1), ArrowLeft: () => move(r, c - 1, -1), ArrowDown: () => move(r + 1, c, 0), ArrowUp: () => move(r - 1, c, 0), Home: () => move(r, 0, 1), End: () => move(r, 99, -1), Enter: () => setOpen(id), ' ': () => setOpen(id), Escape: () => setOpen(null) }
    if (go[e.key]) { e.preventDefault(); go[e.key]() }
  }
  const picked = open ? rows.flatMap((row) => row.cells.map((cell) => ({ row, cell }))).find((x) => x.cell.productId === open) : undefined
  // The first cell that is there takes the Tab when the last one went away.
  const stop = flat[at[0]]?.row.cells.some((c) => c.size === flat[at[0]].sizes[at[1]]) ? at : flat.length ? [0, Math.max(0, flat[0].sizes.findIndex((z) => flat[0].row.cells.some((c) => c.size === z)))] : at

  return (
    <div className={s.root}>
      <div className={s.top}>
        <SegmentedControl size="sm" touch={touch} ariaLabel="What the map shows" value={mode} onChange={(v) => onMode(v as SizeMode)} options={[{ value: 'sold', label: touch ? 'Sold' : 'Sold, 30 days' }, { value: 'back', label: 'Sent back' }, { value: 'days', label: touch ? 'Stock days' : 'Days of stock' }]} />
      </div>
      {!read.data ? (
        read.error ? <div className={s.empty}><EmptyState title="The sizes could not be read" description={read.error} action={<Button size="sm" onClick={read.again}>Try again</Button>} /></div>
          : <div className={s.loading} aria-busy="true" aria-label="Reading the sizes">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} height={28} />)}</div>
      ) : flat.length === 0 ? <div className={s.empty}><EmptyState title="No sizes yet" description="Products with sizes show here." /></div> : (
        <div ref={root} role="grid" aria-label="Sizes" className={`${s.map} ${read.old ? s.old : ''}`} style={{ '--n-cols': columns } as CSSProperties}>
          {blocks.map((block) => (
            <div key={block.sizes.join('·')} role="rowgroup" className={s.block} data-wide={block.sizes.length > columns || undefined} style={{ '--n-own': Math.max(columns, block.sizes.length) } as CSSProperties}>
              <div role="row" className={s.row} data-head="">
                <span role="columnheader" className={s.name}>Size</span>
                {block.sizes.map((size) => <span role="columnheader" key={size} className={s.head}>{size}</span>)}
              </div>
              {block.rows.map((row) => {
                const r = flat.findIndex((x) => x.row === row)
                const best = Math.max(1, ...row.cells.map((c) => c.sold))
                const name = shortTitle(row.name)
                return (
                  <div role="row" className={s.row} key={row.groupId}>
                    <span role="rowheader" className={s.name} title={[row.name, row.colour].filter(Boolean).join(', ')}><Thumbnail src={row.photo} alt="" /><span className={s.nameWords}><span className={s.nameLine}>{name}</span><span className={s.colour}>{row.colour}</span></span></span>
                    {block.sizes.map((size, i) => {
                      const c = row.cells.find((x) => x.size === size)
                      if (!c) return <span role="gridcell" key={size} className={s.none} aria-label="No such size" />
                      const { text, tone } = look(c, mode, best)
                      const words = `${name}${row.colour ? `, ${row.colour}` : ''}, size ${size}: ${cellWords(c)}`
                      return (
                        <span role="gridcell" key={size} className={s.cell} data-tone={tone} data-at={`${r}-${i}`} data-id={c.productId} data-long={text.length > 3 || undefined} data-open={open === c.productId || undefined} aria-selected={open === c.productId} tabIndex={stop[0] === r && stop[1] === i ? 0 : -1} title={words} aria-label={words}
                          onKeyDown={(e) => onKey(e, r, i, c.productId)} onClick={() => { setAt([r, i]); setOpen(c.productId) }}>
                          {text}
                          {mode === 'sold' && (c.soonGone || c.backOften) && <span className={s.mark} data-kind={c.soonGone ? 'out' : 'back'}>{c.soonGone ? <PackageX size={10} aria-hidden /> : <Undo2 size={10} aria-hidden />}</span>}
                        </span>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          ))}
          {!all && rows.length > flat.length && <div className={s.more}><Button size="sm" touch={touch} onClick={() => setAll(true)}>Show all {rows.length} products</Button></div>}
        </div>
      )}
      <div className={s.foot} aria-live="polite">
        {picked ? (
          <>
            <span className={s.footWords}><b>{shortTitle(picked.row.name)} {picked.cell.size}</b> {cellWords(picked.cell)}.{picked.cell.stockEur ? <span className={f.quiet}> The stock cost {euros(picked.cell.stockEur)}.</span> : null}</span>
            {picked.cell.coming?.order
              ? <Button size="sm" touch={touch} asChild><Link href={`/fulfillment/replenishment/purchase-orders?view=all&po=${encodeURIComponent(picked.cell.coming.order.id)}`}>Open order</Link></Button>
              : <Button size="sm" touch={touch} asChild><Link href={`/fulfillment/replenishment?sku=${encodeURIComponent(picked.cell.sku)}`}>Reorder</Link></Button>}
            {mayOpen('/products') && <Button size="sm" touch={touch} asChild><Link href={productHref(picked.cell.productId)!}>Open product</Link></Button>}
          </>
        ) : <span className={s.legend}>{LEGEND[mode]}</span>}
      </div>
    </div>
  )
}
