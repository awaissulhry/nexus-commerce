import type { CSSProperties } from 'react'

/**
 * The small fields of a number (`.ads-val`) are 96 points wide: room for its sign and six digits. A longer number makes its field
 * longer, so that it can be read whole. Nothing for a number that fits: the page stays as it was drawn.
 */
export function fieldRoom(value: string): number | undefined {
  const points = [...value].reduce((n, c) => n + (/[.,]/.test(c) ? 4 : 7.9), 46)
  return points > 98 ? Math.ceil(points) : undefined
}
export const roomFor = (value: string): CSSProperties | undefined => { const points = fieldRoom(value); return points ? ({ '--room': `${points}px` } as CSSProperties) : undefined }
