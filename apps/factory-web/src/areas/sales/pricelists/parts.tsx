'use client'

import { type ReactNode } from 'react'
import Link from 'next/link'
import { FileX, ShieldOff } from 'lucide-react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../lib/i18n/ds-parts'
import { listKeys, type ListKey } from '../../../list-frame/model'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { Translate } from '../../../lib/i18n/messages'
import { WithMessages } from '../../../record-panels/i18n'
import type { PriceListKind, PriceListState, PriceVersion } from './api'
import { STATE_TONE, VERSION_TONE, type Phrase } from './model'
import { chipClassOf } from '../../_shared/record-frame/band-chip' // owr-b-5b: the design's flag (the band's chips)
import { KeyText } from '../../../lib/keys/keys'
import './pricelists.css'

/**
 * View parts Sales › Price lists & contracts (SCR-106) shares between the list, the record and the dialogs: the
 * catalogue wrapper (`pricelists`, the list frame's `lists`), the state pill and kind tag in words, a version's days in
 * words, the record band with its states (loading, not found, no right, a failed read) and the keys list behind `?`.
 */

// B-W2b-343: the W2b parts' words (`sales-prices-depth`) beside W2a's.
export const PRICELISTS_NAMESPACES = ['pricelists', 'lists', 'sales-prices-depth'] as const

export function PriceListsMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={PRICELISTS_NAMESPACES}>{children}</WithMessages>
}

export const useWords = (): Translate => useT('pricelists')
/** B-W2b-343: the W2b parts' catalogue. */
export const useDepthWords = (): Translate => useT('sales-prices-depth')

export const say = (t: Translate, phrase: Phrase | null | undefined): string | null => (phrase ? t(phrase.key, phrase.params) : null)

/**
 * B-W2b-343: a Phrase of either catalogue — `depth.<key>` names a key of `sales-prices-depth` (the W2b parts' words in the
 * record's notices and dialog problems), anything else one of `pricelists`.
 */
export function useSayAny(): (phrase: Phrase | null | undefined) => string | null {
  const t = useWords()
  const d = useDepthWords()
  return (phrase) => (phrase ? (phrase.key.startsWith('depth.') ? d(phrase.key.slice(6), phrase.params) : t(phrase.key, phrase.params)) : null)
}

// owr-b-5b (plan § 3 D12): `flag` — drawn in the record band as the design's flag in its tone (owr-b-12's chipClassOf); absent: as before.
export function StatePill({ state, flag = false }: { state: PriceListState; flag?: boolean }) {
  const t = useWords()
  return (
    <Pill tone={STATE_TONE[state]} className={flag ? chipClassOf(STATE_TONE[state]) : undefined}>
      {t(`state.${state}`)}
    </Pill>
  )
}

// owr-b-22a (brief owr-b-22 B3): the kind left the record band for the Prices tab's facts — no band flag any more.
export function KindTag({ kind }: { kind: PriceListKind }) {
  const t = useWords()
  return <Tag tone={kind === 'BASE' ? 'info' : 'neutral'}>{t(`kind.${kind}`)}</Tag>
}

export function VersionPill({ version, today }: { version: Pick<PriceVersion, 'status' | 'validFrom' | 'validTo'>; today: string }) {
  const t = useWords()
  if (version.status === 'DRAFT') return <Pill tone={VERSION_TONE.DRAFT}>{t('versionState.DRAFT')}</Pill>
  const phase = version.validFrom && version.validFrom > today ? 'STARTS' : version.validTo && version.validTo < today ? 'ENDED' : 'IN_FORCE'
  return <Pill tone={phase === 'IN_FORCE' ? 'success' : phase === 'STARTS' ? 'info' : 'neutral'}>{t(`versionState.${phase}`)}</Pill>
}

/** A business day (YYYY-MM-DD) in the person's language. */
export function useDay(): (day: string | null | undefined) => string {
  const locale = useLocale()
  return (day) => (day ? formatDate(`${day}T12:00:00Z`, { locale }) : '—')
}

