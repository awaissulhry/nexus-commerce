'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../i18n/provider'
import { useMailNow, type MailNow } from '../context'

/** What the button of who may repair it says: a mailbox somebody paused goes on, one that does not answer is looked at. */
const repairOf = (because: MailNow['because']): string => (because === 'PAUSED' ? 'mailNow.goOn' : because === 'NO_ANSWER' ? 'mailNow.look' : 'mailNow.connect')

/**
 * One line in every window that sends mail. With a mailbox: from whose address it goes, and where answers come. Without: it will not go,
 * what to do by hand, and the button that repairs it for whoever may. `hand`: how this window's thing is given by hand; `quiet`: say
 * nothing while mail goes. The words are the frame's (`shell`), so any page can draw it.
 */
export function MailNowLine({ hand = 'link', quiet = false }: { readonly hand?: 'link' | 'paper' | 'message'; readonly quiet?: boolean }) {
  const t = useT('shell')
  const mail = useMailNow()
  if (!mail) return null
  if (mail.ready) return quiet || !mail.from ? null : <p className="fw-mail-now">{t(mail.ownMailbox ? 'mailNow.fromMailbox' : 'mailNow.from', { from: mail.from })}</p>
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
