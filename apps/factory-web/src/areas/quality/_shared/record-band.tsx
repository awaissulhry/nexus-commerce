'use client'

import { useEffect, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { Tabs, type TabItem } from '@nexus/ui/components'
import { Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { RecordFrame, useRecordFrame, type RecordFrameState } from '../../_shared/record-frame/RecordFrame'
import { problemTitleOf, RecordProblem, RecordSkeleton, type RecordTabItem } from './parts'

/**
 * owr-b-6b (D12, brief owr-b-6 § 2 pattern M): the quality and compliance record pages that drew their own head (the old local
 * `RecordFrame` of parts.tsx: a DS DetailHeader in the body, under the shell's crumbs) are on the SHARED record frame — its design band
 * in the shell's band row (prototype ui.js:164-168 bandHTML). These are the two parts they share around it: the record's sections as
 * the body's first row, and the band + state card while the record is not read yet. Kept out of parts.tsx so a list page does not load
 * the frame.
 */

/** The record's sections as link tabs (`?tab=`) with counts — the first row of the body (none for a record with one section). */
export function RecordTabs({ tabs, active, tabHref }: { tabs: readonly RecordTabItem[]; active: string; tabHref: (tab: string) => string }) {
  const t = useT('quality')
  const items: TabItem[] = tabs.map((tab) => ({ id: tab.id, label: tab.label, count: tab.count, href: tabHref(tab.id) }))
  if (items.length < 2) return null
  return <Tabs ariaLabel={t('record.tabsLabel')} tabs={items} active={active} size="sm" overflow="scroll" />
}

/**
 * A record before it is read — loading (`problem` null: a title skeleton and the record's skeleton), or missing, refused or failed (the
 * state's own title in the band, its card in the body, with the same words as before): the same design band as the read record (R1:
 * the band never jumps), with the way back and the frame's ⋯ (Print · Keyboard). No thread.
 */
export function RecordWaiting({
  recordType,
  back,
  problem = null,
  onRetry,
  title: ownTitle,
  children,
}: {
  recordType: string
  back: { href: string; label: string }
  problem?: string | null
  onRetry?: () => void
  /** The state's own title where the page's card says it in its own words (a page's "no access" card). */
  title?: string
  /** The page's own state card (its words), in place of the shared one. */
  children?: ReactNode
}) {
  const t = useT('quality')
  const title = ownTitle ?? (problem === null ? <Skeleton width={260} height={22} /> : t(problemTitleOf(problem)))
  return (
    <RecordFrame recordType={recordType} personId={null} band={{ back: <Link href={back.href}>{back.label}</Link>, title, moreLabel: t('record.more'), design: true }} thread={null} threadLabel={back.label}>
      {children ??
        (problem === null ? (
          <RecordSkeleton />
        ) : (
          <RecordProblem
            problem={problem}
            back={
              <Link className="fw-q-link" href={back.href}>
                {back.label}
              </Link>
            }
            onRetry={onRetry}
          />
        ))}
    </RecordFrame>
  )
}

/**
 * The frame's doors for a page key handled outside the frame (as the work order's, owr-b-5a): a child of the frame hands the frame's
 * methods to the page (`openKeys` — the frame's ONE Keyboard window, with the record's `band.keys` first). Draws nothing.
 */
export function FrameDoors({ into }: { into: RefObject<RecordFrameState | null> }): null {
  const frame = useRecordFrame()
  useEffect(() => {
    into.current = frame
  })
  return null
}
