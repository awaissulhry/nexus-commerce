import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLOOR_LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import type { CorrectionTarget } from '../../tasks/scans/model'
import type { BasketRow } from '../api'
import { garmentsHere, myNextOf } from '../model'
import { takeStart, wishStart } from '../start-next'
import { correctDoor } from './correct-door'
import { allGood, balanced, correctHeld, correctPayload, counted, countsOf, draftOf, notAllGoodHeld } from './model'
import { pieceCallOf, tellPiece, tellWords } from './tell'

/** A basket's counts on the phone, the first card of the home and its Start. Made-up baskets. */

describe('"Not all good": the sum is always the basket\'s', () => {
  it('one bad of twelve: eleven go on, and its reason is asked', () => {
    const one = balanced(allGood(12), 'bad', 1, 12)
    expect(one).toMatchObject({ good: 11, bad: 1, repair: 0 })
    expect(notAllGoodHeld(allGood(12))).toBe('nothing')
    expect(notAllGoodHeld(one)).toBe('whyBad')
    const said = { ...one, badReason: 'CUT' }
    expect(notAllGoodHeld(said)).toBeNull()
    expect(countsOf(said)).toEqual({ good: 11, scrap: [{ reason: 'CUT', quantity: 1 }] })
  })

  it('bad and repair together, each with its own reason; never more than there are, never below none', () => {
    let draft = allGood(2)
    for (let press = 0; press < 5; press += 1) draft = balanced(draft, 'repair', 1, 2)
    expect(draft).toMatchObject({ good: 0, repair: 2 })
    expect(balanced(draft, 'bad', 1, 2)).toMatchObject({ good: 0, bad: 0, repair: 2 })
    draft = balanced(balanced({ ...draft, repairReason: 'SEAM' }, 'repair', -1, 2), 'bad', 1, 2)
    expect(notAllGoodHeld(draft)).toBe('whyBad')
    expect(countsOf({ ...draft, badReason: 'CUT' })).toEqual({ good: 0, scrap: [{ reason: 'CUT', quantity: 1 }], rework: [{ reason: 'SEAM', quantity: 1 }] })
    // Back to none: the reason goes with it.
    expect(balanced({ ...allGood(3), good: 2, bad: 1, badReason: 'CUT' }, 'bad', -1, 3)).toEqual(allGood(3))
    expect(balanced(allGood(3), 'bad', -1, 3)).toEqual(allGood(3))
  })

  it('a garment counted bad before this step is none to count here; an older server says the card\'s number', () => {
    expect(garmentsHere({ quantity: 12, atStep: 11 })).toBe(11)
    expect(garmentsHere({ quantity: 12, atStep: 0 })).toBe(0)
    expect(garmentsHere({ quantity: 12 })).toBe(12)
  })
})

describe('"Correct the count" of an own report', () => {
  const target = (over: Partial<CorrectionTarget> = {}): CorrectionTarget => ({ key: 'scan-1', scanId: 'scan-1', clientScanId: 'client-1', bundleCode: 'B-0431', operation: { seq: 10, code: 'CUT', name: 'Cutting' }, good: 12, scrap: {}, rework: {}, at: '2026-12-22T09:40:00.000Z', pending: false, ...over })

  it('twelve good were ten good and two bad: a number, why it is bad, and why it was wrong', () => {
    let draft = draftOf(target())
    expect(correctHeld(target(), draft, null)).toBe('same')
    draft = counted(counted(draft, 'good', -1, 12), 'good', -1, 12)
    draft = counted(counted(draft, 'bad', 1, 12), 'bad', 1, 12)
    expect(draft).toMatchObject({ good: 10, bad: 2 })
    expect(correctHeld(target(), draft, 'count')).toBe('whyBad')
    draft = { ...draft, badReason: 'CUT' }
    expect(correctHeld(target(), draft, null)).toBe('why')
    expect(correctHeld(target(), draft, 'count')).toBeNull()
    expect(correctPayload(target(), draft, 'Counted wrong')).toEqual({ scanId: 'scan-1', good: 10, scrap: [{ reason: 'CUT', quantity: 2 }], rework: [], reason: 'Counted wrong' })
  })

  it('never more than the report was about, and never nothing at all', () => {
    expect(counted(draftOf(target()), 'bad', 1, 12)).toMatchObject({ good: 12, bad: 0 })
    expect(correctHeld(target({ good: 1 }), { ...draftOf(target({ good: 1 })), good: 0 }, 'count')).toBe('nothing')
  })

  it('a kind with two reasons keeps both while its number stays; a changed number asks which one', () => {
    const two = target({ good: 9, scrap: { CUT: 2, STAIN: 1 } })
    const fewer = counted(draftOf(two), 'good', -1, 12)
    expect(correctHeld(two, fewer, 'count')).toBeNull()
    expect(correctPayload(two, fewer, 'Counted wrong').scrap).toEqual(expect.arrayContaining([{ reason: 'CUT', quantity: 2 }, { reason: 'STAIN', quantity: 1 }]))
    const less = counted(draftOf(two), 'bad', -1, 12)
    expect(correctHeld(two, less, 'count')).toBe('whyBad')
    expect(correctPayload(two, { ...less, badReason: 'STAIN' }, 'Counted wrong').scrap).toEqual([{ reason: 'STAIN', quantity: 2 }])
  })

  it('opens where the floor app stands, and nowhere when it does not', () => {
    const open = vi.fn()
    correctDoor.open({ scanId: 'scan-1' })
    const leave = correctDoor.stand(open)
    correctDoor.open({ scanId: 'scan-2' })
    leave()
    correctDoor.open({ scanId: 'scan-3' })
    expect(open.mock.calls).toEqual([[{ scanId: 'scan-2' }]])
  })
})

