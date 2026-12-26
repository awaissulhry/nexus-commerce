'use client'

/** A tick for many: on, off, or some of them. */
import { useEffect, useRef, type ReactNode } from 'react'
import { Checkbox } from '@/design-system/primitives'

export function TriTick({ on, some, onChange, label, aria, disabled }: { on: boolean; some: boolean; onChange: (on: boolean) => void; label?: ReactNode; aria?: string; disabled?: boolean }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (box.current) box.current.indeterminate = some && !on }, [some, on])
  return <Checkbox ref={box} checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} label={label} aria-label={aria} />
}
