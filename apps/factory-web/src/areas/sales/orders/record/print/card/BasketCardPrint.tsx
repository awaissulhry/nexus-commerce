'use client'

import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { departmentIconOf } from '../../../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../../../lib/department/model'
// owr-s3-23 (look S2 round 7, P-4; prototype v2.css:253-254 `var(--t-solid)`): a tile's foot rule and icon take the department's SOLID
// tone — the tone classes' own variables (lib/department) and their solid step (lib/dept-solid), loaded here so the card stands alone.
import '../../../../../../lib/department/department.css'
import '../../../../../../lib/dept-solid/dept-solid.css'
import './basket-card.css'

/**
 * owb-ss-lm2a (look match; prototype ui.js `basketCardPrint`, v2.css `.cardprint`) — ONE basket card as it prints: the scan code on the
 * left, the basket number big, the line words, the customer's CODE and the due day (never a name, never a price), the picture on the
 * right, and under them the route as ONE row of equal tiles (the department's icon in its SOLID tone, "1 Pattern", its name in the floor's second language (Urdu or Italian: only one that is on there), a
 * line in the same tone at the foot). "Print and start the work" draws a sample of it; the print sheet draws every card. Draws its
 * props; fetches nothing. A narrow room drops the picture and puts the tiles three a row. In a window the card is white paper in
 * light and dark (owr-s3-23, P-5: basket-card.css).
 */
export interface BasketCardPrintProps {
  /** The scan code: a drawn QR picture, or a sample's placeholder. */
  readonly code: ReactNode
  /** The basket number for the eye ("B-0405"), or a sample's word. */
  readonly basketNo: string
  /** "Race suit · No. 27 · Kangaroo" — the line for the eye. */
  readonly label: string
  /** The customer's CODE (never the name). */
  readonly customerCode: string
  /** "due 18/12/2026", already in words; null: no day. */
  readonly due: string | null
  /** "Print 2 · 28/11/2026", only from the second print on. */
  readonly mark?: string | null
  /** The picture of the piece; null: none. */
  readonly picture: ReactNode | null
  /** The route of the basket, in its order. */
  readonly steps: readonly Department[]
  /** The tiles' list name (for a screen reader). */
  readonly routeLabel: string
  /** owb-ss-lm2d: drawn at its paper size (a cell of 2 × 4 on an A4 sheet), in millimetres. */
  readonly paper?: boolean
}

export function BasketCardPrint({ code, basketNo, label, customerCode, due, mark = null, picture, steps, routeLabel, paper = false }: BasketCardPrintProps): ReactElement {
  return (
    <div className={paper ? 'fw-bcard fw-bcard--paper' : 'fw-bcard'}>
      <div className="fw-bcard-code">{code}</div>
      <div className="fw-bcard-id">
        <div className="fw-bcard-no">{basketNo}</div>
        <div className="fw-bcard-l">{label}</div>
        <div className="fw-bcard-c">
          {[customerCode, due].filter(Boolean).join(' · ')}
          {mark ? (
            <>
              {' · '}
              <b>{mark}</b>
            </>
          ) : null}
        </div>
      </div>
      {picture ? <div className="fw-bcard-pic">{picture}</div> : null}
      {steps.length > 0 ? (
        <ol className="fw-bcard-route" style={{ '--fw-bcard-n': steps.length } as CSSProperties} aria-label={routeLabel}>
          {steps.map((step, index) => {
            const Icon = departmentIconOf(step.icon)
            return (
              <li key={`${index}:${step.no}`} className={`fw-bcard-step ${departmentToneClass(step.tone)}`}>
                {Icon ? <Icon className="fw-bcard-icon" aria-hidden /> : <span className="fw-bcard-dot" aria-hidden />}
                <span className="fw-bcard-name">
                  {step.no} {step.shortName}
                </span>
                {step.nameUr ? (
                  <bdi className="fw-bcard-ur" dir="rtl" lang="ur">
                    {step.nameUr}
                  </bdi>
                ) : step.nameIt ? (
                  <span className="fw-bcard-it" lang="it">
                    {step.nameIt}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ol>
      ) : null}
    </div>
  )
}
