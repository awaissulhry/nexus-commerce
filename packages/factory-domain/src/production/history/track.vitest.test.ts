import { describe, expect, it } from 'vitest'
import { BASKET_TRACK_ACTS, ENDING_ACTS, HISTORY_WORDS, holderChanges, namesShown, TEAM_ACTS, trackReason } from './track'

// S5 N26: the pure part of "who had which basket" (track.ts's head).

describe('holderChanges', () => {
  it('one person out and one in on a basket: passed on from the one to the other', () => {
    expect(holderChanges([{ workerId: 'w1', bundleIds: ['b1'] }], [{ workerId: 'w2', bundleIds: ['b1'] }])).toEqual([
      { act: 'PASSED_ON', bundleId: 'b1', toWorkerId: 'w2', fromWorkerId: 'w1' },
    ])
  })

  it('a new person: given; a person gone: removed; nobody (a station queue) holds for no person', () => {
    expect(holderChanges([{ workerId: null, bundleIds: ['b1'] }], [{ workerId: 'w1', bundleIds: ['b1'] }])).toEqual([
      { act: 'GIVEN', bundleId: 'b1', toWorkerId: 'w1', fromWorkerId: null },
    ])
    expect(holderChanges([{ workerId: 'w1', bundleIds: ['b1'] }], [{ workerId: null, bundleIds: ['b1'] }])).toEqual([
      { act: 'REMOVED', bundleId: 'b1', toWorkerId: null, fromWorkerId: 'w1' },
    ])
  })

  it('a row that names no basket is the whole step (bundleId null)', () => {
    expect(holderChanges([], [{ workerId: 'w1', bundleIds: [] }])).toEqual([{ act: 'GIVEN', bundleId: null, toWorkerId: 'w1', fromWorkerId: null }])
  })

  it('no change of person (a change of station or of order alone): nothing', () => {
    const rows = [{ workerId: 'w1', bundleIds: ['b1', 'b2'] }]
    expect(holderChanges(rows, [{ workerId: 'w1', bundleIds: ['b2', 'b1'] }])).toEqual([])
  })

  it('two in and one out on one basket: each given, the one removed (no guess who passed to whom)', () => {
    expect(holderChanges([{ workerId: 'w1', bundleIds: ['b1'] }], [{ workerId: 'w2', bundleIds: ['b1'] }, { workerId: 'w3', bundleIds: ['b1'] }])).toEqual([
      { act: 'GIVEN', bundleId: 'b1', toWorkerId: 'w2', fromWorkerId: null },
      { act: 'GIVEN', bundleId: 'b1', toWorkerId: 'w3', fromWorkerId: null },
      { act: 'REMOVED', bundleId: 'b1', toWorkerId: null, fromWorkerId: 'w1' },
    ])
  })

  it('a whole card split in two: with the open baskets, only the baskets that went are passed on', () => {
    const open = ['b1', 'b2', 'b3']
    expect(holderChanges([{ workerId: 'w1', bundleIds: [] }], [{ workerId: 'w1', bundleIds: ['b2', 'b3'] }, { workerId: 'w2', bundleIds: ['b1'] }], open)).toEqual([
      { act: 'PASSED_ON', bundleId: 'b1', toWorkerId: 'w2', fromWorkerId: 'w1' },
    ])
    // The board's own shape (dispatch rules movePlan): the whole row STAYS whole ("all the rest") and a new row names the basket
    // that went — still one pass on, of that basket only; the rest stays with w1.
    expect(holderChanges([{ workerId: 'w1', bundleIds: [] }], [{ workerId: 'w1', bundleIds: [] }, { workerId: 'w2', bundleIds: ['b1'] }], open)).toEqual([
      { act: 'PASSED_ON', bundleId: 'b1', toWorkerId: 'w2', fromWorkerId: 'w1' },
    ])
    // Put back (the Undo): the named row goes, the whole row holds it again.
    expect(holderChanges([{ workerId: 'w1', bundleIds: [] }, { workerId: 'w2', bundleIds: ['b1'] }], [{ workerId: 'w1', bundleIds: [] }], open)).toEqual([
      { act: 'PASSED_ON', bundleId: 'b1', toWorkerId: 'w1', fromWorkerId: 'w2' },
    ])
    // Every open basket named elsewhere: the whole row holds nothing.
    expect(holderChanges([{ workerId: 'w1', bundleIds: ['b1'] }], [{ workerId: 'w2', bundleIds: [] }, { workerId: 'w1', bundleIds: ['b1'] }], ['b1'])).toEqual([])
    // A whole card to another person: one act for the whole step.
    expect(holderChanges([{ workerId: 'w1', bundleIds: [] }], [{ workerId: 'w2', bundleIds: [] }], open)).toEqual([{ act: 'PASSED_ON', bundleId: null, toWorkerId: 'w2', fromWorkerId: 'w1' }])
  })

  it('per basket: a split row passes one basket on and keeps the other', () => {
    expect(holderChanges([{ workerId: 'w1', bundleIds: ['b1', 'b2'] }], [{ workerId: 'w1', bundleIds: ['b1'] }, { workerId: 'w2', bundleIds: ['b2'] }])).toEqual([
      { act: 'PASSED_ON', bundleId: 'b2', toWorkerId: 'w2', fromWorkerId: 'w1' },
    ])
  })
})

describe('namesShown — Owner Q2 = A, the Baskets board rule', () => {
  it('a worker is named only where the site names workers AND its PERFORMANCE gate is open', () => {
    expect(namesShown({ scanSubject: 'WORKER', gateOpen: true })).toBe(true)
    expect(namesShown({ scanSubject: 'WORKER', gateOpen: false })).toBe(false)
    expect(namesShown({ scanSubject: 'STATION', gateOpen: true })).toBe(false)
    expect(namesShown({ scanSubject: 'STATION', gateOpen: false })).toBe(false)
  })
})

describe('trackReason', () => {
  it('trimmed, 1 to 500 characters, else none', () => {
    expect(trackReason('  late fabric ')).toBe('late fabric')
    expect(trackReason('   ')).toBeNull()
    expect(trackReason(null)).toBeNull()
    expect(trackReason(undefined)).toBeNull()
    expect(trackReason('x'.repeat(600))).toHaveLength(500)
  })
})

describe('the acts and their words', () => {
  it('every act has its words in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) for (const act of BASKET_TRACK_ACTS) expect(HISTORY_WORDS[locale][`act.${act}`], `${locale} ${act}`).toBeTruthy()
  })

  it('the lists name known acts; team acts are not acts that need a person', () => {
    for (const act of [...TEAM_ACTS, ...ENDING_ACTS]) expect(BASKET_TRACK_ACTS).toContain(act)
  })

  it('the enum matches the database (baskets.prisma BasketTrackAct)', async () => {
    const { readFileSync } = await import('node:fs')
    const { fileURLToPath } = await import('node:url')
    const schema = readFileSync(fileURLToPath(new URL('../../../../factory-db/prisma/schema/baskets.prisma', import.meta.url)), 'utf8')
    const block = /enum BasketTrackAct \{([^}]*)\}/.exec(schema)?.[1] ?? ''
    expect(block.split('\n').map((line) => line.trim()).filter(Boolean)).toEqual([...BASKET_TRACK_ACTS])
  })
})
