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
import type { FilterBarOption } from '@/design-system/patterns'
import { Input } from '@/design-system/primitives'

import { filterName, type BarFilter } from './filterBarModel'
import styles from './filterBar.module.css'

const CONTROLS = 'input:not([disabled]), button:not([disabled])'

export interface PopProps {
  anchor: RefObject<HTMLElement | null>
  id: string
  label: string
  /** What the filter means, over its list. */
  hint?: string
  /** `back`: the focus goes back to what opened it. */
  onClose: (back: boolean) => void
}

/** The popover's shell. `list`: it holds an option list and is at least as wide as its filter. */
export function Pop({ anchor, id, label, hint, onClose, list, children }: PopProps & { list?: boolean; children: ReactNode }) {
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
      role={list ? 'listbox' : 'dialog'} aria-multiselectable={list || undefined} aria-label={label} aria-describedby={hint ? `${id}-hint` : undefined} onKeyDown={onKeyDown}>
      {hint && <p id={`${id}-hint`} className={styles.hint}>{hint}</p>}
      {children}
    </div>,
    document.body,
  )
}

/** An option with its number: "Amazon 12". */
export const optionLabel = (option: FilterBarOption): ReactNode =>
  (option.count == null ? option.label : <>{option.label} <span className="nds-ms-count">{option.count.toLocaleString('en-GB')}</span></>)

/** The two boxes of a range: from and to. */
export function FilterBoxes({ filter, touch }: { filter: Extract<BarFilter, { kind: 'range' }>; touch?: boolean }) {
  const name = filterName(filter)
  const same = {
    ...(filter.unit === '€' ? { prefix: '€' } : filter.unit ? { suffix: filter.unit } : {}),
    size: touch ? 'md' as const : 'sm' as const, touch, className: filter.inputClassName, inputMode: 'decimal' as const,
  }
  return (
    <span className={styles.boxes}>
      <Input {...same} placeholder="Min" aria-label={`${name}, minimum`} value={filter.min} onChange={(event) => filter.onChange(event.target.value, filter.max)} />
      <Input {...same} placeholder="Max" aria-label={`${name}, maximum`} value={filter.max} onChange={(event) => filter.onChange(filter.min, event.target.value)} />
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
        <Pop {...pop} label={label} hint={filter.hint} list>
          <OptionList options={filter.options.map((option) => ({ value: option.value, label: optionLabel(option), searchText: option.searchText ?? option.label }))}
            value={filter.value} onChange={filter.onChange} searchable={filter.searchable || !!filter.onSearch} onSearch={filter.onSearch} selectAll={!filter.onSearch}
            labels={filter.allLabel ? { selectAll: filter.allLabel } : undefined} />
        </Pop>
      )
    case 'range':
      return (
        <Pop {...pop} label={label} hint={filter.hint}>
          {/* The rows follow what is typed, so Enter has nothing left to do but close the boxes. */}
          <div className={`nds-fbar-pop-form ${styles.form}`} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); pop.onClose(true) } }}>
            <span className="nds-fbar-pop-label" aria-hidden>{label}</span>
            <FilterBoxes filter={filter} />
          </div>
        </Pop>
      )
  }
}
