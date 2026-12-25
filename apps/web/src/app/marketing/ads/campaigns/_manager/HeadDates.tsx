'use client'

/**
 * The dates in the head of the Ad Manager and of the pages of one thing. `null` = the usual 30 complete days; every choice of
 * days people had here stays ("Latest 7 days" ends yesterday: the shop reports a day the next morning).
 */
import { useMemo, useRef } from 'react'
import { Dates } from '../../_parts/Dates'
import { DATE_PRESETS, lastCompleteDays, presetRange } from '../../_shell/DateRangePicker'
import { ymd } from './format'

export type Days = { from: string; to: string }
// The complete days first: the pages of ads begin with them.
const PRESETS = [...DATE_PRESETS].sort((a, b) => Number(b.key.startsWith('latest')) - Number(a.key.startsWith('latest'))).map((p) => ({ label: p.label, get: () => presetRange(p.key) }))
/** The chosen days as dates; without a choice the 30 complete days. */
export const rangeOf = (days: Days | null | undefined) => (days ? { start: new Date(`${days.from}T00:00:00`), end: new Date(`${days.to}T00:00:00`) } : lastCompleteDays(30))

export function HeadDates({ days, onDays }: { days: Days | null | undefined; onDays: (days: Days | null) => void }) {
  const value = useMemo(() => rangeOf(days), [days?.from, days?.to])
  const box = useRef<HTMLSpanElement>(null)
  return <span ref={box} className="am-dates"><Dates value={value} presets={PRESETS} onChange={({ start, end }) => {
    const usual = lastCompleteDays(30)
    // The day that was pressed is gone: the keyboard goes on at the button.
    box.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus()
    onDays(ymd(start) === ymd(usual.start) && ymd(end) === ymd(usual.end) ? null : { from: ymd(start), to: ymd(end) })
  }} /></span>
}
