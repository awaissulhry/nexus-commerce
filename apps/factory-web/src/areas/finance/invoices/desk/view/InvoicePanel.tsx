'use client'

import { useMemo } from 'react'
import { ExternalLink, FileText, Mail, MoreHorizontal, Send } from 'lucide-react'
import { BEFORE_DESIGN } from '@nexus/factory-domain/documents/look/design'
import { Banner, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Select, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { paperOnScreen, pictureSrcOf } from '../../../../admin/documents/looks/paper/on-screen'
import { PaperView } from '../../../../admin/documents/looks/paper/view/PaperView'
import { dayInstant, money, romeToday, type Phrase } from '../../../_shared/model'
import type { Look, PaperFrame } from '../api'
import { mailProblemKey, stopWords, warningsOf, type Before, type PanelModel } from '../model'
import { PanelFrame } from './PanelFrame'

/** The paper as the customer will see it, drawn by the very rules of the PDF. */
export function PaperBeside({ frame, paper, docType, label }: { readonly frame: PaperFrame; readonly paper: NonNullable<Look['paper']>; readonly docType: string; readonly label: string }) {
  // A paper that cannot be drawn yet leaves its place empty; what is missing stands above it.
  const drawn = useMemo(() => {
    try {
      const shown = paperOnScreen({ basics: frame.basics, design: frame.design ?? BEFORE_DESIGN, paper: docType === 'TD04' ? 'CREDIT_NOTE' : 'INVOICE', language: paper.language, document: paper.document, today: romeToday() })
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
  partyHref,
  settingsHref,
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
  readonly partyHref: string | null
  readonly settingsHref: string | null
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
  if (!look || !before)
    return (
      <PanelFrame title={t('side.title')} onClose={onClose}>
        {model.problem ? <Banner tone="danger" title={f(model.problem)} action={<Button size="sm" onClick={onRetry}>{f('common.retry')}</Button>} /> : <p className="fw-fin-hint" role="status"><Spinner size={14} /> {t('side.reading')}</p>}
      </PanelFrame>
    )
  const stops = look.problems.filter((entry) => warningsOf([entry]) === null)
  const credit = look.docType === 'TD04'
  const contact = look.mail.contacts.find((entry) => entry.id === before.contactId) ?? look.mail.contacts[0] ?? null
  const cannotMail = look.mail.contacts.length === 0 || look.mail.problem === 'NO_RIGHT'
  const sends = before.mail || before.taxOffice
  const held = !mayIssue ? t('held.issue') : !look.ready ? t('held.repair') : null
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
          <div className="fw-ivd-ticks">
            <Checkbox checked={before.mail && !cannotMail} disabled={cannotMail} onChange={(event) => onBefore?.({ ...before, mail: event.target.checked })} label={<><Mail size={14} aria-hidden /> <b>{contact ? t('mail.to', { name: contact.name }) : t('mail.nobody')}</b> <span className="fw-fin-hint">{cannotMail ? t(mailProblemKey(look.mail.contacts.length === 0 ? 'NO_CONTACT' : look.mail.problem)) : t('mail.withPdf')}</span></>} />
            {before.mail && look.mail.contacts.length > 1 && (
              <Select size="sm" aria-label={t('mail.who')} value={contact?.id ?? ''} onChange={(event) => onBefore?.({ ...before, contactId: event.target.value })}>
                {look.mail.contacts.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name} · {entry.email}
                  </option>
                ))}
              </Select>
            )}
            {before.mail && !cannotMail && look.mail.problem === 'NO_MAILBOX' && <p className="fw-fin-hint">{t('mail.noMailbox')}</p>}
            {look.taxOffice === 'none' ? (
              <p className="fw-fin-hint">{t('tax.none')}</p>
            ) : look.taxOffice ? (
              <Checkbox checked={before.taxOffice} onChange={(event) => onBefore?.({ ...before, taxOffice: event.target.checked })} label={<><FileText size={14} aria-hidden /> <b>{t('tax.name')}</b> <span className="fw-fin-hint">{t(look.taxOffice === 'practice' ? 'tax.practice' : 'tax.file')}</span></>} />
            ) : null}
          </div>
          {problem && <Banner tone="danger" title={problem.key.startsWith('finance:') ? f(problem.key.slice(8), problem.params) : t(problem.key, problem.params)} />}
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
      {stops.length > 0 && (
        <Banner tone="warning" title={t('side.first')}>
          <ul className="fw-fin-list">
            {stops.map((entry, index) => {
              const words = stopWords(entry)
              const href = words.fix === 'party' ? partyHref : words.fix === 'company' || words.fix === 'series' ? settingsHref : openHref
              return (
                <li key={`${entry.code}|${entry.path}|${index}`}>
                  {f(words.key)}{' '}
                  {href && (
                    <a className="fw-fin-link" href={href}>
                      {t(`fix.${words.fix === 'party' ? 'party' : words.fix === 'company' || words.fix === 'series' ? 'company' : 'draft'}`)}
                    </a>
                  )}
                </li>
              )
            })}
          </ul>
        </Banner>
      )}
      {look.paper && model.frame ? (
        <PaperBeside frame={model.frame} paper={look.paper} docType={look.docType} label={t('side.paper', { customer: look.party.name })} />
      ) : look.paper === undefined ? (
        <p className="fw-fin-hint">{t('side.noPrice')}</p>
      ) : null}
      {look.grossTotal !== undefined && (
        <p className="fw-ivd-total">
          <span>{t('side.total')}</span> <b>{money(look.grossTotal, look.currency, locale)}</b>
        </p>
      )}
    </PanelFrame>
  )
}
