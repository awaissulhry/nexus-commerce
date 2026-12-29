'use client'

import type { ReactNode } from 'react'
import { STANDARD_VAT_RATE } from '@nexus/factory-domain/tax/vat-rates'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { money } from '../../../finance/_shared/model'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { OrderVat } from '../api'
import { reasonHeld, type VatSaid } from '../model'
import { MonthReason } from './MonthReason'

export interface VatCheckModel {
  readonly vat: OrderVat
  readonly busy: 'check' | 'invoice' | null
  /** What the last press brought, or why it did not go. */
  readonly said: VatSaid | null
  readonly customerHref: string | null
  /** The month of today is closed: why the invoice goes there all the same; null: nobody asked. */
  readonly reason?: string | null
}
export interface VatCheckActions {
  readonly onCheck?: () => void
  readonly onInvoice?: () => void
  readonly onReason?: (reason: string) => void
}

/** The order says VAT 0 and nothing proves it now: why, and both ways on, one press each. Fetches nothing. */
export function VatCheckView({ model, actions, children }: { readonly model: VatCheckModel; readonly actions?: VatCheckActions; readonly children?: ReactNode }) {
  const t = useT('vat-check')
  const locale = useLocale()
  const { vat, busy, said } = model
  if (!vat.words && !said) return null
  const sum = vat.waiting.length > 0 && vat.waiting.every((row) => row.amount !== undefined) ? money(vat.waiting.reduce((total, row) => total + row.amount!, 0), vat.waiting[0]!.currency, locale) : null
  const nobody = !vat.may.check && !vat.may.invoice
  return (
    <Banner tone={said?.tone ?? 'warning'} title={said ? t(said.key, said.params) : t(vat.waiting.length > 0 ? 'titleWaits' : 'title')}>
      {vat.words && <p>{locale === 'it' ? vat.words.it : vat.words.en}</p>}
      {vat.words && sum && <p>{t('waits', { amount: sum })}</p>}
      {vat.words && vat.may.invoice && typeof model.reason === 'string' && <MonthReason value={model.reason} busy={busy !== null} onChange={actions?.onReason} onEnter={actions?.onInvoice} />}
      {vat.words && (
        <div className="fw-fin-inline">
          {vat.may.check && (
            <Button size="sm" variant={vat.stand === 'NOT_CHECKED' ? 'primary' : undefined} disabled={busy !== null} aria-busy={busy === 'check' || undefined} onClick={actions?.onCheck}>
              {t(busy === 'check' ? 'checking' : 'check')}
            </Button>
          )}
          {vat.may.invoice && (
            <Button size="sm" disabled={busy !== null} heldReason={reasonHeld(model.reason ?? null) ? t('reason.need') : null} aria-busy={busy === 'invoice' || undefined} onClick={actions?.onInvoice}>
              {t('invoice', { rate: STANDARD_VAT_RATE })}
            </Button>
          )}
          {model.customerHref && (vat.stand === 'NOT_VALID' || vat.stand === 'CHANGED') && <a href={model.customerHref}>{t('customer')}</a>}
          {nobody && <span>{t('ask')}</span>}
        </div>
      )}
      {vat.words && vat.may.invoice && <p>{t('final')}</p>}
      {children}
    </Banner>
  )
}
