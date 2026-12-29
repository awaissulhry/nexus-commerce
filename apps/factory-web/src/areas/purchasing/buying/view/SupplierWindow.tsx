'use client'

import { Truck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { SupplierOption } from '../../../_shared/buying/api'
import { useBuyingWords } from '../words'
import { NewSupplier } from './NewSupplier'
import '../buying-now.css'

export interface SupplierPick {
  readonly names: readonly string[]
  readonly q: string
  readonly found: readonly SupplierOption[]
  /** Write the supplier on the material, so the app buys there next time. */
  readonly remember: boolean
  readonly mayRemember: boolean
  /** The office's address, for who writes down new suppliers; null: they may not. */
  readonly addAt: string | null
  readonly busy: boolean
  readonly failed: boolean
}

/** "Pick a supplier…": one press on the name opens the order with it. View only. */
export function SupplierWindow({ model, onFind, onRemember, onPick, onClose }: { readonly model: SupplierPick; readonly onFind: (q: string) => void; readonly onRemember: (on: boolean) => void; readonly onPick: (supplier: SupplierOption) => void; readonly onClose: () => void }) {
  const t = useBuyingWords()
  return (
    <WindowShell open onClose={onClose} width={520} icon={Truck} tone="violet" title={t('supplierWindow.title')} subtitle={[model.names.slice(0, 2).join(', '), model.names.length > 2 ? t('andMore', { count: model.names.length - 2 }) : null].filter(Boolean).join(' ')}>
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t('supplierWindow.failed')} /> : null}
        <Field label={t('window.from')}>
          <Input type="search" autoFocus value={model.q} placeholder={t('window.fromType')} onChange={(event) => onFind(event.target.value)} />
        </Field>
        <ul className="fw-bn-picks">
          {model.found.map((supplier) => (
            <li key={supplier.id}>
              <Button block heldReason={model.busy ? t('window.busy') : null} onClick={() => onPick(supplier)}>
                {supplier.tradeName ?? supplier.legalName}
              </Button>
            </li>
          ))}
        </ul>
        {model.found.length === 0 && model.q ? <p className="fw-bn-hint">{t('window.nobody')}</p> : null}
        {model.addAt !== null ? <NewSupplier prefix={model.addAt} /> : null}
        {model.mayRemember ? <Checkbox label={t('supplierWindow.remember')} checked={model.remember} onChange={() => onRemember(!model.remember)} /> : null}
      </div>
    </WindowShell>
  )
}
