import type { OrderLine } from './api'
import type { OrderLife } from './overview/look'

/**
 * owr-s1-p3 (FINISH PORTAL H5 + H6; P/files.js:25 `waits`, P/rec.js waitingOf `F.waitFiles`): the lines of a confirmed order that still
 * wait for their mockup — no design file of their own (`mockup`), no front / back pair and no picture: the Overview's "No picture yet"
 * (LookWhere MockViewer). A fee is no line of the order. owr-s1-ordwait: or for their sizes — "sizes come later" (the read's
 * `piecesToFollow`: S2's ONE rule on the server, A11 / A13). Pure.
 */
export function waitsForMockup(line: Pick<OrderLine, 'mockup' | 'pictures' | 'picture'>): boolean {
  return hasNoDesign(line) && !line.picture?.small?.url
}

/** The line shows no design of its own: no design file, no front / back pair. */
const hasNoDesign = (line: Pick<OrderLine, 'mockup' | 'pictures'>): boolean => !line.mockup && !(line.pictures?.front?.small?.url || line.pictures?.back?.small?.url)

/**
 * The customer may put a design on this line. The photo of its product does not stand in the way: it shows the product, not what is made on THIS
 * line (such a line waits for nothing, so it is no row of what waits). One that has a design is changed where it is: Files, Replace.
 */
export const takesDesign = (line: Pick<OrderLine, 'kind' | 'takenOut' | 'mockup' | 'pictures'>): boolean => line.kind !== 'FEE' && !line.takenOut && hasNoDesign(line)

/** The lines that a design can go on now: not once the order left the factory or ended, and not after the customer's yes to its design (a change is then asked). */
export const designLinesOf = (lines: readonly OrderLine[], life: OrderLife, designApproved: boolean): OrderLine[] => (designApproved || !linesWaitRowShown(life) ? [] : lines.filter(takesDesign))

/** owr-s1-ordwait: some pieces of the line wait for their sizes (an older answer without the fact: none). */
export const sizesLaterOf = (line: Pick<OrderLine, 'piecesToFollow'>): boolean => (line.piecesToFollow ?? 0) > 0

/**
 * The lines of a confirmed order that still wait, each with what it waits for (Files › Waiting for files; the Overview counts them).
 * `designApproved`: the customer said yes to the design of the order, so no line waits for a mockup any more — only for its sizes.
 */
export const waitingLinesOf = (lines: readonly OrderLine[], designApproved = false): WaitingLine[] =>
  lines.flatMap((line) => {
    if (line.kind === 'FEE' || line.takenOut) return [] // s2-lines-tabs (R6): nothing is waited for on a line taken out
    const noMockup = !designApproved && waitsForMockup(line)
    const sizesLater = sizesLaterOf(line)
    return noMockup || sizesLater ? [{ line, noMockup, sizesLater }] : []
  })

/** owr-s1-p4: a line of Files › Waiting for files — what it waits for (a Draft / Sent order knows "sizes come later" too). */
export interface WaitingLine {
  readonly line: OrderLine
  readonly noMockup: boolean
  readonly sizesLater: boolean
}

/** The words of that row: only the sizes are missing, or a mockup too (`look.asks.*`). */
export const linesWaitWordsOf = (lines: readonly Pick<WaitingLine, 'noMockup'>[]): 'look.asks.linesWaitSizes' | 'look.asks.linesWait' => (lines.some((one) => one.noMockup) ? 'look.asks.linesWait' : 'look.asks.linesWaitSizes')

/** P/rec.js waitingOf: the row "N lines still wait for a mockup or the sizes" — not once the order left the factory or ended. */
export const linesWaitRowShown = (life: OrderLife): boolean => life !== 'shipped' && life !== 'delivered' && life !== 'gone'
