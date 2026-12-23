'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Select } from '@nexus/ui/primitives'
import Link from 'next/link'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { InvoiceClaims } from '../api'
import { money } from '../../../_shared/model'
import { claimSum, claimWords, keptWords, type ClaimSum } from '../words'

export interface ClaimsNoteModel {
  readonly prefix: string
  readonly kind: 'INVOICE' | 'CREDIT_NOTE'
  readonly currency: string
  readonly claims: InvoiceClaims
  readonly busy: boolean
  readonly problem: string | null
}

/**
 * Broken goods beside the paper that asks for them, or gives the money back. An invoice names the open claims of its order before anybody says
 * yes to it; a credit note asks which claim it is for, the one that fits picked already. Fetches nothing.
 */
export function ClaimsNote({ model, onSettle }: { readonly model: ClaimsNoteModel; readonly onSettle?: (claimId: string) => void }) {
  const t = useT('finance-payables')
  const locale = useLocale()
  const { beside, mayBeFor, kept, may } = model.claims
  const [picked, setPicked] = useState<string | null>(null)
  const sum = (claim: ClaimSum) => claimSum(claim, model.currency, locale, t)
  const link = (claim: { readonly id: string; readonly number: string }) => (
    <Link className="fw-fin-link" href={`${model.prefix}/purchasing/claims/${claim.id}`}>
      {t('claims.open', { number: claim.number })}
    </Link>
  )
  if (model.kind === 'INVOICE') {
    if (beside.length === 0 && kept.length === 0) return null
    if (beside.length === 0)
      return (
        <Banner tone="info" title={t('claims.keptTitle')}>
          <ul className="fw-fpy-list">
            {kept.map((row) => (
              <li key={row.claim.id}>
                {row.amount === undefined ? t('claims.keptForPlain', { number: row.claim.number }) : t('claims.keptFor', { number: row.claim.number, amount: money(row.amount, row.currency, locale) })} {link(row.claim)}{' '}
                <Link className="fw-fin-link" href={`${model.prefix}/finance/payables`}>
                  {t('claims.keptWhere')}
                </Link>
              </li>
            ))}
          </ul>
        </Banner>
      )
    return (
      <Banner tone="warning" title={t('claims.title')}>
        <ul className="fw-fpy-list">
          {beside.map((claim) => (
            <li key={claim.id}>
              {claimWords(claim, model.currency, locale, t)} {link(claim)}
            </li>
          ))}
        </ul>
      </Banner>
    )
  }
  const first = mayBeFor.find((claim) => claim.id === picked) ?? mayBeFor[0]
  if (!first) return null
  return (
    <Banner
      tone={first.fits ? 'info' : 'neutral'}
      title={t('claims.isIt', { number: first.number })}
      action={
        may ? (
          <Button size="sm" variant={first.fits ? 'primary' : 'secondary'} heldReason={model.busy ? t('held.busy') : null} aria-busy={model.busy || undefined} onClick={() => onSettle?.(first.id)}>
            <Check size={14} aria-hidden /> {t('claims.yes', { number: first.number })}
          </Button>
        ) : undefined
      }
    >
      <div className="fw-fpy-stack">
        <span>
          {[first.kept ? keptWords(first.kept, model.currency, locale, t) : t(first.fits ? 'claims.fits' : 'claims.differs', { amount: sum(first) ?? '—' }), first.sameThing && !first.kept ? t('claims.sameOrder') : null, may ? t('claims.closes') : t('claims.askWho')].filter(Boolean).join(' ')} {link(first)}
        </span>
        {may && mayBeFor.length > 1 && (
          <Select size="sm" aria-label={t('claims.which')} value={first.id} onChange={(event) => setPicked(event.target.value)}>
            {mayBeFor.map((claim) => (
              <option key={claim.id} value={claim.id}>
                {[claim.number, sum(claim)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </Select>
        )}
        {model.problem && <p role="alert">{t(model.problem)}</p>}
      </div>
    </Banner>
  )
}