describe('the first card of the home', () => {
  const row = (code: string, over: Partial<BasketRow> = {}): BasketRow => ({ bundleId: code, code, picture: null, customerCode: 'SEED-C1', step: { operationId: 'op-1', department: null }, state: 'WAITING', flags: { first: false, late: false, problem: false }, ...over }) as BasketRow
  const mine = { name: 'Ada', mine: true }

  it('the basket I work on, else the first given to me that waits; another person\'s is never mine', () => {
    const working = row('B-1', { state: 'WORKING', worker: mine })
    const given = row('B-2', { givenToYou: true })
    expect(myNextOf({ given: [given], here: [working] })?.code).toBe('B-1')
    expect(myNextOf({ given: [given], here: [row('B-3', { state: 'WORKING', worker: { name: 'Omar', mine: false } })] })?.code).toBe('B-2')
    expect(myNextOf({ given: [], here: [row('B-3'), row('B-4')] })).toBeNull()
  })

  it('a basket on hold is not offered', () => {
    expect(myNextOf({ given: [row('B-1', { onHold: true }), row('B-2')], here: [] })?.code).toBe('B-2')
    expect(myNextOf({ given: [row('B-1', { onHold: true })], here: [] })).toBeNull()
  })
})

describe('Start on the first card', () => {
  afterEach(() => void takeStart(''))

  it('starts that basket once, just now; a page opened later, loaded again or of another basket never starts by itself', () => {
    expect(takeStart('B-1')).toBe(false)
    wishStart('B-1', 1_000)
    expect(takeStart('B-1', 1_500)).toBe(true)
    expect(takeStart('B-1', 1_600)).toBe(false)
    wishStart('B-1', 1_000)
    expect(takeStart('B-2', 1_100)).toBe(false)
    expect(takeStart('B-1', 1_200)).toBe(false)
    wishStart('B-1', 1_000)
    expect(takeStart('B-1', 60_000)).toBe(false)
  })
})

describe('the words', () => {
  it('stand in every floor language', () => {
    const keys = Object.keys(messagesFor('en', ['floor-counts'])['floor-counts']!)
    expect(keys.length).toBeGreaterThan(40)
    for (const locale of FLOOR_LOCALES) for (const key of keys) expect(messagesFor(locale, ['floor-counts'])['floor-counts']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('nothing in the basket is good: it stays, and the team leader is told what is wrong', () => {
  const type = (code: string) => ({ id: `t-${code}`, code })
  const READ = { basket: { id: 'b-1', code: 'BN-1', workOrderId: 'wo-1' } } as never

  it('goes as the site\'s own "a piece is bad", else as its call for the team leader; a site with neither says so', () => {
    expect(pieceCallOf([type('MATERIAL'), type('TEAM_LEADER'), type('DAMAGED')])?.code).toBe('DAMAGED')
    expect(pieceCallOf([type('TEAM_LEADER'), type('QUALITY')])?.code).toBe('QUALITY')
    expect(pieceCallOf([type('MATERIAL'), type('TEAM_LEADER')])?.code).toBe('TEAM_LEADER')
    expect(pieceCallOf([type('MATERIAL')])).toBeNull()
  })

  it('the reason is read in the office and by who speaks the worker\'s language', () => {
    expect(tellWords('To repair: Sew again', 'دوبارہ سلائی')).toBe('To repair: Sew again · دوبارہ سلائی')
    expect(tellWords('Torn', 'Torn')).toBe('Torn')
  })

  it('no report is sent, so the basket does not go on; with no network the call is kept on the phone', async () => {
    const kept: { kind: string; payload: unknown }[] = []
    const queue = { enqueue: async (kind: string, payload: unknown) => (kept.push({ kind, payload }), { clientEventId: 'c-1' }) }
    const none = await tellPiece({ api: {} as never, queue: queue as never, online: false, deviceId: null, read: READ, note: 'Torn' })
    expect(none).toEqual({ kind: 'noCall' })
    expect(kept).toEqual([])
  })

  it('three languages say it, the basket "stays here" in each', () => {
    for (const locale of FLOOR_LOCALES) {
      const words = messagesFor(locale, ['floor-counts'])['floor-counts']!
      for (const key of ['one.title', 'one.stays', 'one.repair', 'one.bad', 'one.noCall', 'toMeasure', 'sendNone']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
