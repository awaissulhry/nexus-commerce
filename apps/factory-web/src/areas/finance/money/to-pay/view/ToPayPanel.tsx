'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, FileText } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { useUnitWords } from '../../../../../lib/record-sections/Kit'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dayInstant, money, unitPrice } from '../../../_shared/model'
import type { InvoiceMatch, SupplierInvoice } from '../../../payables/api'
import { claimWords } from '../../../payables/claims/words'
import { invoiceHref, refusalPhrase, type PayablesCan } from '../../../payables/model'
import type { ToPayRow } from '../api'

export interface ToPayPanelActions {
  onClose?: () => void
  onRetry?: () => void
  /** `knows`: the first invoice of a supplier they added themself, and nobody else may say yes: they know them. */
  onYes?: (knows: boolean) => void
  onTake?: (matchId: string, note: string) => void
  onNo?: (reason: string) => void
}

/** Why a yes waits, in this page's own words; another reason has the invoice's own. */
const WAITS = ['DIFFERENCES', 'NOT_MATCHED', 'OWN_ACCEPTANCE', 'OWN_INVOICE', 'OWN_MAPPING', 'OWN_SUPPLIER', 'SECOND_APPROVER', 'TAX_OFFICE_OTHER', 'WAITING_GOODS']
const asOrdered = (match: InvoiceMatch): boolean => match.withinTolerance
const number = (value: string | null): string => (value === null ? '—' : String(Number(value)))

/** A few names, and how many more. */
const namesOf = (names: readonly string[], locale: string): string => new Intl.ListFormat(locale, { type: 'disjunction' }).format(names.length > 3 ? [...names.slice(0, 3), `+${names.length - 3}`] : names)

