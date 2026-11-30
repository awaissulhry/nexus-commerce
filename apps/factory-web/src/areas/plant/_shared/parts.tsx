'use client'

import { useEffect, useMemo, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { AlertTriangle, FileX, Lock, ShieldOff, Wrench } from 'lucide-react'
import { Banner, Card, EmptyState } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal, StepUpModal } from '../../../lib/i18n/ds-parts'
import { listKeys, type ListKey } from '../../../list-frame/model'
import { formatNumber, formatTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { iconOf } from '../../../lib/plant/symptom-icons'
import type { JobStatus, MachineStatus, Priority, RequestStatus, Symptom } from './api'
import { JOB_TONE, labelOf, MACHINE_TONE, PRIORITY_TONE, REQUEST_TONE, TIME_ZONE, type Words } from './model'
import './plant.css'
import { chipClassOf } from '../../_shared/record-frame/band-chip' // owr-b-6a: the record band's chips (owr-b-16)
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../lib/i18n/rights'
// owr-b-6c (plan § 3 D12): the shared record frame (its design band, its doors).
import { RecordFrame as SharedRecordFrame, useRecordFrame, type RecordFrameState } from '../../_shared/record-frame/RecordFrame'

/**
 * View parts every Plant maintenance page shares (B-W2a-53): the catalogue wrapper (`plant`, the list frame's `lists`,
 * the icon reason grid's `reason-kit`, the board's `boardview-kit`), the state pills in words, a symptom's icon and words
 * (the group's own words in the page's language), a cost amount (drawn only with the cost grain), a notice, the record
 * band with its states, the keys list behind `?` and the step-up dialog of a signing act. No colour carries a meaning
 * alone: each pill says its state.
 */

export const PLANT_NAMESPACES = ['plant', 'lists', 'reason-kit', 'boardview-kit', 'photo-kit'] as const

export function PlantMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={PLANT_NAMESPACES}>{children}</WithMessages>
}

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The Plant pages' words (`plant`). */
export function useWords(): Translate {
  const t = useT('plant')
  return useMemo<Translate>(() => (key, params) => t(key, params), [t])
}

export const say = (t: Translate, words: Words | null | undefined): string | null => (words ? t(words.key, words.params) : null)

// ---- pills -------------------------------------------------------------------------------------------------------------------

// owr-b-6a (plan § 3 D12): in a record band, the design's flag look (the shared chipClassOf, owr-b-16) — `flag`: the machine band's ONE
// status; `chip` (band rule R3): the job band's chip, a DS Tag of the same tone and words beside the job's ONE pill. Off by default.
export function MachinePill({ status, locked = false, flag = false, chip = false }: { status: MachineStatus; locked?: boolean; flag?: boolean; chip?: boolean }) {
  const t = useWords()
  const words = locked ? (
    <>
      <Lock size={11} aria-hidden /> {t('machineStatus.LOCKED')}
    </>
  ) : (
    t(`machineStatus.${status}`)
  )
  return chip ? (
    <Tag tone={MACHINE_TONE[status]} className={chipClassOf(MACHINE_TONE[status])}>
      {words}
    </Tag>
  ) : (
    <Pill tone={MACHINE_TONE[status]} dot className={flag ? chipClassOf(MACHINE_TONE[status]) : undefined}>
      {words}
    </Pill>
  )
}

export function RequestPill({ status }: { status: RequestStatus }) {
  const t = useWords()
  return <Pill tone={REQUEST_TONE[status]}>{t(`requestStatus.${status}`)}</Pill>
}

// owr-b-6a (plan § 3 D12): `flag` — in the job's record band, the design's flag look (the shared chipClassOf, owr-b-16). Off by default.
export function JobPill({ status, flag = false }: { status: JobStatus; flag?: boolean }) {
  const t = useWords()
  return (
    <Pill tone={JOB_TONE[status]} className={flag ? chipClassOf(JOB_TONE[status]) : undefined}>
      {t(`jobStatus.${status}`)}
    </Pill>
  )
}

