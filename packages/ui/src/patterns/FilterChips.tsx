'use client'

/**
 * The chips of `FilterBar layout="chips"` (Outbound visual pass, P1 N3, board V02FilterChips): one field chip per filter
 * inside the GridToolbar row, then the Sort chip, then Clear. The words are `filterChipsModel.ts`.
 *
 * - A chip is one Tab stop. Click, Enter, Space or ↓ opens its popover (the DS MultiSelect panel `.nds-ms-pop`: tick boxes
 *   for a multiselect, one pick for a select / listbox, the date or range fields for the others); Esc closes it and
 *   returns to the chip; Tab past the popover's last control closes it. A toggle chip presses itself, no popover.
 * - Backspace or Delete on a pressed chip clears that chip.
 * - Clear is HELD (focusable, says why) while nothing is set.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Lock } from 'lucide-react'

import { OptionList } from '../components/OptionList'
import { useClickAway } from '../components/useClickAway'
import { usePopoverPosition } from '../components/usePopoverPosition'
import { opensDark } from '../lib/opens-dark'
import { phoneTouchClass, usePhoneTouch } from '../lib/phoneTouch'
import { Button, Tooltip } from '../primitives'
import type { FilterBarOption, FilterDimension } from './FilterBar'
import { chipKey, chipName, chipPopup, chipWords, clearDimension, moreChipWords, moveOption, sortChipWords, type FilterBarSort } from './filterChipsModel'

const Caret = () => <ChevronDown className="caret" aria-hidden focusable={false} />

/** One pick from a list: an "any" row, then each option with its count. Arrows move, Enter / Space / click pick. */
function PickList({ options, value, onPick, anyLabel }: { options: FilterBarOption[]; value: string; onPick: (v: string) => void; anyLabel: string | null }) {
  const rows = [...(anyLabel != null ? [{ value: '', label: anyLabel, count: undefined }] : []), ...options]
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = moveOption(i, e.key, rows.length)
    if (next == null) return
    e.preventDefault()
    refs.current[next]?.focus()
  }
  return (
    <>
      {rows.map((o, i) => (
        <button
          key={o.value || '__any'}
          ref={(el) => { refs.current[i] = el }}
          type="button"
          role="option"
          aria-selected={o.value === value}
          className={['nds-ms-opt', o.value === '' ? 'all' : '', o.value === value ? 'sel' : ''].filter(Boolean).join(' ')}
          onClick={() => onPick(o.value)}
          onKeyDown={onKeyDown(i)}
        >
          <span className="nds-fbar-opt-label">{o.label}</span>
          {o.count != null && <span className="nds-ms-count">{o.count}</span>}
        </button>
      ))}
    </>
  )
}

interface ChipProps {
  /** The chip's words. */
  value: string | null
  name: string
  aria: string
  pressed: boolean
  popup: 'listbox' | 'dialog' | null
  /** The list takes several picks (a multiselect). */
  multi?: boolean
  onClear?: () => void
  /** A chip with no popover (a toggle) does this on a press. */
  onPress?: () => void
  /** The popover's body; `close` returns focus to the chip. */
  body?: (close: () => void) => ReactNode
}

function Chip({ value, name, aria, pressed, popup, multi, onClear, onPress, body }: ChipProps) {
  const [open, setOpen] = useState(false)
  const phoneTouch = usePhoneTouch()
  const popId = useId()
  const host = useRef<HTMLSpanElement>(null)
  const chip = useRef<HTMLButtonElement>(null)
  const { popRef, style } = usePopoverPosition(open, host, { width: 'auto', hold: true })
  useClickAway([host, popRef], () => setOpen(false), open)
  useEffect(() => {
    if (!open) return
    const pop = popRef.current
    if (pop && !pop.contains(document.activeElement)) pop.querySelector<HTMLElement>('input, button')?.focus()
  }, [open, popRef])
  const close = () => { setOpen(false); chip.current?.focus() }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const act = chipKey(e.key, pressed)
    if (act === 'open' && popup) { e.preventDefault(); setOpen(true) }
    if (act === 'clear' && onClear) { e.preventDefault(); setOpen(false); onClear() }
  }
  const onPopKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key !== 'Tab') return
    const controls = [...(popRef.current?.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])') ?? [])]
    const at = controls.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey ? at <= 0 : at === controls.length - 1) {
      e.preventDefault()
      close()
    }
  }

  return (
    <span className="nds-fbar-chip" ref={host}>
      <button
        ref={chip}
        type="button"
        className="nds-fchip"
        aria-pressed={pressed}
        aria-haspopup={popup ?? undefined}
        aria-expanded={popup ? open : undefined}
        aria-controls={open ? popId : undefined}
        aria-label={aria}
        onClick={() => (popup ? setOpen((o) => !o) : onPress?.())}
        onKeyDown={onKeyDown}
      >
        <span className="t">
          {value != null ? <>{name}: <span className="v">{value}</span></> : name}
        </span>
        {popup && <Caret />}
      </button>
      {open && popup && body && createPortal(
        <div
          ref={popRef}
          id={popId}
          style={style}
          className={['nds-ms-pop', 'nds-fbar-pop', phoneTouchClass(phoneTouch)].filter(Boolean).join(' ')}
          data-nds-light={opensDark(chip.current) ? undefined : ''}
          role={popup}
          aria-multiselectable={multi || undefined}
          aria-label={name}
          onKeyDown={onPopKeyDown}
        >
          {body(close)}
        </div>,
        document.body,
      )}
    </span>
  )
}

