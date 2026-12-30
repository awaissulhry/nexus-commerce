import { inWords, type Issue } from '../../core/errors'
import { sizeShown } from '../../product/sizes/shown'

/**
 * What a certificate covers (QHS-103, PRD-281, PRD-288; Reg. (EU) 2016/425 Annex V 6.2(c)): one style, in some of its
 * colourways and sizes (none listed: all of them), with or without made-to-measure units; or one item (a protector, a
 * material it was tested with). One active coverage per certificate and style or item: the API keeps it so (the
 * database cannot, a coverage row has no natural key), and an end of coverage is ARCHIVED, never deleted.
 */

export interface CoverageInput {
  readonly styleId?: string | null | undefined
  readonly itemId?: string | null | undefined
  readonly colourwayIds?: readonly string[] | undefined
  readonly sizes?: readonly string[] | undefined
  readonly allowsMadeToMeasure?: boolean | undefined
}

/** The covered style as the API read it: its size range and its colourways. */
export interface CoveredStyle {
  readonly sizes: readonly string[]
  readonly colourwayIds: readonly string[]
}

const duplicates = (values: readonly string[]): string[] => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))]

/** What is wrong with a coverage; `style` is the covered style (null for an item's coverage). Paths are field names. */
export function coverageProblems(input: CoverageInput, style: CoveredStyle | null): Issue[] {
  const colourwayIds = input.colourwayIds ?? []
  const sizes = input.sizes ?? []
  const hasStyle = typeof input.styleId === 'string' && input.styleId !== ''
  const hasItem = typeof input.itemId === 'string' && input.itemId !== ''
  if (hasStyle === hasItem) return [{ path: 'styleId', ...inWords('A coverage covers exactly one style or one item.', 'Una copertura vale per un solo modello o un solo articolo.') }]

  const problems: Issue[] = []
  if (hasItem) {
    if (colourwayIds.length > 0) problems.push({ path: 'colourwayIds', ...inWords("An item's coverage names no colourways.", 'La copertura di un articolo non ha colori.') })
    if (sizes.length > 0) problems.push({ path: 'sizes', ...inWords("An item's coverage names no sizes.", 'La copertura di un articolo non ha taglie.') })
    if (input.allowsMadeToMeasure) problems.push({ path: 'allowsMadeToMeasure', ...inWords('Made-to-measure units are covered through a style, not an item.', 'Un capo su misura si copre con il modello, non con un articolo.') })
    return problems
  }
  for (const value of duplicates(colourwayIds)) problems.push({ path: 'colourwayIds', ...inWords(`Colourway ${value} is listed twice.`, `Il colore ${value} è scritto due volte.`) })
  for (const value of duplicates(sizes)) problems.push({ path: 'sizes', ...inWords(`Size ${value} is listed twice.`, `La taglia ${value} è scritta due volte.`) })
  if (style) {
    colourwayIds.forEach((value, index) => {
      if (!style.colourwayIds.includes(value)) problems.push({ path: `colourwayIds/${index}`, ...inWords('Not a colourway of the style.', 'Non è un colore del modello.') })
    })
    sizes.forEach((value, index) => {
      if (!style.sizes.includes(value)) problems.push({ path: `sizes/${index}`, ...inWords(`Size ${value} is not in the style's size range (${sizeShown(style.sizes.join(', ')) || 'none'}).`, `La taglia ${value} non è tra quelle del modello (${sizeShown(style.sizes.join(', ')) || 'nessuna'}).`) })
    })
  }
  return problems
}
