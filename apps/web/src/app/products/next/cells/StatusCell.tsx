'use client'

/**
 * The catalog status, changed where it stands: a press opens the three states, a choice shows at once and is saved behind it
 * (with Undo). It is the product's status in Nexus only; no channel changes (`CATALOG_STATUS_HINT`).
 */
import { ChevronDown } from 'lucide-react'
import type { ProductRow } from '../../_types'
import { Menu, type MenuItemDef } from '@/design-system/components'
import { Pill, type Tone } from '@/design-system/primitives'
import { STATUS_WORD, type CatalogStatus } from '../quickChangeModel'
import { useProductCellActions } from './cellActions'
import { SoftValue } from './SoftValue'
import styles from './cells.module.css'

export const STATUS_TONE: Record<string, Tone> = { ACTIVE: 'success', DRAFT: 'neutral', INACTIVE: 'danger' }
const STATUSES = Object.keys(STATUS_WORD) as CatalogStatus[]

export function StatusCell({ row }: { row: ProductRow }) {
  const { setStatus, editHeld } = useProductCellActions()
  const word = STATUS_WORD[row.status as CatalogStatus] ?? row.status
  const pill = <SoftValue id={row.id} value={row.status}><Pill tone={STATUS_TONE[row.status] ?? 'neutral'}>{word}</Pill></SoftValue>
  if (editHeld) return <span title={editHeld}>{pill}</span>
  const under = row.parentId === null ? row.childCount ?? 0 : 0
  const items: MenuItemDef[] = [
    ...(under > 0 ? [{ id: 'reach', heading: true, label: `With its ${under} ${under === 1 ? 'variation' : 'variations'} · Nexus only` }] : [{ id: 'reach', heading: true, label: 'Nexus only · no channel changes' }]),
    ...STATUSES.map((status) => ({ id: status, label: STATUS_WORD[status], checked: status === row.status, onSelect: () => { if (status !== row.status) setStatus(row, status) } })),
  ]
  return (
    <Menu
      label={<>{pill}<ChevronDown size={12} aria-hidden className={styles.hint} /></>}
      items={items}
      selectedId={row.status}
      triggerProps={{ className: styles.press, 'aria-label': `Catalog status of ${row.sku}: ${word}. Change it`, onDoubleClick: (e) => e.stopPropagation() }}
    />
  )
}
