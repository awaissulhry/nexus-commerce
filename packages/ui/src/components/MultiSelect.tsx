'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { phoneTouchClass, usePhoneTouch } from '../lib/phoneTouch'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { Tooltip } from '../primitives/Tooltip'
import { useClickAway } from './useClickAway'
import { usePopoverPosition } from './usePopoverPosition'
import { OptionList, type OptionListItem } from './OptionList'
import { opensDark } from '../lib/opens-dark'
import { mergeLabels } from '../lib/labels'
import { MULTI_SELECT_LABELS, type MultiSelectLabels } from './MultiSelectLabels'

/** The list's item shape, aliased so this component and `OptionList` cannot drift apart. */
export type MultiSelectOption = OptionListItem

export interface MultiSelectProps {
  options: MultiSelectOption[]
  value: string[]
  onChange: (next: string[]) => void
  /** label shown when nothing is selected (default "All") */
  placeholder?: string
  className?: string
  ariaLabel?: string
  /** force the in-popover search box; it otherwise appears past OptionList's threshold */
  searchable?: boolean
  searchPlaceholder?: string
  /** `sm` = the 28px bar tier (`--nds-control-h-sm`), for a toolbar or scope row. Default `md` = today. */
  size?: 'sm' | 'md'
  /** Trigger width; `'auto'` drops the 160px minimum so the trigger sizes to its label. */
  width?: number | 'auto'
  /** The fewest options that may stay selected (passed to `OptionList`). Default 0. */
  minSelected?: number
  /** The trigger's label for a selection, e.g. `v => 'Italian +2'`. Default "All" / "N selected". */
  formatLabel?: (value: string[]) => string
  /** id for the TRIGGER, so a `<label htmlFor>` reaches it. */
  id?: string
  /**
   * The id of the field's visible label (2026-10-12): the trigger is named by it AND its value — "Campaign 2 selected" —
   * where `ariaLabel` would replace the value. Wins over `ariaLabel`.
   */
  labelledBy?: string
  /**
   * HELD: why nothing can be picked now ("Reading the list", "No portfolio in this market"). Null / undefined = it opens.
   * Never `disabled` (a disabled trigger takes no focus, so its reason is never heard): held, the trigger keeps its focus,
   * says why on hover and focus (a portal `Tooltip`) and to a screen reader (`aria-description`), and does not open —
   * the Button's `heldReason`.
   */
  heldReason?: string | null
  /**
   * The list is too long to pass whole: called with what the person types, and with '' when the list closes, so the host can
   * pass the options that match. The "Select all" row is not offered: it would tick only the options read so far.
   */
  onSearch?: (query: string) => void
  /** B-W2b-F41: the trigger's and the list's words in the person's language; a word left out stays English. */
  labels?: Partial<MultiSelectLabels>
}

/**
 * Checkbox multi-select dropdown (H10 `.h10-ms`): "All" / "N selected" + Select-all.
 *
 * The TRIGGER, the label and the popover placement live here; the list inside the popover is
 * `OptionList`, shared with the grid's column-menu set filter so the two controls are the same
 * control and not two files that agree today. See `OptionList` for why.
 */
export function MultiSelect({ options, value, onChange, placeholder, className,
  ariaLabel, searchable, searchPlaceholder, size = 'md', width, minSelected = 0, formatLabel, id, labelledBy, heldReason, onSearch, labels }: MultiSelectProps) {
  const words = mergeLabels(MULTI_SELECT_LABELS, labels)
  const [open, setOpen] = useState(false)
  const phoneTouch = usePhoneTouch()
  const valueId = useId()
  const held = !!heldReason
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { popRef, style: popStyle } = usePopoverPosition(open, ref, { width: 'anchor', hold: true })
  useClickAway([ref, popRef], () => setOpen(false), open)

  const allChecked = value.length === options.length && options.length > 0
  const label = formatLabel && value.length > 0 ? formatLabel(value) : value.length === 0 ? (placeholder === undefined ? words.all : placeholder) : allChecked ? words.all : words.selected(value.length)

  /**
   * Step 4.3 #2 (T1) — focus. The popover is portalled to `<body>`, so without this a keyboard user
   * opened it and stayed on the trigger, and Tab from the popover's last row left the page's order.
   * Open → the first control in the popover (its search box when shown, else the first option);
   * Esc → closed, focus back on the trigger; Tab past the last row (or Shift+Tab before the first)
   * → closed, focus back on the trigger, and Tab continues from there.
   * Esc is marked as used (`preventDefault`), so a `Modal` around the picker stays open: it closes only on an
   * Escape nothing else used (2026-10-02, the Publish window closed with its Markets list).
   */
  // A held picker never stays open (it can become held while open: its list is read again).
  useEffect(() => { if (held) setOpen(false) }, [held])
  useEffect(() => {
    if (!open) return
    const pop = popRef.current
    if (pop && !pop.contains(document.activeElement)) pop.querySelector<HTMLElement>('input')?.focus()
  }, [open, popRef])
  // The search box empties when the list closes, so a host that reads the options goes back to the whole list with it.
  const search = useRef(onSearch)
  useEffect(() => { search.current = onSearch })
  useEffect(() => (open ? () => search.current?.('') : undefined), [open])
  const close = () => { setOpen(false); triggerRef.current?.focus() }
  const onPopKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
    const controls = [...(popRef.current?.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])') ?? [])]
    const at = controls.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey ? at <= 0 : at === controls.length - 1) {
      if (e.shiftKey) e.preventDefault()
      close()
    }
  }

  return (
    <div className={['nds-ms', size === 'sm' ? 'sm' : '', width === 'auto' ? 'auto' : '', className].filter(Boolean).join(' ')}
      style={typeof width === 'number' ? { width } : undefined} ref={ref}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); close() } }}>
      {(() => {
        const trigger = (
          <button ref={triggerRef} type="button" id={id} className="nds-ms-btn" aria-haspopup="listbox" aria-expanded={open}
            aria-label={labelledBy ? undefined : ariaLabel} aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
            aria-disabled={held || undefined} aria-description={heldReason || undefined}
            onClick={() => { if (!held) setOpen((o) => !o) }}>
            <span id={valueId} className={value.length === 0 ? 'ph' : ''}>{label}</span>
            <ChevronDown size={15} aria-hidden />
          </button>
        )
        return held ? <Tooltip label={heldReason} portal>{trigger}</Tooltip> : trigger
      })()}
      {open && (
        createPortal(
          <div ref={popRef} style={popStyle} className={['nds-ms-pop', phoneTouchClass(phoneTouch)].filter(Boolean).join(' ')}
            data-nds-light={opensDark(triggerRef.current) ? undefined : ''} role="listbox" aria-multiselectable="true" onKeyDown={onPopKeyDown}>
            <OptionList
              options={options}
              value={value}
              onChange={onChange}
              searchable={searchable}
              searchPlaceholder={searchPlaceholder}
              minSelected={minSelected}
              selectAll={!onSearch}
              onSearch={onSearch}
              labels={labels}
            />
          </div>,
          document.body,
        )
      )}
    </div>
  )
}
