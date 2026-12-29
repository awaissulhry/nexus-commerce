'use client'

/** One filter, three forms: a chip in the closed bar, a field in the open bar, a field in the phone's sheet. */
import { useId, useRef, type KeyboardEvent } from 'react'
import { ChevronDown, X } from 'lucide-react'

import { Combobox, MultiSelect } from '@/design-system/components'
import { FilterField } from '@/design-system/patterns'
import { Button, FilterChip, Toggle } from '@/design-system/primitives'

import { clearFilter, filterWords, wordsAndMore, type BarFilter } from './filterBarModel'
import { FilterBoxes, FilterPop, optionLabel } from './FilterPop'
import styles from './filterBar.module.css'

interface PartProps {
  filter: BarFilter
  /** Its list is open. */
  open: boolean
  onOpen: (open: boolean) => void
  /** After the cross took the filter off: where the focus goes. */
  onCleared: (opener: HTMLButtonElement | null) => void
}

/** What the opener of a filter says and does, the same for the chip and the field. */
function useOpener({ filter, open, onOpen, onCleared }: PartProps) {
  const host = useRef<HTMLSpanElement>(null)
  const id = useId()
  const words = filterWords(filter)
  const opener = () => host.current?.querySelector<HTMLButtonElement>('button') ?? null
  const clear = () => { onOpen(false); clearFilter(filter); onCleared(opener()) }
  const held = filter.kind === 'multiselect' && !!filter.heldReason
  const press = () => {
    if (filter.kind !== 'toggle') { if (!held) onOpen(!open) } else if (filter.value) clear()
    else filter.onChange(true)
  }
  return {
    host, words, clear,
    props: {
      'aria-label': `${words.name}: ${words.full}`,
      title: words.on ? `${words.name}: ${words.full}` : undefined,
      onClick: press,
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'ArrowDown' && filter.kind !== 'toggle' && !held) { event.preventDefault(); onOpen(true) }
        if ((event.key === 'Backspace' || event.key === 'Delete') && words.on) { event.preventDefault(); clear() }
      },
      ...(filter.kind === 'toggle' ? {} : {
        'aria-haspopup': filter.kind === 'range' ? 'dialog' as const : 'listbox' as const, 'aria-expanded': open,
        // The list panel of a single pick has no id to point at.
        'aria-controls': open && (filter.kind === 'range' || filter.kind === 'multiselect') ? id : undefined,
      }),
    },
    pop: open && <FilterPop filter={filter} anchor={host} id={id} onClose={(back) => { onOpen(false); if (back) opener()?.focus({ preventScroll: true }) }} />,
  }
}

const Cross = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <span className={styles.cross}>
    <Button variant="quiet" size="xs" className="icon" aria-label={`Remove the filter ${name}`} title={`Remove the filter ${name}`} onClick={onClick}><X size={12} aria-hidden /></Button>
  </span>
)

/** "Channel eBay ×" in the closed bar: the words open the list right there, the cross takes the filter off. */
export function FilterOnChip(part: PartProps) {
  const { host, words, props, pop, clear } = useOpener(part)
  return (
    <span ref={host} className={styles.chip}>
      <FilterChip pressed={words.on} {...props}>
        {words.name} <span className={styles.chipValue}>{words.value}</span>{words.on && <span className={styles.room} />}
      </FilterChip>
      {words.on && <Cross name={words.name} onClick={clear} />}
      {pop}
    </span>
  )
}

/** One field of the open bar: the name, what is picked, and the list under it. */
export function FilterBoxField(part: PartProps) {
  const { host, words, props, pop, clear } = useOpener(part)
  const held = part.filter.kind === 'multiselect' ? part.filter.heldReason : null
  const [short, more] = wordsAndMore(words.short)
  return (
    <span ref={host} className={part.filter.wide ? `${styles.field} ${styles.wide}` : styles.field}>
      <Button size="sm" block variant={words.on ? 'tonal' : 'secondary'} heldReason={held} {...props}>
        <span className={styles.fieldName}>{words.name}</span>
        <span className={styles.fieldValue}><span className={styles.cut}>{short}</span>{more}</span>
        {/* A yes-or-no filter opens no list: no arrow. */}
        {words.on || part.filter.kind === 'toggle' ? <span className={styles.room} /> : <ChevronDown size={14} aria-hidden />}
      </Button>
      {words.on && <Cross name={words.name} onClick={clear} />}
      {pop}
    </span>
  )
}

/** At most this many options stand as chips to press in the phone's sheet; a longer list keeps its search. */
const SHEET_CHIPS_MAX = 12

/** A filter in the phone's sheet: a short list as chips, a long one as a list with its search, a range as two boxes. */
export function FilterSheetField({ filter }: { filter: BarFilter }) {
  const label = useId()
  const control = () => {
    switch (filter.kind) {
      case 'toggle':
        return <Toggle checked={filter.value} onChange={filter.onChange} aria-labelledby={label} />
      case 'range':
        return <FilterBoxes filter={filter} touch />
      default: {
        const many = filter.kind === 'multiselect'
        if (filter.options.length > 0 && filter.options.length <= SHEET_CHIPS_MAX) {
          const picked = many ? filter.value : [filter.value]
          const press = (value: string) => (many ? filter.onChange(picked.includes(value) ? picked.filter((one) => one !== value) : [...picked, value]) : filter.onChange(value))
          return (
            <div className="nds-fbar-sheet-chips" role="group" aria-labelledby={label}>
              {filter.options.map((option) => (
                <Button key={option.value} size="sm" touch active={picked.includes(option.value)} aria-pressed={picked.includes(option.value)} heldReason={many ? filter.heldReason : null} onClick={() => press(option.value)}>
                  {optionLabel(option)}
                </Button>
              ))}
            </div>
          )
        }
        return many ? (
          <MultiSelect labelledBy={label} options={filter.options.map((option) => ({ value: option.value, label: optionLabel(option), searchText: option.searchText ?? option.label }))} value={filter.value} onChange={filter.onChange}
            searchable={filter.searchable} onSearch={filter.onSearch} heldReason={filter.heldReason} formatLabel={() => filterWords(filter).value} />
        ) : (
          <Combobox labelledBy={label} options={filter.options.map((option) => ({ value: option.value, label: option.label }))} value={filter.value} onChange={filter.onChange} placeholder={filter.placeholder ?? 'All'} />
        )
      }
    }
  }
  return <FilterField label={filterWords(filter).name} labelId={label}>{filter.hint && <p className={styles.sheetHint}>{filter.hint}</p>}{control()}</FilterField>
}
