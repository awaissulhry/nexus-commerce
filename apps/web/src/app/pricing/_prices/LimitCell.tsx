'use client'

/**
 * Cost, floor and ceiling of a product, typed where they stand. A product row changes all its sizes; a size row stays empty while
 * it is like its product, and can have its own. The floor on the screen is the one of the first market: each market has its own.
 * A floor and a ceiling must leave room between them; a new master price asks what a price of one market asks (`_lib/master.ts`).
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import type { ICellRendererParams } from '@/design-system/grid'
import { Button, Input } from '@/design-system/primitives'
import type { PriceSize } from '../_lib/answers'
import { checkMaster, crossed } from '../_lib/master'
import { limitIn, most, placeName, rowWords, sizesOf, type GridRow } from '../_lib/model'
import { amountProblem, money, pct, signOf, toType, typedCents } from '../_lib/words'
import { Hidden } from '../../_shared/hidden/Hidden'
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
  if (text !== undefined) return <LimitBox row={data} what={what} start={text} now={most(mine.map((m) => m.typed)) ?? null} all={mine.map((m) => m.typed)} shown={cents} />
  const like = data.kind === 'size' && cents === (most(all) ?? null)
  const others = data.kind === 'family' ? mine.filter((m) => m.cents !== cents).length : 0
  const open = () => { if (!held) api.typing.start(data.id, what) }
  if (what === 'cost' && !api.money) return data.kind === 'family' ? <span className={s.num}><Hidden why={held ?? undefined} /></span> : null // a size says a number only when it is not the one of its product
  if (what === 'cost' && cents === null && !like) return <span className={s.missing}><Button variant="quiet" inline tabIndex={-1} className={s.act} aria-label={`Add the cost of ${rowWords(data)}`} title={held ?? 'Type the cost: the margin and the floor are worked out at once'} onClick={(e) => { e.stopPropagation(); open() }}>Add cost</Button></span>
  const words = cents === null ? (what === 'ceiling' ? 'None' : 'Not known') : money(cents, api.master)
  return (
    <span className={s.num}>
      <Button variant="quiet" inline tabIndex={-1} className={like ? s.like : cents === null ? s.quietNum : s.limit} aria-label={`${NAME[what]} of ${rowWords(data)}: ${words}. Press to change it`}
        title={held ?? (like ? `Like its product: ${words}. Press to give this size its own.` : others ? `${others} ${others === 1 ? 'size has' : 'sizes have'} another ${what}` : undefined)} onClick={(e) => { e.stopPropagation(); open() }}>{words}</Button>
    </span>
  )
}

function LimitBox({ row, what, start, now, all, shown }: { row: GridRow; what: Limit; start: string | null; now: number | null; /** What each size has: a product with one other size is changed too. */ all: ReadonlyArray<number | null>; shown: number | null }) {
  const api = usePrices()
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(() => start ?? toType(now))
  useBoxFocus(box, start)
  const [armed, setArmed] = useState(false)
  // Enter on a box where nothing was typed changes nothing, also when one size has another number.
  const [touched, setTouched] = useState(start !== null)
  const sizesHere = sizesOf(row), sizes = sizesHere.length
  const empty = text.trim() === '', cents = typedCents(text), same = all.every((v) => v === (empty ? null : cents))
  const master = what === 'master' && cents !== null && !same ? checkMaster(sizesHere.map((size) => ({ size, cents })), { columns: [...api.columns.values()], parts: api.parts, master: api.master }) : null
  const problem = amountProblem(text, what === 'master' ? 'A price' : `A ${what}`) ?? crossed(sizesHere, what, empty ? null : cents, api.master) ?? [...(master?.no.values() ?? [])][0] ?? null
  const wrong = (!empty && cents === null) || problem !== null, asks = wrong ? [] : master?.asks ?? []
  const stop = () => { api.typing.stop(); api.focus(row.id, what) }
  const save = (yes = false) => {
    if (wrong || (empty && what === 'master')) return
    if (touched && asks.length && !yes) { setArmed(true); return }
    stop()
    if (touched && !same) api.saveLimit(row, what, empty ? null : cents)
  }
  const onKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); stop() } if (e.key === 'Enter') { e.preventDefault(); save(armed) } }
  // A number in euro counts in other money too: what it is there today stands beside it.
  const other = what === 'floor' || what === 'ceiling' ? [...new Map([...api.columns.values()].filter((c) => c.rate !== undefined && sizesHere.some((z) => z.cells[c.key])).map((c) => [c.currency, c])).values()] : []
  const differ = all.filter((v) => v !== now).length
  const limit = empty ? null : cents, hard = what === 'floor' ? sizesHere.find((z) => z.marginTyped) : undefined
  return (
    <div ref={box} className={s.typing} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
      <Input size="xs" prefix={signOf(api.master)} inputMode="decimal" value={text} aria-label={`${NAME[what]} of ${rowWords(row)}`} aria-invalid={wrong || undefined} onChange={(e) => { setText(e.target.value); setTouched(true); setArmed(false) }} />
      <Under box={box} danger={wrong || asks.length > 0}>
        <div className={s.popHead}><b>{NAME[what]}</b><span>{row.kind === 'size' ? '1 size' : `${sizes} ${sizes === 1 ? 'size' : 'sizes'}`}</span></div>
        <p>{what === 'cost' ? 'What one piece costs you, without VAT. The margin and the floor are worked out at once.'
          : what === 'floor' ? `No price goes under it, on ${other.length ? `every market in ${api.master}` : 'any market'}.${now === null && shown !== null ? ` Now ${money(shown, api.master)}: worked out, so that 15 % is left.` : ''}` : what === 'master' ? 'Every market that follows the master price moves with it. A market with its own price keeps it.' : `No price goes over it, on ${other.length ? `every market in ${api.master}` : 'any market'}.`}</p>
        {differ > 0 && <p>{differ} of {sizes} sizes {differ === 1 ? 'has' : 'have'} another {NAME[what].toLowerCase()} now. A number typed here is for all {sizes}.</p>}
        {hard && <p>This product must also leave {pct(hard.minMargin)}: the higher one counts.</p>}
        {other.map((c) => <p key={c.currency} className={s.popFoot}>{c.rate === null ? <>Nexus knows no rate for {c.currency} today: on {placeName(c)} it asks you before a price goes out.</> : <>In {c.currency} it moves with the rate{limit === null ? '' : <>: <b>{money(limitIn(c, limit, what === 'floor' ? 'floor' : 'ceiling')!, c.currency)}</b> today</>}. There Nexus asks you before a price goes {what === 'floor' ? 'under' : 'over'} it.</>}</p>)}
        {problem && <p className={s.popBad}>{problem}</p>}
        {asks.map((words) => <p key={words} className={s.popBad}>{words}</p>)}
        {asks.length > 0 && <span className={s.popButtons}><Button size="sm" onClick={() => save(true)}>Save {money(cents!, api.master)}</Button><Button size="sm" onClick={stop}>Leave it</Button></span>}
        {asks.length > 0 ? <p className={s.popKeys} data-armed={armed || undefined}><kbd>Enter</kbd> {armed ? 'once more saves it' : 'two times saves it'} · <kbd>Esc</kbd> leave it</p>
          : <p className={s.popKeys}><kbd>Enter</kbd> save · <kbd>Esc</kbd> leave it{what === 'floor' || what === 'ceiling' ? ' · empty = no own number' : ''}</p>}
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
