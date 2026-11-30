import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { DEMO_ROUTE, demoStyle, recordModel, REV, REVISIONS, StyleDesign } from '../demo/fixtures'
import { demoPieces } from './pieces/fixtures'
import { NO_PIECES, type PiecesModel } from './pieces/pieces-model'
import { PATTERN_DEPARTMENT, patternsAnswerOf, pieceChipsOf } from './product-model'
import { PATTERNS_MORE } from './view/PatternsTab'

/**
 * owr-s4-8 step 2 (G4, walk 64; design prototype prod.js, the patterns branch) — the Patterns tab's face: the answer line from the route
 * and the revision's pieces, the Pattern pieces chips, today's pattern files and pieces in the closed "More" (a released revision says
 * there that it is frozen), and the Materials tab's link to the grades opening it. Written, not run (Owner rule: checks at the end).
 */

const ready = (view = demoPieces()): PiecesModel => ({ ...NO_PIECES, part: { status: 'ready', value: view } })
const noPattern = DEMO_ROUTE.filter((step) => step.number !== PATTERN_DEPARTMENT)

describe('step 2 — the answer line follows the route and the pieces', () => {
  const sized = { sizes: ['46', '48'], mtmAllowed: false }
  it('no Pattern step in the route (or no route yet): "No pattern"; made to measure: a new pattern for each order', () => {
    expect(patternsAnswerOf(sized, noPattern, ready().part)).toEqual({ kind: 'none' })
    expect(patternsAnswerOf(sized, null, ready().part)).toEqual({ kind: 'none' })
    expect(patternsAnswerOf({ sizes: [], mtmAllowed: true }, DEMO_ROUTE, ready().part)).toEqual({ kind: 'mtm' })
  })
  it('in sizes: "N pattern pieces for each size" from the revision’s pieces; reading and failed say so', () => {
    expect(patternsAnswerOf(sized, DEMO_ROUTE, ready().part)).toEqual({ kind: 'pieces', count: 10 })
    expect(patternsAnswerOf(sized, DEMO_ROUTE, { status: 'loading' })).toEqual({ kind: 'reading' })
    expect(patternsAnswerOf(sized, DEMO_ROUTE, { status: 'idle' })).toEqual({ kind: 'reading' })
    expect(patternsAnswerOf(sized, DEMO_ROUTE, { status: 'error', problem: 'problem.read.unavailable' })).toEqual({ kind: 'failed' })
  })
  it('one chip per piece in its order, "×n" only when more than one', () => {
    const chips = pieceChipsOf(demoPieces().pieces)
    expect(chips.length).toBe(10)
    expect(chips[0]).toMatchObject({ name: 'Davanti sinistro', count: null })
    expect(chips.find((chip) => chip.name === 'Manica')).toMatchObject({ count: 2 })
    expect(pieceChipsOf([{ id: 'b', seq: 20, name: 'B', quantity: 1 }, { id: 'a', seq: 10, name: 'A', quantity: 3 }])).toEqual([{ id: 'a', name: 'A', count: 3 }, { id: 'b', name: 'B', count: null }])
  })
})

describe('step 2 — the face on the page', () => {
  it('a draft in sizes: the answer line, Pattern pieces with "Manica ×2", the closed More with the pattern files and the pieces in full', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'patterns', revisionId: REV.r3, pieces: ready() }), 'en')
    const text = textOf(html)
    expect(text).toContain('10 pattern pieces for each size.')
    expect(html).toContain('id="pd-pt-pieces"')
    expect(text).toContain('Manica ×2')
    expect(html.indexOf('id="pd-pt-pieces"')).toBeLessThan(html.indexOf(`id="${PATTERNS_MORE}"`))
    expect(html.slice(html.indexOf(`id="${PATTERNS_MORE}"`))).toContain('<details')
    expect(text).toContain('Show more')
    expect(text).not.toContain('Revision 3 is released')
  })
  it('no Pattern step: "No pattern. …" and no pieces section; More stays', () => {
    const style = { ...demoStyle(), routeSummary: noPattern }
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'patterns', style: { status: 'ready', value: style }, routeSummary: noPattern, pieces: ready() }), 'en')
    expect(textOf(html)).toContain('No pattern. The route of this product does not go through Pattern.')
    expect(html).not.toContain('id="pd-pt-pieces"')
    expect(html).toContain(`id="${PATTERNS_MORE}"`)
  })
  it('made to measure: the pattern master cuts a new pattern for each order', () => {
    const style = { ...demoStyle(), sizes: [], baseSize: null, mtmAllowed: true }
    const text = textOf(renderView(StyleDesign, recordModel('owner', { tab: 'patterns', style: { status: 'ready', value: style }, pieces: ready() }), 'en'))
    expect(text).toContain('Made to measure. The pattern master cuts a new pattern for each order, from the rider’s measurements.')
  })
  it('a released revision: the face has no lock line or banner (the design draws none); More says it is frozen', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'patterns', revisionId: REV.r2, pieces: ready(demoPieces({ revision: REVISIONS[1] })) }), 'en')
    const more = html.indexOf(`id="${PATTERNS_MORE}"`)
    expect(textOf(html.slice(0, more))).not.toContain('is released')
    expect(textOf(html.slice(more))).toContain('Revision 2 is released: its pattern pieces are frozen.')
    expect(textOf(html)).not.toContain('is released and frozen: work orders use it exactly as it is')
  })
  it('Materials’ leather grades link opens the closed More (#pd-pt-more)', () => {
    expect(PATTERNS_MORE).toBe('pd-pt-more')
    const bom = readFileSync(fileURLToPath(new URL('../bom/view/BomTab.tsx', import.meta.url)), 'utf8')
    expect(bom).toContain('?tab=patterns&rev=${bom.revision.id}#pd-pt-more')
  })
})

describe('step 2 — every word of the face in it and en', () => {
  const KEYS = ['patterns.answer.none', 'patterns.answer.mtm', 'patterns.answer.pieces_one', 'patterns.answer.pieces_other', 'patterns.answer.reading', 'patterns.pieces.title', 'patterns.pieces.info', 'patterns.pieces.none', 'patterns.pieces.chip', 'patterns.lock', 'patterns.more.answer', 'patterns.more.info']
  it('products-overview', () => {
    for (const locale of LOCALES) {
      const dictionary = CATALOGUE[locale]['products-overview'] ?? {}
      expect(KEYS.filter((key) => !(key in dictionary)), locale).toEqual([])
    }
  })
})
