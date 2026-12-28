'use client'

/**
 * The −/number/+ on every page of the ads, for a percent and for money too. It draws the shared one, but what a person types stays
 * as it is typed (`percentBox.ts`): a number that cannot be sent is marked, says its reason in words, and holds the button of its
 * page (`boxes.tsx`). The page then has the number of before the typing, never a part of the new one.
 * `percentBox.vitest.test.ts` holds that no page takes the shared one bare, and that every place holds its button.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type InputEvent } from 'react'
import { NumberStepper, type NumberStepperProps } from '@/design-system/primitives'
import { Bubble } from '../_frame/Bubble'
import { useBoxesHere } from './boxes'
import { boxRoom } from './fieldRoom'
import { places, typedNumber, type Typed } from './percentBox'
import './parts.css'

/** The reason comes when the typing rests: the 1 of "12" is no fault yet. */
const RESTS = 600

export interface PercentStepperProps extends NumberStepperProps {
  /** Digits after the point, when they are not those of the step. */
  decimals?: number
  /** The sign for the reason ("At least €4"), when it is not the `suffix`. */
  unit?: string
  /** The box may be empty at the start: then a text that is no number is "none" for the page. */
  onNone?: () => void
}
export function PercentStepper({ decimals, unit, onNone, ...p }: PercentStepperProps) {
  const id = useId(), tell = useBoxesHere()?.tell
  const [own, setOwn] = useState<Typed & { text: string } | null>(null), [again, setAgain] = useState(0), [says, setSays] = useState(false)
  const box = useRef<HTMLInputElement>(null), typing = useRef(false), fresh = useRef(false), back = useRef(false), base = useRef(p.value), came = useRef(p.value), why = own?.why ?? null, now = why && own?.n != null ? own.n : p.value
  const step = p.step ?? 1, digits = decimals ?? places(step)
  useLayoutEffect(() => {
    // Another number from outside (− and +, "Discard", another campaign): it counts, and what was typed is gone.
    const outside = !fresh.current && p.value !== base.current
    fresh.current = false; base.current = p.value
    if (outside && own) { back.current = document.activeElement === box.current; setOwn(null); setAgain((n) => n + 1) }
  })
  // The new one keeps the keyboard where it was.
  useLayoutEffect(() => { if (back.current) { back.current = false; box.current?.focus() } }, [again])
  useLayoutEffect(() => { tell?.(id, why); return () => tell?.(id, null) }, [tell, id, why])
  useEffect(() => { if (!why) { setSays(false); return } const t = setTimeout(() => setSays(true), RESTS); return () => clearTimeout(t) }, [own, why])

  const typed = (e: InputEvent<HTMLInputElement>) => {
    p.onInput?.(e)
    const read = typedNumber(e.currentTarget.value, { min: p.min, max: p.max, step, decimals, unit: unit ?? (typeof p.suffix === 'string' ? p.suffix : undefined) })
    // The shared one tells its own reading of the same letter a moment later: this one counts.
    typing.current = true; queueMicrotask(() => { typing.current = false })
    fresh.current = true; setOwn({ ...read, text: e.currentTarget.value })
    if (read.why === null) p.onChange(read.n!)
    else if (p.value !== came.current) { if (came.current === '') onNone?.(); else p.onChange(came.current) }
  }
  // − and +, and the arrows of the keyboard: one step from the number that stands there, inside the least and the most.
  const told = (to: number) => {
    const from = now === '' ? 0 : now
    if (typing.current || to === from) return
    const n = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, Number((from + Math.sign(to - from) * step).toFixed(digits))))
    fresh.current = true; came.current = n; setOwn(null); p.onChange(n)
  }
  const into = (e: FocusEvent<HTMLInputElement>) => { p.onFocus?.(e); if (!why) came.current = p.value }
  const left = (e: FocusEvent<HTMLInputElement>) => { p.onBlur?.(e); if (why) setSays(true) }
  const room = boxRoom(own?.text ?? String(now))
  return <>
    {/* It gets a step of 1, always: with whole steps it leaves a text with a comma alone, else it writes its own "0.45" over "0,45". */}
    <NumberStepper key={again} ref={box} {...p} style={room ? { ...p.style, width: room } : p.style} className={why ? `${p.className ?? ''} ads-badnum` : p.className} value={now} step={1} inputMode={digits ? 'decimal' : 'numeric'} onChange={told} onInput={typed} onFocus={into} onBlur={left} aria-invalid={why ? true : undefined} aria-description={why ?? p['aria-description']} />
    {says && why && box.current && <Bubble under words={[why]} at={box.current} />}
  </>
}
