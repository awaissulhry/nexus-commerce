'use client'

/**
 * Buying — the size table: one row for each product and colour, one field for each size. Under the number: sold in 30 days,
 * what is here (own stock and Amazon FBA, only read), what is on the way. A total typed in "Pieces" is split by what sold.
 * A size that is empty within 30 days after this order is coloured.
 * Keys: arrows move between the fields, Enter goes one row down.
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronUp, Split, X } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Input } from '@/design-system/primitives'
import { amountError, typedCents } from '@/lib/typed-money'
import { amount, HIDDEN_WHY } from './buyingWords'
import { costOf, isShort, isUnderMinimum, roundUp, rowDays, rowPieces, rowTotal, sizeGroups, sizesUnderMinimum, typeCost, typeQuantity, typeSizeCost, typeTotal } from './sizeModel'
import type { SizeRow } from './types'
import s from './sizeTable.module.css'

export interface SizeTableProps {
  rows: SizeRow[]
  currency: string
  label: string
  readOnly?: boolean
  narrow?: boolean
  /** Pieces that came stand under the ordered ones (an order that is here). */
  came?: boolean
  onChange?: (rows: SizeRow[]) => void
}
const digits = (text: string) => Math.min(999_999, Number(text.replace(/\D/g, '')) || 0)
const nameOf = (r: SizeRow) => [r.name, r.colour].filter(Boolean).join(' ')

