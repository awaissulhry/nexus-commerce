'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dayInstant, type Phrase } from '../../../_shared/model'
import type { BillNeed, MadeBy } from '../need-api'
import type { SelfInvoiceKind } from '../api'

export interface BillNeedModel {
  readonly value: BillNeed
  readonly prefix: string
  readonly busy: boolean
  readonly problem: Phrase | null
}

/**
 * On a bill from abroad: it needs a document of our own with the Italian VAT, by which day, and the one next step. Or who else makes it: then one
 * quiet line. A bill that needs none, or has it at the tax office, says nothing. Draws its model; reads nothing.
 */
export function BillNeedView({ model, onMake, onSay, onCustoms }: { readonly model: BillNeedModel; readonly onMake?: (kind: SelfInvoiceKind) => void; readonly onSay?: (by: MadeBy) => void; readonly onCustoms?: (customs: boolean) => void }) {
  const t = useT('self-invoice-need')
  const w = useT('finance-invoices-depth')
  const f = useT('finance')
  const said = ({ key, params }: Phrase) => (key.startsWith('finance-invoices-depth:') ? w(key.slice('finance-invoices-depth:'.length), params) : f(key, params))
  const locale = useLocale()
  const { need, madeBy, may } = model.value
  if (!need)
    return model.value.customs ? (
      <p className="fw-fin-hint">
        {t('customs.said')}{' '}
        {may.say && (
          <Button size="sm" variant="link" disabled={model.busy} onClick={() => onCustoms?.(false)}>
            {t('customs.not')}
          </Button>
        )}
      </p>
    ) : null
  const day = formatDate(dayInstant(need.deadline), { locale })
  if (madeBy === 'ACCOUNTANT' && need.stands === 'NONE')
    return (
      <p className="fw-fin-hint">
        {t('theirs', { day })}{' '}
        {may.say && (
          <Button size="sm" variant="link" disabled={model.busy} onClick={() => onSay?.('US')}>
            {t('ours')}
          </Button>
        )}
      </p>
    )
  const kinds: readonly SelfInvoiceKind[] = need.kind ? [need.kind] : need.eu ? ['TD18', 'TD17'] : ['TD17', 'TD19']
  return (
    <Banner tone={need.state === 'LATE' ? 'danger' : need.state === 'DUE_SOON' ? 'warning' : 'info'} title={t(need.stands === 'NONE' && !need.kind && need.viaCustoms ? 'customs.ask' : need.state === 'LATE' ? 'late' : 'title', { day })}>
      <p>{t(`stands.${need.stands}`)}</p>
      {need.stands === 'NONE' && !need.kind && need.viaCustoms && <p>{t('customs.why')}</p>}
      {model.problem && <p role="alert">{said(model.problem)}</p>}
      <span className="fw-fin-inline">
        {need.stands !== 'NONE' && need.invoiceId && may.make ? (
          <Button size="sm" variant="primary" asChild>
            <a href={`${model.prefix}/finance/invoices/${encodeURIComponent(need.invoiceId)}`}>{t('open')}</a>
          </Button>
        ) : null}
        {need.stands === 'NONE' && may.make
          ? kinds.map((kind) => (
              <Button key={kind} size="sm" variant={need.kind ? 'primary' : undefined} disabled={model.busy} onClick={() => onMake?.(kind)}>
                {need.kind ? t('make', { kind }) : t(kind === 'TD19' && !need.viaCustoms ? 'pick.near' : `pick.${kind}`)}
              </Button>
            ))
          : null}
        {need.stands === 'NONE' && !need.kind && need.viaCustoms && may.say && (
          <Button size="sm" disabled={model.busy} onClick={() => onCustoms?.(true)}>
            {t('customs.go')}
          </Button>
        )}
        {need.stands === 'NONE' && may.say && (
          <Button size="sm" disabled={model.busy} onClick={() => onSay?.('ACCOUNTANT')}>
            {t('accountant')}
          </Button>
        )}
        {!may.make && <span className="fw-fin-hint">{t('ask')}</span>}
      </span>
    </Banner>
  )
}
