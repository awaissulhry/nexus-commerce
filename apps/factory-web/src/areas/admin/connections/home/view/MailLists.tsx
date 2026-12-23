'use client'

import Link from 'next/link'
import { MailCheck } from 'lucide-react'
import { Banner, EmptyState, SummaryTable } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { useLocale } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import type { BlockedAddress } from '../../delivery/api'
import { recordHref, recordName } from '../../delivery/model'
import type { NotGoneMail } from '../api'
import { mayArriveTwice, NS, whyKey } from '../model'
import { Failed, Reading, timeOf } from './ConnectionsHomeView'
import '../home.css'

/** The mails that reached nobody, each with why and the one button that helps; the addresses no mail goes to. Fetches nothing. */

export interface NotSentModel {
  readonly mails: readonly NotGoneMail[] | null
  readonly more: boolean
  readonly problem: string | null
  readonly prefix: string
  /** The tab Blocked addresses. */
  readonly blockedHref: string
  readonly now: string
  readonly busy: string | null
}

export interface NotSentActions {
  readonly onAgain?: (mail: NotGoneMail) => void
  readonly onNewLink?: (mail: NotGoneMail) => void
  /** "Block this address": another mail server called it wrong, and a person believes it. */
  readonly onBlock?: (mail: NotGoneMail) => void
  readonly onStop?: (mail: NotGoneMail) => void
  readonly onMore?: () => void
  readonly onRetry?: () => void
}

export function NotSentList({ model, actions }: { readonly model: NotSentModel; readonly actions?: NotSentActions }) {
  const t = useT(NS)
  const kinds = useT('admin-connections')
  const locale = useLocale()
  if (model.problem) return <Failed problem={model.problem} onRetry={actions?.onRetry} />
  if (!model.mails) return <Reading />
  if (model.mails.length === 0) return <EmptyState icon={<MailCheck size={22} aria-hidden />} title={t('notSent.empty')} description={t('notSent.emptyLine')} />
  return (
    <>
      <SummaryTable
        label={t('tab.notSent')}
        density="roomy"
        stackOnPhone
        columns={[t('notSent.to'), t('notSent.about'), t('notSent.why'), t('notSent.when'), t('col.act')]}
        widths={['23%', '18%', '31%', '12%', '16%']}
        rows={model.mails.map((mail) => {
          const href = recordHref(model.prefix, mail.record, mail.companyId, OFFICE_PAGES)
          const about = mail.record && mail.record.type !== 'User' ? recordName(mail.record) : kinds(`conn.delivery.kind.${mail.kind}`)
          return {
            id: mail.id,
            cells: [
              <span key="to" className="fw-cnx-cell">
                {mail.to.join(', ')}
              </span>,
              <span key="about" className="fw-cnx-cell">
                {href ? <Link href={href}>{about}</Link> : about}
                {mail.subject && <span className="fw-cnx-sub">{mail.subject}</span>}
              </span>,
              <span key="why" className="fw-cnx-cell">
                {mail.waitingFor && <Pill tone="warning">{t('notSent.waits')}</Pill>}
                {t(`why.${whyKey(mail)}`)}
                {mail.anew && mail.code !== 'SENT_ANEW' && <span className="fw-cnx-sub">{t('notSent.anew')}</span>}
              </span>,
              timeOf(mail.at, model.now, locale),
              <span key="acts" className="fw-cnx-acts">
                {mail.mayStop ? (
                  <Button size="sm" disabled={model.busy === mail.id} onClick={() => actions?.onStop?.(mail)}>
                    {t('notSent.stop')}
                  </Button>
                ) : mail.again === 'SEND' ? (
                  <Button size="sm" disabled={model.busy === mail.id} onClick={() => actions?.onAgain?.(mail)}>
                    {t(mail.moved.length > 0 ? 'notSent.newAddress' : mayArriveTwice(mail) ? 'notSent.againAsk' : 'notSent.again')}
                  </Button>
                ) : mail.again === 'NEW_LINK' ? (
                  <Button size="sm" disabled={model.busy === mail.id} onClick={() => actions?.onNewLink?.(mail)}>
                    {t('notSent.newLink')}
                  </Button>
                ) : mail.again === 'BLOCK' ? (
                  <Button size="sm" disabled={model.busy === mail.id} onClick={() => actions?.onBlock?.(mail)}>
                    {t('notSent.block')}
                  </Button>
                ) : mail.again === 'UNBLOCK' ? (
                  <Link href={model.blockedHref}>{t('notSent.blocked')}</Link>
                ) : (
                  href && <Link href={href}>{t('notSent.open')}</Link>
                )}
              </span>,
            ],
          }
        })}
      />
      {model.more && (
        <p className="fw-cnx-more">
          <Button onClick={() => actions?.onMore?.()}>{t('notSent.more')}</Button>
        </p>
      )}
    </>
  )
}

