'use client'

/** What a page draws: the button beside its search field, and the row under its toolbar. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { ChevronDown, ChevronUp, ListFilter, Search } from 'lucide-react'

import { Modal } from '@/design-system/components'
import { filtersButtonWords } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'

import { FIELD_GAP, filterName, findFilters, GROUP_GAP, groupColumns, inGroups } from './filterBarModel'
import { FilterBoxField, FilterOnChip, FilterSheetField } from './FilterParts'
import { SaveView } from './SaveView'
import type { FilterBarState } from './useFilterBar'
import styles from './filterBar.module.css'

/** "Filters 3 ⌄": opens and closes the bar. On a phone "Filters (3)", which opens the sheet. */
export function FiltersButton({ bar }: { bar: FilterBarState }) {
  const count = bar.on.length
  if (bar.phone) {
    return (
      <>
        <Button ref={bar.button} size="sm" touch aria-haspopup="dialog" aria-expanded={bar.sheet} onClick={() => bar.setSheet(true)}>
          <ListFilter size={14} aria-hidden /> {filtersButtonWords(count)}
        </Button>
        <FiltersSheet bar={bar} />
      </>
    )
  }
  return (
    <Button ref={bar.button} size="sm" variant={count > 0 ? 'tonal' : 'secondary'} aria-label={count > 0 ? `Filters, ${count} on` : 'Filters'} aria-keyshortcuts="F" title={`${bar.open ? 'Close' : 'Open'} the filters (F)`}
      aria-expanded={bar.open} aria-controls={bar.open ? bar.id : undefined} onClick={(event) => bar.toggle(event.detail === 0)}>
      <ListFilter size={14} aria-hidden /> Filters {count > 0 && <span className={styles.count}>{count}</span>}
      {bar.open ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
    </Button>
  )
}

/**
 * Under the toolbar. Open: every filter in its group. Closed: only the filters that are on, and no row at all without one.
 * `lead` stands before the filters (what a link narrowed the page to, what the rows are grouped by); `phoneEnd` closes the
 * phone's row, which also holds the "Filters" button.
 */
export function FiltersRow({ bar, lead, phoneEnd }: { bar: FilterBarState; lead?: ReactNode; phoneEnd?: ReactNode }) {
  if (bar.phone) return <div className={styles.line}>{lead}<FiltersButton bar={bar} /><span className={styles.grow} />{phoneEnd}</div>
  return bar.open ? <OpenBar bar={bar} lead={lead} /> : <ClosedBar bar={bar} lead={lead} />
}

function ClosedBar({ bar, lead }: { bar: FilterBarState; lead?: ReactNode }) {
  const line = useRef<HTMLDivElement>(null)
  // The chip whose list is open stays until the list closes, also when its last option was just let go.
  const chips = inGroups(bar.groups, bar.filters).flatMap((group) => group.filters).filter((filter) => bar.on.includes(filter) || filter.key === bar.list)
  /** A chip that goes takes the focus with it: once it is gone, the focus moves on to the chip in its place, or to the button. */
  const gone = useRef<{ key: string; at: number } | null>(null)
  useEffect(() => {
    if (!gone.current || chips.some((filter) => filter.key === gone.current?.key)) return
    const openers = line.current?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup][aria-pressed]')
    const next = openers && openers.length > 0 ? openers[Math.min(gone.current.at, openers.length - 1)] : null
    gone.current = null
    if (next) next.focus({ preventScroll: true })
    else bar.toButton()
  })
  if (chips.length === 0 && !lead) return null
  return (
    <div ref={line} className={styles.line} role="group" aria-label="Filters that are on">
      {lead}
      {chips.map((filter, at) => (
        <FilterOnChip key={filter.key} filter={filter} open={bar.list === filter.key} onCleared={() => { gone.current = { key: filter.key, at } }}
          onOpen={(open) => { bar.setList(open ? filter.key : null); gone.current = open || bar.on.includes(filter) ? null : { key: filter.key, at } }} />
      ))}
      {bar.on.length > 0 && <Button variant="link" size="sm" onClick={() => { bar.onClear(); bar.toButton() }}>Clear all</Button>}
      {bar.on.length > 0 && bar.saveView && <SaveView view={bar.saveView} variant="link" />}
    </div>
  )
}

/** The width an element has inside its padding, now and after every change; 0 before the first measure. */
function useRoom(box: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const read = () => setRoom(element.clientWidth)
    read()
    const watch = new ResizeObserver(read)
    watch.observe(element)
    return () => watch.disconnect()
  }, [box])
  return room
}

