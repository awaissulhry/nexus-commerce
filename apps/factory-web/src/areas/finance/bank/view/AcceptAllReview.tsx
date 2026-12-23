'use client'

import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { ReviewChangesModal } from '../../../../lib/i18n/ds-parts'
import { dayInstant, knownName, money } from '../../_shared/model'
import type { Accepted, BankLine, BankMatch, LeftOut } from '../api'
import { recordsPayment, type Phrase } from '../model'

/** "Accept all High" (design sec:match, ReviewChangesModal): the container keeps it. */
export interface ReviewModel {
  readonly entries: ReadonlyArray<{ readonly line: BankLine; readonly match: BankMatch }>
  /** More sure matches wait than one acceptance takes (50): said in the summary. */
  readonly more: boolean
  readonly phase: 'ready' | 'saving' | 'done'
  /** What each did, after Save. */
  readonly done?: readonly Accepted[]
  /** Suppliers' lines that need a word first: not accepted. */
  readonly left?: readonly LeftOut[]
  /** After Save: accepted all (the API accepts all or none), or the refusal in words. */
  readonly problems: readonly Phrase[] | null
}

/**
 * Accept all High (design sec:match "Accept all High (ReviewChangesModal)"): one row per line — the line (day, payer,
 * amount with the price grain) → the customer and the invoices it pays, the reasons in words — and ONE Save that counts
 * them ("Accept 4 matches"); the API accepts all of them or none (each records its payment and places it). Done says how
 * many; a refusal says why and nothing was accepted.
 */
export function AcceptAllReview({ model, price, paysSuppliers, actions }: { model: ReviewModel; price: boolean; /** This person may pay suppliers: an accepted line pays the invoice it names. */ paysSuppliers: boolean; actions?: { onSave: () => void; onClose: () => void } }) {
  const t = useT('finance-bank')
  const locale = useLocale()
  const changes = model.entries.map(({ line, match }) => ({
    id: match.id,
    where: `${formatDate(dayInstant(line.bookedOn), { locale })} · ${line.counterpartyName ?? line.referenceText ?? '—'}${price && line.amount !== undefined ? ` · ${money(line.amount, line.currency, locale)}` : ''}`,
    what: t('review.what'),
    now: t('review.now'),
    next: `${knownName(match.party)} · ${match.items.map((item) => item.number ?? '—').join(', ') || (match.supplierInvoice?.number ?? match.payment?.externalRef ?? '—')}`,
    note: `${t(`confidence.${match.confidence}`)}: ${match.reasons.map((reason) => t(`reason.${reason.code}`)).join(' · ')}${recordsPayment(line, match) ? ` · ${t('review.records')}` : ''}${match.supplierInvoice ? ` · ${t(match.supplierInvoice.status === 'APPROVED' ? (paysSuppliers ? 'review.pays' : 'review.paysOther') : match.supplierInvoice.status === 'PAID' ? 'review.paysBefore' : 'review.paysLater')}` : ''}`,
  }))
  // Before the press: how many customers' payments it writes, and how many suppliers' invoices it pays.
  const customers = model.entries.filter(({ line, match }) => recordsPayment(line, match)).length
  const suppliers = paysSuppliers ? model.entries.filter(({ match }) => match.supplierInvoice?.status === 'APPROVED').length : 0
  const summary = [
    model.more ? t('review.summaryMore', { count: changes.length }) : null,
    customers > 0 ? t('review.willRecord', { count: customers }) : null,
    suppliers > 0 ? t('review.willPay', { count: suppliers }) : null,
    t('review.nothingGoes'),
  ].filter(Boolean).join(' ')
  // What each line did, in its own row: accepted, paid with it, or left out with why.
  const wordOf = (matchId: string): { ok: boolean; words: string } => {
    if (model.problems) return { ok: false, words: model.problems.map((entry) => t(entry.key, entry.params)).join(' ') }
    const out = model.left?.find((entry) => entry.matchId === matchId)
    if (out) return { ok: false, words: t(`leftOut.${out.why}`, { number: out.number }) }
    return { ok: true, words: t(model.done?.find((entry) => entry.matchId === matchId)?.supplierInvoice === 'PAID' ? 'review.acceptedPaid' : 'review.accepted') }
  }
  const results = model.phase === 'done' ? Object.fromEntries(model.entries.map(({ match }) => [match.id, wordOf(match.id)])) : {}
  return (
    <ReviewChangesModal
      open
      onClose={() => actions?.onClose()}
      changes={changes}
      state={model.phase === 'done' ? { phase: 'done', results } : model.phase === 'saving' ? { phase: 'saving' } : { phase: 'ready' }}
      title={t('review.title', { count: changes.length })}
      summary={summary}
      saveLabel={t('review.save', { count: changes.length })}
      doneVerb={t('review.doneVerb')}
      onSave={() => actions?.onSave()}
      size="xl"
    />
  )
}
