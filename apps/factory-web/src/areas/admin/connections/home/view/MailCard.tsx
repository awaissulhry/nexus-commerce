'use client'

import { useState, useEffect, useRef } from 'react'
import { CheckCircle2, Clock3, Gauge, MailX, Reply, Send } from 'lucide-react'
import { Card, Disclosure, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { MIN_DAILY_LIMIT } from '@nexus/factory-domain/email/mailbox'
import { formatNumber } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { MailboxState, Waited } from '../api'
import { firstNames, NS, waitedCount, waitedNames, nearlyFull } from '../model'
import { timeOf } from './ConnectionsHomeView'
import '../home.css'

/**
 * Under the list, once a mailbox is connected: the last test, how full the day is and what waits, what was made before there was mail
 * (looked at, then sent), where answers go, and the technician's words folded away. Fetches nothing.
 */

export interface MailCardModel {
  readonly state: MailboxState
  readonly waited: Waited | null
  readonly now: string
  readonly busy: boolean
}

export interface MailCardActions {
  readonly onTest?: () => void
  readonly onWaited?: () => void
  readonly onLimit?: (dailyLimit: number) => void
  readonly onDisconnect?: () => void
  /** "Look for mails that came back": on opens its window, off is this press. */
  readonly onReturned?: (on: boolean) => void
}

export function MailCard({ model, actions }: { readonly model: MailCardModel; readonly actions?: MailCardActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const { mailbox, queue, canManage, status } = model.state
  const raised = nearlyFull(model.state)
  // The button goes with its press: the focus goes to the day's line, which says the new number.
  const day = useRef<HTMLSpanElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    if (raised !== null || !pressed.current) return
    pressed.current = false
    day.current?.focus()
  }, [raised])
  if (!mailbox || !queue) return null
  const { returned } = mailbox
  const looks = !returned.on ? 'off' : returned.problem ? 'stopped' : 'on'
  const first = firstNames(waitedNames(model.waited))
  const waited = waitedCount(model.waited)
  const time = (at: string) => timeOf(at, model.now, locale)
  const number = (value: number) => formatNumber(value, locale)
  return (
    <Card padded header={t('card.title', { address: mailbox.address })} headingLevel={2}>
      <div>
        {waited > 0 && (
          <div className="fw-cnx-row">
            <Send size={18} aria-hidden />
            <span className="fw-cnx-cell">
              <b>{t('card.waited', { count: waited })}</b>
              <span className="fw-cnx-sub">{first.rest > 0 ? t('card.namesMore', { names: first.shown, count: first.rest }) : first.shown}</span>
            </span>
            <Button size="sm" variant={status === 'WORKS' ? 'primary' : 'secondary'} heldReason={status === 'PAUSED' ? t('card.heldPaused') : status === 'STOPPED' ? t('card.heldStopped') : status === 'NO_ANSWER' ? t('card.heldSilent') : null} onClick={() => actions?.onWaited?.()}>
              {t('card.sendThem')}
            </Button>
          </div>
        )}
        <div className="fw-cnx-row">
          <CheckCircle2 size={18} aria-hidden data-tone={status === 'STOPPED' || status === 'NO_ANSWER' ? undefined : 'success'} />
          <span className="fw-cnx-cell">
            <b>{mailbox.lastSentAt ? t('card.last', { at: time(mailbox.lastSentAt) }) : t('card.noneYet')}</b>
            <span className="fw-cnx-sub">{mailbox.testedAt ? t('card.tested', { at: time(mailbox.testedAt) }) : t('card.notTested')}</span>
          </span>
          {canManage && status !== 'PAUSED' && (
            <Button size="sm" disabled={model.busy} onClick={() => actions?.onTest?.()}>
              {t('act.test')}
            </Button>
          )}
        </div>
        <div className="fw-cnx-row">
          {queue.waiting ? <Clock3 size={18} aria-hidden /> : <Gauge size={18} aria-hidden />}
          <span className="fw-cnx-cell" ref={day} tabIndex={-1}>
            <b>{t('card.day', { used: number(queue.used), limit: number(queue.dailyLimit) })}</b>
            <span className="fw-cnx-sub">
              {queue.waiting
                ? queue.waiting.for === 'DAILY_LIMIT'
                  ? queue.waiting.nextAt
                    ? t('card.waitsUntil', { count: queue.waiting.count, at: time(queue.waiting.nextAt) })
                    : t('card.waitsSoon', { count: queue.waiting.count })
                  : t(`card.waits.${queue.waiting.for}`, { count: queue.waiting.count })
                : t('card.dayLine', { kept: number(queue.dailyLimit - queue.keptFrom) })}
            </span>
          </span>
        </div>
        {raised !== null && (
          <div className="fw-cnx-row">
            <Gauge size={18} aria-hidden />
            <span className="fw-cnx-cell">
              <b>{t('card.nearlyFull')}</b>
              <span className="fw-cnx-sub">{t('card.nearlyFullLine')}</span>
            </span>
            <Button size="sm" disabled={model.busy} onClick={() => ((pressed.current = true), actions?.onLimit?.(raised))}>
              {t('card.raise', { limit: number(raised) })}
            </Button>
          </div>
        )}
        <div className="fw-cnx-row">
          <Reply size={18} aria-hidden />
          <span className="fw-cnx-cell">
            <b>{t('card.answers')}</b>
            <span className="fw-cnx-sub">{t('card.answersLine', { address: mailbox.address })}</span>
            {!returned.possible && <span className="fw-cnx-sub">{t('card.cameBackLine')}</span>}
          </span>
        </div>
        {returned.possible && (
          <div className="fw-cnx-row">
            <MailX size={18} aria-hidden />
            <span className="fw-cnx-cell">
              <b>{t(`card.returned.${looks}`)}</b>
              <span className="fw-cnx-sub">{looks === 'stopped' && returned.problem !== 'WRONG_PASSWORD' && returned.problem !== 'KEY_LOST' ? t('card.returned.noLine') : looks !== 'on' ? t(`card.returned.${looks}Line`) : returned.lookedAt ? t('card.returned.looked', { at: time(returned.lookedAt), count: returned.found }) : t('card.returned.notYet')}</span>
              {looks === 'on' && <span className="fw-cnx-sub">{t(mailbox.mode === 'FAKE' ? 'card.returned.practice' : 'card.returned.only')}</span>}
            </span>
            {canManage && (
              <Button size="sm" disabled={model.busy} onClick={() => actions?.onReturned?.(looks !== 'on')}>
                {t(`card.returned.${looks}Act`)}
              </Button>
            )}
          </div>
        )}
        <Disclosure summary={t('technician.title')}>
          <Technician key={queue.dailyLimit} state={model.state} busy={model.busy} onLimit={actions?.onLimit} onDisconnect={actions?.onDisconnect} />
        </Disclosure>
      </div>
    </Card>
  )
}