export function SizeTable({ rows, currency, label, readOnly, narrow, came, onChange }: SizeTableProps) {
  const root = useRef<HTMLDivElement>(null)
  const low = readOnly ? 0 : sizesUnderMinimum(rows)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const set = (at: number, next: SizeRow) => onChange?.(rows.map((r, i) => (i === at ? next : r)))
  const onKey = (e: KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    const move = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], Enter: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key]
    if (!move) return
    const next = root.current?.querySelector<HTMLInputElement>(`input[data-cell="${row + move[0]}:${col + move[1]}"]`)
    if (next) { e.preventDefault(); next.focus(); next.select() }
  }
  return (
    <GridDensityProvider value="cozy">
      <div ref={root} className={narrow ? `${s.table} ${s.phone}` : s.table} role="table" aria-label={label}>
        {sizeGroups(rows).map((group) => {
          const cols = Math.max(6, group.labels.length)
          const pad = Array.from({ length: cols - group.labels.length }, (_, i) => i)
          return (
            <div key={group.labels.join('|')} role="rowgroup" className={cols > 8 ? `${s.group} ${s.many}` : s.group} style={{ '--cols': cols } as CSSProperties}>
              <div role="row" className={`${s.row} ${s.head}`}>
                <span role="columnheader">Product and colour</span>
                {group.labels.map((z, i) => <span role="columnheader" key={`${z}-${i}`} className={s.num}>{z}</span>)}
                {pad.map((i) => <span key={i} role="columnheader" aria-hidden />)}
                <span role="columnheader" className={s.num}>Pieces</span>
                <span role="columnheader" className={s.num}>Cost each</span>
                <span role="columnheader" className={s.num}>Total</span>
                {!readOnly && <span role="columnheader" className={s.vh}>Remove</span>}
              </div>
              {group.rows.map(({ row, at }) => {
                const n = rowPieces(row); const days = rowDays(row); const total = rowTotal(row); const expanded = open.has(row.key)
                return (
                  <div key={row.key} role="presentation" className={s.pair}>
                    <div role="row" className={s.row}>
                      <span role="rowheader" className={s.who}>
                        <Thumbnail src={row.photoUrl} alt="" hoverPreview={false} />
                        <span className={s.words}>
                          <b title={nameOf(row)}>{row.name}</b>
                          <span className={s.sub} title={row.sku}>{row.colour ? <>{row.colour} · </> : null}<span className={s.sku}>{row.sku}</span></span>
                        </span>
                      </span>
                      {row.cells.map((c, i) => (
                        <span role="cell" key={c.productId ?? c.sku} className={s.cell} data-short={(!readOnly && isShort(c)) || undefined} data-zero={c.quantity === 0 || undefined}>
                          <span className={s.size} aria-hidden>{c.label}</span>
                          {readOnly ? <b className={s.fixed}>{c.quantity || '–'}</b> : (
                            <Input
                              size="sm" inputMode="numeric" touch={narrow} value={String(c.quantity)} data-cell={`${at}:${i}`} className={s.input}
                              aria-label={`${nameOf(row)}, ${c.label}, pieces. Sold ${c.sold ?? 0} in 30 days, ${c.here ?? 0} in stock, ${c.way ?? 0} on the way`}
                              onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => onKey(e, at, i)} onChange={(e) => set(at, typeQuantity(row, i, digits(e.target.value)))}
                            />
                          )}
                          {came ? <span className={s.stat}>{c.quantity ? <>came <b data-bad={(c.received ?? 0) < c.quantity - (c.closedShort ?? 0) || undefined}>{c.received ?? 0}</b></> : ' '}</span> : (
                            <>
                              <span className={s.stat}>sold <b>{c.sold ?? 0}</b></span>
                              {!readOnly && isUnderMinimum(c) && <span className={s.stat}><b data-low>min {c.minimum}</b></span>}
                              <span className={s.stat} title={c.fba ? `${c.own ?? 0} own, ${c.fba} at Amazon FBA${c.toFba ? `, ${c.toFba} between us and Amazon` : ''}` : undefined}><b data-bad={(c.here ?? 0) <= 0 || undefined}>{c.here ?? 0}</b> here{c.way ? <> +<b>{c.way}</b></> : ''}</span>
                            </>
                          )}
                        </span>
                      ))}
                      {pad.map((i) => <span key={i} role="cell" aria-hidden className={s.blank} />)}
                      <span role="cell" className={`${s.cell} ${s.pieces}`}>
                        <span className={s.size} aria-hidden>Pieces</span>
                        {readOnly ? <b className={s.fixed}>{n}</b> : (
                          <Input
                            size="sm" inputMode="numeric" touch={narrow} value={String(n)} data-cell={`${at}:${row.cells.length}`} className={s.input}
                            aria-label={`${nameOf(row)}, all sizes together. Type a total to split it by past sales`}
                            onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => onKey(e, at, row.cells.length)} onChange={(e) => set(at, typeTotal(row, digits(e.target.value)))}
                          />
                        )}
                        <span className={s.stat}>{came ? <>came <b>{row.cells.reduce((sum, c) => sum + (c.received ?? 0), 0)}</b></> : days == null ? 'no sales yet' : <>lasts <b>{days > 365 ? '> 1 year' : `${days} d`}</b></>}</span>
                      </span>
                      <span role="cell" className={s.cell}>
                        <span className={s.size} aria-hidden>Cost each</span>
                        {row.unitCostCents === undefined && !row.costPerSize ? <span className={s.fixed} title={HIDDEN_WHY}>Hidden</span> : readOnly ? <span className={s.fixed}>{row.costPerSize ? 'by size' : amount(row.unitCostCents, currency)}</span> : (
                          <CostField cents={row.costPerSize ? null : row.unitCostCents ?? null} placeholder={row.costPerSize ? 'by size' : 'Not known'} narrow={narrow} label={`${nameOf(row)}, cost each in ${currency}`} onCents={(c) => set(at, typeCost(row, c))} />
                        )}
                        <span className={s.stat}>{row.lastCostCents === undefined ? ' ' : row.lastCostCents === null ? 'first order' : row.lastCostCents === row.unitCostCents ? 'same as last' : `last ${amount(row.lastCostCents, currency)}`}</span>
                      </span>
                      <span role="cell" className={`${s.cell} ${s.sum}`}><span className={s.size} aria-hidden>Total</span><b className={s.fixed}>{amount(total, currency)}</b>
                        {!readOnly && row.cells.length > 0 && (
                          <Button variant="link" inline className={s.more} aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} the price and note of each size of ${nameOf(row)}`} onClick={() => setOpen((o) => { const x = new Set(o); if (expanded) x.delete(row.key); else x.add(row.key); return x })}>
                            {expanded ? <ChevronUp size={11} aria-hidden /> : <ChevronDown size={11} aria-hidden />} each size
                          </Button>
                        )}
                      </span>
                      {!readOnly && (
                        <span role="cell" className={s.off}><Button variant="quiet" size="sm" touch={narrow} aria-label={`Remove ${nameOf(row)}`} onClick={() => onChange?.(rows.filter((_, i) => i !== at))}><X size={14} aria-hidden />{narrow ? ' Remove' : null}</Button></span>
                      )}
                    </div>
                    {expanded && !readOnly && (
                      <div role="row" className={s.each}>
                        {row.cells.map((c, i) => (
                          <span role="cell" key={c.productId ?? c.sku} className={s.eachSize}>
                            <b title={c.sku}>{c.label}</b>
                            {costOf(row, c) === undefined ? <span className={s.sub}>Hidden</span> : <CostField cents={costOf(row, c) ?? null} placeholder="Price" narrow={narrow} label={`${nameOf(row)}, ${c.label}, cost in ${currency}`} onCents={(cents) => set(at, typeSizeCost(row, i, cents))} />}
                            <Input size="sm" touch={narrow} placeholder="Note" maxLength={300} aria-label={`Note on ${nameOf(row)}, ${c.label}`} value={c.note ?? ''} onChange={(e) => set(at, { ...row, cells: row.cells.map((x, k) => (k === i ? { ...x, note: e.target.value } : x)) })} />
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
              {group.rows.length > 1 && (
                <div role="row" className={`${s.row} ${s.totals}`}>
                  <span role="rowheader">Together</span>
                  {group.labels.map((z, i) => <span role="cell" key={`${z}-${i}`} className={s.num}>{group.rows.reduce((sum, r) => sum + r.row.cells[i].quantity, 0)}</span>)}
                  {pad.map((i) => <span key={i} role="cell" aria-hidden />)}
                  <span role="cell" className={s.num}>{group.rows.reduce((sum, r) => sum + rowPieces(r.row), 0)}</span>
                  <span role="cell" aria-hidden />
                  <span role="cell" className={s.num}>{amount(group.rows.reduce<number | null | undefined>((sum, r) => { const t = rowTotal(r.row); return sum === undefined || t === undefined ? undefined : sum === null || t === null ? null : sum + t }, 0), currency)}</span>
                  {!readOnly && <span role="cell" aria-hidden />}
                </div>
              )}
            </div>
          )
        })}
        {low > 0 && (
          <div className={s.low}>
            <span>{low} {low === 1 ? 'size is' : 'sizes are'} under what the supplier makes at once.</span>
            <Button size="sm" touch={narrow} onClick={() => onChange?.(roundUp(rows))}>Round up · {low} {low === 1 ? 'size' : 'sizes'}</Button>
          </div>
        )}
      </div>
    </GridDensityProvider>
  )
}

/** A price a person types: the text stays as typed until they leave the field; "4,50" is "4.50". */
export function CostField({ cents, onCents, label, narrow, placeholder, prefix }: { cents: number | null; onCents: (cents: number) => void; label: string; narrow?: boolean; placeholder?: string; prefix?: string }) {
  const [text, setText] = useState<string | null>(null)
  const wrong = text !== null && typedCents(text) === undefined
  return (
    <Input
      size="sm" inputMode="decimal" touch={narrow} className={s.input} prefix={prefix} aria-label={label} placeholder={placeholder} aria-invalid={wrong || undefined} title={wrong ? amountError(text!) : undefined}
      value={text ?? (cents == null ? '' : (cents / 100).toFixed(2))} onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => { setText(e.target.value); const typed = typedCents(e.target.value); if (typeof typed === 'number') onCents(typed) }} onBlur={() => setText(null)}
    />
  )
}

/** One line that says what the small numbers are. */
export function SizeLegend() {
  return (
    <span className={s.legend}>
      <span><b>sold</b> in 30 days</span><span><b>here</b> own stock + Amazon FBA</span><span><b>+</b> on the way</span>
      <span className={s.shortKey}>under 30 days of stock after this order</span>
      <span><Split size={12} aria-hidden /> <span>Type a total in <b>Pieces</b>: Nexus splits it by what sold</span></span>
    </span>
  )
}
