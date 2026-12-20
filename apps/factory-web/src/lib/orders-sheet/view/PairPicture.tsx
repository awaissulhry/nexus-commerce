'use client'

import { StoreImage } from '../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useState, type ReactNode } from 'react'
import type { SheetPair } from '../model'
import './pair-picture.css'

/**
 * owr-s2-40 (plan.md § 3 D3 a "a line shows its front + back pair in its colour"; prototype ui.js:17-18 pagePic, :19 orderPage, v2.css:60
 * `.pic`, :63 `.pic .more`, :765 `.pic.page`, q-order.css:8) — a line's FRONT and BACK pictures side by side on ONE page tile (the A4 page
 * lying: as wide as 1.414 × its height; each picture 46 % wide, 84 % high), "+n" in its corner when the order has more lines. A front
 * with no back: the front alone (the square tile). No front, or a file that does not answer (its 60-second address ran out before the
 * row was drawn): `fallback` — the row's one picture as before. The pictures are the tile's (`alt=""`); the tile says what it shows.
 * Layout only, DS tokens; its size is the host's (`--fw-pair-h`: the sheet's 30 px, the phone card's 64, the Lists' 46 / 52).
 */
export interface PairPictureProps {
  readonly pair: SheetPair | null | undefined
  /** What the tile shows: both sides, or the front alone. */
  readonly words: { readonly both: string; readonly front: string }
  /** The order's other lines ("+n"); none or 0: no badge. */
  readonly more?: { readonly count: number; readonly words: string } | null
  readonly fallback: ReactNode
}

export function PairPicture({ pair, words, more, fallback }: PairPictureProps) {
  const front = pair?.front ?? null
  const back = pair?.back ?? null
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [front, back])
  if (!front || broken) return <>{fallback}</>
  return (
    <span className={back ? 'fw-pair is-page' : 'fw-pair'} role="img" aria-label={back ? words.both : words.front} data-pair="">
      <StoreImage src={front} alt="" loading="lazy" onError={() => setBroken(true)} />
      {back ? <StoreImage src={back} alt="" loading="lazy" onError={() => setBroken(true)} /> : null}
      {more && more.count > 0 ? (
        <span className="fw-pair-more" aria-hidden>
          {more.words}
        </span>
      ) : null}
    </span>
  )
}