interface FilterChipsRowProps {
  dimensions: FilterDimension[]
  sort?: FilterBarSort
  onClear?: () => void
  /** Count of active filters; Clear is held at 0. Default: the chips that are pressed. */
  activeCount?: number
  /** The field form a dialog chip opens (dates, a range): FilterBar's own control for the dimension. */
  renderControl: (d: FilterDimension, labelId: string) => ReactNode
  /** Drawn after the field chips, before Sort: the "More filters" fold (`FilterBar more`). */
  extra?: ReactNode
}

/** Why Clear is held. */
export const NOTHING_SET = 'No filter is set'

/** The desktop chips row: `<span class="nds-fbar-chips" role="group" aria-label="Filters">`. */
export function FilterChipsRow({ dimensions, sort, onClear, activeCount, renderControl, extra }: FilterChipsRowProps) {
  const on = activeCount ?? dimensions.filter((d) => chipWords(d).pressed).length
  return (
    <span className="nds-fbar-chips" role="group" aria-label="Filters">
      {dimensions.map((d) => <DimensionChip key={d.key} d={d} renderControl={renderControl} />)}
      {extra}
      {sort && <SortChip sort={sort} />}
      {onClear && (
        <Button variant="link" size="sm" className="nds-fbar-clear" onClick={onClear} heldReason={on === 0 ? NOTHING_SET : null}>Clear</Button>
      )}
    </span>
  )
}

function DimensionChip({ d, renderControl }: { d: FilterDimension; renderControl: FilterChipsRowProps['renderControl'] }) {
  const words = chipWords(d)
  const labelId = useId()
  const name = chipName(d)
  const popup = chipPopup(d)
  const body = (close: () => void): ReactNode => {
    switch (d.kind) {
      case 'multiselect':
        return (
          <OptionList
            options={d.options.map((o) => ({
              value: o.value,
              label: o.count == null ? o.label : <>{o.label} <span className="nds-ms-count">{o.count}</span></>,
              searchText: o.searchText ?? o.label,
            }))}
            value={d.value}
            onChange={d.onChange}
            searchable={d.searchable}
          />
        )
      case 'select':
      case 'listbox':
        // Options that bring their own "any" row ('' = All, the inline bar's form) get no second one.
        return <PickList options={d.options} value={d.value} anyLabel={d.options.some((o) => o.value === '') ? null : d.placeholder ?? 'All'} onPick={(v) => { d.onChange(v); close() }} />
      default:
        return (
          <div className="nds-fbar-pop-form">
            <span className="nds-fbar-pop-label" id={labelId}>{d.label}</span>
            {renderControl(d, labelId)}
          </div>
        )
    }
  }
  return (
    <Chip
      name={name}
      value={words.value}
      aria={words.aria}
      pressed={words.pressed}
      popup={popup}
      multi={d.kind === 'multiselect'}
      onClear={() => clearDimension(d)}
      onPress={d.kind === 'toggle' ? () => d.onChange(!d.value) : undefined}
      body={body}
    />
  )
}

function SortChip({ sort }: { sort: FilterBarSort }) {
  const words = sortChipWords(sort)
  return (
    <Chip
      name={sort.label ?? 'Sort'}
      value={words.value}
      aria={words.aria}
      pressed={false}
      popup="listbox"
      body={(close) => <PickList options={sort.options} value={sort.value} anyLabel={null} onPick={(v) => { sort.onChange(v); close() }} />}
    />
  )
}

/**
 * The "More filters" chip (`FilterBar more`): one Tab stop that opens the folded fields in a dialog (`onOpen`); pressed with
 * a count while any is set, Backspace / Delete clears them. HELD (`heldReason`): a lock, focusable, says why, opens nothing
 * (board I01–I04: "Coming later: …").
 */
export function MoreChip({ dimensions, label = 'More filters', heldReason, open, onOpen }: {
  dimensions: FilterDimension[]
  label?: string
  heldReason?: string | null
  open: boolean
  onOpen: () => void
}) {
  const words = moreChipWords(dimensions, label)
  if (heldReason) {
    const stop = (e: { preventDefault: () => void }) => e.preventDefault()
    return (
      <span className="nds-fbar-chip">
        <Tooltip label={heldReason} portal>
          <button type="button" className="nds-fchip" aria-pressed={false} aria-disabled aria-description={heldReason} onClick={stop}>
            <Lock size={12} aria-hidden focusable={false} /> <span className="t">{label}</span>
          </button>
        </Tooltip>
      </span>
    )
  }
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const act = chipKey(e.key, words.pressed)
    if (act === 'open') { e.preventDefault(); onOpen() }
    if (act === 'clear') { e.preventDefault(); dimensions.forEach(clearDimension) }
  }
  return (
    <span className="nds-fbar-chip">
      <button type="button" className="nds-fchip" aria-pressed={words.pressed} aria-haspopup="dialog" aria-expanded={open}
        aria-label={words.aria} onClick={onOpen} onKeyDown={onKeyDown}>
        <span className="t">{words.value != null ? <>{label}: <span className="v">{words.value}</span></> : label}</span>
        <Caret />
      </button>
    </span>
  )
}
