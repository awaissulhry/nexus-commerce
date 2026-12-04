import type { OrderLine } from './api'
import type { OrderLife } from './overview/look'

/**
 * owr-s1-p3 (FINISH PORTAL H5 + H6; P/files.js:25 `waits`, P/rec.js waitingOf `F.waitFiles`): the lines of a confirmed order that still
 * wait for their mockup — no design file of their own (`mockup`), no front / back pair and no picture: the Overview's "No picture yet"
 * (LookWhere MockViewer). A fee is no line of the order. P also waits for "sizes come later": an order line has no such fact (its sizes
 * are its rows; production/materials.ts says the same) — left out on the order, named in the PR. Pure.
 */
export function waitsForMockup(line: Pick<OrderLine, 'mockup' | 'pictures' | 'picture'>): boolean {
  const pair = Boolean(line.pictures?.front?.small?.url || line.pictures?.back?.small?.url)
  return !line.mockup && !pair && !line.picture?.small?.url
}

export const waitingLinesOf = <L extends Pick<OrderLine, 'kind' | 'mockup' | 'pictures' | 'picture'>>(lines: readonly L[]): L[] => lines.filter((line) => line.kind !== 'FEE' && waitsForMockup(line))

/** owr-s1-p4: a line of Files › Waiting for files — what it waits for (a Draft / Sent order knows "sizes come later" too). */
export interface WaitingLine {
  readonly line: OrderLine
  readonly noMockup: boolean
  readonly sizesLater: boolean
}

/** P/rec.js waitingOf: the row "N lines still wait for a mockup or the sizes" — not once the order left the factory or ended. */
export const linesWaitRowShown = (life: OrderLife): boolean => life !== 'shipped' && life !== 'delivered' && life !== 'gone'
