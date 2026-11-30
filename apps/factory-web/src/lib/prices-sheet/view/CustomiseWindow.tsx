'use client'

import { SlidersHorizontal } from 'lucide-react'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import type { Translate } from '../../i18n/messages'
import { OPTIONAL_COLUMNS, type PriceColumn, type PricesDoor } from '../model'

/**
 * owr-s4-4 step 4.1 — the sheet's Customise (the toolbar's button, prototype sheetbar "Customise": "Here you pick the columns you want to
 * see."): one box per column a person may hide; the order's subject, the two prices and "Equal?" always stay. Kept on this device.
 */
export function CustomiseWindow({ door, hidden, t, onChange, onClose }: { door: PricesDoor; hidden: ReadonlySet<PriceColumn>; t: Translate; onChange: (column: PriceColumn, shown: boolean) => void; onClose: () => void }) {
  const columns = OPTIONAL_COLUMNS.filter((column) => door === 'office' || column !== 'customer')
  return (
    <Modal open size="sm" icon={SlidersHorizontal} tone="violet" onClose={onClose} title={t('customise.title')} subtitle={t('customise.sub')} footer={<Button onClick={onClose}>{t('win.close')}</Button>}>
      <div className="fw-prs-custom">
        {columns.map((column) => (
          <Checkbox key={column} checked={!hidden.has(column)} onChange={(event) => onChange(column, event.target.checked)} label={t(`col.${column}.${door}`)} />
        ))}
      </div>
    </Modal>
  )
}
