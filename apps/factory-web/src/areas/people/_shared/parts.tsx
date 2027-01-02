'use client'

import { useMemo, type ReactNode } from 'react'
import { ShieldOff } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { LawRef } from '@nexus/ui/components/LawRef/index'
import { PrivacyNote } from '@nexus/ui/components/PrivacyNote/index'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { Modal, useDsWords } from '../../../lib/i18n/ds-parts'
import { listKeys, type ListKey } from '../../../list-frame/model'
import { formatTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import type { EmployeeKind, Lifecycle, Sight } from './api'
import { KIND_TONE, LIFECYCLE_TONE, type Words } from './model'
import './people.css'
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../lib/i18n/rights'
// owr-b-6c (plan § 3 D12): the ONE way a band draws its chips; owr-b-19: the pattern-M look of a People record before the read.
import type { WaitingLook } from '../../_shared/record-frame/pattern-m'
import { chipClassOf } from '../../_shared/record-frame/band-chip'
import { pageTimeZone } from '../../../lib/i18n/clock'
import { KeyText } from '../../../lib/keys/keys'
import { Place } from '../../../lib/stand-still/Place'

/**
 * View parts every People page shares (B-W2b-55): the catalogue wrapper (`people`, the list frame's `lists`, the DS
 * words), the state pills in words, the privacy note said before a People page reads any person (B-W2b-27's "what you
 * see here"), a notice, the record's band with its states, the keys list behind `?`. No colour carries a meaning alone:
 * each pill says its state.
 */

export const PEOPLE_NAMESPACES = ['people', 'lists'] as const

export function PeopleMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={PEOPLE_NAMESPACES}>{children}</WithMessages>
}

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The People pages' words (`people`). */
export function useWords(): Translate {
  const t = useT('people')
  return useMemo<Translate>(() => (key, params) => t(key, params), [t])
}

export const say = (t: Translate, words: Words | null | undefined): string | null => (words ? t(words.key, words.params) : null)

/** The languages People says by name (the floor and documents languages offered); any other code is shown as written. */
export const LANGUAGES = ['it', 'en', 'ro', 'sq', 'ar', 'zh', 'ur', 'bn', 'es', 'fr', 'uk', 'pa', 'hi', 'fil'] as const
export const languageText = (t: Translate, code: string): string => ((LANGUAGES as readonly string[]).includes(code) ? t(`language.${code}`) : code.toUpperCase())

// ---- pills -------------------------------------------------------------------------------------------------------------------

// owr-b-6c: `flag` (default off: every list unchanged) draws it as a record band's chip — the design's flag in its own tone (chipClassOf).
export function LifecyclePill({ lifecycle, flag = false }: { lifecycle: Lifecycle; flag?: boolean }) {
  const t = useWords()
  return (
    <Pill tone={LIFECYCLE_TONE[lifecycle]} dot {...(flag ? { className: chipClassOf(LIFECYCLE_TONE[lifecycle]) } : {})}>
      {t(`lifecycle.${lifecycle}`)}
    </Pill>
  )
}

// owr-b-22b (B3): the type left the employee's band (its Profile facts show it) — the band's `flag` look went with it.
export function KindTag({ kind }: { kind: EmployeeKind }) {
  const t = useWords()
  return <Tag tone={KIND_TONE[kind]}>{t(`kind.${kind}`)}</Tag>
}

// ---- the privacy note --------------------------------------------------------------------------------------------------------

/** The privacy rules read for the site, or why there are none to say. */
export type SightState = { status: 'loading' } | { status: 'allSites' } | { status: 'failed' } | { status: 'ready'; sight: Sight }

/**
 * What this page shows, said before anything about a person is read (plan §10; B-W2b-27 `GET /people/privacy/what-you-see`):
 * the HR register — names, job and team, never pay, attendance, health or a figure about one person's work — and who
 * may see one person's work figures at this site (the PERFORMANCE gate: off, the worker and HR, on request). The DS
 * PrivacyNote with the law as a LawRef; every word ours.
 */
export function PeoplePrivacyNote({ sight, variant = 'pill', text, level = 'individual' }: { sight: SightState; variant?: 'pill' | 'panel'; text?: string; level?: 'line' | 'individual' }) {
  const t = useWords()
  const ds = useDsWords()
  const note = (whoMore: string, law: boolean) => (
    <PrivacyNote
      level={level}
      variant={variant}
      text={text ?? t('privacy.register')}
      whoMore={whoMore}
      law={law ? <LawRef law={t('privacy.law')} plain={t('privacy.lawPlain')} labels={ds.lawRef} /> : undefined}
      labels={ds.privacyNote}
    />
  )
  // The line that comes is longer: it has its room from the start (most sites: the figures are off), and the law, a button, comes where it stays.
  if (sight.status === 'loading')
    return (
      <div className="fw-pp-note">
        {note(t('privacy.reading'), false)}
        <Place>{note(t('privacy.gateOff'), true)}</Place>
      </div>
    )
  return note(
    sight.status === 'allSites'
      ? t('privacy.pickSite')
      : sight.status === 'failed'
        ? t('privacy.unread')
        : !sight.sight.open
          ? t('privacy.gateOff')
          : sight.sight.level === 'ONE_PERSON_ON_REQUEST'
            ? t('privacy.onRequest')
            : sight.sight.leadsSeeFigures
              ? t('privacy.workerHrLead')
              : t('privacy.workerHr'),
    true,
  )
}

// ---- states ------------------------------------------------------------------------------------------------------------------

export function NoPeopleAccess({ permission = 'people.view' }: { permission?: string }) {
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

/** "Updated 10:42 · Live" — the page's freshness and the live stream's state, always in words. */
export function LiveLine({ asOf, live }: { asOf: string | null; live: 'connecting' | 'live' | 'offline' }) {
  const t = useWords()
  const locale = useLocale()
  return (
    <span className="fw-pp-status" role="status">
      {asOf ? t('list.updated', { time: formatTime(asOf, { locale, timeZone: pageTimeZone() }) }) : t('list.notYet')}
      {' · '}
      {t(`live.${live}`)}
    </span>
  )
}

// ---- owr-b-6c (plan § 3 D12, pattern M): the People record pages (the employee, a past payroll export) moved onto the shared record
// frame; the area's own band (the DS dense header in the page body) is gone. owr-b-19 (19.1): their states before the read are the ONE
// pattern-M part (`RecordWaiting`, areas/_shared/record-frame/pattern-m.tsx) in People's words and classes: the record's kind as the
// band's title, the privacy note at the top of the body, today's state card.
export const PEOPLE_WAITING: WaitingLook = { ns: 'people', keys: 'loaded', wrap: 'fw-pp', hint: 'fw-pp-hint', stack: 'fw-pp-stack tight' }
// ---- end owr-b-6c

/** `?` and the footer's "All shortcuts": every key of the screen (its own first, then the list frame's). */
export function KeysModal({ own, withSelection = true, onClose }: { own: readonly ListKey[]; withSelection?: boolean; onClose: () => void }) {
  const t = useWords()
  const lists = useT('lists')
  return (
    <Modal open onClose={onClose} title={t('keys.title')} size="sm">
      <ul className="fw-pp-list">
        {listKeys(own, withSelection).map((entry) => (
          <li key={`${entry.keys.join('+')}-${entry.does}`}>
            <b><KeyText>{entry.keys.map((key) => (key === 'click' ? lists('keys.click') : key)).join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
          </li>
        ))}
      </ul>
    </Modal>
  )
}
