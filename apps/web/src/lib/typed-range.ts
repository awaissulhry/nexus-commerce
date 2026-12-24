/**
 * A range a person types into a filter ("Price: 129,90 to 200"). The text belongs to the person until it is read: a page that
 * wrote each key straight back as a number turned "129.90" into "1990", because "129." is no number yet and the box was emptied.
 *
 * A filter changes nothing, so "1.200" is read here, not asked: money never has three decimals, so it is 1200, and the box
 * says so once typing stops (`clearText`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { typedAmount } from './typed-money'

/** One bound as a number; `null` for an empty box or a text without a number. */
export function readBound(text: string): number | null {
  const kept = text.replace(/[^\d.,]/g, '').replace(/[.,]+$/, '')
  const read = typedAmount(kept)
  if (read !== undefined) return read
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(kept) ? Number(kept.replace(/[.,]/, '')) : null
}

/** Both bounds, the lower one first: "200 to 100" is what lies between 100 and 200, not nothing. */
export function readRange(min: string, max: string): { min: number | null; max: number | null } {
  const lo = readBound(min), hi = readBound(max)
  return lo !== null && hi !== null && lo > hi ? { min: hi, max: lo } : { min: lo, max: hi }
}

const boundText = (n: number | null) => (n === null ? '' : String(n))
/** "1.200" stands in the box as "1200" once it is read, so nobody has to guess how; every other text stays as it was typed. */
export const clearText = (text: string): string => (/^[1-9]\d{0,2}[.,]\d{3}$/.test(text) ? boundText(readBound(text)) : text)

/** How long the boxes wait after the last key before the page reads again. */
const WAIT_MS = 350

/** The two boxes of a `range` filter: what is typed stays as it was typed; `onRead` gets the numbers once typing stops. */
export function useTypedRange(stored: { min: number | null; max: number | null }, onRead: (range: { min: number | null; max: number | null }) => void): { min: string; max: string; onChange: (min: string, max: string) => void } {
  const [text, setText] = useState(() => ({ min: boundText(stored.min), max: boundText(stored.max) }))
  const typed = useRef(text); typed.current = text
  const write = useRef(onRead); write.current = onRead
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  // Clear, a saved view, the column's own filter: the boxes follow, but never over a number that is being typed.
  useEffect(() => {
    if (timer.current) return
    const now = readRange(typed.current.min, typed.current.max)
    if (now.min !== stored.min || now.max !== stored.max) setText({ min: boundText(stored.min), max: boundText(stored.max) })
  }, [stored.min, stored.max])
  const onChange = useCallback((min: string, max: string) => {
    // Only what a number is made of: a letter would stand in the box and filter nothing.
    const next = { min: min.replace(/[^\d.,]/g, ''), max: max.replace(/[^\d.,]/g, '') }
    setText(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { timer.current = null; setText({ min: clearText(next.min), max: clearText(next.max) }); write.current(readRange(next.min, next.max)) }, WAIT_MS)
  }, [])
  return { ...text, onChange }
}
