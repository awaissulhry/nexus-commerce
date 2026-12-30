'use client'

import { useMemo, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, ExternalLink, Mail, XCircle } from 'lucide-react'
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { Button, Checkbox, Input, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { LinkOnce } from '../../../../lib/link-once/LinkOnce'
import { pdfViewerLabels } from '../../../../lib/pdf/labels'
import { WithMessages } from '../../../../record-panels/i18n'
import { orderedChecks, parseCc, sendHeld, type DocumentSendActions, type DocumentSendModel, type SendCheckItem } from '../model'
import '../document-send.css'
import { useMailNow } from '../../../../lib/mail-now/context'
import { MailNowConnect, MailNowLine } from '../../../../lib/mail-now/view/MailNowLine'
import { Kbd } from '../../../../lib/keys/keys'

export type { DocumentSendModel, DocumentSendActions } from '../model'

const CHECK_ICON: Record<SendCheckItem['state'], ReactNode> = {
  blocks: <XCircle size={16} aria-hidden className="fw-send-ico is-blocks" />,
  warning: <AlertTriangle size={16} aria-hidden className="fw-send-ico is-warning" />,
  passes: <CheckCircle2 size={16} aria-hidden className="fw-send-ico is-passes" />,
}

/**
 * SCR-037 — send a document (the shared part; design shell.preview + the quote's `quotes.send`): left, who it goes to,
 * the copies, subject and message, what the recipient can do, the checks (blocking first, each with its Fix link) and
 * the words about what freezes; right, the PDF exactly as it leaves (also "Open in new tab"). Send is held with the first
 * blocking check's reason, never silently disabled; ⌘↵ sends; Esc closes and keeps the draft. After the send the dialog
 * shows the result: to whom, when, how long the link lives — or that the mail failed, with "Send a new link".
 */
export function DocumentSendView({ open, model, actions, extra, parts }: { open: boolean; model: DocumentSendModel; actions?: DocumentSendActions; extra?: ReactNode; parts?: SendParts }) {
  return (
    <WithMessages namespaces={['send']}>
      <DocumentSend open={open} model={model} actions={actions} extra={extra} parts={parts} />
    </WithMessages>
  )
}

/**
 * B-W2b-432 (PLT-131; design shell.preview sec:language-version, sec:send-panel): the host's language pick (the contact's
 * language preselected; language/) in place of the language's words, its message template pick above the message
 * (template/), and why Send waits for them (a language other than the document's).
 */
export interface SendParts {
  language?: ReactNode
  messageTemplate?: ReactNode
  held?: string | null
  /** Said under who it goes to (that person sees no prices: lib/no-prices). */
  who?: ReactNode
}

/** The design index's cases: one model per language, so each language shows the host's own words too. */
export type DocumentSendPreviewModel = Readonly<Record<'it' | 'en', DocumentSendModel>>

/** The design index's frame of the dialog: open, with the model of the frame's language (SCR-037 fixtures). */
export function DocumentSendPreview({ model }: { model: DocumentSendPreviewModel }) {
  const locale = useLocale()
  return <DocumentSendView open model={model[locale]} />
}

/** `extra`: the host's own fields of this send, below the message (B-W2a-69: a purchase order's confirm-by and change note). */
function DocumentSend({ open, model, actions, extra, parts }: { open: boolean; model: DocumentSendModel; actions?: DocumentSendActions; extra?: ReactNode; parts?: SendParts }) {
  const t = useT('send')
  const shell = useT('shell')
  const locale = useLocale()
  const mail = useMailNow()
  const cc = useMemo(() => parseCc(model.fields.cc), [model.fields.cc])
  const held =
    sendHeld(model, cc.invalid, {
      loading: t('held.loading'),
      busy: t('held.busy'),
      noRight: t('held.noRight'),
      noEmail: t('held.noEmail'),
      cc: (list) => t('held.cc', { list }),
      sent: t('held.sent'),
      // B-TH-202: the recorded tick the send waits for.
      outside: t('outside.held'),
    }) ??
    // B-W2b-432: the host's part says why Send waits (the language on screen is not the document's).
    parts?.held ??
    // Nothing can leave now: the press would only be refused. A host that then makes a link to give by hand (noMail) is not held.
    (mail && !mail.ready && !model.noMail && !model.result ? shell(`mailNow.not.${mail.because ?? 'NOT_CONNECTED'}`) : null)
  const send = () => {
    if (!held) actions?.onSend?.()
  }
  const place = { locale, timeZone: model.timeZone }
  // What stops it stands above everything else: under the fold it left a grey button and no reason.
  const stops = model.checks.status === 'ready' ? model.checks.items.filter((item) => item.state === 'blocks') : []

  return (
    <Modal
      open={open}
      onClose={() => actions?.onClose?.()}
      title={model.title}
      subtitle={model.documentLabel}
      size="xxl"
      footer={
        model.result ? (
          <Button variant="primary" onClick={() => actions?.onClose?.()}>
            {t('close')}
          </Button>
        ) : (
          <>
            <Button onClick={() => actions?.onClose?.()}>{t('cancel')}</Button>
            <Button variant="primary" heldReason={held} onClick={send} aria-keyshortcuts="Meta+Enter Control+Enter">
              <Mail size={14} aria-hidden /> {model.sending ? t('sending') : t('send')}
              <span className="fw-send-keys" aria-hidden>
                <Kbd>⌘</Kbd>
                <Kbd>↵</Kbd>
              </span>
            </Button>
          </>
        )
      }
    >
      <div
        className="fw-send"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            send()
          }
        }}
      >
        <div className="fw-send-form">
          {model.result ? (
            <Result model={model} actions={actions} />
          ) : (
            <>
              {stops.length > 0 && (
                <section className="fw-send-section fw-send-stops" aria-labelledby="fw-send-stops">
                  <h3 id="fw-send-stops" className="fw-send-h">
                    {t('checks.first', { count: stops.length })}
                  </h3>
                  <Checks items={stops} />
                </section>
              )}
              <section className="fw-send-section" aria-label={t('to.label')}>
                <KeyValue
                  dense
                  labelCase="sentence"
                  items={[
                    {
                      label: t('to.label'),
                      value: model.recipient ? (
                        <span className="fw-send-to">
                          <strong>{model.recipient.name}</strong>
                          <span>{model.recipient.email ?? t('to.noEmail')}</span>
                        </span>
                      ) : (
                        t('to.none')
                      ),
                    },
                    // B-W2b-432: the language pick (the contact's preselected) when the host gives one.
                    { label: t('language'), value: parts?.language ?? t(`languageName.${model.language}`) },
                    { label: t('how.label'), value: model.how.kind === 'acceptLink' ? (model.how.until ? t('how.acceptLinkUntil', { date: formatDate(model.how.until, place) }) : t('how.acceptLink')) : t('how.pdfOnly') },
                  ]}
                />
                {parts?.who}
                {/* gh-s1-mail-links (glitch hunt T1): from whose address it goes, or that nothing goes — in view before anything is typed. */}
                {model.noMail ? (
                  <Banner tone="warning" title={t('noMail.title')}>
                    {t('noMail.body')} <MailNowConnect />
                  </Banner>
                ) : (
                  <MailNowLine hand="paper" />
                )}
                <Field label={t('cc.label')} hint={t('cc.hint')} error={cc.invalid.length > 0 ? t('cc.invalid', { list: cc.invalid.join(', ') }) : undefined}>
                  <Input value={model.fields.cc} onChange={(event) => actions?.onField?.('cc', event.target.value)} placeholder={t('cc.placeholder')} inputMode="email" autoComplete="off" readOnly={!model.canSend || model.sending} />
                </Field>
                <Field label={t('subject')}>
                  <Input value={model.fields.subject} onChange={(event) => actions?.onField?.('subject', event.target.value)} maxLength={200} readOnly={!model.canSend || model.sending} />
                </Field>
                {/* B-W2b-432: the message from a template of the language on screen. */}
                {model.canSend && !model.sending && parts?.messageTemplate}
                <Field label={t('message.label')} hint={t('message.hint')}>
                  <Textarea value={model.fields.message} onChange={(event) => actions?.onField?.('message', event.target.value)} rows={6} maxLength={4000} readOnly={!model.canSend || model.sending} />
                </Field>
                {extra}
              </section>

              {model.recipientCan.length > 0 && (
                <section className="fw-send-section" aria-labelledby="fw-send-can">
                  <h3 id="fw-send-can" className="fw-send-h">
                    {t('recipientCan')}
                  </h3>
                  <ul className="fw-send-list">
                    {model.recipientCan.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="fw-send-section" aria-labelledby="fw-send-checks">
                <h3 id="fw-send-checks" className="fw-send-h">
                  {t('checks.title')}
                </h3>
                {model.checks.status === 'loading' ? (
                  <p className="fw-send-hint" role="status">
                    <Spinner size={14} /> {t('checks.loading')}
                  </p>
                ) : model.checks.status === 'error' ? (
                  <Banner tone="danger" title={model.checks.problem} action={<Button size="sm" onClick={() => actions?.onRetryChecks?.()}>{t('retry')}</Button>} />
                ) : (
                  <Checks items={orderedChecks(model.checks.items).filter((item) => item.state !== 'blocks')} />
                )}
              </section>

              <p className="fw-send-freeze">{model.freezeNote}</p>
              {model.problem && <Banner tone="danger" title={model.problem} />}
              {model.outside && (
                // B-TH-202 (the brand wall): an address of another customer is refused by the send itself; the tick is recorded.
                <div className="fw-send-section">
                  <Banner tone="danger" title={t('outside.title')}>
                    <ul className="fw-send-list">
                      {model.outside.lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </Banner>
                  <Checkbox tone="danger" checked={model.outside.checked} onChange={(event) => actions?.onSendOutside?.(event.target.checked)} disabled={model.sending} label={t('outside.tick')} />
                </div>
              )}
            </>
          )}
        </div>

        <div className="fw-send-preview">
          <div className="fw-send-preview-head">
            <h3 className="fw-send-h">{t('preview.title')}</h3>
            {model.preview.openHref && (
              <Button size="sm" variant="quiet" asChild>
                <a href={model.preview.openHref} target="_blank" rel="noopener">
                  <ExternalLink size={14} aria-hidden /> {t('preview.newTab')}
                </a>
              </Button>
            )}
          </div>
          {model.preview.problem ? (
            <Banner tone="warning" title={model.preview.problem} />
          ) : model.preview.src ? (
            <PdfViewer src={model.preview.src} title={model.documentLabel} fileName={model.preview.fileName} labels={pdfViewerLabels(shell)} height="min(62vh, 680px)" />
          ) : (
            <p className="fw-send-hint" role="status">
              <Spinner size={14} /> {t('preview.loading')}
            </p>
          )}
          {model.result && <p className="fw-send-hint">{t('preview.sentNote', { time: formatDateTime(model.result.at, place) })}</p>}
        </div>
      </div>
    </Modal>
  )
}

/** One line per check, each with the way to fix it: a link to its place, or a press that opens a window here. */
function Checks({ items }: { items: readonly SendCheckItem[] }) {
  const t = useT('send')
  return (
    <ul className="fw-send-checks">
      {items.map((item) => (
        <li key={item.id} className={`fw-send-check is-${item.state}`}>
          {CHECK_ICON[item.state]}
          <span className="fw-send-check-text">
            <span className="fw-docsend-sr">{t(`checks.state.${item.state}`)}: </span>
            {item.label}
          </span>
          {item.fix && item.state !== 'passes' && <Fix fix={item.fix} />}
        </li>
      ))}
    </ul>
  )
}

function Fix({ fix }: { fix: NonNullable<SendCheckItem['fix']> }) {
  if (fix.onFix) {
    return (
      <Button size="sm" onClick={fix.onFix}>
        {fix.label}
      </Button>
    )
  }
  return (
    <a className="fw-send-fix" href={fix.href}>
      {fix.label}
    </a>
  )
}

function Result({ model, actions }: { model: DocumentSendModel; actions?: DocumentSendActions }) {
  const t = useT('send')
  const locale = useLocale()
  const result = model.result!
  const place = { locale, timeZone: model.timeZone }
  const failed = result.delivery === 'failed'
  // gh-s1-mail-links (glitch hunt T1): no mail went (no sending address) — the link, once, with Copy; nothing says "sent by e-mail".
  if (result.linkOnce) {
    return (
      <div className="fw-send-result" role="status">
        <Banner tone="warning" title={t('result.noMailTitle')}>
          <LinkOnce url={result.linkOnce} />
        </Banner>
        <KeyValue
          dense
          labelCase="sentence"
          items={[
            { label: t('to.label'), value: result.to },
            { label: t('result.at'), value: formatDateTime(result.at, place) },
            ...(result.linkUntil ? [{ label: t('result.linkUntil'), value: formatDate(result.linkUntil, place) }] : []),
          ]}
        />
      </div>
    )
  }
  return (
    <div className="fw-send-result" role="status">
      <Banner tone={failed ? 'danger' : 'success'} title={failed ? t('result.failedTitle') : t('result.sentTitle')}>
        {failed ? t('result.failedBody', { to: result.to }) : t('result.sentBody', { to: result.to, time: formatDateTime(result.at, place) })}
      </Banner>
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          { label: t('to.label'), value: result.to },
          { label: t('result.at'), value: formatDateTime(result.at, place) },
          ...(result.linkUntil ? [{ label: t('result.linkUntil'), value: formatDate(result.linkUntil, place) }] : []),
          { label: t('result.delivery'), value: <Tag tone={failed ? 'danger' : result.delivery === 'retry' ? 'warning' : 'success'}>{t(`result.state.${result.delivery ?? 'settled'}`)}</Tag> },
        ]}
      />
      {model.how.kind === 'acceptLink' && <p className="fw-send-hint">{t('result.linkNote')}</p>}
      {failed && actions?.onNewLink && (
        <Button size="sm" onClick={() => actions.onNewLink?.()}>
          {t('result.newLink')}
        </Button>
      )}
    </div>
  )
}