/** A group's own columns, all fields of the bar equally wide. A group keeps its width while "Find a filter" hides another. */
function groupStyle(columns: readonly number[], at: number): CSSProperties {
  const all = columns.reduce((sum, n) => sum + n, 0), own = columns[at]
  const gaps = (all - columns.length) * FIELD_GAP + (columns.length - 1) * GROUP_GAP
  return { '--columns': own, width: `calc((100% - ${gaps}px) * ${own} / ${all} + ${(own - 1) * FIELD_GAP}px)` } as CSSProperties
}

function OpenBar({ bar, lead }: { bar: FilterBarState; lead?: ReactNode }) {
  const looking = bar.find.trim() !== ''
  const found = findFilters(bar.filters, bar.find)
  const every = inGroups(bar.groups, bar.filters)
  const groups = looking ? inGroups(bar.groups, found) : every
  const box = useRef<HTMLDivElement>(null)
  const room = useRoom(box)
  const columns = room > 0 ? groupColumns(every.map((group) => group.filters.map((filter) => (filter.wide ? 2 : 1))), room) : null
  const first = looking ? groups[0]?.filters[0] : undefined
  // While a person types, fields go and come back: the bar keeps its height, so the products under it do not jump.
  const [held, setHeld] = useState<number | undefined>(undefined)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    bar.close()
  }
  return (
    <section ref={bar.panel} id={bar.id} className={styles.panel} aria-label="Filters" onKeyDown={onKeyDown}
      style={{ '--groups': every.length, minHeight: looking ? held : undefined } as CSSProperties}>
      <div className={styles.head}>
        <Input ref={bar.findBox} type="search" size="sm" fieldClassName={styles.find} leadingIcon={<Search size={13} aria-hidden />} placeholder="Find a filter" aria-label="Find a filter" value={bar.find}
          onChange={(event) => { if (!looking) setHeld(bar.panel.current?.offsetHeight); bar.setFind(event.target.value) }}
          onKeyDown={(event) => { if (event.key === 'Enter' && first) { event.preventDefault(); bar.setList(first.key) } }} />
        <span className={styles.note} role="status">{!looking ? '' : first ? `Enter opens ${filterName(first)}` : 'No filter has this name'}</span>
        {lead}
        <span className={styles.grow} />
        <span className={styles.note}>Rows follow while you choose</span>
        {bar.on.length > 0 && bar.saveView && <SaveView view={bar.saveView} />}
        {bar.on.length > 0 && <Button variant="link" size="sm" onClick={() => { bar.onClear(); bar.toButton() }}>Clear all {bar.on.length}</Button>}
      </div>
      <div ref={box} className={columns ? `${styles.groups} ${styles.beside}` : styles.groups}>
        {groups.map((group) => (
          <div key={group.id} className={styles.group} style={columns ? groupStyle(columns, every.findIndex((one) => one.id === group.id)) : undefined} role="group" aria-labelledby={`${bar.id}-${group.id}`}>
            <span id={`${bar.id}-${group.id}`} className={styles.groupName}>{group.label}</span>
            <div className={styles.fields}>
              {group.filters.map((filter) => (
                <FilterBoxField key={filter.key} filter={filter} open={bar.list === filter.key} onOpen={(open) => bar.setList(open ? filter.key : null)}
                  onCleared={(opener) => opener?.focus({ preventScroll: true })} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** The phone: the same filters in the same groups, in the design system's full-screen sheet. */
function FiltersSheet({ bar }: { bar: FilterBarState }) {
  const done = () => bar.setSheet(false)
  return (
    <Modal open={bar.sheet} onClose={done} title="Filters" size="detail"
      footer={<><Button className="nds-fbar-clear" onClick={bar.onClear} heldReason={bar.on.length === 0 ? 'No filter is on' : null}>Clear all</Button><span className="grow" /><Button variant="primary" onClick={done}>Done</Button></>}>
      {inGroups(bar.groups, bar.filters).map((group) => (
        <section key={group.id} className={styles.sheetGroup} aria-labelledby={`${bar.id}-sheet-${group.id}`}>
          <h3 id={`${bar.id}-sheet-${group.id}`} className={styles.sheetName}>{group.label}</h3>
          <div className="nds-fbar-sheet-fields">{group.filters.map((filter) => <FilterSheetField key={filter.key} filter={filter} />)}</div>
        </section>
      ))}
    </Modal>
  )
}
