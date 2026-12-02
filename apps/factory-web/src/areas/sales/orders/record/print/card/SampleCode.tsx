'use client'

import type { ReactElement } from 'react'
import './basket-card.css'

/**
 * owr-s3-23 (look S2 round 7, P-6; prototype core.js:178 `qrSVG`, office.js:156 the window's sample basket, ui.js:289) — the SAMPLE
 * basket card's code, DRAWN as the design draws a code: 21 × 21 cells, three corner eyes, the other cells from the seed's hash (one
 * seed always draws one picture). A picture of a code, never one to scan: a real card's code is made at the print (the print sheet
 * draws it with `qrcode`), so the picture is named "Each basket gets its own scan code at the print" for the eye and for a screen
 * reader. Pure: draws its props, fetches nothing.
 */

/** Cells a side. */
export const SAMPLE_CODE_SIDE = 21
/** A corner eye's side. */
const EYE = 7
/** The three corner eyes: top left, top right, bottom left. */
export const SAMPLE_CODE_EYES: readonly (readonly [number, number])[] = [
  [0, 0],
  [SAMPLE_CODE_SIDE - EYE, 0],
  [0, SAMPLE_CODE_SIDE - EYE],
]

const inEye = (x: number, y: number): boolean => SAMPLE_CODE_EYES.some(([ex, ey]) => x >= ex && x < ex + EYE && y >= ey && y < ey + EYE)

/**
 * The dark cells outside the eyes, row by row, as [x, y]. The prototype's own hash (FNV-1a over the seed) and its xorshift, with the
 * same cut (a cell is dark above 0.52), so a seed draws here what the design draws for it.
 */
export function sampleCodeCellsOf(seed: string): readonly (readonly [number, number])[] {
  let hash = 2166136261
  for (const letter of seed) {
    hash ^= letter.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  const next = (): number => {
    hash ^= hash << 13
    hash ^= hash >>> 17
    hash ^= hash << 5
    return (hash >>> 0) / 4294967296
  }
  const cells: (readonly [number, number])[] = []
  for (let y = 0; y < SAMPLE_CODE_SIDE; y += 1) {
    for (let x = 0; x < SAMPLE_CODE_SIDE; x += 1) {
      if (!inEye(x, y) && next() > 0.52) cells.push([x, y])
    }
  }
  return cells
}

export interface SampleCodeProps {
  /** What the picture is drawn from (the order): the same seed, the same picture. */
  readonly seed: string
  /** The picture's name, in words; none (owr-s3-24: a page tile, whose button names the act): drawn as decoration. */
  readonly label?: string
}

export function SampleCode({ seed, label }: SampleCodeProps): ReactElement {
  const cells = sampleCodeCellsOf(seed)
    .map(([x, y]) => `M${x} ${y}h1v1h-1z`)
    .join('')
  return (
    <svg className="fw-bcard-sample" viewBox="-1 -1 23 23" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {label ? <title>{label}</title> : null}
      <rect className="fw-bcard-sample-paper" x={-1} y={-1} width={SAMPLE_CODE_SIDE + 2} height={SAMPLE_CODE_SIDE + 2} />
      <path className="fw-bcard-sample-ink" d={cells} />
      {SAMPLE_CODE_EYES.map(([x, y]) => (
        <g key={`${x}:${y}`}>
          <rect className="fw-bcard-sample-ink" x={x} y={y} width={EYE} height={EYE} />
          <rect className="fw-bcard-sample-paper" x={x + 1} y={y + 1} width={EYE - 2} height={EYE - 2} />
          <rect className="fw-bcard-sample-ink" x={x + 2} y={y + 2} width={EYE - 4} height={EYE - 4} />
        </g>
      ))}
    </svg>
  )
}
