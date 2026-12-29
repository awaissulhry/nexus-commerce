'use client'

/** 1 to 5 and Enter from everywhere on the page, also while the cursor stands in the empty scan field. A scanner's number stays whole. */
import { useEffect, useRef, type RefObject } from 'react'
import type { GradeId } from '@nexus/shared/returns'
import { BURST_MS, NO_RUN, readKey, readNext, type KeyRun } from './stationModel'

/** Puts letters into the scan field as if they were typed. */
function typeInto(field: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
export function useStationKeys({ on, field, grade, onGrade, onEnter, onLeave }: { on: boolean; field: RefObject<HTMLDivElement | null>; grade: GradeId | null; onGrade: (grade: GradeId | null) => void; onEnter: () => void; onLeave: () => void }): void {
  const latest = useRef({ grade, onGrade, onEnter, onLeave })
  latest.current = { grade, onGrade, onEnter, onLeave }
  useEffect(() => {
    if (!on) return
    let run: KeyRun = NO_RUN
    let before: GradeId | null = null
    let timer: number | null = null
    const stop = () => { if (timer !== null) window.clearTimeout(timer); timer = null }
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const input = field.current?.querySelector('input') ?? null
      const inField = target === input
      // Somebody types in another field, picks in a list, or a window is open: those keys are not ours. A scanner beside the field is read by the field itself.
      if (event.defaultPrevented) { stop(); run = NO_RUN; return }
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="dialog"][aria-modal="true"]') || target?.closest('textarea, select, [role="listbox"], [role="combobox"][aria-expanded="true"], input:not([type="checkbox"]):not([type="radio"])') && !inField) return
      if (inField && input!.value !== '') {
        // Typed by hand: the digits before this went as grades. They go in front of the number, and the grade goes back.
        const digits = readNext(event.timeStamp, run)
        run = NO_RUN
        if (digits) { typeInto(input!, digits + input!.value); latest.current.onGrade(before) }
        return
      }
      if (event.key === 'Escape') { latest.current.onLeave(); return }
      if (event.key === 'Enter') { if (inField || !target?.closest('button, a, [role="radio"], [role="switch"]')) { event.preventDefault(); stop(); run = NO_RUN; latest.current.onEnter() } return }
      const means = readKey(event.key, event.timeStamp, run)
      if (means.do === 'pass') { run = means.run; return }
      event.preventDefault()
      if (means.do === 'type') {
        stop()
        run = NO_RUN
        if (input) { input.focus({ preventScroll: true }); typeInto(input, means.text) }
        return
      }
      if (!run.text || means.run.text.length === 1) before = latest.current.grade
      run = means.run
      stop()
      timer = window.setTimeout(() => { timer = null; latest.current.onGrade(means.grade) }, BURST_MS + 10)
    }
    document.addEventListener('keydown', press, true)
    return () => { stop(); document.removeEventListener('keydown', press, true) }
  }, [on, field])
}
