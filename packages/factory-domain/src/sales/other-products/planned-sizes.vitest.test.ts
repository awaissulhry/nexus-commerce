import { describe, expect, it } from 'vitest'
import { acceptPlanOf, type AcceptLineFacts } from '../portal-ordering/office'
import { isIssueList, sizeGrid } from '../quotes/quotes'
import { plannedOnScale } from './planned-sizes'

/** The product of these rows: sizes 50, 52 and 54, all offered; its base size is 52. */
const RANGE = ['50', '52', '54']
const FACTS = { range: RANGE, scale: ['48', ...RANGE, '56'], baseSize: '52' }
const row = (over: Partial<AcceptLineFacts>): AcceptLineFacts => ({ id: 'line-1', seq: 1, kind: 'CATALOGUE', styleId: 'style', colourwayId: 'black', sizes: [], quantity: null, byPerson: false, peopleSizes: [], note: null, ownWords: null, colourText: null, choices: [], ...over })

/** The row as the Confirm makes it: the plan of the request, in the sizes of the product, read by the order's own size rule. */
function confirmed(line: AcceptLineFacts, sizesToFollow = false) {
  const plan = acceptPlanOf({ number: 'REQ-1', as: 'ORDER', lines: [line], map: [], prices: [], sizesToFollow })
  if (plan.kind !== 'PLAN') throw new Error(plan.words)
  const made = plannedOnScale(plan.lines[0]!, FACTS, 'ORDER')
  const grid = sizeGrid(made.line.sizes, { range: RANGE, offered: new Set(RANGE) }, 'body/lines/0/sizes')
  return { line: made.line, warnings: made.warnings, problems: isIssueList(grid) ? grid : [] }
}

describe('a size in own words on a catalogue line, at the office’s Confirm', () => {
  it('"54 long" is made as 54, the words kept and said; the order takes it', () => {
    const { line, warnings, problems } = confirmed(row({ sizes: [{ size: '54 long', quantity: 2 }] }))
    expect(line).toMatchObject({ kind: 'CATALOGUE', sizes: [{ size: '54', quantity: 2 }], sizeText: '54 long', note: 'Size asked: 54 long' })
    expect(warnings).toEqual(['Line 1: the size “54 long” is not in the product’s scale. The line is made as size 54 and keeps the words “54 long”.'])
    expect(problems).toEqual([])
  })

  it('words without any number are made in the base size, the words kept and said; the order takes it', () => {
    const { line, warnings, problems } = confirmed(row({ sizes: [{ size: 'as the sample', quantity: 2 }] }))
    expect(line).toMatchObject({ sizes: [{ size: '52', quantity: 2 }], sizeText: 'as the sample', note: 'Size asked: as the sample' })
    expect(warnings).toEqual(['Line 1: the size “as the sample” is not in the product’s scale. The line is made as size 52 and keeps the words “as the sample”.'])
    expect(problems).toEqual([])
  })

  it('a person of a team list with such a size: the line says each size with its pieces, never a name', () => {
    const { line, warnings, problems } = confirmed(row({ kind: 'DESCRIBED', byPerson: true, peopleSizes: ['50', '54 long', '50', 'as the sample', '54'] }))
    expect(line.sizes).toEqual([{ size: '50', quantity: 2 }, { size: '54', quantity: 2 }, { size: '52', quantity: 1 }])
    expect(line.sizeText).toBe('50 × 2, 54 long × 1, as the sample × 1, 54 × 1')
    expect(line.note).toContain('Size asked: 50 × 2, 54 long × 1, as the sample × 1, 54 × 1')
    expect(warnings).toHaveLength(2)
    expect(problems).toEqual([])
  })

  it('a team with sizes still to come: the one known size says its pieces, never "all of them"', () => {
    const { line } = confirmed(row({ kind: 'DESCRIBED', byPerson: true, peopleSizes: ['54 long', null, null] }), true)
    expect(line).toMatchObject({ pieces: 3, sizes: [{ size: '54', quantity: 1 }], sizeText: '54 long × 1' })
  })

  it('a size of the scale outside the range stays itself (the Confirm asks for it), and a quote keeps the words in its note only', () => {
    expect(confirmed(row({ sizes: [{ size: '56', quantity: 1 }] })).line).toMatchObject({ sizes: [{ size: '56', quantity: 1 }], note: null })
    const planned = { ...confirmed(row({ sizes: [{ size: '50', quantity: 1 }] })).line, sizes: [{ size: '54 long', quantity: 1 }] }
    const quoted = plannedOnScale(planned, FACTS, 'QUOTE').line
    expect(quoted.note).toBe('Size asked: 54 long')
    expect(quoted).not.toHaveProperty('sizeText')
  })
})
