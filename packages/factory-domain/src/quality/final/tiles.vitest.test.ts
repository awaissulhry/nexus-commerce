import { describe, expect, it } from 'vitest'
import type { MoveFact } from '../../production/baskets/place'
import { basketRoute } from '../../production/baskets/route'
import { standingTicks } from '../../production/checklists/rules'
import type { ScanOperation } from '../../production/scans/rules'
import { CHECK_ITEMS, PACKING_ITEMS } from './rules'
import { answersPackaging, CHECK_TILES, checkAnswers, checkedBasketOf, faultOfNote, freshTicks, LABEL_POINTS, labelNotLookedAt, labelStillToCome, leavesPackaging, leavesUnpacked, lotAsksPackaging, noLabelNote, notOnIt, packagingLeavesCheck, PACKING_TILES, passStepOf, pointsTicked, sentBackAt, stepDone, tilePointsProblem, withTiles, type TileStep, type TileTick, firstLookCheck, firstLookOpen, firstLookTiles, stepInWords } from './tiles'

/** The final check on the basket's own page: what a tick answers, whose and since when, and what a signed check may say. Made-up data. */

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 8, minute))
const tick = (stepCode: string, points: readonly string[], more: Partial<TileTick> = {}): TileTick => ({ stepCode, outcome: 'DONE', points, workerId: 'w1', serverTime: at(1), ...more })
const own = { code: 'STITCHING', words: 'Stitching', required: true }
const tiles = withTiles([own], CHECK_TILES, 'en') as TileStep[]
const pointsOf = (code: string) => [...(tiles.find((tile) => tile.code === code)?.points ?? [])]
const allTicked = CHECK_TILES.map((tile) => tick(tile.code, tile.points))

describe('the tiles', () => {
  it('ask the nine points a garment shows before it is packed, each once; packing asks its three', () => {
    expect(CHECK_TILES.flatMap((tile) => tile.points).sort()).toEqual(CHECK_ITEMS.map((item) => item.code).sort())
    expect(CHECK_ITEMS).toHaveLength(9)
    expect(PACKING_TILES.flatMap((tile) => tile.points).sort()).toEqual(PACKING_ITEMS.map((item) => item.code).sort())
  })

  it("come after the routing's own steps; a step of the same name is the tile, one proved by a photo keeps its camera", () => {
    expect(tiles.map((step) => step.code)).toEqual(['STITCHING', 'ZIPS', 'LABELS', 'ARMOUR'])
    const zips = withTiles([{ code: 'ZIPS', words: 'Zips run', required: true }], CHECK_TILES, 'it') as TileStep[]
    expect(zips.map((step) => [step.code, step.words, step.tile ?? false])).toEqual([['ZIPS', 'Zips run', false], ['LABELS', 'Etichette', true], ['ARMOUR', 'Protezioni', true]])
    const photo = withTiles([{ code: 'LABELS', words: 'Labels', required: true, photo: true }], CHECK_TILES, 'en') as TileStep[]
    expect(photo.map((step) => step.code)).toEqual(['LABELS', 'ZIPS', 'LABELS_POINTS', 'ARMOUR'])
    expect(photo[0]!.points).toBeUndefined()
  })
})

