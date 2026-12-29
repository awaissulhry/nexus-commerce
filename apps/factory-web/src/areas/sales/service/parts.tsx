'use client'

import { useCallback, type ReactNode } from 'react'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button, Pill, Tag, type Tone } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { QualityMessages } from '../../quality/_shared/parts'
import { chipClassOf } from '../../_shared/record-frame/band-chip' // owr-b-5b: the design's flag (the band's chips)
import type { CasePriority, CaseRow, CaseStatus, CaseKind } from './api'
import { NS, type Notice, type Phrase } from './model'
import { ActLine } from '../../../lib/undo/ActLine'
import './service.css'

/** The page's catalogues: `sales-service`, the shared `quality` (the record frame's words), `lists`, `records` and `search` (a linked record's status). */
export function ServiceMessages({ children }: { children?: ReactNode }) {
  return <QualityMessages namespaces={[NS, 'search']}>{children}</QualityMessages>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** Parameters that are themselves keys of the catalogue (said in words first). */
const KEY_PARAM = /^(view|kind|cover|status|decision|right|channel|wish|priority|purpose|linkType)\.[A-Za-z_]+$/

/**
 * `t` for a key, `say` for a phrase: a parameter that is itself a key (`status.OPEN`, `right.sales.service.manage`) is said in
 * words first; a day (`2026-11-12`) in the page's date format. `day` and `when` draw a business day and an instant.
 */
export function useWords() {
  const t = useT(NS)
  const locale = useLocale()
  const say = useCallback(
    (phrase: Phrase | null | undefined): string | null => {
      if (!phrase) return null
      const params: Record<string, string | number> = {}
      for (const [name, value] of Object.entries(phrase.params ?? {})) {
        if (typeof value === 'string' && (KEY_PARAM.test(value) || value.startsWith('right.'))) params[name] = t(value)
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

const STATUS_TONE: Readonly<Record<CaseStatus, Tone>> = { NEW: 'info', OPEN: 'info', WAITING_CUSTOMER: 'warning', WAITING_PART: 'warning', RESOLVED: 'success', CLOSED: 'neutral' }
// owr-b-5b (plan § 3 D12): `flag` — drawn in the record band as the design's flag in its tone (owr-b-12's chipClassOf); absent: as before.
export function StatusPill({ status, flag = false }: { status: CaseStatus; flag?: boolean }) {
  const { t } = useWords()
  return (
    <Pill tone={STATUS_TONE[status]} className={flag ? chipClassOf(STATUS_TONE[status]) : undefined}>
      {t(`status.${status}`)}
    </Pill>
  )
}

// owr-b-22a (brief owr-b-22 B3): the kind left the record band (the Case tab's facts say it) — no band flag any more.
export function KindTag({ kind }: { kind: CaseKind }) {
  const { t } = useWords()
  return <Tag tone={kind === 'SAFETY' ? 'danger' : 'neutral'}>{t(`kind.${kind}`)}</Tag>
}

// owr-b-5b: as a band flag a normal or low priority is a plain chip (a neutral flag) with the same words.
export function PriorityTag({ priority, flag = false }: { priority: CasePriority; flag?: boolean }) {
  const { t } = useWords()
  if (priority === 'NORMAL' || priority === 'LOW')
    return flag ? (
      <Tag tone="neutral" className={chipClassOf('neutral')}>
        {t(`priority.${priority}`)}
      </Tag>
    ) : (
      <span className="fw-svc-hint">{t(`priority.${priority}`)}</span>
    )
  const tone = priority === 'URGENT' ? 'danger' : 'warning'
  return (
    <Tag tone={tone} className={flag ? chipClassOf(tone) : undefined}>
      {t(`priority.${priority}`)}
    </Tag>
  )
}

const COVER_TONE: Readonly<Record<CaseRow['cover']['state'], Tone>> = { LEGAL_GUARANTEE: 'success', FACTORY_GUARANTEE: 'info', OUT_OF_COVER: 'neutral', UNKNOWN: 'warning' }
/** The Cover column: the decided cover with its decision, else what the check points to ("suggested"), in words. */
export function CoverTag({ cover }: { cover: CaseRow['cover'] }) {
  const { t } = useWords()
  return (
    <span className="fw-svc-cell">
      <Tag tone={COVER_TONE[cover.state]}>{t(`cover.${cover.state}`)}</Tag>
      <span className="fw-svc-hint">{cover.decided && cover.decision ? t(`decision.${cover.decision}`) : cover.state === 'UNKNOWN' ? t('cover.noDelivery') : t('cover.suggested')}</span>
    </span>
  )
}

/** One notice (a receipt, a refusal, a page notice) with its link and the lines under it. */
export function NoticeLine({ notice, onDismiss, after = false }: { notice: Notice | null | undefined; onDismiss?: () => void; /** It answers an act of the person, on the page itself (never a standing line, never in a window). */ after?: boolean }) {
  const { t, say } = useWords()
  if (!notice) return null
  const action = (
    <span className="fw-svc-actions">
      {notice.link && (
        <Button size="sm" variant="quiet" asChild>
          <Link href={notice.link.href}>{say(notice.link.label)}</Link>
        </Button>
      )}
      {onDismiss && (
        <Button size="sm" variant="quiet" onClick={onDismiss}>
          {t('common.dismiss')}
        </Button>
      )}
    </span>
  )
  const under = notice.lines && notice.lines.length > 0 ? (
      <ul className="fw-svc-lines">
        {notice.lines.map((line, index) => (
          <li key={index}>{say(line)}</li>
        ))}
      </ul>
    ) : null
  // The answer of a press, on the page itself: done, it is said at the foot; all else stays there until it is closed, and comes into sight.
  return after ? (
    <ActLine said={notice} tone={notice.tone} title={say(notice) ?? ''} onSaid={notice.link ? undefined : onDismiss} action={action}>
      {under}
    </ActLine>
  ) : (
    <Banner tone={notice.tone} title={say(notice)} action={action}>
      {under}
    </Banner>
  )
}

/** Is a key press the page's (not typed into a field, not in a dialog or a menu, no modifier)? */
export function isPageKey(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return false
  const target = event.target as HTMLElement | null
  if (!target) return true
  if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], .ag-cell-inline-editing')) return false
  return !target.isContentEditable
}
