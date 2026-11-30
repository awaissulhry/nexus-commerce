'use client'

import type { ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, History, Image as ImageIcon, MessageSquare, UserCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type DepartmentTone } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import type { ForYouItem, ForYouKind } from '../../api'
import { opensBasket } from '../../model'
import { BASKET_NS } from '../../parts'
import { floorDayTime } from '../../../format'
import { HomeSection } from './HomeSection'
import './home.css'

/**
 * owb-fl5/fl6 (design § 5zg C "For you: ONE list … A news line is ONE tap: it opens the basket") — the worker's and the team leader's
 * ONE list: a changed design, an answer, a solved problem, a handover note; for the leader also the problems and the asks that wait.
 * Not drawn when empty. View only.
 * owb-fl-lm1 (look match; P/fsteps.js forYou, css v2 `.fnews`): the heading with its yellow count, then each line as a card in its
 * meaning's colour — the basket's picture (or the line's icon), what it is in bold, the basket and the words under it, and "›" when it
 * opens the basket.
 * owb-fl-lm7 (P/fplus.js handCard 'new'): a handover note new for this leader is purple, its title carries when it was written
 * ("Handover note · 26/11 07:00"), and a green "✓ Seen" ends it: the tap hides it on THIS device only (settle 12; no read record).
 */

const ITEM_LOOK: Readonly<Record<ForYouKind, { readonly tone: DepartmentTone; readonly icon: ReactNode }>> = {
  CHANGED_DESIGN: { tone: 'yellow', icon: <ImageIcon /> },
  ANSWER: { tone: 'emerald', icon: <MessageSquare /> },
  SOLVED: { tone: 'cyan', icon: <CircleCheck /> },
  HANDOVER: { tone: 'purple', icon: <History /> },
  PROBLEM: { tone: 'red', icon: <CircleAlert /> },
  ASK: { tone: 'purple', icon: <UserCheck /> },
}

/**
 * When a handover note was written, as the prototype says it ("26/11 07:00", P/core.js fmtT), in the floor's language; '' when
 * unreadable. owr-s5-4 step 1: the floor's formats (Urdu: ur-PK with Latin digits, 24 hours; the site's time zone).
 */
export const handoverTimeOf = (at: string, locale: string): string => (Number.isNaN(Date.parse(at)) ? '' : floorDayTime(at, { locale }))

export function ForYouList({
  items,
  onOpen,
  pictureOf,
  rtl,
  onSeen,
  locale,
  chipsOf,
}: {
  readonly items: readonly ForYouItem[]
  readonly onOpen: (item: ForYouItem) => void
  /** The basket's picture of a line, where the page knows it. */
  readonly pictureOf?: (item: ForYouItem) => ReactNode
  readonly rtl?: boolean
  /** A handover note's "Seen" (hidden on this device); none: no button. */
  readonly onSeen?: (item: ForYouItem) => void
  /** The page's language (a handover note's time). */
  readonly locale?: string
  /** owr-s5-6 (F3; P/fplus.js handCard 'new'): what a line shows under its title (the handover note's topic chips and Voice); none: nothing. */
  readonly chipsOf?: (item: ForYouItem) => ReactNode
}) {
  const tb = useT(BASKET_NS)
  if (items.length === 0) return null
  return (
    <HomeSection id="fw-bk-foryou" words={tb('homePage.forYou')} count={items.length} tone="yellow">
      <ul className="fw-fy-list" aria-label={tb('homePage.forYou')}>
        {items.map((item) => {
          const look = ITEM_LOOK[item.kind]
          const picture = pictureOf?.(item) ?? null
          const when = item.kind === 'HANDOVER' && locale ? handoverTimeOf(item.at, locale) : ''
          const seen = item.kind === 'HANDOVER' && onSeen ? onSeen : null
          const body = (
            <>
              {picture ? (
                <span className="fw-fy-pic">{picture}</span>
              ) : (
                <span className="fw-fy-icon" aria-hidden="true">
                  {look.icon}
                </span>
              )}
              <span className="fw-fy-text">
                <span className="fw-fy-title">
                  {tb(`item.${item.kind}`)}
                  {when ? (
                    <>
                      {' · '}
                      <bdi>{when}</bdi>
                    </>
                  ) : null}
                </span>
                {chipsOf?.(item) ?? null}
                <span className="fw-fy-words">
                  {item.code ? <bdi className="fw-bk-code">{item.code}</bdi> : null}
                  {item.code && item.words ? ' · ' : null}
                  {item.words ? <bdi>{item.words}</bdi> : null}
                </span>
              </span>
            </>
          )
          return (
            <li key={`${item.kind}:${item.bundleId ?? '-'}:${item.at}`}>
              {opensBasket(item) ? (
                <button type="button" className={`fw-fy ${departmentToneClass(look.tone)}`} onClick={() => onOpen(item)}>
                  {body}
                  <span className="fw-fy-go" aria-hidden="true">
                    {rtl ? <ChevronLeft /> : <ChevronRight />}
                  </span>
                </button>
              ) : (
                <div className={`fw-fy ${departmentToneClass(look.tone)}`} data-wrap={seen ? 'true' : undefined}>
                  {body}
                  {seen ? (
                    <span className="fw-fy-acts">
                      <FloorButton size="md" variant="secondary" className={`fw-fy-seen ${departmentToneClass('emerald')}`} icon={<Check />} onClick={() => seen(item)}>
                        {tb('leader.seen')}
                      </FloorButton>
                    </span>
                  ) : null}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </HomeSection>
  )
}
