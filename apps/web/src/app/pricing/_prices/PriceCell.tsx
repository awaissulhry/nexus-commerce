'use client'

/**
 * One price cell. Line 1: the price and what is left of it in percent. Line 2: why it is so, and what a person should know or do.
 * Press the price (or Enter, or just type) = a box in the cell; under it the new margin stands before Enter. Press the reason
 * (or `w`) = "Why this price?". One tab stop: the cell; its words are buttons for the mouse.
 */
import type { MouseEvent } from 'react'
import type { ICellRendererParams } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import type { PriceColumn } from '../_lib/answers'
import { cellOf, listingsOf, placeName, rowWords, sizesOf, type CellView, type GridRow } from '../_lib/model'
import { money, pct, toType } from '../_lib/words'
import { usePrices, useTypingAt } from './ctx'
import { PriceBox } from './PriceBox'
import s from './prices.module.css'

const own = (e: MouseEvent) => e.stopPropagation()

export function PriceCell({ data, colDef }: ICellRendererParams<GridRow>) {
  const api = usePrices()
  const key = colDef!.colId!
  const text = useTypingAt(api.typing, data?.id ?? '', key)
  const column = api.columns.get(key)
  if (!data || !column) return null
  if (text !== undefined) return <PriceBox row={data} column={column} start={text} />
  return <Face row={data} column={column} />
}

/** The end of line 2 as plain words (a phone: the whole cell is one button). */
export function EndWords({ view }: { view: CellView }) {
  if (!view.end) return null
  if (view.end.kind === 'ACT') return <span className={s.actWords}>{view.end.words}</span>
  return <span className={s.end} data-tone={view.end.tone} title={view.end.title}>{view.end.words}</span>
}

function Face({ row, column }: { row: GridRow; column: PriceColumn }) {
  const api = usePrices()
  const family = row.kind === 'family'
  const view = cellOf(sizesOf(row), column.key, family, api.money)
  if (!view.cells.length) return <div className={s.cell}><span className={s.none}>Not sold here</span></div>
  const { end } = view
  const say = (cents: number) => money(cents, column.currency)
  const open = (e: MouseEvent) => { own(e); if (!api.heldEdit) api.typing.start(row.id, column.key) }
  const price = view.priceCents === null ? 'No price' : say(view.priceCents)
  const words = `${rowWords(row)} on ${placeName(column)}: ${price}. Press to change it`
  if (!family && view.quiet) {
    return (
      <div className={`${s.cell} ${s.oneLine}`} title={view.why}>
        <Button variant="quiet" inline tabIndex={-1} className={s.price} aria-label={words} onClick={open}>{price}</Button>
        {/* "Not known" does not fit beside a price in a narrow column: a question mark with its words. */}
        <span className={s.margin} title={view.margin === null && api.money ? 'The margin is not known: add the cost of this size' : undefined}>{view.margin === null ? api.money ? '?' : '' : pct(view.margin)}</span>
      </div>
    )
  }
  const act = (e: MouseEvent) => {
    own(e)
    if (end?.kind !== 'ACT') return
    if (end.does === 'show') api.show(row, column.key)
    else if (end.does === 'type') { if (!api.heldEdit) api.typing.start(row.id, column.key, toType(end.cents ?? null)) }
    else if (end.does === 'send') api.sendAgain(row, column.key)
    else api.why(row, column.key)
  }
  // A long state needs the whole line: a size then leaves out the reason, its product says it already.
  const short = !family && end?.kind === 'ACT' && end.words.length > 8
  return (
    <div className={s.cell} data-tone={view.tone} data-off={view.off || undefined}>
      <span className={s.line}>
        <Button variant="quiet" inline tabIndex={-1} className={s.price} aria-label={words} title={view.others ? `${view.others} ${view.others === 1 ? 'size has' : 'sizes have'} another price` : undefined} onClick={open}>{price}</Button>
        {view.margin !== null && <span className={s.margin} data-tone={view.marginTone}>{pct(view.margin)}</span>}
      </span>
      <span className={s.sub}>
        {!short && <Button variant="quiet" inline tabIndex={-1} className={s.why} title={`${view.why}. Why this price on ${placeName(column)}?`} onClick={(e) => { own(e); api.why(row, column.key) }}>{view.why}</Button>}
        {end?.kind === 'ACT' ? <Button variant="quiet" inline tabIndex={-1} className={s.act} title={end.title} onClick={act}>{end.words}</Button> : <EndWords view={view} />}
      </span>
    </div>
  )
}

/** The keys of a price cell: Enter, F2 or a digit = type; `w` = why. True = the grid leaves the key alone. */
export function priceKeys(api: ReturnType<typeof usePrices> | null, row: GridRow | undefined, key: string, event: globalThis.KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  if (target?.closest?.('input')) return true
  if (!api || !row || event.ctrlKey || event.metaKey || event.altKey || !listingsOf(row, key).length) return false
  const digit = /^[0-9]$/.test(event.key), types = digit || event.key === 'Enter' || event.key === 'F2'
  if (!types && event.key !== 'w') return false
  if (event.type !== 'keydown') return true
  event.preventDefault()
  if (event.key === 'w') api.why(row, key)
  else if (!api.heldEdit) api.typing.start(row.id, key, digit ? event.key : null)
  return true
}