describe('what a tick answers', () => {
  it('its points only, for the person who ticked it; a tick without points answers none', () => {
    expect([...pointsTicked(tiles, [tick('ARMOUR', pointsOf('ARMOUR'))], 'w1')]).toEqual([['ARMOUR_FITTED', true]])
    expect([...pointsTicked(tiles, [tick('ARMOUR', [])], 'w1')]).toEqual([])
    expect([...pointsTicked(tiles, [tick('ARMOUR', pointsOf('ARMOUR'))], 'w2')]).toEqual([])
    // a site that records stations names no worker: whoever signs answers for it; packing takes whoever ticked
    expect([...pointsTicked(tiles, [tick('ARMOUR', pointsOf('ARMOUR'), { workerId: null })], 'w2')]).toEqual([['ARMOUR_FITTED', true]])
    expect([...pointsTicked(tiles, [tick('ARMOUR', pointsOf('ARMOUR'))], null)]).toEqual([['ARMOUR_FITTED', true]])
  })

  it('taken off again it answers nothing; "not on this garment" is an answer of its own', () => {
    const off = [tick('ARMOUR', pointsOf('ARMOUR')), tick('ARMOUR', [], { outcome: 'TAKEN_OFF', serverTime: at(2) })]
    expect(standingTicks(off).size).toBe(0)
    expect([...pointsTicked(tiles, off, 'w1')]).toEqual([])
    expect([...pointsTicked(tiles, [tick('ARMOUR', [], { outcome: 'NOT_APPLICABLE' })], 'w1')]).toEqual([['ARMOUR_FITTED', null]])
    expect(pointsTicked(tiles, [tick('LABELS', [notOnIt('ANIMAL_ORIGIN_PHRASE')])], 'w1').get('ANIMAL_ORIGIN_PHRASE')).toBeNull()
    // on a tile of several points "does not apply" says nothing of any
    expect(pointsTicked(tiles, [tick('LABELS', [], { outcome: 'NOT_APPLICABLE' })], 'w1').size).toBe(0)
  })

  it('a tile is done by all its points; another step by its tick', () => {
    const labels = tiles.find((tile) => tile.code === 'LABELS')!
    const some = [tick('LABELS', ['CE_MARK'])]
    expect(stepDone(labels, standingTicks(some), pointsTicked(tiles, some, 'w1'))).toBe(false)
    expect(stepDone(labels, standingTicks(allTicked), pointsTicked(tiles, allTicked, 'w1'))).toBe(true)
    expect(stepDone(tiles[0]!, new Map(), new Map())).toBe(false)
    expect(stepDone(tiles[0]!, standingTicks([tick('STITCHING', [])]), new Map())).toBe(true)
  })

  it('names what stood on the screen: at least one of its own points, each once', () => {
    const zips = tiles.find((tile) => tile.code === 'ZIPS')!
    expect(tilePointsProblem(zips, ['ZIPS'])).toBeNull()
    expect(tilePointsProblem(zips, ['ZIPS', notOnIt('REFLECTIVES')])).toBeNull()
    expect(tilePointsProblem(zips, [])).toMatch(/look at its points/)
    expect(tilePointsProblem(zips, ['ZIPS', notOnIt('ZIPS')])).toMatch(/not its points/)
    expect(tilePointsProblem(zips, ['CE_MARK'])).toMatch(/not its points/)
    expect(tilePointsProblem(tiles[0]!, ['ZIPS'])).toMatch(/asks no points/)
  })
})

