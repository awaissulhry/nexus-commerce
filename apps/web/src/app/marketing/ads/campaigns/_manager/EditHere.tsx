'use client'

/**
 * One number, changed where it stands: a small box on top of the cell that was pressed. Enter keeps it, Escape leaves it as
 * it was. Nothing is sent: the change waits with the others for "Review".
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { ToolbarButton } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { readNumber } from './format'
import { underLowest, type At } from './lowest'
import { isLine, type Row } from './rows'

export interface EditAt { row: Row; field: 'budget' | 'acos' | 'bid'; at: DOMRect; el: HTMLElement; /** Smallest unit for money, percent for a target. */ value: number | null }
const LABEL = { budget: 'Budget a day', acos: 'Target ACoS', bid: 'Bid' }

/** The number that was pressed. A list on the phone draws its cards again: then it is the new one with the same words. */
const live = (el: HTMLElement): HTMLElement => (el.isConnected ? el : [...document.querySelectorAll<HTMLElement>(`[data-act="${el.dataset.act}"]`)].find((x) => x.getAttribute('aria-label') === el.getAttribute('aria-label')) ?? el)

export function EditHere({ at, onKeep, onClose }: { at: EditAt; onKeep: (text: string | null) => void; onClose: () => void }) {
  const percent = at.field === 'acos'
  const [text, setText] = useState(at.value == null ? '' : percent ? String(at.value) : (at.value / 100).toFixed(2))
  const box = useRef<HTMLDivElement>(null), [spot, setSpot] = useState(at.at)
  const n = readNumber(text), line = isLine(at.row) && at.row.line.level !== 'products' ? at.row.line : null
  // Under what the shop takes: said here, before it stands in the list as a change.
  const low = line && !percent && n !== null && n > 0 ? underLowest(line as At, at.field as 'bid' | 'budget', Math.round(n * 100)) : null, bad = !(n !== null && n > 0) || !!low
  // Closed by a key, the keyboard goes back to the cell it came from.
  const back = () => { const el = live(at.el), cell = el.closest<HTMLElement>('[role=gridcell]') ?? el; window.setTimeout(() => cell.focus({ preventScroll: true }), 0) }
  const keep = () => { if (percent && !text.trim()) onKeep(null); else if (!bad) onKeep(text); else return; back() }
  useEffect(() => { box.current?.querySelector('input')?.select() }, [])
  // A cell that lies under the bar of the unsaved changes comes to the middle first: the field never lies on the bar.
  useEffect(() => {
    const bar = document.querySelector('.nds-actionbar')?.getBoundingClientRect(), el = live(at.el), me = el.getBoundingClientRect(), middle = me.top + me.height / 2
    if (bar && middle + 24 > bar.top && middle - 24 < bar.bottom) el.scrollIntoView({ block: 'center' })
  }, [at])
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose() }
    // It stays on its cell when the page scrolls, and goes when the cell is out of sight.
    const moved = () => { const el = live(at.el); if (!el.isConnected) return; const now = el.getBoundingClientRect(); if (now.bottom < 0 || now.top > window.innerHeight) onClose(); else setSpot((was) => (Math.abs(was.top - now.top) + Math.abs(was.left - now.left) > 1 ? now : was)) }
    document.addEventListener('pointerdown', away, true); window.addEventListener('scroll', moved, true); window.addEventListener('resize', moved)
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved) }
  }, [onClose, at])
  // In a table it stands at the right edge of the number, in a card of the phone at its left.
  const width = percent ? 188 : 148, left = Math.max(8, Math.min(window.innerWidth - width - 8, window.innerWidth <= 760 ? spot.left : spot.right - width))
  const currency = isLine(at.row) && at.row.line.level !== 'products' ? at.row.line.currency : 'EUR'
  return createPortal(
    <div ref={box} className="am-edithere nds-theme-responsive" style={{ left, top: spot.top + spot.height / 2 - 19, width }} role="dialog" aria-label={`${LABEL[at.field]} of ${at.row.name}`}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); keep() } if (e.key === 'Escape') { e.stopPropagation(); onClose(); back() } }}>
      <Input size="sm" autoFocus prefix={percent ? undefined : currencySymbol(currency)} suffix={percent ? '%' : undefined} value={text} inputMode="decimal" aria-label={`${LABEL[at.field]} of ${at.row.name}`} aria-invalid={bad && !!text.trim()} onChange={(e) => setText(e.target.value)} />
      <ToolbarButton icon={<Check size={14} />} label="Keep (Enter)" onClick={keep} />
      {percent && <Button size="xs" onClick={() => onKeep(null)}>None</Button>}
      {low && <span className="am-edithere-why" role="alert">{low}</span>}
    </div>, document.body)
}
