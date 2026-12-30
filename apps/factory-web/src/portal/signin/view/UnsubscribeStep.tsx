'use client'

import Link from 'next/link'
import { BellOff, Link2Off, MailQuestion } from 'lucide-react'
import { Banner, Card } from '@nexus/ui/components'
import { EndState } from '@nexus/ui/components/EndState/index'
import { Button, Spinner } from '@nexus/ui/primitives'
import { useDsLabels } from '../../../lib/i18n/ds-labels'
import { useT } from '../../../lib/i18n/provider'
import type { PortalSignInViewModel, SignInAction, SignInScreen } from './PortalSignInView'

const STAY = { ALL: 'unsubscribe.stayWhat', OURS: 'unsubscribe.stayOurs', NONE: 'unsubscribe.staySignIn' } as const

/** The mail link "Stop these e-mails": whose mail, what stops and what still comes, one press, and the way back. */
export type UnsubscribeScreen = Extract<SignInScreen, { kind: 'unsubscribe' }>

export function UnsubscribeStep({ model, screen, held, onAction }: { readonly model: PortalSignInViewModel; readonly screen: UnsubscribeScreen; readonly held: string | null; readonly onAction?: ((action: SignInAction) => void) | undefined }) {
  const t = useT('portal-signin')
  const ds = useDsLabels()
  const { read } = screen
  if (read === 'dead' || read === 'failed') {
    const dead = read === 'dead'
    return (
      <EndState
        className="fw-psi-card"
        tone={dead ? 'warning' : 'info'}
        icon={dead ? <Link2Off aria-hidden /> : <MailQuestion aria-hidden />}
        title={t(dead ? 'unsubscribe.deadTitle' : 'unsubscribe.failedTitle')}
        body={t(dead ? 'unsubscribe.deadBody' : 'unsubscribe.failedBody')}
        headingLevel={1}
        focusOnMount={model.autoFocus ?? false}
        actions={dead ? [{ label: t('welcome.signIn'), variant: 'primary', onClick: () => onAction?.({ type: 'new-link' }) }] : [{ label: t('welcome.again'), variant: 'primary', onClick: () => onAction?.({ type: 'retry' }) }]}
        labels={ds.endState}
      />
    )
  }
  const off = screen.stopped || read.alreadyOff
  const settings = (
    <Button variant={off ? 'secondary' : 'link'} asChild>
      <Link href={read.settingsHref}>{t(off ? 'unsubscribe.back' : 'unsubscribe.some')}</Link>
    </Button>
  )
  return (
    <Card padded className="fw-psi-card">
      <div className="fw-psi-form">
        <div className="fw-psi-title" role={off ? 'status' : undefined}>
          <h1>{t(off ? 'unsubscribe.doneTitle' : 'unsubscribe.title')}</h1>
          <p>{t(off ? 'unsubscribe.doneLead' : 'unsubscribe.lead', { email: read.email })}</p>
        </div>
        {model.problem === 'saveFailed' && <Banner tone="danger">{t('unsubscribe.saveFailed')}</Banner>}
        <dl className="fw-psi-mails">
          <dt>{t(off ? 'unsubscribe.stopped' : 'unsubscribe.stops')}</dt>
          <dd>{read.topics.join(', ')}</dd>
          <dt>{t('unsubscribe.stay')}</dt>
          <dd>{t(STAY[read.stays])}</dd>
        </dl>
        {off ? (
          <div className="fw-psi-actions">
            <p className="fw-psi-hint">{t('unsubscribe.backHow')}</p>
            {settings}
          </div>
        ) : (
          <div className="fw-psi-actions">
            <Button variant="primary" size="lg" block autoFocus={model.autoFocus} onClick={() => onAction?.({ type: 'unsubscribe' })} heldReason={held ?? (model.busy ? t('unsubscribe.stopping') : null)}>
              {model.busy ? <Spinner size={14} /> : <BellOff size={16} aria-hidden />} {model.busy ? t('unsubscribe.stopping') : t('unsubscribe.action')}
            </Button>
            {held && <p className="fw-psi-held">{held}</p>}
            {settings}
          </div>
        )}
      </div>
    </Card>
  )
}
