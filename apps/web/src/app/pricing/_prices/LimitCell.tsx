'use client'

/**
 * Cost, floor and ceiling of a product, typed where they stand. A product row changes all its sizes; a size row stays empty while
 * it is like its product, and can have its own. The floor on the screen is the one of the first market: each market has its own.
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import type { ICellRendererParams } from '@/design-system/grid'
import { Button, Input } from '@/design-system/primitives'
import type { PriceSize } from '../_lib/answers'
import { most, rowWords, sizesOf, type GridRow } from '../_lib/model'
import { amountProblem, money, signOf, toType, typedCents } from '../_lib/words'
import { usePrices, useTypingAt, type Limit } from './ctx'
import { Under, useBoxFocus } from './PriceBox'
import s from './prices.module.css'

const NAME: Record<Limit, string> = { cost: 'Cost', floor: 'Floor', ceiling: 'Ceiling', master: 'Master price' }
interface Value { cents: number | null; typed: number | null }
function valueOf(size: PriceSize, what: Limit, firstKey: string | undefined): Value {
  if (what === 'cost') return { cents: size.costCents, typed: size.costCents }
  if (what === 'master') return { cents: size.masterCents, typed: size.masterCents }
  if (what === 'ceiling') return { cents: size.ceilingCents, typed: size.ceilingCents }
  const cell = firstKey ? size.cells[firstKey] : undefined
  return { cents: cell?.floorCents ?? size.floorCents, typed: size.floorCents }
}

export function LimitCell({ data, colDef }: ICellRendererParams<GridRow>) {
  const api = usePrices()
  const what = colDef!.colId as Limit
  const text = useTypingAt(api.typing, data?.id ?? '', what)
  if (!data) return null
  const first = [...api.columns.keys()][0]
  const all = data.row.sizes.map((z) => valueOf(z, what, first).cents)
  const mine = sizesOf(data).map((z) => valueOf(z, what, first))
  const cents = data.kind === 'size' ? mine[0].cents : most(mine.map((m) => m.cents)) ?? null
  const held = what === 'cost' ? api.heldCosts ?? (api.money ? null : 'You do not have the right to see costs. Ask an owner.') : api.heldEdit
  if (text !== undefined) return <LimitBox row={data} what={what} start={text} now={most(mine.map((m) => m.typed)) ?? null} shown={cents} />
  const like = data.kind === 'size' && cents === (most(all) ?? null)
  const others = data.kind === 'family' ? mine.filter((m) => m.cents !== cents).length : 0
  const open = () => { if (!held) api.typing.start(data.id, what) }
  if (what === 'cost' && !api.money) return <span className={s.num} title={held ?? undefined}>{data.kind === 'family' ? 'Hidden' : ''}</span>
  if (what === 'cost' && cents === null && !like) return <span className={s.missing}><Button variant="quiet" inline tabIndex={-1} className={s.act} aria-label={`Add the cost of ${rowWords(data)}`} title={held ?? 'Type the cost: the margin and the floor are worked out at once'} onClick={(e) => { e.stopPropagation(); open() }}>Add cost</Button></span>
  const words = cents === null ? (what === 'ceiling' ? 'None' : 'Not known') : money(cents, api.master)
  return (
    <span className={s.num}>
      <Button variant="quiet" inline tabIndex={-1} className={like ? s.like : cents === null ? s.quietNum : s.limit} aria-label={`${NAME[what]} of ${rowWords(data)}: ${words}. Press to change it`}
        title={held ?? (like ? `Like its product: ${words}. Press to give this size its own.` : others ? `${others} ${others === 1 ? 'size has' : 'sizes have'} another ${what}` : undefined)} onClick={(e) => { e.stopPropagation(); open() }}>{words}</Button>
    </span>
  )
}

function LimitBox({ row, what, start, now, shown }: { row: GridRow; what: Limit; start: string | null; now: number | null; shown: number | null }) {
  const api = usePrices()
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(() => start ?? toType(now))
  useBoxFocus(box, start)
  const empty = text.trim() === '', cents = typedCents(text), wrong = !empty && cents === null, problem = amountProblem(text, NAME[what] === 'Master price' ? 'A price' : `A ${what}`)
  const stop = () => { api.typing.stop(); api.focus(row.id, what) }
  const save = () => { if (wrong || (empty && what === 'master')) return; stop(); if ((empty ? null : cents) !== now) api.saveLimit(row, what, empty ? null : cents) }
  const onKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); stop() } if (e.key === 'Enter') { e.preventDefault(); save() } }
  const sizes = sizesOf(row).length
  return (
    <div ref={box} className={s.typing} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
      <Input size="xs" prefix={signOf(api.master)} inputMode="decimal" value={text} aria-label={`${NAME[what]} of ${rowWords(row)}`} aria-invalid={wrong || undefined} onChange={(e) => setText(e.target.value)} />
      <Under box={box}>
        <div className={s.popHead}><b>{NAME[what]}</b><span>{row.kind === 'size' ? '1 size' : `${sizes} ${sizes === 1 ? 'size' : 'sizes'}`}</span></div>
        <p>{what === 'cost' ? 'What one piece costs you, without VAT. The margin and the floor are worked out at once.'
          : what === 'floor' ? `No price goes under it, on any market.${now === null && shown !== null ? ` Now ${money(shown, api.master)}: worked out, so that 15 % is left.` : ''}` : 'No price goes over it, on any market.'}</p>
        {problem && <p className={s.popBad}>{problem}</p>}
        <p className={s.popKeys}><kbd>Enter</kbd> save · <kbd>Esc</kbd> leave it{what === 'floor' || what === 'ceiling' ? ' · empty = no own number' : ''}</p>
      </Under>
    </div>
  )
}

/** The keys of a number cell: Enter, F2 or a digit = type. */
export function limitKeys(api: ReturnType<typeof usePrices> | null, row: GridRow | undefined, what: Limit, event: globalThis.KeyboardEvent): boolean {
  if ((event.target as HTMLElement | null)?.closest?.('input')) return true
  if (!api || !row || event.ctrlKey || event.metaKey || event.altKey) return false
  const digit = /^[0-9]$/.test(event.key)
  if (!digit && event.key !== 'Enter' && event.key !== 'F2') return false
  if (event.type !== 'keydown') return true
  event.preventDefault()
  if (!(what === 'cost' ? api.heldCosts : api.heldEdit)) api.typing.start(row.id, what, digit ? event.key : null)
  return true
}
