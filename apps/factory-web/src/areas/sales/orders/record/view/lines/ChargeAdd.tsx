'use client'

import type { KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import { useFlowWords } from '../../flow-words'
import { CHARGE_LABEL_MAX, currencyMarkOf, type AddChargeActions, type AddChargeModel } from '../../lines-charge'

/**
 * owr-s2-9w G3 (walk 42; prototype rec.js:382 `.chgadd`, v2.css:905) — the row under the charges in Lines › Charges, for who may add one
 * (the price grain and the amendment's own rule: lines-charge.ts): what the charge is for ("For example: rush fee") · the order's
 * currency mark beside the amount ("€ 0") · "+ Add a charge"; Enter in either box adds too. The row's own check says the design's words
 * under it. Draws its props; fetches nothing (the page's add-charge hook holds the row, the container passes it).
 */
export function ChargeAdd({ order, model, actions }: { readonly order: Order; readonly model: AddChargeModel; readonly actions?: AddChargeActions }) {
  const f = useFlowWords()
  const t = useT('orders')
  const locale = useLocale()
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    actions?.onAdd()
  }
  return (
    <>
      <div className="fw-lt-chgadd">
        <Input size="sm" value={model.draft.label} maxLength={CHARGE_LABEL_MAX} placeholder={f('owr.charge.labelHint')} aria-label={f('owr.charge.label')} onChange={(event) => actions?.onDraft({ label: event.target.value })} onKeyDown={enter} />
        <Input size="sm" className="fw-money-input" fieldClassName="fw-lt-chgadd-amt" prefix={currencyMarkOf(order.currency, locale)} affix="outside" inputMode="decimal" value={model.draft.amount} placeholder={f('owr.charge.amountHint')} aria-label={f('owr.charge.amount')} onChange={(event) => actions?.onDraft({ amount: event.target.value })} onKeyDown={enter} />
        <Button size="sm" variant="secondary" heldReason={model.saving ? t('held.busy') : null} onClick={() => actions?.onAdd()}>
          <Plus size={14} aria-hidden /> {f('owr.charge.add')}
        </Button>
      </div>
      {model.problem ? (
        <p className="fw-lt-chgadd-problem" role="alert">
          {f(model.problem.key, model.problem.params)}
        </p>
      ) : null}
    </>
  )
}
