'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Input } from '@nexus/ui/primitives'

/**
 * owr-s5-f1011 (plan-S2 F10 row 38; prototype sheet.js:69, :80 `ed:'date'` + :120 `<input type="date">`) — the "Wanted for" cell's day
 * picker, in both doors: the design system's date Input inside the grid's own custom editor (CustomEditorModule; a popup under the cell).
 * It opens on the cell's day (`YYYY-MM-DD`, '' = none) and reports each change through AG's `onValueChange` — the ONLY way an editor's
 * value reaches the grid (AG 36). Nothing is reported on opening: an untouched picker writes nothing (the part's commit sees the same
 * day). Enter keeps what was picked, Esc drops it (AG's popup owns those keys). The value it gives back is `YYYY-MM-DD`, or '' when
 * the day was cleared; the part reads it as before (rows.ts dayOf).
 */
export interface DayCellEditorProps {
  readonly value?: unknown
  readonly onValueChange?: (value: unknown) => void
  /** The picker's name for a screen reader (the column's head). */
  readonly label?: string
}

/** The day a cell holds as the picker's value: an ISO day, else none. */
export const pickerDayOf = (value: unknown): string => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '')

export function DayCellEditor({ value, onValueChange, label }: DayCellEditorProps): ReactElement {
  const [day, setDay] = useState(() => pickerDayOf(value))
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLInputElement>('input')?.focus()
  }, [])
  return (
    <div ref={box} className="fw-osh-dayeditor">
      <Input
        type="date"
        value={day}
        aria-label={label}
        onChange={(event) => {
          setDay(event.target.value)
          onValueChange?.(event.target.value)
        }}
      />
    </div>
  )
}
