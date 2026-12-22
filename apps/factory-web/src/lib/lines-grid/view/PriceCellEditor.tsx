'use client'

import { useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { Button, Checkbox, Input } from '@nexus/ui/primitives'
import { keepValue, type KeepPrice } from '../model'

export interface PriceCellEditorProps {
  readonly value?: unknown
  readonly eventKey?: string | null
  readonly onValueChange?: (value: unknown) => void
  readonly stopEditing?: (cancel?: boolean) => void
  /** What else the price may become with the same save ("Keep as the agreed price for Seed Racing"). */
  readonly keep: KeepPrice
  readonly label?: string
  /** In a phone's bottom sheet (no grid ends the edit there: Enter itself leaves). */
  readonly inSheet?: boolean
}

/**
 * Session 2 PR 4 (design 4, the Factory price popover; the Owner's D6) — a price cell with ONE tick: the same price is kept as the customer's
 * agreed price, so nobody opens the Prices page for it. The number is the cell's as everywhere (Enter and Tab end the edit, Esc leaves it);
 * the tick goes with it and is saved with the order. What is agreed today stands under the tick, so nothing is written over unseen.
 */
export function PriceCellEditor({ value, eventKey, onValueChange, stopEditing, keep, label, inSheet }: PriceCellEditorProps): ReactElement {
  const typedStart = eventKey && /^[\d.,-]$/.test(eventKey) ? eventKey : null
  const [typed, setTyped] = useState(() => typedStart ?? (typeof value === 'string' ? value : ''))
  const [kept, setKept] = useState(keep.on)
  const input = useRef<HTMLInputElement>(null)
  const facts = useId()
  const say = (price: string, keeps: boolean) => onValueChange?.(keeps ? keepValue(price) : price)
  // In the grid every stroke and every tick is reported: whatever ends the edit (Enter, Tab, a click on another cell) takes the newest of
  // both. On a phone's card a report is the write itself: once, with Enter or Done.
  const report = (price: string, keeps: boolean) => (inSheet ? undefined : say(price, keeps))
  useEffect(() => {
    input.current?.focus()
    if (typedStart === null) input.current?.select()
    else if (!inSheet) onValueChange?.(keep.on ? keepValue(typedStart) : typedStart)
    // Once, when the cell opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const done = () => {
    say(typed, kept)
    stopEditing?.()
  }
  return (
    <div className="fw-lg-chips fw-lg-keep" role="group" aria-label={label}>
      <p className="fw-lg-chipshead">{keep.title}</p>
      <Input
        ref={input}
        size="sm"
        prefix={keep.sign}
        className="fw-money-input"
        inputMode="decimal"
        value={typed}
        aria-label={label}
        onChange={(event) => {
          setTyped(event.target.value)
          report(event.target.value, kept)
        }}
        onKeyDown={(event) => (inSheet && event.key === 'Enter' ? done() : undefined)}
      />
      <Checkbox
        label={keep.tick}
        checked={kept}
        aria-describedby={facts}
        onChange={(event) => {
          setKept(event.target.checked)
          report(typed, event.target.checked)
        }}
      />
      <p id={facts} className="fw-lg-keepfacts">
        {keep.facts}
      </p>
      <p className="fw-lg-quiet">{keep.foot}</p>
      {inSheet ? (
        <Button variant="primary" onClick={done}>
          {keep.done}
        </Button>
      ) : null}
    </div>
  )
}