function Technician({ state, busy, onLimit, onDisconnect }: { readonly state: MailboxState; readonly busy: boolean; readonly onLimit?: ((dailyLimit: number) => void) | undefined; readonly onDisconnect?: (() => void) | undefined }) {
  const t = useT(NS)
  const locale = useLocale()
  const mailbox = state.mailbox!
  const queue = state.queue!
  const [limit, setLimit] = useState(String(queue.dailyLimit))
  const value = Number(limit)
  const good = Number.isInteger(value) && value >= MIN_DAILY_LIMIT && value <= queue.dailyMost
  return (
    <div className="fw-cnx-window">
      <p className="fw-cnx-sub">{t('technician.server', { host: mailbox.host, port: mailbox.port, mode: t(`technician.mode.${mailbox.mode}`) })}</p>
      {state.canManage && (
        <>
          <div className="fw-cnx-limit">
            <Field label={t('technician.limit')} hint={t('technician.limitHint', { most: formatNumber(queue.dailyMost, locale) })} error={good ? undefined : t('technician.limitWrong', { min: MIN_DAILY_LIMIT, max: queue.dailyMost })}>
              <Input inputMode="numeric" value={limit} onChange={(event) => setLimit(event.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <span className="fw-cnx-acts">
            <Button size="sm" disabled={busy || !good || value === queue.dailyLimit} onClick={() => onLimit?.(value)}>
              {t('technician.save')}
            </Button>
            <Button size="sm" variant="danger-outline" disabled={busy} onClick={() => onDisconnect?.()}>
              {t('act.disconnect')}
            </Button>
          </span>
        </>
      )}
    </div>
  )
}
