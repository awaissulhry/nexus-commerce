'use client'

/**
 * The two rows of controls above a sheet, the same on Products and Listings (2026-12-24):
 *
 *   NumberChips   the numbers that filter ("Active 35", "Out of stock 7"): one press narrows, a second one lets go
 *   FilterChipRow every filter as a chip that opens where it stands (DS `FilterBar layout="chips"`); a filter that is on
 *                 shows what it holds and has a cross beside it. On a phone the DS's one "Filters (n)" button and sheet.
 *   DensityControl the three row heights: side by side on a wide screen, one small button with a menu on a laptop, where the
 *                 bar was 160px too wide and pushed Export off the screen
 */
import type { ReactNode } from 'react'
import { Rows3, X } from 'lucide-react'

import { Menu, useNarrow } from '@/design-system/components'
import { GRID_DENSITY_OPTIONS, GridDensityToggle, type GridDensityName } from '@/design-system/grid'
import { FilterBar, chipWords, type FilterDimension } from '@/design-system/patterns'
import { chipName, clearDimension } from '@/design-system/patterns/filterChipsModel'
import { Button, FilterChip } from '@/design-system/primitives'

import styles from './sheetPage.module.css'

export interface NumberChip {
  id: string
  label: string
  /** Null while it is not counted yet: "…", never 0. */
  value: number | null
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'none'
  pressed: boolean
  /** What it means, in words (hover, and after the label for a screen reader). */
  hint?: string
  onPress: () => void
}

export function NumberChips({ chips, label }: { chips: readonly NumberChip[]; label: string }) {
  return (
    <span className={styles.numbers} role="group" aria-label={label}>
      {chips.map((chip) => (
        <FilterChip key={chip.id} size="md" pressed={chip.pressed} onClick={chip.onPress} title={chip.hint}
          count={<b className={styles.number}>{chip.value === null ? '…' : chip.value.toLocaleString('en-GB')}</b>}>
          {chip.tone && chip.tone !== 'none' && <i className={styles.dot} data-tone={chip.tone} aria-hidden />}
          {chip.label}
        </FilterChip>
      ))}
    </span>
  )
}

export function DensityControl({ value, onChange }: { value: GridDensityName; onChange: (next: GridDensityName) => void }) {
  return (
    <>
      <span className={styles.wideOnly}><GridDensityToggle value={value} onChange={onChange} /></span>
      <span className={styles.tightOnly}>
        <Menu
          align="right"
          label={<Rows3 size={14} aria-hidden />}
          selectedId={value}
          triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `Row height: ${GRID_DENSITY_OPTIONS.find((o) => o.value === value)?.label ?? value}`, title: 'Row height' }}
          items={GRID_DENSITY_OPTIONS.map((o) => ({ id: String(o.value), label: o.label, checked: o.value === value, onSelect: () => onChange(o.value as GridDensityName) }))}
        />
      </span>
    </>
  )
}

/** `lead`: what a link narrowed the page to ("3 products from Products"), before the filters, each with its own cross. */
export function FilterChipRow({ dimensions, activeCount, onClear, lead, end }: { dimensions: FilterDimension[]; activeCount: number; onClear: () => void; lead?: ReactNode; end?: ReactNode }) {
  const phone = useNarrow()
  if (phone) {
    return (
      <div className={styles.filters}>
        {lead}
        <FilterBar layout="chips" dimensions={dimensions} activeCount={activeCount} onClear={onClear} />
        <span className={styles.grow} />
        {end}
      </div>
    )
  }
  return (
    <div className={styles.filters}>
      {lead}
      {dimensions.map((dimension) => {
        const on = chipWords(dimension).pressed
        return (
          // One bar per filter: the cross stands right after its own chip, and a chip never moves to another place in the
          // page when it is switched on (its list would close under the person's hand).
          <span key={dimension.key} className={styles.filter} data-on={on || undefined}>
            <FilterBar layout="chips" dimensions={[dimension]} />
            {on && (
              <Button variant="quiet" size="xs" className="icon" aria-label={`Remove the filter ${chipName(dimension)}`} title={`Remove the filter ${chipName(dimension)}`} onClick={() => clearDimension(dimension)}>
                <X size={12} aria-hidden />
              </Button>
            )}
          </span>
        )
      })}
      {activeCount > 0 && <Button variant="link" size="sm" onClick={onClear}>Clear</Button>}
      <span className={styles.grow} />
      {end}
    </div>
  )
}
