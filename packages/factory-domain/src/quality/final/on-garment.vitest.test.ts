import { describe, expect, it } from 'vitest'
import { NO_ZIPS_NOTE, NOT_ASKED_NOTE, notAsked, pointsNotOnIt as notOnItOf, PROTECTIVE_POINTS, tilesOnIt, withNotOnIt, type GarmentFacts } from './on-garment'
import { checkAnswers, CHECK_TILES, firstLookOpen, LABEL_POINTS, pointsTicked } from './tiles'
import { CHECK_ITEMS } from './rules'

const kinds = (...names: string[]) => new Set(names)
/** A T-shirt, unless the case says another garment. */
const pointsNotOnIt = (facts: Omit<GarmentFacts, 'productType'> & { readonly productType?: string }) => notOnItOf({ productType: 'OTHER', ...facts })

describe('what a garment can have', () => {
  it('a protective garment, or one that nobody said anything of, is asked everything', () => {
    expect(pointsNotOnIt({ protects: true, kinds: null })).toEqual([])
    expect(pointsNotOnIt({ protects: true, kinds: kinds('LEATHER', 'TRIM') })).toEqual([])
    // Its list of materials forgot the zip: a jacket that protects is asked all the same.
    expect(pointsNotOnIt({ protects: true, kinds: kinds('LEATHER', 'THREAD') })).toEqual([])
    expect(tilesOnIt(CHECK_TILES, [])).toEqual(CHECK_TILES)
  })

  it('one that does not protect has no class label, no CE mark, no protectors and no reflective parts; the law of every label stays', () => {
    const none = pointsNotOnIt({ protects: false, kinds: null })
    expect(none).toEqual(PROTECTIVE_POINTS)
    expect(tilesOnIt(CHECK_TILES, none).map((tile) => [tile.code, tile.points])).toEqual([
      ['ZIPS', ['ZIPS']],
      ['LABELS', ['SIZE_LABEL', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE']],
    ])
  })

  it('zips are left out only when its materials are written and none of them can be one', () => {
    expect(pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE', 'THREAD') })).toEqual([...PROTECTIVE_POINTS, 'ZIPS'])
    for (const kind of ['TRIM', 'HARDWARE', 'COMPONENT']) expect(pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE', kind) }), kind).toEqual(PROTECTIVE_POINTS)
  })

  it('a part that protects on its list, by its kind or by its own mark: everything is asked, whatever was said of the garment', () => {
    expect(pointsNotOnIt({ protects: false, kinds: kinds('LEATHER', 'LINING', 'PROTECTOR', 'TRIM'), productType: 'JACKET' })).toEqual([])
    expect(pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE', 'COMPONENT'), protectivePart: true })).toEqual([])
  })

  it('a garment that opens is asked for its zips, also when nobody typed one: its list may be half written', () => {
    for (const productType of ['JACKET', 'TROUSERS', 'SUIT', 'VEST', 'GLOVES']) expect(pointsNotOnIt({ protects: false, kinds: kinds('LEATHER', 'LINING', 'THREAD'), productType }), productType).toEqual(PROTECTIVE_POINTS)
  })

  it('the record says why: nobody was asked, which is not that somebody looked; a label still to come keeps its own reason', () => {
    const none = pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE') })
    const answers = checkAnswers(new Map(), [], [...notAsked(none), { codes: LABEL_POINTS, note: 'No label yet' }])
    expect(answers.ok && Object.fromEntries(answers.answers.filter((one) => one.ok === null).map((one) => [one.code, one.note]))).toEqual({
      EN17092_CLASS_LABEL: NOT_ASKED_NOTE,
      CE_MARK: NOT_ASKED_NOTE,
      REFLECTIVES: NOT_ASKED_NOTE,
      ARMOUR_FITTED: NOT_ASKED_NOTE,
      ZIPS: NO_ZIPS_NOTE,
      SIZE_LABEL: 'No label yet',
      CARE_LABEL: 'No label yet',
      FIBRE_COMPOSITION: 'No label yet',
      ANIMAL_ORIGIN_PHRASE: 'No label yet',
    })
  })

  it('the record says that they are not on it, never that they are good; what was asked is still asked', () => {
    const none = pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE') })
    const tiles = tilesOnIt(CHECK_TILES, none).map((tile) => ({ code: tile.code, words: tile.words.en, required: true, points: tile.points }))
    const tick = (code: string, points: readonly string[]) => ({ stepCode: code, outcome: 'DONE' as const, points, workerId: null, serverTime: new Date('2026-12-01T10:00:00.000Z') })
    const open = checkAnswers(withNotOnIt(new Map(), none), [])
    expect(open).toMatchObject({ ok: false, open: ['SIZE_LABEL', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE'] })
    const answers = checkAnswers(withNotOnIt(pointsTicked(tiles, [tick('LABELS', tiles[0]!.points)], null), none), [])
    expect(answers.ok && Object.fromEntries(answers.answers.map((one) => [one.code, one.ok]))).toEqual(Object.fromEntries(CHECK_ITEMS.map((item) => [item.code, (none as string[]).includes(item.code) ? null : true])))
    // A tick from a screen that still asked them says nothing of them either.
    expect(withNotOnIt(new Map([['ZIPS', true]]), none).get('ZIPS')).toBeNull()
  })

  it('a Done at the quality step waits for nothing that is not there', () => {
    const none = pointsNotOnIt({ protects: false, kinds: kinds('TEXTILE') })
    expect(tilesOnIt(CHECK_TILES, none).every((tile) => tile.points.every((point) => LABEL_POINTS.includes(point)))).toBe(true)
    expect(firstLookOpen([], [], none)).toBeNull()
    expect(firstLookOpen([], [])).not.toBeNull()
  })
})
