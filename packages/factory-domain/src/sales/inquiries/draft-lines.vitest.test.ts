import { describe, expect, it } from 'vitest'
import { cutWords, draftHeaderOf, draftLineOf, type LineInCatalogue, type RequestLineFacts } from './draft-lines'

/** owr-s2-ov1c (BLOCKS A3): "Make order" starts a draft order with what the request has — its lines and header shaped here. */

const line = (over: Partial<RequestLineFacts> = {}): RequestLineFacts => ({ seq: 10, styleId: 'style-1', colourwayId: 'cw-1', colourText: null, description: null, sizes: { '50': 4, '52': 6 }, quantity: 10, note: null, ...over })
const held = (over: Partial<LineInCatalogue> = {}): LineInCatalogue => ({ complete: true, style: true, colourway: true, styleWords: 'JKT-02 Race jacket', colourWords: 'Black', ...over })

describe('draftLineOf — a request line as a draft line (owr-s2-ov1c)', () => {
  it('a complete line of the customer’s catalogue is a catalogue line with its sizes and note', () => {
    expect(draftLineOf(line({ note: ' with our logo ' }), held())).toEqual({ kind: 'CATALOGUE', seq: 10, styleId: 'style-1', colourwayId: 'cw-1', sizes: [{ size: '50', quantity: 4 }, { size: '52', quantity: 6 }], note: 'with our logo' })
  })

  it('a style of the catalogue without sizes is a described line keeping the style, its colour and the total', () => {
    expect(draftLineOf(line({ sizes: {}, quantity: 3 }), held({ complete: false }))).toEqual({ kind: 'DESCRIBED', seq: 10, description: null, colourText: null, styleId: 'style-1', colourwayId: 'cw-1', quantity: 3, sizes: [], sizing: null, note: null })
  })

  it('a style the catalogue does not offer is said in words (its code and name, its colour), before the customer’s own words', () => {
    expect(draftLineOf(line({ description: 'with a hump' }), held({ complete: false, style: false, colourway: false }))).toMatchObject({ kind: 'DESCRIBED', styleId: null, colourwayId: null, description: 'JKT-02 Race jacket · with a hump', colourText: 'Black', sizes: [{ size: '50', quantity: 4 }, { size: '52', quantity: 6 }], sizing: 'STANDARD', quantity: null })
    // The customer's own colour in words wins over the colourway's name.
    expect(draftLineOf(line({ colourText: 'Fluo yellow' }), held({ complete: false, style: false, colourway: false }))).toMatchObject({ kind: 'DESCRIBED', colourText: 'Fluo yellow' })
  })

  it('a colourway no longer available keeps the style and says the colour in words', () => {
    expect(draftLineOf(line(), held({ complete: false, colourway: false }))).toMatchObject({ kind: 'DESCRIBED', styleId: 'style-1', colourwayId: null, colourText: 'Black', sizing: 'STANDARD' })
  })

  it('a line in words only stays in the customer’s words: as in the message', () => {
    expect(draftLineOf(line({ styleId: null, colourwayId: null, description: 'Matching gloves', colourText: 'Red', sizes: {}, quantity: 4 }), held({ complete: false, style: false, colourway: false, styleWords: null, colourWords: null }))).toEqual({
      kind: 'DESCRIBED',
      seq: 10,
      description: 'Matching gloves',
      colourText: 'Red',
      styleId: null,
      colourwayId: null,
      quantity: 4,
      sizes: [],
      sizing: null,
      note: null,
    })
  })

  it('pieces over the draft’s limits are said in the note, never lost; a long note is cut to the draft’s 1000', () => {
    const big = draftLineOf(line({ sizes: { '50': 100_000 }, quantity: 100_000 }), held())
    expect(big).toMatchObject({ kind: 'DESCRIBED', sizes: [], quantity: 100_000, note: 'As in the message: 50: 100000.' })
    const huge = draftLineOf(line({ styleId: null, colourwayId: null, description: 'Banners', sizes: {}, quantity: 500_000 }), held({ complete: false, style: false, colourway: false, styleWords: null, colourWords: null }))
    expect(huge).toMatchObject({ kind: 'DESCRIBED', quantity: null, note: 'As in the message: 500000 pieces.' })
    const long = draftLineOf(line({ note: 'x'.repeat(1500) }), held())
    expect(long.note).toHaveLength(1000)
    expect(long.note!.endsWith('…')).toBe(true)
  })
})

describe('draftHeaderOf and cutWords (owr-s2-ov1c)', () => {
  it('the request’s first line is the subject, its words the message, its PO as it is', () => {
    expect(draftHeaderOf({ request: '\n  Team suits for 2027  \nTwelve riders, sizes to follow.', customerRef: ' PO-77 ' })).toEqual({ subject: 'Team suits for 2027', note: 'Team suits for 2027  \nTwelve riders, sizes to follow.', customerRef: 'PO-77' })
    expect(draftHeaderOf({ request: 'Hi', customerRef: null })).toEqual({ subject: 'Hi', note: 'Hi', customerRef: null })
  })

  it('cuts to the limit with an ellipsis; blank is none', () => {
    expect(cutWords('  ', 10)).toBeNull()
    expect(cutWords(null, 10)).toBeNull()
    expect(cutWords('abcdefghijkl', 10)).toBe('abcdefghi…')
    expect(cutWords('x'.repeat(5000), 4000)).toHaveLength(4000)
    expect(draftHeaderOf({ request: 'y'.repeat(300), customerRef: null }).subject).toHaveLength(200)
  })
})
