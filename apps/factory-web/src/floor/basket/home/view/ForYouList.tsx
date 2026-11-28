'use client'

import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, History, Image as ImageIcon, MessageSquare, UserCheck } from 'lucide-react'
import { departmentToneClass, type DepartmentTone } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import type { ForYouItem, ForYouKind } from '../../api'
import { opensBasket } from '../../model'
import { BASKET_NS } from '../../parts'
import { HomeSection } from './HomeSection'
import './home.css'

/**
 * owb-fl5/fl6 (design § 5zg C "For you: ONE list … A news line is ONE tap: it opens the basket") — the worker's and the team leader's
 * ONE list: a changed design, an answer, a solved problem, a handover note; for the leader also the problems and the asks that wait.
 * Not drawn when empty. View only.
 * owb-fl-lm1 (look match; P/fsteps.js forYou, css v2 `.fnews`): the heading with its yellow count, then each line as a card in its
 * meaning's colour — the basket's picture (or the line's icon), what it is in bold, the basket and the words under it, and "›" when it
 * opens the basket.
 */

const ITEM_LOOK: Readonly<Record<ForYouKind, { readonly tone: DepartmentTone; readonly icon: ReactNode }>> = {
  CHANGED_DESIGN: { tone: 'yellow', icon: <ImageIcon /> },
  ANSWER: { tone: 'emerald', icon: <MessageSquare /> },
  SOLVED: { tone: 'cyan', icon: <CircleCheck /> },
  HANDOVER: { tone: 'blue', icon: <History /> },
  PROBLEM: { tone: 'red', icon: <CircleAlert /> },
  ASK: { tone: 'purple', icon: <UserCheck /> },
}

export function ForYouList({ items, onOpen, pictureOf, rtl }: { readonly items: readonly ForYouItem[]; readonly onOpen: (item: ForYouItem) => void; /** The basket's picture of a line, where the page knows it. */ readonly pictureOf?: (item: ForYouItem) => ReactNode; readonly rtl?: boolean }) {
  const tb = useT(BASKET_NS)
  if (items.length === 0) return null
  return (
    <HomeSection id="fw-bk-foryou" words={tb('homePage.forYou')} count={items.length} tone="yellow">
      <ul className="fw-fy-list" aria-label={tb('homePage.forYou')}>
        {items.map((item) => {
          const look = ITEM_LOOK[item.kind]
          const picture = pictureOf?.(item) ?? null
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
                <span className="fw-fy-title">{tb(`item.${item.kind}`)}</span>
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
                <div className={`fw-fy ${departmentToneClass(look.tone)}`}>{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </HomeSection>
  )
}