/** A version's days in words: "From 1 Nov 2026", "1 Nov 2026 – 31 Dec 2026", "Not planned". */
export function useValidity(): (from: string | null | undefined, to: string | null | undefined) => string {
  const t = useWords()
  const day = useDay()
  return (from, to) => (from && to ? t('validity.range', { from: day(from), to: day(to) }) : from ? t('validity.from', { from: day(from) }) : to ? t('validity.until', { to: day(to) }) : t('validity.none'))
}

/** The page says which permission is missing (design: "no permission" names it and the role that has it). */
export function NoListsAccess() {
  const t = useWords()
  return <EmptyState icon={<ShieldOff size={22} aria-hidden />} title={t('noAccess.title')} description={t('noAccess.body')} />
}

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden' }

/**
 * B-TH-258: the price list's states (loading skeleton, not found, no right, a failed read with Try again) — the body of the shared
 * RecordFrame while the list is not there (its band says "Price list", no thread). The ready band is RecordFrame's.
 */
export function RecordState({ backHref, loaded, onRetry }: { backHref: string; loaded: Exclude<Loaded<unknown>, { status: 'ready' }>; onRetry?: () => void }) {
  const t = useWords()
  if (loaded.status === 'loading') {
    return (
      <Card padded aria-busy="true">
        <p className="fw-plist-hint" role="status">
          <Spinner size={14} /> {t('record.loading')}
        </p>
        <div className="fw-plist-stack tight">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} height={22} />
          ))}
        </div>
      </Card>
    )
  }
  return (
    <Card padded>
      <EmptyState
        icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
        title={t(loaded.status === 'error' ? 'record.failed' : loaded.status === 'forbidden' ? 'noAccess.title' : 'record.notFound')}
        description={loaded.status === 'error' ? t(loaded.problem) : loaded.status === 'forbidden' ? t('noAccess.body') : t('record.notFoundBody')}
        action={
          loaded.status === 'error' ? (
            <Button size="sm" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : (
            <Button size="sm" asChild>
              <Link href={backHref}>{t('record.backToList')}</Link>
            </Button>
          )
        }
      />
    </Card>
  )
}

/** A failed or loading part of the record (a tab's rows), in words; the rest of the record stays usable. */
export function PartState({ problem, loading, label, onRetry }: { problem: string | null; loading: boolean; label: string; onRetry?: () => void }) {
  const t = useWords()
  if (problem) {
    return (
      <Card padded>
        <EmptyState
          title={t('record.partFailed', { part: label })}
          description={t(problem)}
          action={
            onRetry ? (
              <Button size="sm" onClick={onRetry}>
                {t('common.retry')}
              </Button>
            ) : undefined
          }
        />
      </Card>
    )
  }
  if (!loading) return null
  return (
    <Card padded aria-busy="true">
      <p className="fw-plist-hint" role="status">
        <Spinner size={14} /> {t('record.partLoading', { part: label })}
      </p>
    </Card>
  )
}

/** `?` and the footer's "All shortcuts": every key of the screen (its own first, then the list frame's). */
export function KeysModal({ own, withSelection = true, onClose }: { own: readonly ListKey[]; withSelection?: boolean; onClose: () => void }) {
  const t = useWords()
  const lists = useT('lists')
  return (
    <Modal open onClose={onClose} title={t('keys.title')} size="sm">
      <ul className="fw-plist-list">
        {listKeys(own, withSelection).map((entry) => (
          <li key={`${entry.keys.join('+')}-${entry.does}`}>
            <b><KeyText>{entry.keys.map((key) => (key === 'click' ? lists('keys.click') : key)).join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
          </li>
        ))}
      </ul>
    </Modal>
  )
}

/** The band's live line: "Updated 09:42 · Live". */
export function Freshness({ asOf, live, time }: { asOf: string | null; live: 'connecting' | 'live' | 'offline'; time: (iso: string) => string }) {
  const t = useWords()
  return (
    <span className="fw-plist-hint" role="status">
      {asOf ? t('live.updated', { time: time(asOf) }) : t('live.notYet')} · {t(`live.${live}`)}
    </span>
  )
}