describe('since when what was looked at counts', () => {
  const op = (id: string, seq: number, workCentreKind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: id, name: id, scanRequired: true, workCentreKind })
  const route = [op('cut', 10, 'CUTTING'), op('sew', 20, 'SEWING'), op('qc', 30, 'INSPECTION'), op('pack', 40, 'PACKING')]
  const move = (id: string, more: Partial<MoveFact> = {}): MoveFact => ({ id, kind: 'BACK', fromOperationId: 'qc', toOperationId: 'sew', undoesId: null, serverTime: at(5), reason: 'REDO', ...more })
  const since = (...moves: MoveFact[]) => sentBackAt(moves, route, 'qc')

  it('since the basket was last sent back to be mended; not since a slip that put it back at the check', () => {
    expect(since()).toBeNull()
    expect(since(move('m1'))).toEqual(at(5))
    expect(since(move('m1', { toOperationId: 'qc', fromOperationId: 'pack', reason: 'MISTAKE' }))).toBeNull()
    expect(since(move('m1', { toOperationId: 'qc', fromOperationId: 'pack', reason: 'REDO' }))).toEqual(at(5))
    expect(since(move('m1', { reason: 'MISTAKE' }))).toEqual(at(5))
    expect(since(move('m1'), move('m2', { kind: 'UNDO', undoesId: 'm1', serverTime: at(6) }))).toBeNull()
    expect(freshTicks([tick('ZIPS', [], { serverTime: at(4) }), tick('ZIPS', [], { serverTime: at(6) })], at(5))).toHaveLength(1)
  })

  it('every way the garments were before the step again: "Take it here" at an earlier step, and worked on there before it came back', () => {
    expect(since(move('m1', { kind: 'TAKEN_HERE', fromOperationId: 'pack', reason: null }))).toEqual(at(5))
    expect(since(move('m1', { kind: 'TAKEN_HERE', fromOperationId: 'pack', toOperationId: 'qc', reason: null }))).toBeNull()
    expect(since(move('m1'), move('m2', { kind: 'FORWARD', fromOperationId: 'sew', toOperationId: 'qc', serverTime: at(7), reason: null }))).toEqual(at(7))
    // Sent back, sewn again, and only then the sending back undone: it was at Stitching all the same.
    expect(since(move('m1'), move('m2', { kind: 'FORWARD', fromOperationId: 'sew', toOperationId: 'qc', serverTime: at(7), reason: null }), move('m3', { kind: 'UNDO', undoesId: 'm1', serverTime: at(8) }))).toEqual(at(7))
    // On to packing after the check: nothing changed.
    expect(since(move('m1', { kind: 'FORWARD', fromOperationId: 'qc', toOperationId: 'pack', reason: null }))).toBeNull()
  })

  it('a basket is judged on its own route: a step of making after the check, or the check skipped, and no check stands', () => {
    expect(checkedBasketOf('b1', route, [move('m1')])).toEqual({ bundleId: 'b1', passStepId: 'qc', upTo: ['cut', 'sew', 'qc'], since: at(5) })
    const patched = basketRoute([...route, { ...op('patch', 50, 'FINISHING'), scanRequired: false, unplanned: true }], [{ kind: 'ADD', operationId: 'patch' }])
    expect(checkedBasketOf('b1', patched, []).passStepId).toBeNull()
    expect(checkedBasketOf('b1', basketRoute(route, [{ kind: 'SKIP', operationId: 'qc' }]), []).passStepId).toBeNull()
  })
})

describe('what a signed check may say', () => {
  const nine = pointsTicked(tiles, allTicked, 'w1')
  it('nine answers somebody gave; an open point stops it by its name', () => {
    const answer = checkAnswers(nine, [])
    expect(answer).toMatchObject({ ok: true, faults: [] })
    expect(answer.ok && answer.answers.map((row) => row.ok)).toEqual(Array(9).fill(true))
    expect(answer.ok && answersPackaging(answer.answers)).toBe(false)
    expect(answer.ok && leavesPackaging(answer.answers)).toBe(true)
    expect([leavesPackaging([]), leavesPackaging([{ code: 'CE_MARK' }, { code: 'PACKAGING' }])]).toEqual([false, false])
    const open = checkAnswers(new Map([...nine].filter(([code]) => code !== 'CE_MARK')), [])
    expect(open).toMatchObject({ ok: false, code: 'POINTS_OPEN', open: ['CE_MARK'] })
  })

  it('a garment without a label: its points are not there, with why; nobody has to tick them, and a tick says nothing about them', () => {
    const none = { codes: LABEL_POINTS, note: noLabelNote('The label comes tomorrow') }
    for (const ticked of [nine, new Map([...nine].filter(([code]) => !(LABEL_POINTS as readonly string[]).includes(code)))]) {
      const answer = checkAnswers(ticked, [], [none])
      expect(answer.ok).toBe(true)
      if (!answer.ok) return
      for (const row of answer.answers) expect(row, row.code).toEqual((LABEL_POINTS as readonly string[]).includes(row.code) ? { code: row.code, ok: null, note: 'Nessuna etichetta · No label: The label comes tomorrow' } : { code: row.code, ok: true, note: null })
    }
    expect(noLabelNote(null)).toBe('Nessuna etichetta · No label')
  })

  it('a small fault with its words; a point of the law never', () => {
    const but = new Map([...nine].filter(([code]) => code !== 'ZIPS'))
    const passed = checkAnswers(but, [{ code: 'ZIPS', note: 'Stiff, waxed, runs well.' }])
    expect(passed).toMatchObject({ ok: true, faults: [{ code: 'ZIPS' }] })
    expect(passed.ok && passed.answers.find((row) => row.code === 'ZIPS')).toEqual({ code: 'ZIPS', ok: false, note: 'Stiff, waxed, runs well.' })
    expect(checkAnswers(but, [{ code: 'ZIPS', note: ' x ' }])).toMatchObject({ ok: false, code: 'FAULT_WORDS' })
    expect(checkAnswers(nine, [{ code: 'CE_MARK', note: 'Hard to read.' }])).toMatchObject({ ok: false, code: 'FAULT_NOT_SOFT' })
    expect(checkAnswers(nine, [{ code: 'HANGTAGS', note: 'Not there yet.' }])).toMatchObject({ ok: false, code: 'FAULT_NOT_SOFT' })
  })
})

