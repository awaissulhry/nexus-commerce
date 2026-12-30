'use client'

import type { ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { dayInstant, money, type FinanceAbilities } from '../../../finance/_shared/model'
import { reasonHeld, type VatSaid } from '../../vat-check/model'
import { MonthReason } from '../../vat-check/view/MonthReason'
import type { DepositWait } from '../api'
import { monthClosed, untilWords, waitSaid } from '../model'

export interface InvoiceWaitsModel {
  readonly wait: DepositWait
  readonly prefix: string
  readonly can: Pick<FinanceAbilities, 'viewParties' | 'manageCompanies'>
  readonly busy: boolean
  /** What the last press brought, or why it did not go. */
  readonly said: VatSaid | null
  /** The month of today is closed: why it goes there all the same; null: nobody asked. */
  readonly reason?: string | null
}

/** A paid deposit whose invoice is not made: why, by which day it must go, and the one place that cures it. Fetches nothing. */
export function InvoiceWaitsView({ model, onMake, onReason, children }: { readonly model: InvoiceWaitsModel; readonly onMake?: () => void; readonly onReason?: (reason: string) => void; readonly children?: ReactNode }) {
  const t = useT('invoice-waits')
  const f = useT('finance')
  const d = useT('finance-desk')
  const v = useT('vat-check')
  const locale = useLocale()
  const { wait, said } = model
  const words = waitSaid(wait, model)
  const until = untilWords(wait, formatDate(dayInstant(wait.until), { locale }))
  return (
    <Banner tone={said?.tone ?? (words.late ? 'danger' : 'warning')} title={wait.amount === undefined ? t('titlePlain') : t('title', { amount: money(wait.amount, wait.currency, locale) })}>
      {said && <p role="status">{v(said.key, said.params)}</p>}
      {words.whys.length === 0 ? <p>{t(monthClosed(wait) ? 'closed' : 'notMade')}</p> : words.whys.map((why) => <p key={why.key}>{f(why.key, why.params)}</p>)}
      <p>{t(until.key, until.params)}</p>
      {words.next === 'press' && typeof model.reason === 'string' && <MonthReason value={model.reason} busy={model.busy} onChange={onReason} onEnter={onMake} />}
      <div className="fw-fin-inline">
        {words.cures.map((cure, index) => (
          <Button key={cure.href} size="sm" variant={index === 0 ? 'primary' : undefined} asChild>
            <a href={cure.href}>{d(cure.key)}</a>
          </Button>
        ))}
        {words.next === 'press' && (
          <Button size="sm" variant={words.cures.length > 0 ? undefined : 'primary'} disabled={model.busy} heldReason={reasonHeld(model.reason ?? null) ? v('reason.need') : null} aria-busy={model.busy || undefined} onClick={onMake}>
            {t('make')}
          </Button>
        )}
      </div>
      <p>{t(`next.${words.next}`)}</p>
      {children}
    </Banner>
  )
}
