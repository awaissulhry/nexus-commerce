import { describe, expect, it } from 'vitest'
import { seenWithOf, shareIssues, sharePlan, shareStopsOf, type ShareBasket, type ShareGive } from './share-out'

/** Sharing work out: all or nothing, and each basket that stops it by its name. Made-up ids. */

const at = (bundleId: string, extra: Partial<ShareBasket> = {}): [string, ShareBasket] => [bundleId, { bundleId, workOrderId: 'wo', operationId: 'sew', name: `B-${bundleId}`, doneHere: false, live: true, ...extra }]
const row = (workerId: string, bundleIds: string[], extra = {}) => ({ id: `${workerId}-row`, workerId, workOrderId: 'wo', workOrderOperationId: 'sew', bundleIds, ...extra })
const plan = (gives: ShareGive[], extra: Partial<Parameters<typeof sharePlan>[0]> = {}) =>
  sharePlan({ gives, baskets: new Map([at('1'), at('2'), at('3', { operationId: 'cut', workOrderId: 'other' }), at('4', { operationId: null }), at('5', { doneHere: true }), at('6', { live: false })]), rows: [], working: new Map(), passOn: new Map(), ...extra })
const stops = (value: ReturnType<typeof sharePlan>) => value.stops.map((one) => `${one.bundleId}:${one.stop}`)

describe('sharePlan', () => {
  it('several people, each basket at the step it stands at', () => {
    const value = plan([{ workerId: 'ann', bundleIds: ['1', '3'] }, { workerId: 'bea', bundleIds: ['2'] }])
    expect(value.stops).toEqual([])
    expect(value.gives.map((give) => [give.workerId, [...give.steps]])).toEqual([['ann', [['sew', ['1']], ['cut', ['3']]]], ['bea', [['sew', ['2']]]]])
  })

  it('names every basket that stops it: twice, ready, done here, its work order takes no work', () => {
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['1', '4', '5'] }, { workerId: 'bea', bundleIds: ['1', '6'] }]))).toEqual(['4:READY', '5:DONE_HERE', '1:TWICE', '6:STOPPED'])
    // The same basket twice for the same person is one give.
    expect(plan([{ workerId: 'ann', bundleIds: ['1', '1'] }]).stops).toEqual([])
  })

  it('a basket somebody has stops it, given or worked on or a whole step given; one the page showed so goes on; one’s own is nothing to do', () => {
    const rows = [row('cleo', ['1'])]
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['1', '2'] }], { rows }))).toEqual(['1:TAKEN'])
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['2'] }], { working: new Map([['2', 'cleo']]) }))).toEqual(['2:TAKEN'])
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['2'] }], { rows: [row('cleo', [])] }))).toEqual(['2:TAKEN'])
    expect(plan([{ workerId: 'ann', bundleIds: ['1'] }], { rows, passOn: seenWithOf(['1']) }).stops).toEqual([])
    // Shown with somebody, it goes on from THAT person only: somebody else has it by now, given or at work.
    expect(plan([{ workerId: 'ann', bundleIds: ['1'] }], { rows, passOn: seenWithOf([{ bundleId: '1', workerId: 'cleo' }]) }).stops).toEqual([])
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['1'] }], { rows, passOn: seenWithOf([{ bundleId: '1', workerId: 'dora' }]) }))).toEqual(['1:TAKEN'])
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['1'] }], { rows, working: new Map([['1', 'dora']]), passOn: seenWithOf([{ bundleId: '1', workerId: 'cleo' }]) }))).toEqual(['1:TAKEN'])
    // Nobody has it any more: it is given.
    expect(plan([{ workerId: 'ann', bundleIds: ['2'] }], { rows, passOn: seenWithOf([{ bundleId: '2', workerId: 'cleo' }]) }).stops).toEqual([])
    // Given before midnight in the shift that still runs: somebody has it, unless it was given again since.
    const givenBefore = new Map([['1', 'dora'], ['2', 'dora']])
    expect(stops(plan([{ workerId: 'ann', bundleIds: ['2'] }], { rows, givenBefore }))).toEqual(['2:TAKEN'])
    expect(plan([{ workerId: 'ann', bundleIds: ['1', '2'] }], { rows, givenBefore, passOn: seenWithOf([{ bundleId: '1', workerId: 'cleo' }, { bundleId: '2', workerId: 'dora' }]) }).stops).toEqual([])
    const own = plan([{ workerId: 'cleo', bundleIds: ['1', '2'] }], { rows })
    expect([own.stops, own.already, [...own.gives[0]!.steps]]).toEqual([[], ['1'], [['sew', ['2']]]])
    // Their own work goes on: a person is given the basket they have open.
    expect(plan([{ workerId: 'ann', bundleIds: ['2'] }], { working: new Map([['2', 'ann']]) }).stops).toEqual([])
  })
})

it('the refusal is read back: the basket, its name, and why in both languages; another refusal is not one', () => {
  const issues = shareIssues([{ bundleId: 'b-1', name: 'B-0402', stop: 'TAKEN' }])
  expect(issues[0]).toMatchObject({ path: 'basket/TAKEN/b-1', label: 'B-0402', message: 'Somebody has B-0402 now.' })
  expect(shareStopsOf(issues)).toEqual([{ bundleId: 'b-1', name: 'B-0402', stop: 'TAKEN', words: { en: 'Somebody has B-0402 now.', it: 'Adesso B-0402 ce l’ha qualcuno.' } }])
  expect(shareStopsOf([{ path: 'refusal/STALE', message: 'x' }])).toBeNull()
  expect(shareStopsOf(undefined)).toBeNull()
})
