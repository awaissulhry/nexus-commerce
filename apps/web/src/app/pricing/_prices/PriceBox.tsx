'use client'

/** The box in the cell and, under it, what the new price does. Nothing is saved before Enter. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, Input } from '@/design-system/primitives'
import type { PriceColumn, Yes } from '../_lib/answers'
import { enterDoes, listingsOf, most, nameOfSize, newPrice, placeName, rowWords, sizesOf, type GridRow, type NewPrice } from '../_lib/model'
import { amountProblem, many, money, pct, shortDay, signOf, toType, typedCents } from '../_lib/words'
import { usePrices } from './ctx'
import s from './prices.module.css'

/** What the new price does: Now and New side by side, or why it cannot be saved, with the price that can. */
export function NewPriceWords({ list, view, cents, column, armed, untouched, onUse, onSend, touch, problem }: {
  /** Nothing is typed yet: Enter only closes the box. */
  untouched?: boolean
  /** The typed text is no price: why. */
  problem?: string | null; list: ReturnType<typeof listingsOf>; view: NewPrice; cents: number | null; column: PriceColumn; armed: boolean; touch?: boolean; onUse: (cents: number) => void; onSend: () => void
}) {
  const { master } = usePrices()
  const say = (v: number | null) => (v === null ? 'Not known' : money(v, column.currency))
  const sale = list.find((l) => l.cell.why === 'SALE')?.cell.sale
  const size = touch ? undefined : 'sm' as const
  if (view.state === 'WALL' || view.state === 'OVER' || view.state === 'LOW') {
    const loss = view.keepNew !== null && view.keepNew < 0, held = list.find((l) => l.cell.noRate)?.size
    // The limit as it was typed, of the size whose limit counts.
    const own = view.limit && list.find((l) => (view.limit === 'FLOOR' ? l.cell.floorCents : l.cell.ceilingCents) === (view.limit === 'FLOOR' ? view.floorCents : view.ceilingCents))?.size, typed = own ? (view.limit === 'FLOOR' ? own.floorCents : own.ceilingCents) : null
    return (
      <>
        <p className={s.popBad}>{view.state === 'OVER' ? 'Over the ceiling. Not saved.' : view.state === 'WALL' ? 'Under the floor. Not saved.' : view.noRate ? `No rate for ${column.currency} today.` : loss ? 'You lose money with this price.' : view.limit === 'CEILING' ? 'Over the ceiling.' : 'Under the floor.'}</p>
        <p>{view.limit && typed !== null ? <>{view.marginNew === null ? '' : `${say(cents)} leaves ${pct(view.marginNew)} (${say(view.keepNew)}). `}Your {view.limit === 'FLOOR' ? 'floor' : 'ceiling'} is {money(typed, master)}, that is <b>{say(view.useCents)}</b> today.</> : view.state === 'OVER' ? <>The highest price here is <b>{say(view.useCents)}</b>.</> : view.noRate ? `Nexus cannot look at the ${held?.floorCents === null ? 'ceiling' : 'floor'} of this product here. Look at the price yourself.` : loss && view.useCents === null ? <>{say(cents)} loses {say(-view.keepNew!)} for each piece. No price on this market covers the costs.</> : <>{say(cents)} leaves {view.marginNew === null ? 'a margin that is not known' : `${pct(view.marginNew)} (${say(view.keepNew)})`}. {view.state === 'LOW' && loss && view.useCents !== view.floorCents ? 'All costs are covered from' : 'The lowest price here is'} <b>{say(view.useCents)}</b>.</>}</p>
        {view.unknown > 0 && <p className={s.popFoot}>{many(view.unknown, 'size has', 'sizes have')} no cost: not in this sum.</p>}
        <span className={s.popButtons}>
          {view.useCents !== null && <Button size={size} touch={touch} variant={view.state === 'LOW' ? 'primary' : undefined} onClick={() => onUse(view.useCents!)}>Use {say(view.useCents)}</Button>}
          {view.state === 'LOW' && <Button size={size} touch={touch} onClick={onSend}>Send {say(cents)}</Button>}
        </span>
        {view.state === 'LOW' && !touch && <p className={s.popKeys} data-armed={armed || undefined}>{untouched ? 'Type a price' : <><kbd>Enter</kbd> {armed ? 'once more sends it' : 'two times sends it'}</>} · <kbd>Esc</kbd> leave it</p>}
      </>
    )
  }
  return (
    <>
      {problem && <p className={s.popBad}>{problem}</p>}
      <dl className={s.popGrid}>
        <dt /><dd>Now</dd><dd>New</dd>
        <dt>You keep</dt><dd>{say(view.keepNow)}</dd><dd><b data-tone={view.keepNew !== null && view.keepNew < 0 ? 'bad' : undefined}>{cents === null ? '' : say(view.keepNew)}</b></dd>
        <dt>Margin</dt><dd>{view.marginNow === null ? 'Not known' : pct(view.marginNow)}</dd><dd><b data-tone={view.marginNew === null ? undefined : view.marginNew < 0 ? 'bad' : view.marginNew < 20 ? 'warn' : undefined}>{cents === null ? '' : view.marginNew === null ? 'Not known' : pct(view.marginNew)}</b></dd>
        {view.box && <><dt>Buy Box</dt><dd>{view.box === 'LOST' ? 'Lost' : 'Won'}</dd><dd><b data-tone={view.boxNew === 'STILL_LOST' ? 'bad' : 'good'}>{view.boxNew === null ? '' : view.boxNew === 'WON' ? 'Won' : view.boxNew === 'SHOULD_WIN' ? 'Should win' : 'Still lost'}</b></dd></>}
      </dl>
      {sale && <p className={s.popNote}>A sale runs{sale.until ? ` until ${shortDay(sale.until)}` : ''}. Buyers pay this price after it.</p>}
      <p className={s.popFoot}>Floor {view.floorCents === null ? 'not known' : say(view.floorCents)}{view.ceilingCents === null ? '' : ` · ceiling ${say(view.ceilingCents)}`}. {view.keepNow === null && view.keepNew === null ? 'Add the cost to see what you keep.' : 'After VAT, fees, shipping and returns.'}{view.unknown > 0 && <> <b>{many(view.unknown, 'size has', 'sizes have')} no cost</b>: not in this sum.</>}</p>
      {!touch && <p className={s.popKeys}>{untouched ? 'Type a price' : <><kbd>Enter</kbd> save and send</>} · <kbd>Esc</kbd> leave it</p>}
    </>
  )
}

