import { designProblems, fittedWidths, readyDesign, READY_LOOKS, smallestWidth, type DesignColumn, type DesignLines, type PaperDesign, type Row } from '../documents/look/design'
import { isOwnColumn, mainColumnOf, PAPERS, type Paper } from '../documents/look/papers'

/** What a person typed or put on the papers of ONE company: its words, its pictures, what stands beside a signature line. */
const OF_ONE_COMPANY: ReadonlySet<string> = new Set(['text', 'picture', 'signature'])

const withoutOwn = (rows: readonly Row[]): Row[] => rows.flatMap((row) => {
  const cells = row.cells.filter((cell) => !OF_ONE_COMPANY.has(cell.thing.kind))
  return cells.length > 0 ? [{ ...row, cells }] : []
})

/** The sheet of the goods without what a person typed: no column of their own, every other one with the paper's own word. */
const withoutTyped = (paper: Paper, lines: DesignLines): DesignLines => ({
  ...lines,
  columns: fittedWidths<DesignColumn>(lines.columns.filter((column) => !isOwnColumn(column.key)).map(({ label: _typed, ...column }) => column), mainColumnOf(paper), (key) => smallestWidth(paper, key)),
})

/**
 * The look of one company's papers for another one: the style, the letters, the colour, the places and the columns. Never what is one
 * company's alone: no typed words (an address, a tax number, an account, a customer can stand in them, also in the name of a column), no picture. The logo's place stays; what
 * prints there is the new company's own logo or its name. A look that says no longer all a paper needs gives the ready look of its style.
 */
export function lookForAnotherCompany(design: PaperDesign, colour: string | null): PaperDesign {
  const style = READY_LOOKS.find((ready) => ready === design.style) ?? 'CLEAR'
  const plain: PaperDesign = {
    ...design,
    colour: design.colour ?? colour,
    top: withoutOwn(design.top),
    foot: withoutOwn(design.foot),
    papers: Object.fromEntries(PAPERS.map((paper: Paper) => [paper, { lines: withoutTyped(paper, design.papers[paper].lines), after: withoutOwn(design.papers[paper].after) }])) as PaperDesign['papers'],
  }
  return designProblems(plain).length === 0 ? plain : { ...readyDesign(style), letters: design.letters, colour: plain.colour }
}
