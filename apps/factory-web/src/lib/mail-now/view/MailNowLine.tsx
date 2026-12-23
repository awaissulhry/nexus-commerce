'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../i18n/provider'
import { useMailNow, type MailNow } from '../context'

/** What the button of who may repair it says: a mailbox somebody paused goes on, one that does not answer is looked at. */
const repairOf = (because: MailNow['because']): string => (because === 'PAUSED' ? 'mailNow.goOn' : because === 'NO_ANSWER' ? 'mailNow.look' : 'mailNow.connect')

/** In whose name this mail goes (record-panels/api.ts MailCompany). */
export interface MailOf {
  readonly name: string
  readonly from: string | null
  readonly mayWrite: boolean
  readonly who: readonly string[]
  /** It answers a mail of this company, so it goes on from there, whatever page is open. */
  readonly answers: boolean
}

/**
 * One line in every window that sends mail. With a mailbox: from whose address it goes, and where answers come. Without: it will not go,
 * what to do by hand, and the button that repairs it for whoever may. `hand`: how this window's thing is given by hand; `quiet`: say
 * nothing while mail goes. `mail`: a message to a customer that all companies share goes in the name of ONE of them, and only from who may write
 * for it: the box says which, and who may. The words are the frame's (`shell`), so any page can draw it.
 */
export function MailNowLine({ hand = 'link', quiet = false, mail: of }: { readonly hand?: 'link' | 'paper' | 'message'; readonly quiet?: boolean; readonly mail?: MailOf | null | undefined }) {
  const t = useT('shell')
  const mail = useMailNow()
  if (!mail) return null
  if (mail.ready && of && !of.mayWrite)
    return (
      <Banner tone="warning" title={t('mailNow.notYours.title', { company: of.name })}>
        {of.who.length > 0 ? t('mailNow.notYours.who', { names: of.who.join(', ') }) : t('mailNow.notYours.ask')} {t(of.answers ? 'mailNow.notYours.goesOn' : 'mailNow.notYours.other', { company: of.name })}
      </Banner>
    )
  if (mail.ready && of && !of.from)
    return (
      <Banner tone="warning" title={t('mailNow.noAddress', { company: of.name })}>
        {t(`mailNow.hand.${hand}`)} {mail.canConnect ? <Link href={mail.href}>{t('mailNow.look')}</Link> : t('mailNow.ask')}
      </Banner>
    )
  const from = of ? of.from : mail.from
  if (mail.ready) return quiet || !from ? null : <p className="fw-mail-now">{t(mail.ownMailbox && from === mail.from ? 'mailNow.fromMailbox' : 'mailNow.from', { from })}{of?.answers ? ` ${t('mailNow.inName', { company: of.name })}` : ''}</p>
  return (
    <Banner tone="warning" title={t(`mailNow.not.${mail.because ?? 'NOT_CONNECTED'}`)}>
      {t(`mailNow.hand.${hand}`)} {mail.canConnect ? <Link href={mail.href}>{t(repairOf(mail.because))}</Link> : t('mailNow.ask')}
    </Banner>
  )
}

/** Only the way to repair it, for a window that says in its own words what happens without mail. */
export function MailNowConnect() {
  const t = useT('shell')
  const mail = useMailNow()
  if (!mail || mail.ready || !mail.canConnect) return null
  return <Link href={mail.href}>{t(repairOf(mail.because))}</Link>
}
