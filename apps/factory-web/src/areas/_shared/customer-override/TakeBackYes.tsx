'use client'

import type { KeyboardEvent } from 'react'
import { Printer, Scissors, Undo2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, FilterChip, Spinner } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { OverrideRequest, ReverseOutlook } from './api'
import { NS, OVERRIDE_LIMITS, reasonHeld, TAKE_BACK_REASONS, type Phrase } from './model'

/** What the server says before the press. `failed`: it could not be read; the taking back may go all the same, and the window says what it does not know. */
export type OutlookRead = { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly value: ReverseOutlook }

/**
 * "Take back…" beside the customer's yes to the design of an order: what was made with it already (it stays as it is), why (one press, or own words: the
 * customer reads it), and the press. One mistake later it can be undone, so nothing here frightens.
 */
export function TakeBackYesWindow({ request, customer, about = null, outlook, reason, problem, reasonProblem, busy, onReason, onRetry, onSend, onClose }: {
  readonly request: OverrideRequest
  readonly customer: string
  /** The products it is about, where the order has several designs. */
  readonly about?: string | null
  readonly outlook: OutlookRead
  readonly reason: string
  readonly problem: Phrase | null
  readonly reasonProblem: Phrase | null
  readonly busy: boolean
  readonly onReason: (reason: string) => void
  readonly onRetry: () => void
  readonly onSend: () => void
  readonly onClose: () => void
}) {
  const t = useT(NS)
  const locale = useLocale()
  const value = outlook.status === 'ready' ? outlook.value : null
  const refused = value && !value.possible ? (value.words?.[locale] ?? t('refusal.other')) : null
  const held: Phrase | null = busy ? { key: 'held.busy' } : outlook.status === 'loading' ? { key: 'takeBack.reading' } : reasonHeld(reason)
  const heldText = refused ?? (held ? t(held.key, { customer, ...held.params }) : null)
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.repeat && heldText === null) {
      event.preventDefault()
      onSend()
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('takeBack.title')}
      icon={Undo2}
      subtitle={[request.record.words[locale], about].filter(Boolean).join(' · ')}
      size="md"
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="danger" heldReason={heldText} onClick={onSend} aria-keyshortcuts="Meta+Enter Control+Enter">
            {busy ? <Spinner size={12} /> : <Undo2 size={13} aria-hidden />} {t('takeBack.go')}
          </Button>
        </>
      }
    >
      <div className="fw-cov-form" onKeyDown={keys}>
        {problem && <Banner tone="danger" title={t(problem.key, { customer, ...problem.params })} />}
        {refused && <Banner tone="danger" title={refused} />}
        {request.answer && <p className="fw-cov-text">{t(request.answer.via === 'OFFICE' ? 'takeBack.answerOurs' : 'takeBack.answer', { name: request.answer.typedName, when: formatDateTime(request.answer.at, { locale }) })}</p>}
        <Made outlook={outlook} onRetry={onRetry} />
        <Field label={t('takeBack.why', { customer })} required error={reasonProblem ? t(reasonProblem.key) : undefined}>
          <Textarea value={reason} rows={2} honourRows limit={OVERRIDE_LIMITS.reason} onChange={(event) => onReason(event.target.value)} />
        </Field>
        <span className="fw-cov-reasons" role="group" aria-label={t('takeBack.ready')}>
          {TAKE_BACK_REASONS.map((key) => {
            const words = t(`takeBack.reasons.${key}`)
            return (
              <FilterChip key={key} size="md" pressed={reason === words} onClick={() => onReason(reason === words ? '' : words)}>
                {words}
              </FilterChip>
            )
          })}
        </span>
        <p className="fw-cov-hint">{t(value?.twoPeople ? 'takeBack.nextTwo' : 'takeBack.next')}</p>
      </div>
    </Modal>
  )
}

/** What the design was used for already. */
function Made({ outlook, onRetry }: { readonly outlook: OutlookRead; readonly onRetry: () => void }) {
  const t = useT(NS)
  const locale = useLocale()
  if (outlook.status === 'loading') return <p className="fw-cov-hint" aria-busy="true">{t('takeBack.reading')}</p>
  if (outlook.status === 'failed') {
    return (
      <Banner tone="warning" title={t('takeBack.unread')} action={<Button size="sm" onClick={onRetry}>{t('read.retry')}</Button>} />
    )
  }
  const { made } = outlook.value
  if (!made) return null
  if (made.printedAt === null && made.cut.length === 0) return <p className="fw-cov-text">{t('takeBack.nothing')}</p>
  return (
    <Banner tone="warning" title={t('takeBack.made')}>
      <ul className="fw-cov-made">
        {made.printedAt !== null && (
          <li>
            <Printer size={13} aria-hidden /> <span>{t('takeBack.printed', { when: formatDateTime(made.printedAt, { locale }), papers: made.papers.join(', ') })}</span>
          </li>
        )}
        {made.cut.map((line) => (
          <li key={line.line}>
            <Scissors size={13} aria-hidden /> <span>{t('takeBack.cut', { line: line.line, name: line.name, day: formatDate(line.on, { locale }) })}</span>
          </li>
        ))}
      </ul>
      {t('takeBack.stays')}
    </Banner>
  )
}
