'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../i18n/provider'
import type { PaperMail } from '../api'

/**
 * Beside "sent" on a record: its mail waits, did not go, or may not have gone — with why, and where it is repaired. Nothing while the mail
 * is on its way or went: "sent" is true then. The words are the ones of the page Connections (`connections-home`). Fetches nothing.
 */
export interface PaperMailModel {
  readonly mail: PaperMail | null
  /** The record's type: it names the paper ("the confirmation"). */
  readonly type: string
  /** The list "Mails that did not go", for who may read it. */
  readonly href: string | null
}

/** The records whose paper has a name of its own (`paper.of`). */
const NAMED: ReadonlySet<string> = new Set(['SalesOrder', 'Quote', 'PurchaseOrder', 'PaymentReminder', 'Invoice'])
const TONE = { WAITS: 'warning', NOT_SURE: 'warning', NOT_GONE: 'danger', CAME_BACK: 'danger', STOPPED: 'warning' } as const
export const needsAWord = (mail: PaperMail | null): mail is PaperMail & { readonly state: keyof typeof TONE } => mail !== null && mail.state in TONE

export function PaperMailLine({ model }: { readonly model: PaperMailModel }) {
  const t = useT('connections-home')
  const { mail } = model
  if (!needsAWord(mail)) return null
  const why = mail.state === 'WAITS' ? t(`why.waits.${mail.waitingFor ?? 'NO_ANSWER'}`) : mail.state === 'CAME_BACK' ? t(mail.back ? `why.back.${mail.back === 'WRONG_ADDRESS' && !mail.blocked ? 'WRONG_NOT_BLOCKED' : mail.back}` : 'why.complained') : mail.state === 'STOPPED' ? t('paper.stoppedWhy') : t(mail.code ? `why.code.${mail.code}` : 'why.unknown')
  return (
    <Banner tone={TONE[mail.state]} title={t(`paper.${mail.state}`, { paper: t(`paper.of.${NAMED.has(model.type) ? model.type : 'other'}`) })}>
      {why} {model.href && mail.state !== 'STOPPED' ? <Link href={model.href}>{t('paper.look')}</Link> : null}
    </Banner>
  )
}
