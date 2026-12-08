'use client'

import { useCallback, type ReactNode } from 'react'
import { Banner, Card, EmptyState } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime, formatTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import type { LiveState } from '../../../shell/live/use-live'
import { NAMESPACES, NS, ORDER_TONE, PRIORITY_TONE, REQUEST_TONE, type ChangeKind, type ChangeOrderStatus, type ChangePriority, type ChangeRequestStatus, type Notice, type Phrase } from './model'
import { chipClassOf } from '../../_shared/record-frame/band-chip' // owr-b-5c: `flag` — the record band's chip as the design's flag
import './changes.css'

/** The page's catalogues (`products-changes`, the list frame's `lists`) around a view. */
export function ChangesMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={[...NAMESPACES]}>{children}</WithMessages>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const KEYED = /^(kind|request|order|smv|source|priority|effect|decision|right|field|section|tile|person|disposition)\./

/**
 * `t` for a key, `say` for a phrase: a parameter that is itself a key of the catalogue (`request.OPEN`, `source.CUSTOMER`,
 * `right.parties.view`) is said in words first; a day (`2026-11-12`) in the page's date format.
 */
export function useWords() {
  const t = useT(NS)
  const locale = useLocale()
  const say = useCallback(
    (phrase: Phrase | null | undefined): string | null => {
      if (!phrase) return null
      const params: Record<string, string | number> = {}
      for (const [name, value] of Object.entries(phrase.params ?? {})) {
        if (typeof value === 'string' && KEYED.test(value)) params[name] = t(value)
        else if (typeof value === 'string' && DATE.test(value)) params[name] = formatDate(`${value}T12:00:00Z`, { locale })
        else params[name] = value
      }
      return t(phrase.key, params)
    },
    [t, locale],
  )
  const day = useCallback((value: string | null | undefined) => (value ? formatDate(DATE.test(value) ? `${value}T12:00:00Z` : value, { locale }) : '—'), [locale])
  const when = useCallback((value: string | null | undefined) => (value ? formatDateTime(value, { locale }) : '—'), [locale])
  return { t, say, locale, day, when }
}

// owr-b-22a (brief owr-b-22 B3): the kind left the record band (the Change tab's Kind fact says it) — no flag face any more.
export function KindTag({ kind }: { kind: ChangeKind }) {
  const { t } = useWords()
  return <Tag tone={kind === 'order' ? 'info' : kind === 'smv' ? 'warning' : 'neutral'}>{t(`kind.${kind}`)}</Tag>
}

// owr-b-5c (plan § 3 D12): `flag` — drawn in the record band as the design's flag in its tone (owr-b-12's chipClassOf); absent: as before.
export function RequestPill({ status, flag = false }: { status: ChangeRequestStatus; flag?: boolean }) {
  const { t } = useWords()
  return (
    <Pill tone={REQUEST_TONE[status]} className={flag ? chipClassOf(REQUEST_TONE[status]) : undefined}>
      {t(`request.${status}`)}
    </Pill>
  )
}

export function OrderPill({ status, flag = false }: { status: ChangeOrderStatus; flag?: boolean }) {
  const { t } = useWords()
  return (
    <Pill tone={ORDER_TONE[status]} className={flag ? chipClassOf(ORDER_TONE[status]) : undefined}>
      {t(`order.${status}`)}
    </Pill>
  )
}

/** owr-gh-s2-s4v-products (visual review V10-P03#1, V10-P04#1): `fit` keeps the chip its own size in a field (a field's column stretches
 * its child: "High" was a bar across the column). */
export function PriorityTag({ priority, flag = false, fit = false }: { priority: ChangePriority; flag?: boolean; fit?: boolean }) {
  const { t } = useWords()
  return (
    <Tag tone={PRIORITY_TONE[priority]} className={[flag ? chipClassOf(PRIORITY_TONE[priority]) : '', fit ? 'fw-chg-fit' : ''].filter(Boolean).join(' ') || undefined}>
      {t(`priority.${priority}`)}
    </Tag>
  )
}

/** One notice (a receipt or a refusal) with the places the API named under it. */
export function NoticeLine({ notice, lines, onDismiss }: { notice: Notice | null | undefined; lines?: readonly Phrase[]; onDismiss?: () => void }) {
  const { t, say } = useWords()
  if (!notice) return null
  return (
    <Banner
      tone={notice.tone}
      title={say(notice)}
      action={
        onDismiss ? (
          <Button size="sm" variant="quiet" onClick={onDismiss}>
            {t('common.dismiss')}
          </Button>
        ) : undefined
      }
    >
      {lines && lines.length > 0 ? (
        <ul className="fw-chg-lines">
          {lines.map((line, index) => (
            <li key={index}>{say(line)}</li>
          ))}
        </ul>
      ) : null}
    </Banner>
  )
}

/** When the list was read and whether changes arrive live. */
export function Freshness({ asOf, live }: { asOf: string | null; live: LiveState }) {
  const { t, locale } = useWords()
  return (
    <span className="fw-chg-asof" role="status">
      {asOf ? <time dateTime={asOf}>{t('common.updated', { time: formatTime(asOf, { locale }) })}</time> : t('common.notYet')}
      {' · '}
      {t(`live.${live}`)}
    </span>
  )
}

/** "You don't have access to changes" + the roles that have it (design noPermission). */
export function NoAccess() {
  const { t } = useWords()
  return (
    <div className="fw-chg">
      <Card padded>
        <EmptyState title={t('noAccess.title')} description={t('noAccess.body')} />
      </Card>
    </div>
  )
}

/** The head of a page under the shell's band: one plain sentence, the freshness, the actions with the primary last. */
export function PageHead({ intro, status, actions }: { intro?: ReactNode; status?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="fw-chg-head">
      <div className="fw-chg-head-text">
        {intro && <p className="fw-chg-intro">{intro}</p>}
        {status}
      </div>
      {actions && <div className="fw-chg-actions">{actions}</div>}
    </div>
  )
}

/** Is a key press the page's (not typed into a field, not in a menu, no modifier)? `inDialog`: a key of the open dialog itself. */
export function isPageKey(event: KeyboardEvent, inDialog = false): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return false
  const target = event.target as HTMLElement | null
  if (!target) return true
  if (target.closest(`input, textarea, select, [contenteditable="true"], [role="menu"], .ag-cell-inline-editing${inDialog ? '' : ', [role="dialog"]'}`)) return false
  return !target.isContentEditable
}
