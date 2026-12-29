/**
 * How wide a column must open so that its name is readable (2026-12-24).
 *
 * The widths the server gives are made for the VALUE ("45", "kg"), so the names above them were cut: "Base …",
 * "Weight …", "Min pr…", "Descrip…". A column now opens at least as wide as its name, up to a limit; a long name is cut
 * there and stands in full on hover. It is only the width a column OPENS with: a width the person dragged is kept.
 */

/** The width of the header's 11.5px bold letters, measured in the browser; the rest are close to a digit. */
const NARROW: Readonly<Record<string, number>> = {
  ' ': 2.8, '.': 3.9, '·': 3.9, ',': 3.9, "'": 3.2, '(': 4.4, ')': 4.4, '-': 5.4, '/': 4.6, 'i': 3.2, 'j': 3.2, 'l': 3.2, 'I': 3.3, 'f': 4.6, 't': 4.3, 'r': 4.7, '1': 5,
  'm': 10.5, 'w': 9.8, 'M': 10.8, 'W': 12, '%': 11.7, '★': 12.1,
}
const OTHER_LOWER = 7
const OTHER_UPPER = 8.4
const CIRCLED = 16
/** Space around the name: the cell's padding, the menu button and the gap before it. */
const AROUND = 54
export const HEADER_FIT_LIMIT = 240

export function headerFitWidth(label: string, limit = HEADER_FIT_LIMIT): number {
  let width = AROUND
  for (const letter of label) width += NARROW[letter] ?? (/[①-⑳]/.test(letter) ? CIRCLED : /\p{Lu}/u.test(letter) ? OTHER_UPPER : OTHER_LOWER)
  return Math.min(Math.ceil(width), limit)
}

/** A column of written text shows a part of its text too, not three letters of it. */
const TEXT_MIN = 240
const LIST_MIN = 220

/** The width a sheet column opens with: the server's, never narrower than its name or a readable piece of its text. */
export function openingWidth(column: { label: string; width?: number | null; kind?: string; shape?: string; requiredBy?: readonly unknown[] }, fallback: number): number {
  const text = column.kind === 'longtext' ? TEXT_MIN : column.shape === 'list' ? LIST_MIN : 0
  return Math.max(column.width ?? fallback, headerFitWidth(column.requiredBy?.length ? `${column.label} *` : column.label), text)
}

/** The width every progress column opened with before its name could need more. */
const PROGRESS_WIDTH_BEFORE = 152

/**
 * The columns that still stand at the width they were GIVEN, not one the person chose, and are too narrow for their name.
 *
 * A layout keeps the width of every column, also of the ones nobody touched, so the cut names would have stayed for
 * everybody who had opened the sheet before. A stored width equal to the server's own is not a choice.
 */
export function untouchedWidths(state: ReadonlyArray<{ colId: string; width?: number | null }>, columns: ReadonlyArray<Parameters<typeof openingWidth>[0] & { key: string }>): Array<{ colId: string; width: number }> {
  const byKey = new Map(columns.map(c => [c.key, c]))
  return state.flatMap(({ colId, width }) => {
    const column = byKey.get(colId)
    if (!column?.width || typeof width !== 'number') return []
    // A progress column carries the width its name needs; any other column carries the server's.
    const progress = colId.startsWith('progress:')
    const opens = progress ? column.width : openingWidth(column, column.width)
    return width === (progress ? PROGRESS_WIDTH_BEFORE : column.width) && opens > width ? [{ colId, width: opens }] : []
  })
}
