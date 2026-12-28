'use client'

/** All sizes of one product with what is here, at Amazon (locked) and coming; a press picks the new size. One tab stop, the arrows move. */
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import type { SizeCell, SizeStockView } from '@nexus/shared/messages'
import { Button } from '@/design-system/primitives'
import s from './sizePick.module.css'

export function SizePick({ sizes, picked, onPick }: { sizes: SizeStockView; picked: string | null; onPick: (cell: SizeCell) => void }) {
  const { cells } = sizes
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const heldOf = (cell: SizeCell) => (cell.ordered ? 'This is the size that comes back' : cell.here <= 0 ? 'None is here' : null)
  const state = (cell: SizeCell) => (cell.productId === picked ? 'to' : cell.ordered ? 'from' : undefined)
  const stop = Math.max(0, cells.findIndex((cell) => cell.productId === picked))
  const key = (event: KeyboardEvent, i: number) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    event.preventDefault()
    refs.current[(i + by + cells.length) % cells.length]?.focus()
  }
  const line = (label: ReactNode, of: (cell: SizeCell) => number | null, strong = false) => (
    <><span className={s.label}>{label}</span>{cells.map((cell) => { const n = of(cell); return <span key={cell.productId} className={s.cell} data-state={state(cell)} data-strong={strong || undefined} data-zero={strong && (n ?? 0) <= 0 ? '' : undefined}>{n || (strong ? 0 : '–')}</span> })}</>
  )
  return (
    <div className={s.scroll}>
      <div className={s.root} style={{ ['--sizes' as string]: cells.length }} role="radiogroup" aria-label="The new size">
        <span className={s.label} />
        {cells.map((cell, i) => (
          <Button
            key={cell.productId} ref={(el) => { refs.current[i] = el }} variant="quiet" className={s.head} role="radio" aria-checked={cell.productId === picked} data-state={state(cell)} tabIndex={i === stop ? 0 : -1}
            aria-label={`Size ${cell.size}, ${cell.here} here`} heldReason={heldOf(cell)} onKeyDown={(event) => key(event, i)} onClick={() => onPick(cell)}
          >{cell.size}</Button>
        ))}
        {line('Here', (cell) => cell.here, true)}
        {line(<>Amazon <Lock size={11} role="img" aria-label="locked: Amazon owns this number" /></>, (cell) => cell.amazon)}
        {line('Coming', (cell) => cell.coming)}
      </div>
    </div>
  )
}
