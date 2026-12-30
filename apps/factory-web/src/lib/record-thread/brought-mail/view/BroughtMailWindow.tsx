'use client'

import { Mail, Paperclip, ReceiptText, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { BROUGHT_MAIL_MAX_BYTES, BROUGHT_MAIL_WORDS } from '@nexus/factory-domain/threads/brought-mail'
import { DateTimeField, FileDropzone, Listbox, Modal, Textarea } from '../../../i18n/ds-parts'
import { formatDateTime } from '../../../i18n/format'
import { useLocale, useT } from '../../../i18n/provider'
import { skipReasonKey } from '../../card/model'
import { ThreadMessages } from '../../parts/ThreadMessages'
import { asksWhen, asksWho, beginningOf, BROUGHT_MAIL_NS, cutBy, heldBy, notKept, type BroughtWork, type MailLook, type Writer } from '../model'
import '../brought-mail.css'

export interface BroughtMailWindowProps {
  readonly work: BroughtWork
  /** The customer's (or supplier's) name. */
  readonly party: string
  /** Its contacts; null: they could not be read. */
  readonly writers: readonly Writer[] | null
  /** The customer's own page, for a contact that is missing. */
  readonly partyHref: string | null
  readonly busy: boolean
  /** The e-invoices are on their way out of the mail. */
  readonly asking: boolean
  readonly now: string
  readonly onChange: (by: Partial<Pick<BroughtWork, 'text' | 'contactId' | 'at'>>) => void
  readonly onSure: (sure: boolean) => void
  readonly onPriced: (key: string, on: boolean) => void
  /** The e-invoices of the mail, into the window that reads them in. */
  readonly onInvoices: () => void
  readonly onFile: (file: File) => void
  readonly onNoFile: () => void
  /** The dropped mail once more: no answer came. */
  readonly onAgain: () => void
  readonly onPut: () => void
  readonly onClose: () => void
}

/**
 * "They wrote a mail": the dropped mail as it will stand in the chat, or the pasted words with who wrote them and when; one button. A dropped mail that says
 * who and when asks nothing. What the server wants a person to look at first stands above the button, with one tick.
 */
export function BroughtMailWindow(props: BroughtMailWindowProps) {
  return (
    <ThreadMessages namespaces={[BROUGHT_MAIL_NS, 'record-thread-card']}>
      <Window {...props} />
    </ThreadMessages>
  )
}

function Window({ work, party, writers, partyHref, busy, asking, now, onChange, onSure, onPriced, onInvoices, onFile, onNoFile, onAgain, onPut, onClose }: BroughtMailWindowProps) {
  const t = useT(BROUGHT_MAIL_NS)
  const locale = useLocale()
  const it = locale === 'it' ? 'it' : 'en'
  const held = heldBy(work, new Date(now))
  const why = busy ? t('held.busy') : held ? ('key' in held ? t(held.key) : BROUGHT_MAIL_WORDS[held.refusal][it]) : null
  const { file } = work
  const look = file?.state === 'read' ? file.look : null
  return (
    <Modal
      open
      onClose={onClose}
      icon={Mail}
      title={t('title')}
      subtitle={t('lead')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" heldReason={why} onClick={onPut} {...(file ? { 'data-autofocus': true } : {})}>
            {t('put')}
          </Button>
        </>
      }
    >
      <div className="fw-brm">
        {file === null ? (
          <>
            <FileDropzone accept=".eml,.msg" maxBytes={BROUGHT_MAIL_MAX_BYTES} onFiles={([first]) => first && onFile(first)} hint={t('dropHint')} />
            <Field label={t('text')}>
              <Textarea data-autofocus value={work.text} rows={6} maxLength={100_000} onChange={(event) => onChange({ text: event.target.value })} />
            </Field>
          </>
        ) : (
          <div className="fw-brm-file">
            <Mail size={16} aria-hidden />
            <span className="fw-brm-name" role="status">
              {file.state === 'reading' ? t('reading', { name: file.name }) : file.name}
            </span>
            <Button size="sm" variant="quiet" onClick={onNoFile}>
              <X size={14} aria-hidden /> {t('other')}
            </Button>
          </div>
        )}
        {file?.state === 'refused' && (
          <Banner
            tone="warning"
            action={
              file.why === null && (
                <Button size="sm" onClick={onAgain}>
                  {t('again')}
                </Button>
              )
            }
          >
            {file.why ?? t('unread')}
          </Banner>
        )}
        {look && <Look look={look} priced={work.priced} onPriced={onPriced} asking={asking} onInvoices={onInvoices} />}
        {(file === null || look) && (asksWho(work) || asksWhen(work)) && (
          <div className="fw-brm-two">
            {asksWho(work) && (
              <Field label={t('who')} hint={look ? t('unknown', { address: look.from.address, party }) : undefined}>
                {writers && writers.length > 0 ? (
                  <Listbox options={writers.map((writer) => ({ value: writer.id, label: writer.name }))} value={work.contactId} placeholder={t('whoPick')} ariaLabel={t('who')} onChange={(contactId) => onChange({ contactId })} />
                ) : (
                  <p className="fw-brm-muted">
                    {t(writers ? 'whoNone' : 'whoUnread', { party })}{' '}
                    {writers && partyHref && (
                      <a className="fw-brm-link" href={partyHref}>
                        {t('whoOpen', { party })}
                      </a>
                    )}
                  </p>
                )}
              </Field>
            )}
            {asksWhen(work) && (
              <Field label={t('when')}>
                <DateTimeField value={work.at} max={now} stepMinutes={5} ariaLabel={t('when')} onChange={(at) => onChange({ at })} />
              </Field>
            )}
          </div>
        )}
        {cutBy(work) && <p className="fw-brm-muted">{t('cut')}</p>}
        {work.asks.length > 0 && (
          <Banner tone="warning">
            {work.asks.map((ask) => (
              <p key={ask} className="fw-brm-ask">
                {BROUGHT_MAIL_WORDS[ask][it]}
              </p>
            ))}
            <Checkbox label={t('sure')} checked={work.sure} onChange={(event) => onSure(event.target.checked)} />
          </Banner>
        )}
        {work.said && <Banner tone="danger">{work.said}</Banner>}
      </div>
    </Modal>
  )
}

/** The mail as it will stand: who, when, its words, its files, and what of it is not kept. */
function Look({ look, priced, onPriced, asking, onInvoices }: { readonly look: MailLook; readonly asking: boolean; readonly onInvoices: () => void; readonly priced: readonly string[]; readonly onPriced: BroughtMailWindowProps['onPriced'] }) {
  const t = useT(BROUGHT_MAIL_NS)
  const cardWords = useT('record-thread-card')
  const locale = useLocale()
  const gone = notKept(look)
  return (
    <div className="fw-brm-look">
      <p className="fw-brm-muted">
        {t('from', { who: look.from.name ? `${look.from.name} · ${look.from.address}` : look.from.address })}
        {look.at && ` · ${formatDateTime(look.at, { locale })}`}
      </p>
      {look.body !== '' && <p className="fw-brm-body">{beginningOf(look.body)}</p>}
      {look.files.length > 0 && (
        <ul className="fw-brm-files" aria-label={t('files')}>
          {look.files.map((one, index) => (
            <li key={index}>
              <span>
                <Paperclip size={13} aria-hidden /> {one.name}
              </span>
              <Checkbox label={t('priced')} aria-label={t('pricedOf', { name: one.name })} checked={priced.includes(one.key)} onChange={(event) => onPriced(one.key, event.target.checked)} />
            </li>
          ))}
        </ul>
      )}
      {look.invoices.length > 0 && (
        <div className="fw-brm-invoice">
          <span>
            <ReceiptText size={13} aria-hidden /> {t('invoice', { count: look.invoices.length, files: look.invoices.join(', ') })}
          </span>
          <Button size="sm" variant="secondary" heldReason={asking ? t('held.asking') : null} onClick={onInvoices}>
            {t(asking ? 'asking' : 'readIn')}
          </Button>
        </div>
      )}
      {gone.length > 0 && <p className="fw-brm-muted">{cardWords('skipped.line', { count: gone.length, files: gone.map((part) => cardWords('skipped.item', { name: part.name, reason: cardWords(skipReasonKey(part.reason)) })).join(', ') })}</p>}
    </div>
  )
}
