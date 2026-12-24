'use client'

/**
 * What opens under a filter: its list, or its two boxes. The design system's popover (its place, its look, its option lists);
 * Escape and Tab past the end close it and give the focus back, a press beside it closes it.
 */
import { useEffect, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import { ListboxPanel, OptionList, useClickAway } from '@/design-system/components'
import { usePopoverPosition } from '@/design-system/components/usePopoverPosition'
import { opensDark } from '@/design-system/lib/opens-dark'
import type { FilterBarOption, FilterDimension } from '@/design-system/patterns'
import { Input } from '@/design-system/primitives'

import { filterName, type BarFilter } from './filterBarModel'
import styles from './filterBar.module.css'

const CONTROLS = 'input:not([disabled]), button:not([disabled])'

export interface PopProps {
  anchor: RefObject<HTMLElement | null>
  id: string
  label: string
  /** `back`: the focus goes back to what opened it. */
  onClose: (back: boolean) => void
}

/** The popover's shell. `list`: it holds an option list and is at least as wide as its filter. */
export function Pop({ anchor, id, label, onClose, list, children }: PopProps & { list?: boolean; children: ReactNode }) {
  const { popRef, style } = usePopoverPosition(true, anchor, { width: list ? 'anchor' : 'auto' })
  useClickAway([anchor, popRef], () => onClose(false))
  useEffect(() => {
    const pop = popRef.current
    if (pop && !pop.contains(document.activeElement)) pop.querySelector<HTMLElement>(CONTROLS)?.focus({ preventScroll: true })
  }, [popRef])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return }
    if (event.key !== 'Tab') return
    const controls = [...(popRef.current?.querySelectorAll<HTMLElement>(CONTROLS) ?? [])]
    const at = controls.indexOf(document.activeElement as HTMLElement)
    // Forward the key goes on from the filter to the next one; back it stops at the filter.
    if (event.shiftKey ? at <= 0 : at === controls.length - 1) { if (event.shiftKey) event.preventDefault(); onClose(true) }
  }
  return createPortal(
    <div ref={popRef} id={id} style={style} className="nds-ms-pop nds-fbar-pop" data-nds-light={opensDark(anchor.current) ? undefined : ''}
      role={list ? 'listbox' : 'dialog'} aria-multiselectable={list || undefined} aria-label={label} onKeyDown={onKeyDown}>
      {children}
    </div>,
    document.body,
  )
}

/** An option with its number: "Amazon 12". */
export const optionLabel = (option: FilterBarOption): ReactNode =>
  (option.count == null ? option.label : <>{option.label} <span className="nds-ms-count">{option.count.toLocaleString('en-GB')}</span></>)

type BoxedFilter = Extract<FilterDimension, { kind: 'range' | 'date' | 'dateRange' }>

/** The boxes of a filter that is typed: a range of numbers, a day, or a window of days. */
export function FilterBoxes({ filter, touch }: { filter: BoxedFilter & { group: string }; touch?: boolean }) {
  const name = filterName(filter)
  const size = touch ? 'md' as const : 'sm' as const
  if (filter.kind === 'range') {
    const unit = filter.unit === '€' ? { prefix: '€' } : filter.unit ? { suffix: filter.unit } : {}
    return (
      <span className={styles.boxes}>
        <Input {...unit} size={size} touch={touch} className={filter.inputClassName} inputMode="decimal" placeholder="Min" aria-label={`${name}, minimum`} value={filter.min} onChange={(event) => filter.onChange(event.target.value, filter.max)} />
        <Input {...unit} size={size} touch={touch} className={filter.inputClassName} inputMode="decimal" placeholder="Max" aria-label={`${name}, maximum`} value={filter.max} onChange={(event) => filter.onChange(filter.min, event.target.value)} />
      </span>
    )
  }
  if (filter.kind === 'date') {
    return <Input size={size} touch={touch} type="date" aria-label={name} value={filter.value} min={filter.min || undefined} max={filter.max || undefined} onChange={(event) => filter.onChange(event.target.value)} />
  }
  return (
    <span className={styles.boxes}>
      <Input size={size} touch={touch} type="date" aria-label={`${name}, from`} value={filter.from} max={filter.to || undefined} onChange={(event) => filter.onChange(event.target.value, filter.to)} />
      <Input size={size} touch={touch} type="date" aria-label={`${name}, to`} value={filter.to} min={filter.from || undefined} onChange={(event) => filter.onChange(filter.from, event.target.value)} />
    </span>
  )
}

/** One pick from a list: the design system's list panel is its own popover and has its own keys. */
function PickOne({ filter, anchor, onClose }: PopProps & { filter: Extract<BarFilter, { kind: 'select' | 'listbox' }> }) {
  const { popRef, style } = usePopoverPosition(true, anchor, { width: 'anchor' })
  useClickAway([anchor, popRef], () => onClose(false))
  return createPortal(
    <ListboxPanel panelRef={popRef} style={style} value={filter.value} emptyLabel={filter.placeholder ?? 'All'} ariaLabel={filterName(filter)}
      options={filter.options.map((option) => ({ value: option.value, label: option.label, searchText: option.searchText, trailing: option.count == null ? undefined : String(option.count) }))}
      onCommit={(value) => { filter.onChange(value); onClose(true) }} onCancel={() => onClose(true)} />,
    document.body,
  )
}

export function FilterPop({ filter, ...pop }: Omit<PopProps, 'label'> & { filter: BarFilter }) {
  const label = filterName(filter)
  switch (filter.kind) {
    case 'toggle':
      return null
    case 'select':
    case 'listbox':
      return <PickOne {...pop} label={label} filter={filter} />
    case 'multiselect':
      return (
        <Pop {...pop} label={label} list>
          <OptionList options={filter.options.map((option) => ({ value: option.value, label: optionLabel(option), searchText: option.searchText ?? option.label }))}
            value={filter.value} onChange={filter.onChange} searchable={filter.searchable || !!filter.onSearch} onSearch={filter.onSearch} selectAll={!filter.onSearch}
            labels={filter.allLabel ? { selectAll: filter.allLabel } : undefined} />
        </Pop>
      )
    default:
      return (
        <Pop {...pop} label={label}>
          {/* The rows follow what is typed, so Enter has nothing left to do but close the boxes. */}
          <div className={`nds-fbar-pop-form ${styles.form}`} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); pop.onClose(true) } }}>
            <span className="nds-fbar-pop-label" aria-hidden>{label}</span>
            <FilterBoxes filter={filter} />
          </div>
        </Pop>
      )
  }
}
