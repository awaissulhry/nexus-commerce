'use client'

import { useState } from 'react'
import { Check, Undo2, X } from 'lucide-react'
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
 * yes to it; a credit note asks which claim it is for, the one that fits picked already, and says which one it is for, with the way back. Who may not
 * say it reads who can. Fetches nothing.
 */
export function ClaimsNote({ model, onSettle, onNot }: { readonly model: ClaimsNoteModel; readonly onSettle?: (claimId: string) => void; readonly onNot?: (claim: { readonly id: string; readonly number: string }) => void }) {
  const t = useT('finance-payables')
  const locale = useLocale()
  const { beside, mayBeFor, kept, may, tied, ask } = model.claims
  const held = model.busy ? t('held.busy') : null
  const failed = model.problem && <p role="alert">{t(model.problem)}</p>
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
  if (tied)
    return (
      <Banner
        tone="info"
        title={t('claims.tied', { number: tied.number })}
        action={
          tied.may ? (
            <Button size="sm" heldReason={held} aria-busy={model.busy || undefined} onClick={() => onNot?.(tied)}>
              <Undo2 size={14} aria-hidden /> {t('claims.notThis')}
            </Button>
          ) : undefined
        }
      >
        <div className="fw-fpy-stack">
          <span>
            {tied.byItself ? `${t('claims.byItself')} ` : ''}
            {link(tied)}
          </span>
          {failed}
        </div>
      </Banner>
    )
  // Who can say it, by name; nobody of the office may do both: the owner gives the right.
  const who = ask && ask.who.length > 0 ? t('claims.askWho', { names: ask.who.join(', ') }) : t('claims.askNobody')
  const first = mayBeFor.find((claim) => claim.id === picked) ?? mayBeFor[0]
  if (!first)
    return ask ? (
      <Banner tone="info" title={t('claims.mayBe', { number: ask.claims.map((claim) => claim.number).join(', ') })}>
        {who}
      </Banner>
    ) : null
  const says = [first.kept ? keptWords(first.kept, model.currency, locale, t) : t(first.fits ? 'claims.fits' : 'claims.differs', { amount: sum(first) ?? '—' }), first.sameThing && !first.kept ? t('claims.sameOrder') : null, may ? t('claims.closes') : who]
  return (
    <Banner
      tone={first.fits && !first.saidNo ? 'info' : 'neutral'}
      title={t(first.saidNo ? 'claims.saidNo' : 'claims.isIt', { number: first.number })}
      action={
        may ? (
          <span className="fw-fpy-inline">
            <Button size="sm" variant={first.fits && !first.saidNo ? 'primary' : 'secondary'} heldReason={held} aria-busy={model.busy || undefined} onClick={() => onSettle?.(first.id)}>
              <Check size={14} aria-hidden /> {t('claims.yes', { number: first.number })}
            </Button>
            {!first.saidNo && (
              <Button size="sm" heldReason={held} onClick={() => onNot?.(first)}>
                <X size={14} aria-hidden /> {t('claims.no')}
              </Button>
            )}
          </span>
        ) : undefined
      }
    >
      <div className="fw-fpy-stack">
        <span>{says.filter(Boolean).join(' ')}</span>
        {may && mayBeFor.length > 1 && (
          <Select size="sm" aria-label={t('claims.which')} value={first.id} onChange={(event) => setPicked(event.target.value)}>
            {mayBeFor.map((claim) => (
              <option key={claim.id} value={claim.id}>
                {[claim.number, sum(claim)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </Select>
        )}
        {failed}
      </div>
    </Banner>
  )
}