/** A mail that got no answer may have arrived: the person reads it before it goes a second time. */
export function TwiceWindow({ mail, busy, onGo, onClose }: { readonly mail: NotGoneMail; readonly busy: boolean; readonly onGo?: () => void; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t('twice.title')} subtitle={mail.to.join(', ')} act={{ words: t('twice.go'), busy, onAct: () => onGo?.() }}>
      <p>{t('twice.body')}</p>
    </WindowShell>
  )
}

/** Somebody has another address now: the person sees both, and the mail goes to the new one. It never goes to the old one. */
export function MovedWindow({ mail, busy, onGo, onClose }: { readonly mail: NotGoneMail; readonly busy: boolean; readonly onGo?: () => void; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t('moved.title')} subtitle={mail.subject ?? undefined} act={{ words: t('moved.go'), busy, onAct: () => onGo?.() }}>
      <div className="fw-cnx-window">
        <ul className="fw-cnx-list">
          {mail.moved.map((entry) => (
            <li key={entry.from}>{t('moved.line', { from: entry.from, to: entry.to })}</li>
          ))}
        </ul>
        {mayArriveTwice(mail) && <p>{t('twice.body')}</p>}
      </div>
    </WindowShell>
  )
}

/** "Do not send…": a mail that waits for the mailbox never leaves; said before the press, since it cannot come back. */
export function StopWindow({ mail, busy, refused, onGo, onClose }: { readonly mail: NotGoneMail; readonly busy: boolean; readonly refused: string | null; readonly onGo?: () => void; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t('stop.title')} subtitle={[mail.to.join(', '), mail.subject].filter(Boolean).join(' · ')} act={{ words: t('stop.go'), danger: true, busy, onAct: () => onGo?.() }}>
      <div className="fw-cnx-window">
        {refused && <Banner tone="danger" title={refused} />}
        <p>{t('stop.body')}</p>
      </div>
    </WindowShell>
  )
}

export interface BlockedModel {
  readonly addresses: readonly BlockedAddress[] | null
  readonly canLet: boolean
  readonly problem: string | null
  readonly now: string
}

export function BlockedList({ model, actions }: { readonly model: BlockedModel; readonly actions?: { readonly onLet?: (address: BlockedAddress) => void; readonly onRetry?: () => void } }) {
  const t = useT(NS)
  const locale = useLocale()
  if (model.problem) return <Failed problem={model.problem} onRetry={actions?.onRetry} />
  if (!model.addresses) return <Reading />
  if (model.addresses.length === 0) return <EmptyState icon={<MailCheck size={22} aria-hidden />} title={t('blocked.empty')} description={t('blocked.emptyLine')} />
  return (
    <SummaryTable
      label={t('tab.blocked')}
      density="roomy"
      stackOnPhone
      columns={[t('blocked.address'), t('blocked.why'), t('blocked.since'), t('col.act')]}
      widths={['34%', '34%', '14%', '18%']}
      rows={model.addresses.map((row) => ({
        id: row.id,
        cells: [
          <span key="address" className="fw-cnx-cell">
            {row.address}
          </span>,
          <span key="why" className="fw-cnx-cell">
            {t(`blocked.reason.${row.reason}`)}
          </span>,
          timeOf(row.at, model.now, locale),
          model.canLet ? (
            <Button key="let" size="sm" onClick={() => actions?.onLet?.(row)}>
              {t('blocked.let')}
            </Button>
          ) : (
            '–'
          ),
        ],
      }))}
    />
  )
}

/** Mail may go to the address again: said why it was stopped; the reason is kept with the change. */
export function LetWindow({ row, busy, refused, onGo, onClose }: { readonly row: BlockedAddress; readonly busy: boolean; readonly refused: string | null; readonly onGo?: () => void; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t('let.title')} subtitle={row.address} act={{ words: t('let.go'), busy, onAct: () => onGo?.() }}>
      <div className="fw-cnx-window">
        {refused && <Banner tone="danger" title={refused} />}
        {row.reason === 'COMPLAINT' && <Banner tone="warning" title={t('let.complaint')} />}
        <p>{t(`let.body.${row.reason}`)}</p>
      </div>
    </WindowShell>
  )
}

/** Tax office and carriers: who to ask and what to have ready. Nothing here pretends that the app can connect them. */
export function HowToWindow({ kind, onClose }: { readonly kind: 'tax' | 'carrier'; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t(`how.${kind}.title`)} subtitle={t(`how.${kind}.line`)}>
      <div className="fw-cnx-window">
        <b>{t('how.now')}</b>
        <ol>
          <li>{t(`how.${kind}.1`)}</li>
          <li>{t(`how.${kind}.2`)}</li>
          <li>{t(`how.${kind}.3`)}</li>
        </ol>
        <b>{t('how.later')}</b>
        <p>{t(`how.${kind}.later`)}</p>
      </div>
    </WindowShell>
  )
}