// owr-b-6a: `flag` — the job band's chip in the design's flag look. Off by default.
export function PriorityTag({ priority, flag = false }: { priority: Priority; flag?: boolean }) {
  const t = useWords()
  return (
    <Tag tone={PRIORITY_TONE[priority]} title={t(`priorityHint.${priority}`)} className={flag ? chipClassOf(PRIORITY_TONE[priority]) : undefined}>
      {t(`priority.${priority}`)}
    </Tag>
  )
}

export function UnsafeTag({ signed = false }: { signed?: boolean }) {
  const t = useWords()
  return signed ? (
    <Tag tone="neutral">{t('unsafe.signed')}</Tag>
  ) : (
    <Tag tone="danger">
      <AlertTriangle size={11} aria-hidden /> {t('unsafe.tag')}
    </Tag>
  )
}


// ---- symptoms ----------------------------------------------------------------------------------------------------------------

/** The icons of the group's lists (factory-domain plant/starter ids → lucide): one map in src/lib, shared with the floor. */
export { iconOf }

/** A symptom as the queue shows it: its icon and its words (the group's own, in the page's language); none: the words typed. */
export function SymptomText({ symptom, description }: { symptom: Symptom | null; description?: string | null }) {
  const t = useWords()
  const locale = useLocale()
  if (!symptom) {
    return (
      <span className="fw-pl-symptom">
        <Wrench size={14} aria-hidden />
        <span className="fw-pl-ellipsis">{description || t('symptom.none')}</span>
      </span>
    )
  }
  const Icon = iconOf(symptom.icon)
  return (
    <span className="fw-pl-symptom">
      <Icon size={14} aria-hidden />
      <span className="fw-pl-ellipsis">{labelOf(symptom, locale)}</span>
    </span>
  )
}

// ---- money -------------------------------------------------------------------------------------------------------------------

/**
 * A machine's purchase cost (minor units of the company's currency; the API gives no currency on the machine, so the
 * company's euro is assumed — named in the step's notes). The caller draws nothing without the cost grain.
 */
export function Cost({ minor }: { minor: number | null | undefined }) {
  const locale = useLocale()
  if (minor === null || minor === undefined) return <span className="fw-pl-num">—</span>
  return <span className="fw-pl-num">{formatNumber(minor / 100, locale, { style: 'currency', currency: 'EUR' })}</span>
}

// ---- states ------------------------------------------------------------------------------------------------------------------

export function NoPlantAccess({ permission = 'plant.view' }: { permission?: string }) {
  const t = useWords()
  return <EmptyState icon={<ShieldOff size={22} aria-hidden />} title={t('problem.forbidden')} description={t('problem.noPermission', { right: rightRef(permission) })} />
}

export interface Notice {
  readonly tone: 'success' | 'info' | 'warning' | 'danger'
  readonly words: Words
  /** A second line (the fix of a refusal, a count). */
  readonly detail?: Words | null
}

export function NoticeBanner({ notice, onDismiss }: { notice: Notice | null; onDismiss?: () => void }) {
  const t = useWords()
  if (!notice) return null
  return (
    <Banner
      tone={notice.tone}
      title={say(t, notice.words) ?? ''}
      action={
        onDismiss ? (
          <Button size="sm" variant="quiet" onClick={onDismiss}>
            {t('common.close')}
          </Button>
        ) : undefined
      }
    >
      {notice.detail ? say(t, notice.detail) : null}
    </Banner>
  )
}

/** A loaded thing: still reading, ready, not found, not allowed, or a failed read (a message key). */
export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'notFound' } | { status: 'forbidden' } | { status: 'error'; problem: string }

// ---- owr-b-6c (plan § 3 D12, pattern M): the incident moved onto the shared record frame; the area's own band (the DS dense header in the
// page body) is gone. What a Plant record page shares with the frame: its states before the read, and the frame's doors.

/**
 * A Plant record's states before it is read (loading, failed, not found, no right): the design band of the shared record frame (‹ back,
 * the record's kind or a Skeleton — the band never jumps once it is read), then today's state card with the same words.
 */
