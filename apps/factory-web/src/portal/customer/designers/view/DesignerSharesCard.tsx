'use client'

import { useId, useState, type ReactNode } from 'react'
import { AlertCircle, Contact, Euro, History, Lock, MapPin } from 'lucide-react'
import { DESIGNER_SHARE_WHATS, type DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import { Banner, Card } from '@nexus/ui/components'
import { PHONE_TOUCH_CLASS, PhoneTouchProvider } from '@nexus/ui/patterns'
import { Button, Pill, Toggle, Tooltip } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { Place } from '../../../../lib/stand-still/Place'
import type { DesignerShare } from '../api'
import { describeWords, DESIGNERS_NS, rowWordsOf, say, type DesignerNames, type Phrase, type ShareRow } from '../model'
import { HistoryWindow } from './HistoryWindow'
import '../../../shared/account/account.css'
import '../../people/people.css'
import '../designers.css'

/**
 * N22 (owner round 2026-12-17, session 6; the design's pictures n22-people-*) — "What designers see" on People › Your people: prices ·
 * delivery and billing addresses · the customers' details, each with what the designers see now and one switch "Always share". The
 * brand's Admin switches; everyone else reads the same rows, their switches held with who can ("Read only"). "History" opens who shared
 * what, when, and who stopped it. On a phone every target is 44 px (the design system's phone touch sizes).
 */

export interface DesignerSharesCardModel {
  readonly state: 'loading' | 'error' | 'ready'
  readonly rows: readonly ShareRow[]
  readonly names: DesignerNames
  /** The brand's Admins by name ("Only your Admin (…) can change this."). */
  readonly admins: readonly string[]
  readonly mayManage: boolean
  /** Why the switches wait, or null. */
  readonly held: Phrase | null
  /** The last refusal (a key), or null. */
  readonly failed: string | null
  readonly history: readonly DesignerShare[]
}

export interface DesignerSharesCardActions {
  readonly onAlways?: (what: DesignerShareWhat, next: boolean) => void
  readonly onRetry?: () => void
}

const ICONS: Readonly<Record<DesignerShareWhat, ReactNode>> = {
  PRICE: <Euro size={16} aria-hidden />,
  ADDRESS: <MapPin size={16} aria-hidden />,
  END_CUSTOMER: <Contact size={16} aria-hidden />,
}

/** The three things before they are read, as they most often are: shared with nobody. They keep the place of the real ones. */
const UNREAD: readonly ShareRow[] = DESIGNER_SHARE_WHATS.map((what) => ({ what, always: null, orders: 0 }))

export function DesignerSharesCard({ model, actions = {} }: { readonly model: DesignerSharesCardModel; readonly actions?: DesignerSharesCardActions }) {
  const t = useT(DESIGNERS_NS)
  const [historyOpen, setHistoryOpen] = useState(false)
  const ready = model.state === 'ready'
  const reading = model.state === 'loading'
  const history = (
    <Button variant="link" size="sm" className="fw-dsee-history" onClick={() => setHistoryOpen(true)}>
      <History size={14} aria-hidden />
      {t('history.open')}
    </Button>
  )
  const whoChanges = (
    <>
      <Lock size={13} aria-hidden /> <span>{model.mayManage || model.admins.length === 0 ? t('card.onlyAdmin') : t('card.onlyAdminNamed', { names: model.admins.join(', ') })}</span>
    </>
  )
  return (
    <PhoneTouchProvider value>
      <section id="designers-see" className={`fw-pacc-section ${PHONE_TOUCH_CLASS}`} aria-labelledby="designers-see-title">
        <Card
          header={
            <span className="fw-ppeople-head">
              <span id="designers-see-title">{t('card.title')}</span>
              {ready && !model.mayManage ? <Pill tone="neutral">{t('card.readOnly')}</Pill> : null}
            </span>
          }
          headingLevel={2}
          description={describeWords(model.names, t)}
          headerAction={ready ? history : reading ? <Place>{history}</Place> : undefined}
        >
          {model.state === 'error' ? (
            <div className="fw-pacc-failed" role="alert">
              <AlertCircle size={18} aria-hidden />
              <span>{t('failed.read')}</span>
              <Button size="sm" onClick={() => actions.onRetry?.()}>
                {t('failed.retry')}
              </Button>
            </div>
          ) : (
            <>
              <ul className="fw-pacc-topics" aria-busy={reading || undefined}>
                {(reading ? UNREAD : model.rows).map((row) => (
                  <SwitchRow key={row.what} row={row} reading={reading} held={say(t, model.held)} onSwitch={(next) => actions.onAlways?.(row.what, next)} />
                ))}
              </ul>
              {model.failed ? <Banner tone="danger">{t(model.failed)}</Banner> : null}
              <p className="fw-ppeople-lock">{reading ? <Place>{whoChanges}</Place> : whoChanges}</p>
            </>
          )}
        </Card>
        <HistoryWindow open={historyOpen} rows={model.history} onClose={() => setHistoryOpen(false)} />
      </section>
    </PhoneTouchProvider>
  )
}

/** One thing: its icon, its name, what the designers see of it now, and the switch (held: it keeps its place and says why). `reading`: the last two keep their place. */
function SwitchRow({ row, reading, held, onSwitch }: { readonly row: ShareRow; readonly reading: boolean; readonly held: string | null; readonly onSwitch: (next: boolean) => void }) {
  const t = useT(DESIGNERS_NS)
  const id = useId()
  const toggle = (
    <Toggle
      id={id}
      checked={row.always !== null}
      onChange={(next) => (held ? undefined : onSwitch(next))}
      aria-labelledby={`${id}-label ${id}-name`}
      aria-describedby={`${id}-words`}
      {...(held ? { 'aria-disabled': true, 'aria-description': held } : {})}
    />
  )
  const seen = rowWordsOf(row)
    .map((phrase) => say(t, phrase))
    .join(' ')
  const share = (
    <>
      <label className="fw-dsee-label" id={`${id}-label`} htmlFor={id}>
        {t('card.alwaysShare')}
      </label>
      {held ? (
        <Tooltip label={held} portal>
          {toggle}
        </Tooltip>
      ) : (
        toggle
      )}
    </>
  )
  return (
    <li className="fw-pacc-topic fw-dsee-row">
      <span className="fw-dsee-icon" aria-hidden="true">
        {ICONS[row.what]}
      </span>
      <span className="fw-pacc-topic-name fw-dsee-text">
        <span className="fw-pacc-strong" id={`${id}-name`}>
          {t(`card.what.${row.what}`)}
        </span>
        <span className="fw-pacc-muted" id={`${id}-words`}>
          {reading ? <Place>{seen}</Place> : seen}
        </span>
      </span>
      <span className="fw-dsee-switch">{reading ? <Place>{share}</Place> : share}</span>
    </li>
  )
}
