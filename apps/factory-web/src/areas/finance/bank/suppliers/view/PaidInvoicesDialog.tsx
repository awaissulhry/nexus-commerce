'use client'

import { Search } from 'lucide-react'
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { Button, Checkbox, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dayInstant, money } from '../../../_shared/model'
import { DialogFrame } from '../../../_shared/parts'
import { besideSum, shownInvoices, sumOf, type PaidInvoicesModel } from '../model'

export interface PaidInvoicesActions {
  onSearch?: (q: string) => void
  onTick?: (id: string) => void
  onAllTheSame?: (on: boolean) => void
  onLockReason?: (text: string) => void
  onRetry?: () => void
  onSubmit?: () => void
  onClose?: () => void
}

/** Which invoices of a supplier did this transfer pay: ticks, and their sum beside the line's. Fetches nothing. */
export function PaidInvoicesDialog({ model, actions }: { readonly model: PaidInvoicesModel; readonly actions?: PaidInvoicesActions }) {
  const t = useT('finance-bank')
  const locale = useLocale()
  const { line } = model
  const rows = shownInvoices(model)
  const picked = (model.rows ?? []).filter((row) => model.ticked.includes(row.id))
  const sum = sumOf(picked)
  const beside = besideSum(line, sum)
  const amount = (minor: number) => money(minor, line.currency, locale)
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const waits = picked.filter((row) => !row.yes).length
  const held = model.busy ? t('held.busy') : picked.length === 0 ? t('paidInvoices.held.none') : beside !== 'FITS' && !model.allTheSame ? t('paidInvoices.held.differs') : model.lockAsked && model.lockReason.trim() === '' ? t('held.lockReason') : null
  return (
    <DialogFrame
      title={t('paidInvoices.title')}
      held={held}
      go={() => actions?.onSubmit?.()}
      goLabel={model.busy ? t('common.working') : t('paidInvoices.go', { count: Math.max(1, picked.length) })}
      onClose={() => actions?.onClose?.()}
      problem={model.problems && model.problems.length > 0 ? { key: `finance-bank:${model.problems[0]!.key}`, params: model.problems[0]!.params } : null}
      size="lg"
    >
      <KeyValue
        dense
        labelCase="sentence"
        columns={2}
        items={[
          { label: t('panel.booked'), value: day(line.bookedOn) },
          { label: t('panel.amount'), value: amount(Math.abs(line.amount ?? 0)) },
          { label: t('panel.reference'), value: line.referenceText ?? '—' },
          { label: t('panel.payee'), value: line.counterpartyName ?? '—' },
        ]}
      />
      {picked.length === 0 && (
        <Field label={t('paidInvoices.find')}>
          <Input type="search" leadingIcon={<Search size={13} aria-hidden />} value={model.q} onChange={(event) => actions?.onSearch?.(event.target.value)} autoComplete="off" />
        </Field>
      )}
      {model.problem ? (
        <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
      ) : model.rows === null ? (
        <p className="fw-bank-muted" role="status">
          <Spinner size={14} /> {t('paidInvoices.reading')}
        </p>
      ) : rows.length === 0 ? (
        <p className="fw-bank-muted">{t('paidInvoices.empty')}</p>
      ) : (
        <ul className="fw-bank-rows fw-bank-pay-rows" aria-label={t('paidInvoices.list')}>
          {rows.map((row) => (
            <li key={row.id} className="fw-bank-row">
              <Checkbox
                checked={model.ticked.includes(row.id)}
                onChange={() => actions?.onTick?.(row.id)}
                label={
                  <span className="fw-bank-cell">
                    <span>
                      {row.supplier.name} · {row.number}
                    </span>
                    <span className="fw-bank-sub">{[t('paidInvoices.of', { day: day(row.issueDate) }), row.yes ? null : t('paidInvoices.waits')].filter(Boolean).join(' · ')}</span>
                  </span>
                }
              />
              <b className="fw-bank-num">{amount(row.asks ?? 0)}</b>
            </li>
          ))}
        </ul>
      )}
      {picked.length > 0 && (
        <p className="fw-bank-inline" aria-live="polite">
          <b>{t('paidInvoices.sum', { count: picked.length, sum: amount(sum) })}</b>
          <Pill tone={beside === 'FITS' ? 'success' : 'warning'}>
            {beside === 'FITS' ? t('paidInvoices.fits') : t(beside === 'MORE' ? 'paidInvoices.left' : 'paidInvoices.over', { amount: amount(Math.abs(Math.abs(line.amount ?? 0) - sum)) })}
          </Pill>
        </p>
      )}
      {picked.length > 0 && beside !== 'FITS' && (
        <Banner tone="warning" title={t(`paidInvoices.${beside === 'MORE' ? 'moreAsk' : 'lessAsk'}`)}>
          <Checkbox checked={model.allTheSame} onChange={(event) => actions?.onAllTheSame?.(event.target.checked)} label={t('paidInvoices.same', { count: picked.length })} />
        </Banner>
      )}
      {picked.length > 0 && beside === 'FITS' && waits > 0 && <p className="fw-bank-muted">{t('paidInvoices.waitsNote', { count: waits })}</p>}
      {model.lockAsked && (
        <Field label={t('period.reason')} hint={t('period.softAsk')}>
          <Input value={model.lockReason} onChange={(event) => actions?.onLockReason?.(event.target.value)} maxLength={500} />
        </Field>
      )}
    </DialogFrame>
  )
}
