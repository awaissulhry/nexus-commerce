import type { InputHTMLAttributes, ReactNode } from 'react'

export interface RadioCardProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'title'> {
  title: ReactNode
  description?: ReactNode
  /** Visual highlight (the `.on` state). Pair with the radio's checked state. */
  selected?: boolean
  /**
   * `row` drops the border, radius, padding and selected wash, leaving a plain option ROW.
   *
   * Three pickers are structurally identical to this component but are rows, not cards
   * (`.h10-rb-ctrl`, `.h10-sb-type`, `.h10-rtm-opt`) — as cards they would box nine options in
   * one dialog. All three also pass an `on` class that NO rule styles, so their selected state
   * is carried by the radio dot alone; `row` gives them a real one.
   */
  variant?: 'card' | 'row'
  /**
   * Content at the card's end, centred on its height (2026-12-10, Outbound v2 board O08): a price ("€5.90") or a short
   * figure the options are compared by. Read after the title and description.
   */
  aside?: ReactNode
}

/**
 * Selectable card with a radio + title + description (H10 `.h10-radio-card`,
 * e.g. the targeting-type picker). Selected = primary border + wash.
 */
export function RadioCard({ title, description, selected, variant = 'card', aside, className, ...rest }: RadioCardProps) {
  const cls = ['nds-radiocard', variant === 'row' ? 'row' : '', selected ? 'on' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <label className={cls}>
      <input type="radio" {...rest} />
      <span className="rc-body">
        <span className="rc-title">{title}</span>
        {description != null && <span className="rc-desc">{description}</span>}
      </span>
      {aside != null && <span className="rc-aside">{aside}</span>}
    </label>
  )
}
