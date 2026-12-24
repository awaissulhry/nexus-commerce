'use client'

import { forwardRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import type { Size } from './size'

export interface NumberStepperProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'onChange' | 'value' | 'prefix'> {
  value: number | ''
  onChange: (next: number) => void
  min?: number
  max?: number
  step?: number
  /** trailing unit inside the track, e.g. `%` or `€` */
  suffix?: ReactNode
  size?: Extract<Size, 'sm' | 'md'>
  /** dims the value without disabling the control — a stepper whose value is not in effect yet */
  muted?: boolean
  decrementLabel?: string
  incrementLabel?: string
}

/**
 * A joined −/number/+ control: ONE bordered track with hairline dividers, not three boxes.
 *
 * Two surfaces hand-rolled it (`.az-bias-edit` in the placement cockpit, `.h10-hv-step` in
 * keyword harvest) because building it from `Button` + `Input` + `Button` gives three separate
 * borders and three radii — visibly not one control.
 *
 * The native spinners are suppressed in CSS, which is the point of the ± buttons: a `<input
 * type="number">` spinner is ~13px, appears on hover, and is unusable on touch.
 *
 * The field keeps what a person types: `<input type="number">` drops a decimal comma, so "12,5" became 125. Text that is no
 * number (or no whole number while `step` is whole) stays in the field, marked, and `onChange` is not called.
 *
 * Clamping lives here rather than at the call site, so `min`/`max` cannot be bypassed by the
 * buttons — and a value typed past a bound is clamped on change, not silently kept.
 */
export const NumberStepper = forwardRef<HTMLInputElement, NumberStepperProps>(function NumberStepper(
  {
    value,
    onChange,
    min,
    max,
    step = 1,
    suffix,
    size = 'md',
    muted,
    disabled,
    decrementLabel = 'Decrease',
    incrementLabel = 'Increase',
    className,
    ...rest
  },
  ref,
) {
  const [typed, setTyped] = useState<string | null>(null)
  const whole = Number.isInteger(step)
  const read = (text: string): number | null => {
    const t = text.trim().replace(',', '.')
    return (whole ? /^-?\d+$/ : /^-?\d+(\.\d*)?$/).test(t) ? Number(t) : null
  }
  const clamp = (n: number) => {
    if (min != null && n < min) return min
    if (max != null && n > max) return max
    return n
  }
  const current = value === '' ? 0 : value
  const atMin = min != null && current <= min
  const atMax = max != null && current >= max
  const cls = ['nds-nstep', size === 'md' ? '' : size, muted ? 'muted' : '', className]
    .filter(Boolean)
    .join(' ')

  return (
    <span className={cls}>
      <button
        type="button"
        className="dec"
        aria-label={decrementLabel}
        disabled={disabled || atMin}
        onClick={() => { setTyped(null); onChange(clamp(current - step)) }}
      >
        −
      </button>
      <input
        ref={ref}
        type="text"
        inputMode={whole ? 'numeric' : 'decimal'}
        role="spinbutton"
        aria-valuenow={value === '' ? undefined : value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-invalid={(typed != null && typed.trim() !== '' && read(typed) == null) || undefined}
        value={typed ?? value}
        disabled={disabled}
        onChange={(e) => {
          const n = read(e.target.value)
          // "12," is on its way to 12,5: kept as typed until it is a number again.
          if (n == null || /[.,]\d*$/.test(e.target.value)) setTyped(e.target.value)
          else setTyped(null)
          if (n != null) onChange(clamp(n))
        }}
        {...rest}
        onBlur={(e) => { if (typed != null && read(typed) != null) setTyped(null); rest.onBlur?.(e) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setTyped(null); onChange(clamp(current + (e.key === 'ArrowUp' ? step : -step))) }
          rest.onKeyDown?.(e)
        }}
      />
      {suffix != null && <em className="suf">{suffix}</em>}
      <button
        type="button"
        className="inc"
        aria-label={incrementLabel}
        disabled={disabled || atMax}
        onClick={() => { setTyped(null); onChange(clamp(current + step)) }}
      >
        +
      </button>
    </span>
  )
})