/** A small window under (or over) its box, in the page's own layer. */
export function Under({ box, danger, children }: { box: React.RefObject<HTMLElement | null>; danger?: boolean; children: ReactNode }) {
  const pop = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const read = () => {
      const r = box.current?.getBoundingClientRect(), high = pop.current?.offsetHeight ?? 220
      if (!r) return
      const below = r.bottom + 6 + high <= window.innerHeight - 8
      setAt({ left: Math.max(8, Math.min(r.left - 8, window.innerWidth - 316)), top: below ? r.bottom + 6 : Math.max(8, r.top - high - 6) })
    }
    read()
    const seen = new ResizeObserver(read)
    if (pop.current) seen.observe(pop.current)
    window.addEventListener('scroll', read, true)
    window.addEventListener('resize', read)
    return () => { seen.disconnect(); window.removeEventListener('scroll', read, true); window.removeEventListener('resize', read) }
  }, [box])
  return createPortal(<div ref={pop} className={s.pop} data-price-pop="" data-tone={danger ? 'danger' : undefined} style={at ?? { left: 0, top: 0, visibility: 'hidden' }} role="status">{children}</div>, document.body)
}

export function PriceBox({ row, column, start }: { row: GridRow; column: PriceColumn; start: string | null }) {
  const api = usePrices()
  const box = useRef<HTMLDivElement>(null)
  const list = listingsOf(row, column.key)
  const cells = list.map((l) => l.cell)
  const [text, setText] = useState(() => start ?? toType(most(cells.map((c) => c.normalCents)) ?? null))
  const [armed, setArmed] = useState(false)
  // Enter on a box where nobody typed changes nothing: over sizes with different prices the box shows the most common one.
  const [touched, setTouched] = useState(start !== null)
  const cents = typedCents(text)
  const view = newPrice(cells, cents, api.parts)
  const problem = amountProblem(text)
  const danger = !!problem || view.state === 'WALL' || view.state === 'OVER' || view.state === 'LOW'
  useBoxFocus(box, start)
  const stop = () => { api.typing.stop(); api.focus(row.id, column.key) }
  const save = (yes: readonly Yes[] = []) => { if (cents !== null) { stop(); api.save(row, column.key, cents, yes) } }
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); stop() }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const does = enterDoes(view.state, touched, armed)
    if (does === 'CLOSE') stop()
    else if (does === 'SAVE') save(view.state === 'LOW' ? ['LOW'] : [])
    else if (does === 'ASK') setArmed(true)
  }
  const type = (next: string) => { setText(next); setTouched(true); setArmed(false) }
  const sizes = sizesOf(row)
  return (
    <div ref={box} className={s.typing} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
      <Input size="xs" prefix={signOf(column.currency)} inputMode="decimal" value={text} aria-label={`New price of ${rowWords(row)} on ${placeName(column)}`} aria-invalid={danger || undefined} onChange={(e) => type(e.target.value)} />
      <Under box={box} danger={danger}>
        <div className={s.popHead}><b>{placeName(column)}</b><span>{row.kind === 'size' ? `Size ${nameOfSize(row.size)}` : list.length === row.row.sizes.length ? `All ${list.length} sizes` : `${list.length} of ${sizes.length} sizes`}</span></div>
        <NewPriceWords list={list} view={view} problem={problem} cents={cents} column={column} armed={armed} untouched={!touched} onUse={(v) => { type(toType(v)); box.current?.querySelector('input')?.focus() }} onSend={() => save(['LOW'])} />
      </Under>
    </div>
  )
}

/** The box takes the keyboard; a first digit that was typed stays, else the old number is marked so that typing replaces it. */
export function useBoxFocus(box: React.RefObject<HTMLElement | null>, start: string | null) {
  const { typing } = usePrices()
  useEffect(() => {
    const input = box.current?.querySelector('input')
    input?.focus({ preventScroll: true })
    if (start === null || start.length > 1) input?.select()
    const away = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!box.current?.contains(t) && !t.closest?.('[data-price-pop]')) typing.stop() }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [box, start, typing])
}