describe('where a basket is passed and released in one press', () => {
  const op = (id: string, seq: number, workCentreKind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: id, name: id, scanRequired: true, workCentreKind })
  it('at the quality step before packing; on any other route on the page of the check', () => {
    expect(passStepOf([op('sew', 20, 'SEWING'), op('qc', 30, 'INSPECTION'), op('pack', 40, 'PACKING')])?.id).toBe('qc')
    expect(passStepOf([op('sew', 20, 'SEWING'), op('qc', 30, 'INSPECTION')])).toBeNull()
    expect(passStepOf([op('sew', 20, 'SEWING'), op('pack', 40, 'PACKING')])).toBeNull()
    expect(passStepOf([op('qc', 10, 'INSPECTION'), op('sew', 20, 'SEWING'), op('pack', 40, 'PACKING')])).toBeNull()
  })

  it('a check of a whole lot asks the packaging only of garments that are packed already', () => {
    expect(lotAsksPackaging({ checkedBeforePacking: true, packedNotReleased: 0 })).toBe(false)
    // One of them is enough: nobody asks a packed garment again.
    expect(lotAsksPackaging({ checkedBeforePacking: true, packedNotReleased: 1 })).toBe(true)
    expect(lotAsksPackaging({ checkedBeforePacking: false, packedNotReleased: 0 })).toBe(true)
  })

  it('garments that leave with nobody having answered their packaging: the answered ones are counted as leaving first', () => {
    // 5 released, 2 of them open: 3 may leave without a word, a 4th may not.
    expect(leavesUnpacked({ netReleased: 5, open: 2, onShipments: 3, here: 3 })).toBe(0)
    expect(leavesUnpacked({ netReleased: 5, open: 2, onShipments: 4, here: 4 })).toBe(1)
    expect(leavesUnpacked({ netReleased: 5, open: 2, onShipments: 5, here: 5 })).toBe(2)
    // More on the shipment than released: that is another warning's.
    expect(leavesUnpacked({ netReleased: 5, open: 2, onShipments: 9, here: 9 })).toBe(2)
    expect(leavesUnpacked({ netReleased: 5, open: 0, onShipments: 5, here: 5 })).toBe(0)
    // Four of a size in two boxes: the box that leaves is asked of its own two.
    expect(leavesUnpacked({ netReleased: 4, open: 4, onShipments: 4, here: 2 })).toBe(2)
    const check = packagingLeavesCheck([{ label: 'BLK 50', garments: 2 }])
    expect(check).toMatchObject({ overridable: true, words: expect.stringContaining('2 × BLK 50') })
  })
})

describe('"Not good" with one word', () => {
  it('the fixed word is read in the reader\'s language, with what stands behind it; own words stay as written', () => {
    expect(faultOfNote('Zips', 'it')).toBe('Cerniere')
    expect(faultOfNote('Zips: the left pocket sticks', 'it')).toBe('Cerniere: the left pocket sticks')
    expect(faultOfNote('Zips stick', 'it')).toBe('Zips stick')
    expect(faultOfNote('Zips', 'en')).toBe('Zips')
  })
})

