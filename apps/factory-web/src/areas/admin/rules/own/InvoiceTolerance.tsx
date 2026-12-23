'use client'

import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { currencyPlaces } from '../../../../lib/i18n/format'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useStepUp } from '../../shared/step-up'
import { StepUp } from '../../shared/view/parts'
import { NS } from '../model'
import { readInvoiceLimits, saveInvoiceLimits, type InvoicesRead } from './api'
import { invoicesChanged, invoicesDraft, invoicesProblems, type InvoicesDraft } from './model'
import { OwnCard } from './OwnCard'
import { useOwnCard, type OwnCard as Card } from './use-own-card'

/** What a supplier's invoice may ask more than the order before somebody has to say yes. The sum is a cost: only for who sees costs. */
export function InvoiceTolerance({ companyId, currency = null }: { readonly companyId: string; readonly currency?: string | null }) {
  const places = currency === null ? null : currencyPlaces(currency)
  // A limit that goes up asks for a fresh code: whoever keeps the limits may be the one who pays the invoice.
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(useOfficeApi())
  const card = useOwnCard<InvoicesRead, InvoicesDraft>({ load: (api) => readInvoiceLimits(api, companyId), draftOf: (read) => invoicesDraft(read, places), write: (api, read, draft, key) => guard('stepUp.sentence.default', () => saveInvoiceLimits(api, companyId, read, invoicesChanged(invoicesDraft(read, places), draft, places), key)) })
  return (
    <>
      <InvoiceToleranceView card={card} currency={currency} />
      <StepUp model={stepUp} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} />
    </>
  )
}

export function InvoiceToleranceView({ card, currency }: { readonly card: Card<InvoicesRead, InvoicesDraft>; readonly currency: string | null }) {
  const t = useT(NS)
  const f = useT('find')
  const { draft, read } = card
  const may = read?.mayManage ?? false
  const problems = draft ? invoicesProblems(draft, currency === null ? null : currencyPlaces(currency)) : {}
  return (
    <OwnCard id="invoices" ready={draft !== null} failed={card.failed} count={card.count} wrong={Object.keys(problems).length > 0} busy={card.busy} saved={card.saved} problem={card.problem} onSave={card.save} onDiscard={card.discard}>
      {draft && (
        <>
          <Field label={f('setting.invoiceQuantity')} error={problems.quantity ? t(problems.quantity) : undefined}>
            <Input inputMode="decimal" suffix="%" value={draft.quantity} readOnly={!may} onChange={(event) => card.set({ quantity: event.target.value })} />
          </Field>
          <Field label={f('setting.invoicePrice')} error={problems.price ? t(problems.price) : undefined}>
            <Input inputMode="decimal" suffix="%" value={draft.price} readOnly={!may} onChange={(event) => card.set({ price: event.target.value })} />
          </Field>
          {draft.amount !== null && currency !== null && (
            <Field label={t('own.invoices.amount')} hint={t('own.invoices.amountHint', { currency })} error={problems.amount ? t(problems.amount) : undefined}>
              <Input inputMode="decimal" suffix={currency} value={draft.amount} readOnly={!may} onChange={(event) => card.set({ amount: event.target.value })} />
            </Field>
          )}
        </>
      )}
    </OwnCard>
  )
}
