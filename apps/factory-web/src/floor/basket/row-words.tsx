'use client'

import { PeoplePicture } from '../../lib/people-picture/view/PeoplePicture'
import { useFloorWords } from '../../lib/floor-words/FloorWords'
import { useT } from '../../lib/i18n/provider'
import { sized } from '../../lib/size'
import './row-words.css'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6; P/fplus.js fLab, P/floor.js fbRow, P/fsteps.js lbRow) — what every basket row says
 * under its number, the same way on the phone's home, the leader's rows, the Board and the office board: the prototype's sub-line
 * "SEED-C1 · Race suit No. 19" / "Knee slider, molded · 20 pieces" (the customer's CODE where the row asks for it, what the basket
 * is, and its pieces when not one garment: the server's `label` and `pieces`), and the person who holds it now (letters + first
 * name, or "Mine"). The end of the line (the pieces) never shrinks: the name gives way first, as the prototype's `.flab`.
 * owr-s5-40 step 2 (P/floor.js fbRow `FW('mine')`): "Mine" on an Urdu floor is the Urdu word above its small English word; a name stays one.
 */

export interface SubLine {
  /** "SEED-C1 · Race suit No. 19": the code (where asked) and what the basket is. */
  readonly name: string
  /** "20 pieces": kept whole when the line is cut; null: one garment. */
  readonly end: string | null
}

/** The sub-line of a basket row; null when it would say nothing. Pure (the tests hold it). */
export function subLineOf(input: { readonly code?: string | null; readonly label: string | null; readonly pieces: number | null }, piecesWord: (count: number) => string): SubLine | null {
  const name = [input.code ?? '', input.label ?? ''].map((word) => word.trim()).filter((word) => word !== '').join(' · ')
  const end = input.pieces !== null ? piecesWord(input.pieces) : null
  if (name === '' && end === null) return null
  return { name, end }
}

/** The sub-line drawn: the name cut with an ellipsis, the end whole (left to right inside, as a code is). */
export function BasketSub({ sub, className }: { readonly sub: SubLine; readonly className?: string }) {
  return (
    <span className={['fw-rw-sub', className ?? ''].filter(Boolean).join(' ')} dir="ltr">
      {sub.name ? <bdi className="fw-rw-a">{sub.name}</bdi> : null}
      {sub.end ? (
        <bdi className="fw-rw-z">
          {sub.name ? <span className="fw-rw-dot">· </span> : null}
          {sub.end}
        </bdi>
      ) : null}
    </span>
  )
}

/** The words "20 pieces" in the floor's language (floor-basket `facts.pieces`). */
export function usePiecesWord(): (count: number) => string {
  const tb = useT('floor-basket')
  return (count) => tb('facts.pieces', { count })
}

/**
 * Who holds a basket now: the letters and the first name, or "Mine" for the reader's own (P/floor.js fbRow `pFace` + name); `full`:
 * the whole name (the basket page's facts, P/floor.js floorBasket `spec`).
 */
export function WorkerMark({ name, mine, full }: { readonly name: string; readonly mine?: boolean; readonly full?: boolean }) {
  const fw = useFloorWords('floor-basket')
  return (
    <span className="fw-rw-who">
      <PeoplePicture source={{ name }} size="sm" nameBeside />
      <bdi>{mine ? fw('flag.mine') : full ? name : name.split(' ')[0]}</bdi>
    </span>
  )
}

/** "Size 52" beside a row's number: the first thing a worker asks for. Made to measure is said in its place (check/SizeChip.tsx is the big one). */
export function RowSize({ size, toMeasure = false }: { readonly size: string | null | undefined; readonly toMeasure?: boolean }) {
  const tb = useT('floor-basket')
  if (!toMeasure && !size) return null
  return (
    <span className="fw-rw-size">
      {toMeasure ? (
        tb('design.toMeasure')
      ) : (
        <>
          {tb('check.size')} <bdi>{sized(size)}</bdi>
        </>
      )}
    </span>
  )
}
