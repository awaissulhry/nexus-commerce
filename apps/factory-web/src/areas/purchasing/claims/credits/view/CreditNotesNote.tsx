'use client'

import { useState } from 'react'
import { Check, Undo2, X } from 'lucide-react'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button, Select } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dayAt, money } from '../../../../_shared/buying/model'
import type { ClaimCredits } from '../api'

type Credit = { readonly id: string; readonly number: string; readonly version: number }
export interface CreditNotesNoteModel {
  readonly prefix: string
  readonly status: string
  readonly currency: string
  readonly credits: ClaimCredits
  readonly busy: boolean
  readonly problem: string | null
}

/**
 * Which credit note of the supplier settles this claim. Said with a yes or a no by who looks after claims; the one that fits is picked already. Once it
 * is said, by a person or by the app itself, one press takes it back. A closed claim asks only when one fits it. Fetches nothing.
 */
export function CreditNotesNote({ model, onYes, onNo }: { readonly model: CreditNotesNoteModel; readonly onYes?: (credit: Credit) => void; readonly onNo?: (credit: Credit) => void }) {
  const t = useT('purchasing-claims')
  const locale = useLocale()
  const [picked, setPicked] = useState<string | null>(null)
  const { tied, mayBe, may } = model.credits
  const held = model.busy ? t('held.busy') : null
  const failed = model.problem && <p role="alert">{t(model.problem)}</p>
  const open = (credit: Credit) => (
    <Link className="fw-by-link" href={`${model.prefix}/finance/payables/${credit.id}`}>
      {t('credit.ask.open', { number: credit.number })}
    </Link>
  )
  if (tied.length > 0)
    return (
      <>
        {tied.map((credit) => (
          <Banner
            key={credit.id}
            tone="info"
            title={t('credit.ask.tied', { number: credit.number })}
            action={
              may ? (
                <Button size="sm" heldReason={held} aria-busy={model.busy || undefined} onClick={() => onNo?.(credit)}>
                  <Undo2 size={14} aria-hidden /> {t('credit.ask.notThis')}
                </Button>
              ) : undefined
            }
          >
            <div className="fw-by-stack">
              <span>
                {credit.byItself ? `${t('credit.ask.byItself')} ` : ''}
                {open(credit)}
              </span>
              {failed}
            </div>
          </Banner>
        ))}
      </>
    )
  const first = mayBe.find((credit) => credit.id === picked) ?? mayBe[0]
  if (!first || (model.status !== 'ACCEPTED' && !first.fits && !first.sameThing)) return null
  const sum = (credit: ClaimCredits['mayBe'][number]) => (credit.gross === undefined ? null : money(credit.gross, model.currency, locale))
  const says = [sum(first) ? t('credit.ask.sum', { amount: sum(first)! }) : null, first.fits ? t('credit.ask.fits') : null, first.sameThing ? t('credit.ask.sameOrder') : null, may ? t(model.status === 'ACCEPTED' ? 'credit.ask.closes' : 'credit.ask.staysClosed') : t('credit.ask.who')]
  return (
    <Banner
      tone={first.fits && !first.saidNo ? 'info' : 'neutral'}
      title={t(first.saidNo ? 'credit.ask.saidNo' : 'credit.ask.isIt', { number: first.number })}
      action={
        may ? (
          <span className="fw-by-inline">
            <Button size="sm" variant={first.fits && !first.saidNo ? 'primary' : 'secondary'} heldReason={held} aria-busy={model.busy || undefined} onClick={() => onYes?.(first)}>
              <Check size={14} aria-hidden /> {t('credit.ask.yes', { number: first.number })}
            </Button>
            {!first.saidNo && (
              <Button size="sm" heldReason={held} onClick={() => onNo?.(first)}>
                <X size={14} aria-hidden /> {t('credit.ask.no')}
              </Button>
            )}
          </span>
        ) : undefined
      }
    >
      <div className="fw-by-stack">
        <span>
          {says.filter(Boolean).join(' ')} {open(first)}
        </span>
        {may && mayBe.length > 1 && (
          <Select size="sm" aria-label={t('credit.ask.which')} value={first.id} onChange={(event) => setPicked(event.target.value)}>
            {mayBe.map((credit) => (
              <option key={credit.id} value={credit.id}>
                {[credit.number, formatDate(dayAt(credit.issueDate), { locale }), sum(credit)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </Select>
        )}
        {failed}
      </div>
    </Banner>
  )
}
