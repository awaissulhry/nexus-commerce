/**
 * SupplyCell — the S size of the supply status (FBA v3 board X01 §2–§4): a grid cell of two lines, ≤ 240 px.
 *
 *   line 1: [level pill] [where tag] cover days        — "Out · Both · own 0 · FBA 4 d"
 *   line 2: ●─●─●─○─● pipeline dots · next step link · the page that acts
 *
 *   <SupplyCell status={row.supply} />
 *   <SupplyCell status={row.supply} compact cover="worst M" />            // X05 / X09 / X11: no where tag, no page
 *   <SupplyCell neutral={{ word: 'New', cover: 'no sales yet', note: 'judged after 14 d of sales' }} />
 *   <SupplyCell loading />
 *
 * - ONE Tab stop: the next step is the cell's only link, to the page that acts with the SKU (`status.next.href`). A
 *   cell never acts itself; with nothing to do the words are plain text and the cell has no Tab stop.
 * - The dots are an image with words (`role="img"`, "Pipeline: PO nothing, Inbound late, …"); each dot has its title.
 * - A late step is an amber link. Read only: nothing here changes a quantity, Amazon's least of all.
 * No hook: a Server Component may use it.
 */
import type { SupplyStatus } from '@nexus/shared/supply-status'
import NextLink from 'next/link'
import type { ComponentType, ReactNode } from 'react'

import { mergeLabels } from '../../lib/labels'
import { Pill } from '../../primitives/Pill'
import { SUPPLY_LABELS, type SupplyLabels } from './SupplyLabels'
import { SupplyLevelPill } from './SupplyLevelPill'
import { supplyCoverText, supplyDots, supplyLevelWord, supplyDotsName, supplyDotTitle, supplyNextView, SUPPLY_STAGES, type SupplyDot } from './supplyModel'
import './supply.css'

/** The link the parts draw (Next's `Link` by default; a test or another router passes its own). */
export type SupplyLinkComponent = ComponentType<{
  href: string
  className?: string
  title?: string
  'aria-label'?: string
  children?: ReactNode
}>

export interface SupplyCellProps {
  /** The SKU's status from the server (`GET /fulfillment/supply`). */
  status?: SupplyStatus | null
  /** The read is under way: a skeleton of both lines. */
  loading?: boolean
  /** In a list column (X05, X09, X11): no where tag and no page name, 168 px wide. */
  compact?: boolean
  /** Line 1's words instead of the cover days ("worst M", "2 of 5 sizes out"). */
  cover?: ReactNode
  /** The next step's words instead of the server's ("FBA waits for PO"); the link stays the server's. */
  nextWords?: string
  /** Plain words instead of the next step link ("Low line 5 u", "Amazon read 7 h old"). */
  note?: { words: string; tone?: 'muted' | 'warning' }
  /** Amazon's stock could not be read: cover ends with "FBA ?". */
  fbaUnread?: boolean
  /** The dots, when the host knows better (a parent row). */
  dots?: readonly SupplyDot[]
  /** Not a level: a neutral word (New, Shared), its words and a muted note (board X01 §3). */
  neutral?: { word: string; cover: string; note: string }
  labels?: Partial<SupplyLabels>
  linkAs?: SupplyLinkComponent
  className?: string
}

export function SupplyDots({ dots, labels }: { dots: readonly SupplyDot[]; labels?: Partial<SupplyLabels> }) {
  const words = mergeLabels(SUPPLY_LABELS, labels)
  return (
    <span className="nds-supply-dots" role="img" aria-label={supplyDotsName(dots, words)}>
      {dots.map((d) => (
        <span key={d.stage} className="nds-supply-dot" data-s={d.state} title={supplyDotTitle(d, words)} />
      ))}
    </span>
  )
}

const NO_DOTS: readonly SupplyDot[] = SUPPLY_STAGES.map((stage) => ({ stage, state: 'none' as const }))

export function SupplyCell({ status, loading, compact, cover, nextWords, note, fbaUnread, dots, neutral, labels, linkAs, className }: SupplyCellProps) {
  const words = mergeLabels(SUPPLY_LABELS, labels)
  const Link = linkAs ?? (NextLink as unknown as SupplyLinkComponent)
  const cls = ['nds-supply-s', compact ? 'is-compact' : '', className ?? ''].filter(Boolean).join(' ')

  if (loading || (!status && !neutral)) {
    return (
      <div className={cls} aria-busy="true">
        <span className="nds-vh">{words.loading}</span>
        <div className="nds-supply-s-l1"><span className="nds-skeleton nds-supply-skel-pill" aria-hidden /></div>
        <div className="nds-supply-s-l2"><span className="nds-skeleton nds-supply-skel-line" aria-hidden /></div>
      </div>
    )
  }

  if (!status && neutral) {
    return (
      <div className={cls}>
        <div className="nds-supply-s-l1">
          <Pill tone="neutral" dot className="nds-supply-lv">{neutral.word}</Pill>
          <span className="nds-supply-cov">{neutral.cover}</span>
        </div>
        <div className="nds-supply-s-l2">
          <SupplyDots dots={dots ?? NO_DOTS} labels={labels} />
          <span className="nds-supply-next is-text">{neutral.note}</span>
        </div>
      </div>
    )
  }

  const s = status!
  const next = supplyNextView(s, words)
  const coverWords = cover ?? supplyCoverText(s, words, { fbaUnread })
  const stepWords = nextWords ?? next.words
  // The full cell has its own lane tag.
  const levelWord = compact ? supplyLevelWord(s, words) : words.levels[s.level]
  const name = next.pageName
    ? `${stepWords} · ${words.opens(next.pageName)} (${levelWord}${typeof coverWords === 'string' ? `, ${coverWords}` : ''})`
    : undefined

  return (
    <div className={cls} data-level={s.level}>
      <div className="nds-supply-s-l1">
        <SupplyLevelPill level={s.level} title={s.rule}>{levelWord}</SupplyLevelPill>
        {!compact && <span className="nds-supply-where" title={words.whereTitle[s.where.which]}>{words.where[s.where.which]}</span>}
        <span className="nds-supply-cov">{coverWords}</span>
      </div>
      <div className="nds-supply-s-l2">
        <SupplyDots dots={dots ?? supplyDots(s)} labels={labels} />
        {note ? (
          <span className="nds-supply-next is-text" data-tone={note.tone ?? 'muted'}>{note.words}</span>
        ) : next.href && next.pageName ? (
          <>
            <Link href={next.href} className={['nds-supply-next', next.late ? 'is-late' : ''].filter(Boolean).join(' ')} title={words.actsIn(next.pageName)} aria-label={name}>
              {stepWords}
            </Link>
            {!compact && <span className="nds-supply-pg" aria-hidden>{next.pageName}</span>}
          </>
        ) : (
          <span className="nds-supply-next is-text">{stepWords}</span>
        )}
      </div>
    </div>
  )
}