/** One supplier invoice beside its order: what was ordered, what came, what they ask; take a difference, say no, or say yes. Fetches nothing. */
export function ToPayPanel({ prefix, can, row, detail, problem, busy, me, alone, actions }: { readonly prefix: string; readonly can: PayablesCan; readonly row: ToPayRow | null; readonly detail: { readonly value: SupplierInvoice | null; readonly problem: string | null }; readonly problem: readonly { readonly key: string; readonly params?: Record<string, string | number> }[] | null; readonly busy: string | null; readonly me: string | null; readonly actions?: ToPayPanelActions; /** Beside a bill one prepared oneself that nobody else could say yes to (lib/alone/Alone). */ readonly alone?: ReactNode }) {
  const t = useT('finance-money')
  const f = useT('finance')
  const p = useT('finance-payables')
  const locale = useLocale()
  const unit = useUnitWords()
  const [saysNo, setSaysNo] = useState(false)
  const [reason, setReason] = useState('')
  const invoice = detail.value
  const open = invoice?.status === 'RECEIVED'
  const [knows, setKnows] = useState(false)
  const first = invoice?.approval.problems.find((entry) => entry.code !== 'KNOW_SUPPLIER') ?? null
  const mustKnow = open && !first && !!invoice?.approval.problems.length
  const wait = busy ? t('pay.busy') : first ? (WAITS.includes(first.code) ? t(`look.wait.${first.code}`) : p(refusalPhrase(first.code).key)) : mustKnow && !knows ? t('look.wait.KNOW_SUPPLIER') : null
  return (
    <section className="fw-mtp-side" aria-label={t('look.title')}>
      <header className="fw-mtp-side-head">
        <Button size="sm" variant="quiet" onClick={actions?.onClose}>
          <ArrowLeft size={14} aria-hidden /> {t('look.back')}
        </Button>
        <span className="fw-mtp-who">
          <h2>{invoice?.supplier.name ?? row?.supplier.name ?? '—'}</h2>
          <span className="fw-fin-hint">
            {[t('row.number', { number: invoice?.number ?? row?.number ?? '—' }), invoice?.dueDate ? t('look.until', { day: formatDate(dayInstant(invoice.dueDate), { locale }) }) : null].filter(Boolean).join(' · ')}
          </span>
        </span>
        {row?.amount !== undefined && <b className="fw-mtp-amount">{money(row.amount, row.currency, locale)}</b>}
      </header>
      <div className="fw-mtp-side-body">
        {problem && (
          <Banner tone="danger" title={t('look.problem')}>
            <ul className="fw-fin-list">
              {problem.map((entry) => (
                <li key={entry.key}>{p(entry.key, entry.params)}</li>
              ))}
            </ul>
          </Banner>
        )}
        {detail.problem && <Banner tone="danger" title={f(detail.problem)} action={<Button size="sm" onClick={actions?.onRetry}>{f('common.retry')}</Button>} />}
        {!invoice && !detail.problem && (
          <p className="fw-fin-hint" role="status">
            <Spinner size={14} /> {t('pay.reading')}
          </p>
        )}
        {row && row.claims.length > 0 && (
          <Banner tone="warning" title={p('claims.title')}>
            <ul className="fw-fin-list">
              {row.claims.map((claim) => (
                <li key={claim.id}>
                  {claimWords(claim, row.currency, locale, p)}{' '}
                  <Link className="fw-fin-link" href={`${prefix}/purchasing/claims/${claim.id}`}>
                    {p('claims.open', { number: claim.number })}
                  </Link>
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {invoice?.dispute && <Banner tone="warning" title={t('look.youSaidNo')}>{invoice.dispute.reason}</Banner>}
        {invoice && (
          <ul className="fw-mtp-lines">
            {invoice.lines.map((line) => {
              const matches = invoice.matches.filter((match) => match.invoiceLineId === line.id)
              return (
                <li key={line.id}>
                  <div className="fw-mtp-line">
                    <span className="fw-mtp-who">
                      <b>{invoice.fromBefore ? t('look.fromBefore') : line.description}</b>
                      <span className="fw-fin-hint">{[line.quantity ? `${number(line.quantity)} ${unit(line.uom)}`.trim() : null, line.purchaseOrderLine?.orderNumber ?? line.subcontractOrder?.number ?? t(invoice.fromBefore ? 'look.fromBeforeSum' : 'row.noOrder')].filter(Boolean).join(' · ')}</span>
                    </span>
                    {line.netAmount !== undefined && <b className="fw-mtp-amount">{money(line.netAmount, invoice.currency, locale)}</b>}
                  </div>
                  {matches.map((match) => (
                    <Beside key={match.id} match={match} currency={invoice.currency} mayTake={can.accept && open} busy={busy} onTake={(note) => actions?.onTake?.(match.id, note)} />
                  ))}
                </li>
              )
            })}
          </ul>
        )}
        {invoice && (
          <p>
            <Link className="fw-fin-link" href={invoiceHref(prefix, invoice.id)}>
              <FileText size={14} aria-hidden /> {t(invoice.files.pdf || invoice.files.xml ? 'look.openPaper' : 'look.open')}
            </Link>
          </p>
        )}
        {open && !saysNo && alone}
        {invoice && open && saysNo && (
          <div className="fw-mtp-no">
            <Field label={t('look.why')}>
              <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} autoComplete="off" />
            </Field>
            <p className="fw-fin-hint">{t('look.noNote')}</p>
            <span className="fw-mtp-go">
              <Button size="sm" onClick={() => setSaysNo(false)}>
                {f('common.cancel')}
              </Button>
              <Button size="sm" variant="danger" heldReason={busy ? t('pay.busy') : reason.trim().length < 3 ? t('look.whyNeed') : null} onClick={() => actions?.onNo?.(reason.trim())}>
                {t('look.noGo')}
              </Button>
            </span>
          </div>
        )}
      </div>
      {invoice && open && (
        <footer className="fw-mtp-side-foot">
          {can.approve && mustKnow && !saysNo && <Checkbox className="fw-mtp-know" checked={knows} onChange={(event) => setKnows(event.target.checked)} label={t('look.knows', { name: invoice.supplier.name })} />}
          {can.manage && !saysNo && (
            <Button heldReason={busy ? t('pay.busy') : null} onClick={() => setSaysNo(true)}>
              {t('look.no')}
            </Button>
          )}
          {can.approve ? (
            <Button variant="primary" heldReason={wait} aria-busy={busy === 'yes' || undefined} onClick={() => actions?.onYes?.(mustKnow)}>
              <Check size={14} aria-hidden /> {t('look.yes')}
            </Button>
          ) : (
            !invoice.approval.whose && <span className="fw-fin-hint">{t(invoice.registeredBy?.id === me ? 'look.askMine' : 'look.ask')}</span>
          )}
          {can.approve && wait && !busy && <span className="fw-fin-hint fw-mtp-wait">{wait}</span>}
          {invoice.approval.whose && !invoice.approval.alone && (!can.approve || !!first) && <span className="fw-fin-hint fw-mtp-wait">{invoice.approval.whose.length > 0 ? t('look.who', { names: namesOf(invoice.approval.whose, locale) }) : t('look.whoNobody')}</span>}
        </footer>
      )}
    </section>
  )
}

/** One line next to its order: the same, or what differs and by how much, with "Take it". */
function Beside({ match, currency, mayTake, busy, onTake }: { readonly match: InvoiceMatch; readonly currency: string; readonly mayTake: boolean; readonly busy: string | null; readonly onTake: (note: string) => void }) {
  const t = useT('finance-money')
  const locale = useLocale()
  const unit = useUnitWords()
  const [note, setNote] = useState('')
  const difference = match.differenceAmount
  const same = asOrdered(match)
  return (
    <div className="fw-mtp-beside">
      <dl>
        <div>
          <dt>{t('look.ordered')}</dt>
          <dd>{[match.orderedQuantity === null ? null : `${number(match.orderedQuantity)} ${unit(match.unit)}`, match.orderedUnitPrice === undefined ? null : t('look.at', { price: unitPrice(match.orderedUnitPrice, currency, locale) })].filter(Boolean).join(' ') || '—'}</dd>
        </div>
        <div>
          <dt>{t('look.came')}</dt>
          <dd>{`${number(match.receivedQuantity)} ${unit(match.unit)}`}</dd>
        </div>
        <div>
          <dt>{t('look.asked')}</dt>
          <dd>{[`${number(match.invoicedQuantity)} ${unit(match.unit)}`, match.invoicedUnitPrice === undefined ? null : t('look.at', { price: unitPrice(match.invoicedUnitPrice, currency, locale) })].filter(Boolean).join(' ')}</dd>
        </div>
      </dl>
      {same ? (
        <Pill tone="success">{t('look.same')}</Pill>
      ) : match.accepted ? (
        <Pill tone="success">{t('look.takenBy', { name: match.accepted.by.name ?? '—' })}</Pill>
      ) : (
        <>
          <Pill tone="warning">{match.verdict === 'WAITING' ? t('state.GOODS') : difference === undefined ? t('state.DIFFERENT') : t(difference >= 0 ? 'state.MORE' : 'state.LESS', { amount: money(Math.abs(difference), currency, locale) })}</Pill>
          {mayTake && (
            <span className="fw-mtp-take">
              <Input size="sm" value={note} onChange={(event) => setNote(event.target.value)} aria-label={t('look.takeWhy')} placeholder={t('look.takeWhy')} maxLength={300} autoComplete="off" />
              <Button size="sm" heldReason={busy ? t('pay.busy') : note.trim().length < 3 ? t('look.whyNeed') : null} onClick={() => onTake(note.trim())}>
                {t('look.take')}
              </Button>
            </span>
          )}
        </>
      )}
    </div>
  )
}
