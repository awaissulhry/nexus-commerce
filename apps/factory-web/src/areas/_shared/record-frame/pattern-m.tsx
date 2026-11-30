'use client'

import { useEffect, type ReactElement, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { FileX, ShieldOff } from 'lucide-react'
import { Card, EmptyState, Tabs, type TabItem } from '@nexus/ui/components'
import { Button, Skeleton, Spinner } from '@nexus/ui/primitives'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { RecordFrame, useRecordFrame, type RecordFrameState } from './RecordFrame'

/**
 * owr-b-19 (19.1; plan § 3 D12, brief owr-b-5 / owr-b-6 § 2 pattern M) — the ONE set of parts a record page uses once it left its own
 * band for the shared record frame (rule "Shared = EXACTLY the same": the band PRs 5c, 6b and 6c each made the same three; they live
 * here now): the record's sections as the body's first row (`RecordTabs`), the record before it is read (`RecordWaiting`: the design
 * band with the way back and a skeleton or the state's title, no thread, then the state card) and the frame's doors for a key handled
 * outside the frame (`FrameDoors`). Each page keeps its own words (its catalogue) and its own classes; nothing here fetches.
 */

// ---- RecordTabs ----------------------------------------------------------------------------------------------------------------

/** A section of the record: its words and, where it counts something, the count (null draws none, 0 is an answer). */
export interface RecordTabItem {
  readonly id: string
  readonly label: ReactNode
  readonly count?: number | null
}

/**
 * The record's sections as link tabs (`?tab=`; Owner L1: the tabs always in view), the first row of the body — none for a record with
 * one section. `ns`: the page's catalogue, whose `record.tabsLabel` names them.
 */
export function RecordTabs({ ns, tabs, active, tabHref }: { ns: string; tabs: readonly RecordTabItem[]; active: string; tabHref: (tab: string) => string }): ReactElement | null {
  const t = useT(ns)
  const items: TabItem[] = tabs.map((tab) => ({ id: tab.id, label: tab.label, count: tab.count ?? null, href: tabHref(tab.id) }))
  if (items.length < 2) return null
  return <Tabs ariaLabel={t('record.tabsLabel')} tabs={items} active={active} size="sm" overflow="scroll" />
}

// ---- RecordWaiting -------------------------------------------------------------------------------------------------------------

/** Where a record stands before it is read: still read, its read failed, it is missing, or the reader may not open it. */
export type WaitingState = 'loading' | 'error' | 'notFound' | 'forbidden'

/** What an area's own state card gets (Quality's RecordSkeleton / RecordProblem). */
export interface Waiting {
  readonly state: WaitingState
  readonly problem: string | null
  readonly back: { readonly href: string; readonly label: string }
  readonly onRetry?: () => void
}

/**
 * How an area draws its records before the read — one constant per area, beside its other parts (data, no code of its own but
 * Quality's card):
 * - `ns`: the area's catalogue — the ⋯'s name `record.more`, and the shared card's `record.loading` and `common.retry`;
 * - `keys`: where the shared card's state words are in it. `state` (the default; the libraries, the work instruction):
 *   `record.state.<state>.title` / `.body`, the way back `record.backToList`. `loaded` (People, Plant): the titles `record.failed` ·
 *   `problem.forbidden` · `record.notFound`, the sentences `record.notFoundBody` · `record.forbiddenBody`, the way back in the back
 *   link's own words. A failed read with a problem says the problem;
 * - `titleOf`: the state's title key by its problem, in place of the keys' (Quality: problemTitleOf);
 * - `card`: the area's own state card in place of the shared one (Quality: its RecordSkeleton, its RecordProblem);
 * - `hint` · `stack`: the shared card's classes (the words beside the spinner, the six skeleton rows); `wrap`: the body's own class
 *   around the card (with the page's note first); `skeletonWidth`: the band title's skeleton (default 260 px).
 */
export interface WaitingLook {
  readonly ns: string
  readonly keys?: 'state' | 'loaded'
  readonly titleOf?: (problem: string) => string
  readonly card?: (waiting: Waiting) => ReactNode
  readonly hint?: string
  readonly stack?: string
  readonly wrap?: string
  readonly skeletonWidth?: number
}

const LOADED_TITLES: Readonly<Record<Exclude<WaitingState, 'loading'>, string>> = { error: 'record.failed', forbidden: 'problem.forbidden', notFound: 'record.notFound' }
const LOADED_BODIES: Readonly<Record<'forbidden' | 'notFound', string>> = { forbidden: 'record.forbiddenBody', notFound: 'record.notFoundBody' }

/** A state from a read's problem key: none = still read; the API's missing and refused keys; any other = a failed read. */
export function waitingStateOf(problem: string | null | undefined): WaitingState {
  return problem === null || problem === undefined ? 'loading' : problem === 'problem.notFound' ? 'notFound' : problem === 'problem.forbidden' ? 'forbidden' : 'error'
}

/** A record read as `{ status }` (People, Plant `Loaded`): its state before the read — a read record without its value counts as missing. */
export function waitingOf(loaded: { readonly status: string; readonly problem?: string }): { readonly state: WaitingState; readonly problem: string | null } {
  const status = loaded.status
  const state: WaitingState = status === 'loading' || status === 'error' || status === 'forbidden' || status === 'notFound' ? status : 'notFound'
  return { state, problem: status === 'error' ? (loaded.problem ?? null) : null }
}

function titleKeyOf(look: WaitingLook, state: Exclude<WaitingState, 'loading'>, problem: string | null): string {
  if (look.titleOf) return look.titleOf(problem ?? '')
  return look.keys === 'loaded' ? LOADED_TITLES[state] : `record.state.${state}.title`
}

/** The shared state card: reading (the spinner, six skeleton rows) or the state in words with its one act (Try again │ the way back). */
function stateCard(t: Translate, look: WaitingLook, waiting: Waiting, forbidden: string | undefined): ReactElement {
  const { state, problem, back, onRetry } = waiting
  if (state === 'loading')
    return (
      <Card padded aria-busy="true">
        <p className={look.hint} role="status">
          <Spinner size={14} /> {t('record.loading')}
        </p>
        <div className={look.stack}>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} height={22} />
          ))}
        </div>
      </Card>
    )
  const loaded = look.keys === 'loaded'
  const body = state === 'error' ? (problem ? t(problem) : t(loaded ? LOADED_TITLES.error : 'record.state.error.body')) : state === 'forbidden' && forbidden !== undefined ? forbidden : t(loaded ? LOADED_BODIES[state] : `record.state.${state}.body`)
  return (
    <Card padded>
      <EmptyState
        icon={state === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
        title={t(titleKeyOf(look, state, problem))}
        description={body}
        action={
          state === 'error' ? (
            <Button size="sm" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : (
            <Button size="sm" asChild>
              <Link href={back.href}>{loaded ? back.label : t('record.backToList')}</Link>
            </Button>
          )
        }
      />
    </Card>
  )
}

export interface RecordWaitingProps {
  readonly look: WaitingLook
  readonly recordType: string
  /** The way back: the band's ‹ (and the card's way back). */
  readonly back: { readonly href: string; readonly label: string }
  /** Where the record stands (default: from `problem`; none = still read). */
  readonly state?: WaitingState
  /** A failed read's message key (the card says it), or the API's missing / refused key. */
  readonly problem?: string | null
  readonly onRetry?: () => void
  /** The band's title in place of the state's (the record's kind: "Employee"; a page's own "no access" words). Never while read. */
  readonly title?: string
  /** The refusal's sentence in place of the catalogue's (Plant: the right the page needs). */
  readonly forbidden?: string
  /** First in the body, above the card (People: the privacy note). Drawn inside the look's `wrap`. */
  readonly note?: ReactNode
  /** The page's own state card in place of the look's (a page's "no access" card). */
  readonly children?: ReactNode
}

/**
 * pattern M: a record before it is read — loading, failed, missing or refused — on the shared record frame: the design band (‹ back, a
 * skeleton while read or the state's title; `design: true`, so the band never jumps once the record is read; owr-b-21: no ⋯ — the frame
 * adds no Print and no Keyboard line), no thread, then the state card in the body with the same words as the record's page.
 */
export function RecordWaiting({ look, recordType, back, state: given, problem = null, onRetry, title, forbidden, note, children }: RecordWaitingProps): ReactElement {
  const t = useT(look.ns)
  const state = given ?? waitingStateOf(problem)
  const waiting: Waiting = { state, problem, back, onRetry }
  const card = children ?? (look.card ? look.card(waiting) : stateCard(t, look, waiting, forbidden))
  return (
    // No thread: the frame draws no dock and no Chat, so its thread label is never shown (the way back names the record's place).
    <RecordFrame recordType={recordType} personId={null} thread={null} threadLabel={back.label} band={{ back: <Link href={back.href}>{back.label}</Link>, title: state === 'loading' ? <Skeleton width={look.skeletonWidth ?? 260} height={22} /> : (title ?? t(titleKeyOf(look, state, problem))), moreLabel: t('record.more'), design: true }}>
      {look.wrap ? (
        <div className={look.wrap}>
          {note}
          {card}
        </div>
      ) : (
        card
      )}
    </RecordFrame>
  )
}

// ---- FrameDoors ----------------------------------------------------------------------------------------------------------------

/**
 * The frame's doors for a page key or a ⋯ line built outside the frame (the work order's pattern, owr-b-5a): a child of the frame keeps
 * `useRecordFrame()` in the page's ref — the page's `?` opens the frame's Keyboard window (`openKeys`; the record's `band.keys` first),
 * the work order's Order thread line shows the thread (`showThread`). Draws nothing.
 */
export function FrameDoors({ into }: { into: RefObject<RecordFrameState | null> }): null {
  const frame = useRecordFrame()
  useEffect(() => {
    into.current = frame
  })
  return null
}
