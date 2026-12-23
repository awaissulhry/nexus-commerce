import { describe, expect, it } from 'vitest'
import { acceptPlanOf, type AcceptLineFacts } from '../portal-ordering/office'
import { isIssueList, sizeGrid } from '../quotes/quotes'
import { linesOnScale, plannedOnScale } from './planned-sizes'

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
  return { line: made.line, warnings: made.warnings, notNamed: made.notNamed, problems: isIssueList(grid) ? grid : [] }
}

describe('a size in own words on a catalogue line, at the office’s Confirm', () => {
  it('"54 long" is made as 54, the words kept and said; the order takes it', () => {
    const { line, warnings, notNamed, problems } = confirmed(row({ sizes: [{ size: '54 long', quantity: 2 }] }))
    expect(notNamed).toEqual([])
    expect(line).toMatchObject({ kind: 'CATALOGUE', sizes: [{ size: '54', quantity: 2 }], sizeText: '54 long', note: 'Size asked: 54 long' })
    expect(warnings).toEqual([
      {
        it: 'Riga 1: la taglia “54 long” non è nella scala del prodotto. La riga si fa come taglia 54 e tiene le parole “54 long”.',
        en: 'Line 1: the size “54 long” is not in the product’s scale. The line is made as size 54 and keeps the words “54 long”.',
      },
    ])
    expect(problems).toEqual([])
  })

  it('words that name no size are asked first; the line is made in the base size, the words kept; the order takes it', () => {
    const { line, warnings, notNamed, problems } = confirmed(row({ sizes: [{ size: 'as the sample', quantity: 2 }] }))
    expect(line).toMatchObject({ sizes: [{ size: '52', quantity: 2 }], sizeText: 'as the sample', note: 'Size asked: as the sample' })
    expect(notNamed).toEqual([{ line: 'Line 1', words: 'as the sample', size: '52', guessed: 'BASE' }])
    expect(warnings).toEqual([]) // said before, not again after
    expect(problems).toEqual([])
  })

  it('a person of a team list with such a size: the line says each size with its pieces, never a name', () => {
    const { line, warnings, notNamed, problems } = confirmed(row({ kind: 'DESCRIBED', byPerson: true, peopleSizes: ['50', '54 long', '50', 'as the sample', '54'] }))
    expect(line.sizes).toEqual([{ size: '50', quantity: 2 }, { size: '54', quantity: 2 }, { size: '52', quantity: 1 }])
    expect(line.sizeText).toBe('50 × 2, 54 long × 1, as the sample × 1, 54 × 1')
    expect(line.note).toContain('Size asked: 50 × 2, 54 long × 1, as the sample × 1, 54 × 1')
    expect(warnings.map((words) => words.en)).toEqual([expect.stringContaining('“54 long”')])
    expect(notNamed).toEqual([{ line: 'Line 1', words: 'as the sample', size: '52', guessed: 'BASE' }])
    expect(problems).toEqual([])
  })

  it('the size the office types in the map is made, and nothing is asked', () => {
    const line = row({ kind: 'DESCRIBED', sizes: [{ size: 'as the sample', quantity: 2 }] })
    const plan = acceptPlanOf({ number: 'REQ-1', as: 'ORDER', lines: [line], map: [{ lineId: line.id, into: [{ styleId: 'style', colourwayId: 'black', sizes: [{ size: '54', quantity: 2 }] }] }], prices: [] })
    if (plan.kind !== 'PLAN') throw new Error(plan.words)
    expect(plannedOnScale(plan.lines[0]!, FACTS, 'ORDER')).toMatchObject({ line: { sizes: [{ size: '54', quantity: 2 }] }, warnings: [], notNamed: [] })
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

describe('a size in words that names none is picked by the office, never guessed', () => {
  const plan = (sizes: readonly { size: string; quantity: number }[]) => {
    const made = acceptPlanOf({ number: 'REQ-1', as: 'ORDER', lines: [row({ sizes: [...sizes] })], map: [], prices: [] })
    if (made.kind !== 'PLAN') throw new Error(made.words)
    return made.lines[0]!
  }
  const M = plan([{ size: 'M', quantity: 2 }])

  it('asks one question with the sizes of the product and the customer’s own words', () => {
    expect(plannedOnScale(M, FACTS, 'ORDER').questions).toEqual([{ lineId: 'line-1', seq: 1, words: 'M', sizes: RANGE }])
    expect(plannedOnScale(plan([{ size: '52', quantity: 1 }]), FACTS, 'ORDER').questions).toEqual([])
    // Words that name a size are no question.
    expect(plannedOnScale(plan([{ size: '54 long', quantity: 1 }]), FACTS, 'ORDER').questions).toEqual([])
  })
  it('a size: the line is made in it, keeps the customer’s words, and says nothing more', () => {
    const made = plannedOnScale(M, FACTS, 'ORDER', [{ lineId: 'line-1', words: 'm', pick: { size: '50' } }])
    expect(made).toMatchObject({ line: { sizes: [{ size: '50', quantity: 2 }], sizeText: 'M' }, warnings: [], notNamed: [], questions: [] })
    expect(made.line.note).toContain('M')
  })
  it('"comes later": the pieces stay, that size follows; a size already known stays', () => {
    const made = plannedOnScale(plan([{ size: '52', quantity: 1 }, { size: 'M', quantity: 2 }]), FACTS, 'ORDER', [{ lineId: 'line-1', words: 'M', pick: 'LATER' }])
    expect(made).toMatchObject({ line: { sizes: [{ size: '52', quantity: 1 }], pieces: 3, sizeText: '52 × 1, M × 2' }, questions: [] })
  })
  it('one of several sizes is picked: the words stay as they were asked, each with its pieces', () => {
    const made = plannedOnScale(plan([{ size: '50', quantity: 1 }, { size: '54 long', quantity: 1 }, { size: 'as the sample', quantity: 1 }]), FACTS, 'ORDER', [{ lineId: 'line-1', words: 'as the sample', pick: { size: '50' } }])
    expect(made).toMatchObject({ line: { sizes: [{ size: '50', quantity: 2 }, { size: '54', quantity: 1 }], sizeText: '50 × 1, 54 long × 1, as the sample × 1' }, questions: [] })
    expect(made.line.note).toContain('Size asked: 50 × 1, 54 long × 1, as the sample × 1')
  })
  it('made to measure: each piece is a line of its own that asks no size of the product; the customer’s words stay on it', () => {
    const made = linesOnScale(M, FACTS, 'ORDER', [{ lineId: 'line-1', words: 'M', pick: 'MADE_TO_MEASURE' }])
    expect(made.map(({ line }) => [line.madeToMeasure, line.measured, line.sizes, line.pieces, line.sizeText])).toEqual([[true, true, [], 1, 'M'], [true, true, [], 1, 'M']])
    expect(made[0]!.line.note).toContain('Size asked: M')
    expect(made.flatMap(({ questions, notNamed }) => [...questions, ...notNamed])).toEqual([])
  })
  it('its other sizes stay together, each person with their own garment', () => {
    const people = [{ id: 'ada', size: '50' }, { id: 'bo', size: 'as the sample' }, { id: 'cleo', size: '52' }]
    const sizes = [{ size: '50', quantity: 1 }, { size: 'as the sample', quantity: 1 }, { size: '52', quantity: 1 }]
    const made = linesOnScale({ ...plan(sizes), people }, FACTS, 'ORDER', [{ lineId: 'line-1', words: 'as the sample', pick: 'MADE_TO_MEASURE' }]).map(({ line }) => line)
    expect(made.map((line) => [line.sizes.map((row) => row.size), line.madeToMeasure ?? false, line.people?.map((person) => person.id)])).toEqual([[['50', '52'], false, ['ada', 'cleo']], [[], true, ['bo']]])
    // Two of them in the same words, one garment more than people: nobody can say whose it is.
    const unsure = linesOnScale({ ...plan([{ size: 'as the sample', quantity: 2 }]), people }, FACTS, 'ORDER', [{ lineId: 'line-1', words: 'as the sample', pick: 'MADE_TO_MEASURE' }])
    expect(unsure.map(({ line }) => line.people)).toEqual([undefined, undefined])
  })
  it('the customer wrote "made to measure" itself: that is the answer, in every language they write; a size picked by the office goes before it', () => {
    for (const words of ['made to measure', 'Made-to-measure', 'su misura', 'MTM', 'nach Maß', 'sur mesure']) {
      const made = linesOnScale(plan([{ size: words, quantity: 3 }]), FACTS, 'ORDER')
      expect(made.map(({ line, questions, notNamed }) => [line.madeToMeasure, line.sizes, line.pieces, line.sizeText, questions, notNamed]), words).toEqual(Array.from({ length: 3 }, () => [true, [], 1, undefined, [], []]))
    }
    const picked = linesOnScale(plan([{ size: 'made to measure', quantity: 1 }]), FACTS, 'ORDER', [{ lineId: 'line-1', words: 'made to measure', pick: { size: '50' } }])
    expect(picked).toMatchObject([{ line: { sizes: [{ size: '50', quantity: 1 }] }, questions: [] }])
    // Other words with "measure" in them are asked, and a quote needs its size.
    expect(linesOnScale(plan([{ size: 'measure it yourself', quantity: 1 }]), FACTS, 'ORDER')[0]!.questions).toHaveLength(1)
    expect(linesOnScale(plan([{ size: 'made to measure', quantity: 1 }]), FACTS, 'QUOTE').map(({ line }) => line.madeToMeasure)).toEqual([undefined])
  })
  it('a pick for another line, for other words, or for a size the product does not have answers nothing; a quote takes only a size', () => {
    for (const pick of [
      { lineId: 'line-2', words: 'M', pick: { size: '50' } },
      { lineId: 'line-1', words: 'L', pick: { size: '50' } },
      { lineId: 'line-1', words: 'M', pick: { size: '99' } },
    ])
      expect(plannedOnScale(M, FACTS, 'ORDER', [pick]).questions).toHaveLength(1)
    expect(plannedOnScale(M, FACTS, 'QUOTE', [{ lineId: 'line-1', words: 'M', pick: 'LATER' }]).questions).toHaveLength(1)
    expect(plannedOnScale(M, FACTS, 'QUOTE', [{ lineId: 'line-1', words: 'M', pick: { size: '54' } }])).toMatchObject({ line: { sizes: [{ size: '54', quantity: 2 }] }, questions: [] })
  })
})