export function PlantWaiting({ backHref, backLabel, loaded, noun, recordType, permission = 'plant.view', onRetry }: { backHref: string; backLabel: string; loaded: Loaded<unknown>; noun: string; recordType: string; permission?: string; onRetry?: () => void }) {
  const t = useWords()
  return (
    <SharedRecordFrame recordType={recordType} personId={null} thread={null} threadLabel={noun} band={{ back: <Link href={backHref}>{backLabel}</Link>, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : noun, moreLabel: t('record.more'), design: true }}>
      <div className="fw-pl">
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-pl-hint" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-pl-stack tight">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} height={22} />
              ))}
            </div>
          </Card>
        ) : (
          <Card padded>
            <EmptyState
              icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
              title={t(loaded.status === 'error' ? 'record.failed' : loaded.status === 'forbidden' ? 'problem.forbidden' : 'record.notFound')}
              description={loaded.status === 'error' ? t(loaded.problem) : loaded.status === 'forbidden' ? t('problem.noPermission', { right: rightRef(permission) }) : t('record.notFoundBody')}
              action={
                loaded.status === 'error' ? (
                  <Button size="sm" onClick={onRetry}>
                    {t('common.retry')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link href={backHref}>{backLabel}</Link>
                  </Button>
                )
              }
            />
          </Card>
        )}
      </div>
    </SharedRecordFrame>
  )
}

/**
 * The shared frame's doors for a page key or a ⋯ line built outside the frame (the record's `?` opens the frame's Keyboard window):
 * a child of the frame keeps `useRecordFrame()` in the page's ref (the work order's pattern, WorkOrderRecordView FrameDoors).
 */
export function FrameDoors({ into }: { into: RefObject<RecordFrameState | null> }): null {
  const frame = useRecordFrame()
  useEffect(() => {
    into.current = frame
  })
  return null
}
// ---- end owr-b-6c

/** `?` and the footer's "All shortcuts": every key of the screen (its own first, then the list frame's). */
export function KeysModal({ own, withSelection = true, onClose }: { own: readonly ListKey[]; withSelection?: boolean; onClose: () => void }) {
  const t = useWords()
  const lists = useT('lists')
  return (
    <Modal open onClose={onClose} title={t('keys.title')} size="sm">
      <ul className="fw-pl-list">
        {listKeys(own, withSelection).map((entry) => (
          <li key={`${entry.keys.join('+')}-${entry.does}`}>
            <b>{entry.keys.map((key) => (key === 'click' ? lists('keys.click') : key)).join(' ')}</b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
          </li>
        ))}
      </ul>
    </Modal>
  )
}

/** The step-up of a signing act, open while the API waits for a fresh code (`StepUpState` of hooks.ts). */
export interface StepUpState {
  readonly open: boolean
  readonly busy: boolean
  /** A message key of what the code allows. */
  readonly sentence: string
  /** A message key of the last refusal of a code. */
  readonly problem: string | null
}

export const STEP_UP_CLOSED: StepUpState = Object.freeze({ open: false, busy: false, sentence: '', problem: null })

/**
 * The fresh authenticator code of a signing act (design 00 §3.8: asked at the moment of the act): the DS StepUpModal
 * (B-W2b-18; it was composed here while the DS part spoke English only) with this screen's title, sentence, verb and
 * refusal — six digits arm the verb, Enter signs, the field comes back focused after a refused code.
 */
export function StepUpDialog({ state, onSubmit, onCancel }: { state: StepUpState; onSubmit?: (code: string) => void; onCancel?: () => void }) {
  const t = useWords()
  return (
    <StepUpModal
      open={state.open}
      title={t('stepUp.title')}
      sentence={state.sentence ? t(state.sentence) : ''}
      busy={state.busy}
      error={state.problem ? t(state.problem) : null}
      onSubmit={(code) => onSubmit?.(code)}
      onClose={() => onCancel?.()}
      confirmLabel={t('stepUp.confirm')}
    />
  )
}

/** "Updated 10:42 · Live" — the list's freshness and the live stream's state, always in words. */
export function LiveLine({ asOf, live }: { asOf: string | null; live: 'connecting' | 'live' | 'offline' }) {
  const t = useWords()
  const locale = useLocale()
  return (
    <span className="fw-pl-status" role="status">
      {asOf ? t('list.updated', { time: formatTime(asOf, { locale, timeZone: TIME_ZONE }) }) : t('list.notYet')}
      {' · '}
      {t(`live.${live}`)}
    </span>
  )
}
