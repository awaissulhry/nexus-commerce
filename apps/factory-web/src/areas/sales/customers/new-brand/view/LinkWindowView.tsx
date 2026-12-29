'use client'

import { useState } from 'react'
import { Ban, Bell, Check, Clock, Copy, Link2, Mail, RefreshCw, User } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { waLink } from '../../../../../lib/whatsapp'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { mailWords, NS, type LinkToGive } from '../model'
import { Fact } from './NewBrandView'
import '../new-brand.css'

/**
 * The link of one person, to give by hand: the same window after New brand, New link… and Invite…. WhatsApp opens with the person's
 * number and the words ready (the office person presses Send there; the app does not know whether they did), or Copy. The link is shown
 * this one time; "Stop the link" kills it at once. Fetches nothing.
 */
export interface LinkWindowModel {
  readonly give: LinkToGive | null
  /** The words that go with the link, in the person's language. */
  readonly message: string
  readonly stopping: boolean
  /** Why the link did not stop, in words. */
  readonly problem: string | null
}

export function LinkWindowView({ model, actions }: { readonly model: LinkWindowModel; readonly actions?: { readonly onStop?: () => void; readonly onDone?: () => void } }) {
  const t = useT(NS)
  const locale = useLocale()
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null)
  const { give } = model
  if (!give) return null
  const name = firstName(give.name)
  const mail = mailWords(give.delivery)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(give.link ?? '')
      setSaid('copied')
    } catch {
      setSaid('failed')
    }
  }
  return (
    <WindowShell
      open
      onClose={() => actions?.onDone?.()}
      icon={give.first ? Check : give.again ? RefreshCw : Link2}
      tone={give.first ? 'emerald' : 'blue'}
      title={give.first ? t('done.title', { brand: give.brand }) : t('done.linkTitle', { name: give.name })}
      subtitle={give.link === null ? give.brand : give.first ? t(mail === 'mailSent' ? 'done.subMail' : 'done.sub', { name }) : give.brand}
      leave={false}
      more={
        give.link && !give.signIn ? (
          <Button size="sm" onClick={() => actions?.onStop?.()} heldReason={model.stopping ? t('done.stopping') : null}>
            <Ban size={14} aria-hidden /> {t('done.stop')}
          </Button>
        ) : undefined
      }
      act={{ words: t('done.close'), onAct: () => actions?.onDone?.() }}
    >
      <div className="fw-nb">
        {model.problem && <Banner tone="danger" title={model.problem} />}
        {give.link === null ? (
          <Banner tone="info" title={t('done.gone', { brand: give.brand })} />
        ) : (
          <>
            <Input readOnly value={give.link} aria-label={t('done.linkLabel', { name: give.name })} onFocus={(event) => event.currentTarget.select()} className="fw-nb-link" />
            <div className="fw-nb-send">
              <Button variant="primary" asChild>
                <a href={waLink(give.phone, model.message)} target="_blank" rel="noopener noreferrer">
                  {t('done.whatsapp')}
                </a>
              </Button>
              <Button onClick={() => void copy()}>
                {said === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {t(said === 'copied' ? 'done.copied' : 'done.copy')}
              </Button>
            </div>
            {said === 'failed' && (
              <p role="status" className="fw-nb-hint">
                {t('done.copyFailed')}
              </p>
            )}
            <ul className="fw-nb-facts">
              <Fact icon={<Clock size={15} />}>{give.signIn ? t('done.minutes') : t('done.until', { date: formatDate(give.expiresAt, { locale }) })}</Fact>
              <Fact icon={<User size={15} />}>
                {t('done.once', { name })} {t('done.giveOnly', { name })}
              </Fact>
              {give.first || give.noOther ? null : <Fact icon={<RefreshCw size={15} />}>{t(give.again && !give.signIn ? 'done.oldPassword' : 'done.oldStopped')}</Fact>}
              {!give.again && <Fact icon={<Bell size={15} />}>{t('done.hear', { name })}</Fact>}
              <Fact icon={<Mail size={15} />}>{give.again ? t('done.againMail') : t(`done.${mail}`, { email: give.email })}</Fact>
            </ul>
          </>
        )}
      </div>
    </WindowShell>
  )
}
