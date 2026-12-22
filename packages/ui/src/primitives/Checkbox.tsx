import { forwardRef } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import type { Tone } from './tone'

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /**
   * Accent colour of the box. Defaults to the primary blue.
   *
   * A tick that performs a destructive or irreversible action should not look like every other
   * tick — `.ap-ack` ("Push to Amazon now") sits in an amber acknowledgement card and had to
   * re-declare its accent at the call site because the primitive only knew one colour.
   */
  tone?: Tone
  label?: ReactNode
}

/**
 * A tick box with its label. The box is drawn by the DS in every state (unticked, ticked, mixed via the input's
 * `indeterminate`, disabled, `aria-invalid`), so its shape never changes on a click: 15 px on the console, larger with the
 * page density (18 px on comfortable pages), never squeezed by a label that wraps, and on the label's first line.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, tone, disabled, className, ...rest },
  ref,
) {
  const cls = ['nds-check', tone && tone !== 'neutral' ? tone : '', disabled ? 'disabled' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <label className={cls}>
      <input ref={ref} type="checkbox" disabled={disabled} {...rest} />
      {label != null && <span>{label}</span>}
    </label>
  )
})
