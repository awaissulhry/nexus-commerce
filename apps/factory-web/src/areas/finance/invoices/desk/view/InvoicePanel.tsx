'use client'

import { useMemo } from 'react'
import { ExternalLink, MoreHorizontal, Send } from 'lucide-react'
import { Banner, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { paperOnScreen, pictureSrcOf } from '../../../../admin/documents/looks/paper/on-screen'
import { PaperView } from '../../../../admin/documents/looks/paper/view/PaperView'
import { dayInstant, money, companyToday, type Phrase } from '../../../_shared/model'
import type { Look, PaperFrame, PressProblem } from '../api'
import { accountMissing, saidBefore, stopWords, termsMissing, type Before, type PanelModel, goesToTaxOffice } from '../model'
import { GoesTo } from './GoesTo'
import { PanelFrame } from './PanelFrame'
import { noPricesFor, type NoPrices } from '../../../../../lib/no-prices/model'

/** The paper as the customer will see it, drawn by the very rules of the PDF. */
export function PaperBeside({ frame, paper, docType, label }: { readonly frame: PaperFrame; readonly paper: NonNullable<Look['paper']>; readonly docType: string; readonly label: string }) {
  // A paper that cannot be drawn yet leaves its place empty; what is missing stands above it.
  const drawn = useMemo(() => {
    try {
      const shown = paperOnScreen({ basics: frame.basics, design: frame.design, paper: docType === 'TD04' ? 'CREDIT_NOTE' : 'INVOICE', language: paper.language, document: paper.document, today: companyToday() })
      return shown.madeUp ? null : shown.arranged
    } catch {
      return null
    }
  }, [frame, paper, docType])
  if (!drawn) return null
  return (
    <div className="fw-ivd-paper">
      <PaperView paper={drawn} pictureSrc={pictureSrcOf(frame.basics)} label={label} />
    </div>
  )
}

/**
 * Before an invoice goes: the paper, who gets it, and one button. What stops it is said with the place that repairs it; the last line says
 * that a number is final. Fetches nothing.
 */
export function InvoicePanel({
  model,
  busy,
  mayIssue,
  problem,
  openHref,
  more,
  linkOf,
  lookHref = null,
  noPrices = null,
  onBefore,
  onGo,
  onOpen,
  onRetry,
  onClose,
}: {
  readonly model: PanelModel
  readonly busy: boolean
  readonly mayIssue: boolean
  /** Why the last press was refused. */
  readonly problem: Phrase | null
  /** The draft's own page; null: the goods have no draft yet, "Open" makes one. */
  readonly openHref: string | null
  readonly more: readonly MenuItemDef[]
  /** Where a missing thing is typed, and the word of the link; null: not this person's to open. */
  readonly linkOf: (fix: ReturnType<typeof stopWords>['fix']) => { readonly href: string; readonly key: string } | null
  /** Where the company gives its papers a look; null: not this person's to do. */
  readonly lookHref?: string | null
  /** Who of the customer sees no prices. */
  readonly noPrices?: NoPrices | null
  readonly onBefore?: (next: Before) => void
  readonly onGo?: () => void
  readonly onOpen?: () => void
  readonly onRetry?: () => void
  readonly onClose?: () => void
}) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  const { look, before } = model
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const missing = (problems: readonly PressProblem[]) => (
    <Banner tone="warning" title={t('side.first')} action={!look ? <Button size="sm" onClick={onRetry}>{f('common.retry')}</Button> : undefined}>
      <ul className="fw-fin-list">
        {problems.map((entry, index) => {
          const words = stopWords(entry)
          const link = linkOf(words.fix)
          return (
            <li key={`${entry.code}|${entry.path}|${index}`}>
              {f(words.key, words.params)}{' '}
              {link && (
                <a className="fw-fin-link" href={link.href}>
                  {t(link.key)}
                </a>
              )}
            </li>
          )
        })}
      </ul>
    </Banner>
  )
  if (!look || !before)
    return (
      <PanelFrame title={t('side.title')} onClose={onClose}>
        {model.missing && model.missing.length > 0 ? missing(model.missing) : model.problem ? <Banner tone="danger" title={f(model.problem)} action={<Button size="sm" onClick={onRetry}>{f('common.retry')}</Button>} /> : <p className="fw-fin-hint" role="status"><Spinner size={14} /> {t('side.reading')}</p>}
      </PanelFrame>
    )
  const stops = saidBefore(look.problems)
  const credit = look.docType === 'TD04'
  const sends = before.mail || goesToTaxOffice(look, before)
  const held = !mayIssue ? t('held.issue') : !look.ready ? t('held.repair') : before.mail && noPricesFor(noPrices, { contactId: before.contactId }) ? t('held.noPrices') : null
  return (
    <PanelFrame
      title={t(credit ? 'side.credit' : 'side.invoice', { customer: look.party.name })}
      line={[look.numberPreview ? t('side.number', { number: look.numberPreview }) : t('side.noNumber'), day(look.issueDate), look.dueDate && !credit ? t('side.payBy', { day: day(look.dueDate) }) : null].filter(Boolean).join(' · ')}
      action={
        openHref ? (
          <Button size="sm" asChild>
            <a href={openHref}>
              <ExternalLink size={14} aria-hidden /> {t('side.open')}
            </a>
          </Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={onOpen}>
            <ExternalLink size={14} aria-hidden /> {t('side.draft')}
          </Button>
        )
      }
      onClose={onClose}
      foot={
        <>
          <GoesTo look={look} before={before} noPrices={noPrices} onBefore={onBefore} />
          {problem && <Banner tone="danger" title={problem.key.startsWith('finance:') ? f(problem.key.slice(8), problem.params) : t(problem.key, problem.params)} />}
          {!!look.paidBefore && <p className="fw-fin-hint">{t('side.paidBefore', { amount: money(look.paidBefore, look.currency, locale) })}</p>}
          {!!look.depositKept && <p className="fw-fin-hint">{t(look.depositStays === 'OVER' ? 'side.depositOver' : look.depositStays === 'NOT_HERE' ? 'side.depositNotHere' : 'side.depositKept', { amount: money(look.depositKept, look.currency, locale) })}</p>}
          {look.depositsFirst.map((deposit) => (
            <p key={deposit.number} className="fw-fin-hint">
              {deposit.gross === undefined ? t('side.depositFirstPlain', { number: deposit.number }) : t('side.depositFirst', { number: deposit.number, amount: money(deposit.gross, look.currency, locale) })}
            </p>
          ))}
          <div className="fw-ivd-go">
            {more.length > 0 && <Menu label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('side.more') }} items={[...more]} />}
            <Button variant="primary" heldReason={held} disabled={busy} aria-busy={busy || undefined} onClick={onGo}>
              <Send size={14} aria-hidden /> {t(sends ? (credit ? 'go.credit' : 'go.send') : credit ? 'go.creditOnly' : 'go.only')}
            </Button>
          </div>
          <p className="fw-fin-hint">{t(credit ? 'go.finalCredit' : 'go.final')}</p>
        </>
      }
    >
      {stops.length > 0 && missing(stops)}
      {accountMissing(look) && (
        <p className="fw-fin-hint">
          {t('side.noAccount')}{' '}
          <a className="fw-fin-link" href={linkOf('bank')?.href}>
            {t('fix.bank')}
          </a>
        </p>
      )}
      {termsMissing(look) && (
        <p className="fw-fin-hint">
          {t('side.noTerms')}{' '}
          <a className="fw-fin-link" href={linkOf('terms')?.href}>
            {t('fix.terms')}
          </a>
        </p>
      )}
      {look.paper && model.frame ? (
        <>
          {model.frame.design === null && lookHref && (
            <p className="fw-fin-hint">
              {t('side.plain')}{' '}
              <a className="fw-fin-link" href={lookHref}>
                {t('fix.look')}
              </a>
            </p>
          )}
          <PaperBeside frame={model.frame} paper={look.paper} docType={look.docType} label={t('side.paper', { customer: look.party.name })} />
        </>
      ) : look.paper === undefined ? (
        <p className="fw-fin-hint">{t('side.noPrice')}</p>
      ) : null}
      {look.grossTotal !== undefined && (
        <p className="fw-ivd-total">
          <span>{t('side.total')}</span> <b>{money(look.grossTotal, look.currency, locale)}</b>
        </p>
      )}
      {look.importVatIn && <p className="fw-fin-hint">{t('side.importVat', { country: new Intl.DisplayNames([locale], { type: 'region' }).of(look.importVatIn) ?? look.importVatIn })}</p>}
    </PanelFrame>
  )
}