describe('a garment that is checked before its label is on it', () => {
  it('the points of the label are "not on this garment", whatever was ticked; the others stay as they are', () => {
    const answers = labelStillToCome(new Map<string, true | null>([['CE_MARK', true], ['ZIPS', true]]))
    expect(LABEL_POINTS).toEqual(['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE'])
    expect(LABEL_POINTS.map((code) => answers.get(code))).toEqual(LABEL_POINTS.map(() => null))
    expect([answers.get('ZIPS'), answers.has('REFLECTIVES')]).toEqual([true, false])
  })

  it('its signed check says that nobody looked at the label; one point that was looked at is enough to say that somebody did', () => {
    const checklist = LABEL_POINTS.map((code) => ({ code: code as string, ok: null as boolean | null }))
    expect(labelNotLookedAt([...checklist, { code: 'ZIPS', ok: true }])).toBe(true)
    expect(labelNotLookedAt(checklist.map((answer) => (answer.code === 'SIZE_LABEL' ? { ...answer, ok: true } : answer)))).toBe(false)
    expect(labelNotLookedAt([])).toBe(false)
  })
})

describe('the first look at a garment', () => {
  const tiles = withTiles([], CHECK_TILES, 'en') as TileStep[]
  it('asks for every point but the label, whoever ticked them; the open ones by their names', () => {
    expect(firstLookOpen(tiles, [])?.message).toMatch(/Not looked at yet: .*Zips/)
    const zips = tick('ZIPS', ['ZIPS', 'REFLECTIVES'])
    expect(firstLookOpen(tiles, [zips])?.message).not.toMatch(/Zips/)
    // Another person looked at the armour: two people may share the first look.
    expect(firstLookOpen(tiles, [zips, tick('ARMOUR', ['ARMOUR_FITTED'], { workerId: 'w2' })])).toBeNull()
    expect(firstLookCheck(firstLookOpen(tiles, [tick('ARMOUR', ['ARMOUR_FITTED'])])!)).toMatchObject({ overridable: true, words: expect.stringContaining('Not looked at yet: Zips'), said: { it: expect.stringContaining('Non ancora guardato: cerniere') } })
  })

  it('what a refusal names is what the screen shows, whatever is ticked: a Done is stopped exactly while a tile shown is open', () => {
    const photo = { code: 'ZIPS', words: 'Zips by photo', required: true, photo: true }
    for (const steps of [tiles, withTiles([{ code: 'ZIPS', words: 'Pull each zip', required: true }], CHECK_TILES, 'en'), withTiles([photo], CHECK_TILES, 'en')] as TileStep[][]) {
      const shown = firstLookTiles(steps, [])
      expect(shown.map((tile) => tile.points.length > 0 && !tile.done)).toEqual([true, true])
      // Every mix of: not ticked, ticked without its first point, ticked whole.
      for (let mix = 0; mix < 3 ** shown.length; mix++) {
        const ticks = shown.flatMap((tile, index) => {
          const how = Math.floor(mix / 3 ** index) % 3
          return how === 0 ? [] : [tick(tile.code, how === 1 ? tile.points.slice(1) : tile.points)]
        })
        expect(firstLookOpen(steps, ticks) === null).toBe(firstLookTiles(steps, ticks).every((tile) => tile.done))
      }
      // One press ticks what is shown, and nothing holds the Done any more.
      expect(firstLookOpen(steps, shown.map((tile) => tick(tile.code, tile.points)))).toBeNull()
    }
  })
})

describe("a tile's word", () => {
  it('is the reader\'s, in whatever language the step was read; words that somebody wrote stay', () => {
    const zips = withTiles([], CHECK_TILES, 'en').find((step) => step.code === 'ZIPS')!
    expect([stepInWords(zips, 'it'), stepInWords(zips, 'ur'), stepInWords({ ...zips, words: 'Cerniere' }, 'en')]).toEqual(['Cerniere', 'زپ', 'Zips'])
    expect(stepInWords({ code: 'LABELS_POINTS', words: 'Labels' }, 'it')).toBe('Etichette')
    expect([stepInWords({ code: 'ZIPS', words: 'Pull each zip twice' }, 'it'), stepInWords({ code: 'SEAMS', words: 'Labels' }, 'it')]).toEqual(['Pull each zip twice', 'Labels'])
  })
})
