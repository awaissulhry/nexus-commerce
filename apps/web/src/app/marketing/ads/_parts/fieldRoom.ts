import type { CSSProperties } from 'react'

/**
 * The small fields of a number (`.ads-val`) are 96 points wide: room for its sign and six digits. A longer number makes its field
 * longer, so that it can be read whole. Nothing for a number that fits: the page stays as it was drawn.
 */
export function fieldRoom(value: string, percent = false): number | undefined {
  const points = [...value].reduce((n, c) => n + (/[.,]/.test(c) ? 4 : 7.9), percent ? 56 : 46)
  return points > 98 ? Math.ceil(points) : undefined
}
export const roomFor = (value: string, percent = false): CSSProperties | undefined => { const points = fieldRoom(value, percent); return points ? ({ '--room': `${points}px` } as CSSProperties) : undefined }
/** The same for a box with − and +, 48 points wide: five digits. What a person typed stays there also when it is far too long, so it has to be read. */
export const boxRoom = (value: string): number | undefined => { const points = [...value].reduce((n, c) => n + (/[.,]/.test(c) ? 4 : 7.9), 8); return points > 48 ? Math.min(160, Math.ceil(points)) : undefined }
