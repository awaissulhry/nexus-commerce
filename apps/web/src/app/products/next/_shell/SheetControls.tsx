'use client'

/**
 * The controls above a sheet, the same on Products and Listings (2026-12-24; the filters are `@/app/_shared/filter-bar`):
 *
 *   NumberChips   the numbers that filter ("Active 35", "Out of stock 7"): one press narrows, a second one lets go
 *   DensityControl the three row heights: side by side on a wide screen, one small button with a menu on a laptop, where the
 *                 bar was 160px too wide and pushed Export off the screen
 */
import { Rows3 } from 'lucide-react'

import { Menu } from '@/design-system/components'
import { GRID_DENSITY_OPTIONS, GridDensityToggle, type GridDensityName } from '@/design-system/grid'
import { FilterChip } from '@/design-system/primitives'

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
