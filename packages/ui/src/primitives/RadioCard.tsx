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
  /**
   * Content at the card's START, before the words, centred on the card's height (ds-controls PR-D, 2026-12-19): an icon
   * tile or a small picture that names the option at a glance (the Factory design's choice card, `.choice .ch-i`). The
   * card's words stay its name; a decorative tile is `aria-hidden`.
   */
  leading?: ReactNode
  /**
   * Where the radio sits (ds-controls PR-D, 2026-12-19). `start` (default): before everything, on the title's first line.
   * `end`: after the words (and after `aside`), centred on the card's height — the design's choice card: icon tile,
   * words, radio on the right. Only the place changes: the radio's size, edge, dot, focus ring and keys are the DS's.
   */
  markAt?: 'start' | 'end'
}

/**
 * Selectable card with a radio + title + description (H10 `.h10-radio-card`,
 * e.g. the targeting-type picker). Selected = primary border + wash.
 * With `leading` and `markAt="end"` it is the Factory design's choice card: icon tile, words, radio on the right.
 */
export function RadioCard({ title, description, selected, variant = 'card', aside, leading, markAt = 'start', className, ...rest }: RadioCardProps) {
  const end = markAt === 'end'
  const cls = ['nds-radiocard', variant === 'row' ? 'row' : '', selected ? 'on' : '', end ? 'mark-end' : '', leading != null ? 'lead' : '', className ?? ''].filter(Boolean).join(' ')
  // The radio is placed in the markup where it is drawn (no CSS `order`), so the reading order is the visual one.
  const radio = <input type="radio" {...rest} />
  return (
    <label className={cls}>
      {end ? null : radio}
      {leading != null && <span className="rc-lead">{leading}</span>}
      <span className="rc-body">
        <span className="rc-title">{title}</span>
        {description != null && <span className="rc-desc">{description}</span>}
      </span>
      {aside != null && <span className="rc-aside">{aside}</span>}
      {end ? radio : null}
    </label>
  )
}
