import { beforeEach, describe, expect, it } from 'vitest'
import type { BasketHome, BasketRead } from '../api'
import type { QueueItem } from '../../queue/model'
import { settledNow, waitsHere } from '../../queue/when-gone'
import { forgetBaskets, keepBasket, keptAt, keptBasket, soonNeeded, worked } from './kept'

/** A basket with no network: as it was read, with what its person did since. Every name is made up. */

const read = (code: string, work: BasketRead['work'] = { state: 'WORKING', mine: true }) => ({ basket: { code }, work, can: { start: work === null, done: true }, refusal: null }) as unknown as BasketRead
const item = (kind: QueueItem['kind'], over: Partial<QueueItem> = {}) => ({ kind, clientEventId: `c${over.seq ?? 1}`, payload: { code: 'BN-1' }, state: 'waiting', refusal: null, workerId: 'w1', occurredAt: new Date(2_000).toISOString(), seq: 1, ...over }) as QueueItem

describe('a basket that was open', () => {
  beforeEach(forgetBaskets)

  it('opens again for its person, never for another one, and not when it was never read', () => {
    keepBasket('w1', 'BN-1', read('BN-1'), 1_000)
    expect(keptBasket('w1', 'BN-1', [])).toEqual({ read: read('BN-1'), at: 1_000 })
    expect([keptBasket('w2', 'BN-1', []), keptBasket(null, 'BN-1', []), keptBasket('w1', 'BN-2', []), keptAt('w1', 'BN-1'), keptAt('w2', 'BN-1')]).toEqual([null, null, null, 1_000, null])
  })

  it('stands as its person left it: started, paused, and the last of both; a refused act, another basket\'s and another person\'s change nothing', () => {
    keepBasket('w1', 'BN-1', read('BN-1', null), 1_000)
    const work = (...items: QueueItem[]) => keptBasket('w1', 'BN-1', items)!.read.work
    expect(work(item('production.scan.start'))).toEqual({ state: 'WORKING', mine: true })
    expect(work(item('production.scan.pause', { seq: 2 }), item('production.scan.start'))).toEqual({ state: 'PAUSED', mine: true })
    expect(work(item('production.scan.resume', { seq: 3 }), item('production.scan.pause', { seq: 2 }))).toEqual({ state: 'WORKING', mine: true })
    for (const other of [item('production.scan.start', { refusal: { code: 'NO' } as never }), item('production.scan.start', { payload: { code: 'BN-2' } }), item('production.scan.start', { workerId: 'w2' }), item('production.scan.start', { state: 'recorded', occurredAt: new Date(500).toISOString() })]) expect(work(other)).toBeNull()
    // Recorded after it was read: the read does not hold it yet.
    expect(work(item('production.scan.start', { state: 'recorded' }))).toEqual({ state: 'WORKING', mine: true })
  })

  it('after an own pause they may go on, though the basket was read while it ran; running, it is started by nobody; without the right to finish, no right to start', () => {
    keepBasket('w1', 'BN-1', read('BN-1'), 1_000)
    expect(keptBasket('w1', 'BN-1', [])!.read.can?.start).toBe(false)
    expect(keptBasket('w1', 'BN-1', [item('production.scan.pause')])!.read.can).toMatchObject({ start: true, done: true })
    expect(keptBasket('w1', 'BN-1', [item('production.scan.pause'), item('production.scan.resume', { seq: 2 })])!.read.can?.start).toBe(false)
    const guest = { ...read('BN-1'), can: { start: false, done: false } } as unknown as BasketRead
    expect(worked(guest, 'PAUSED').can?.start).toBe(false)
  })

  it('a basket the office refused is not kept, and no more than forty are', () => {
    keepBasket('w1', 'BN-1', read('BN-1'), 1)
    keepBasket('w1', 'BN-1', { ...read('BN-1'), refusal: { code: 'RESTRICTED' } } as unknown as BasketRead, 2)
    expect(keptAt('w1', 'BN-1')).toBeNull()
    for (let n = 0; n < 50; n++) keepBasket('w1', `B-${n}`, read(`B-${n}`), n)
    expect([keptAt('w1', 'B-9'), keptAt('w1', 'B-10'), keptAt('w1', 'B-49')]).toEqual([null, 10, 49])
  })

  it('read ahead: the ones in the hand and the given ones first, then those that wait for nobody; six at most', () => {
    const row = (code: string, over: object = {}) => ({ code, worker: null, ...over })
    const home = { given: [row('given', { givenToYou: true })], here: [row('free-1'), row('theirs', { worker: { name: 'O', mine: false } }), row('mine', { worker: { name: 'M', mine: true } }), row('held', { onHold: true }), ...Array.from({ length: 9 }, (_, n) => row(`more-${n}`))] } as unknown as BasketHome
    expect(soonNeeded(home)).toEqual(['given', 'mine', 'free-1', 'more-0', 'more-1', 'more-2'])
  })
})

it('"saved here" is true only of what still waits for the network', () => {
  const items = [item('production.scan.start', { clientEventId: 'a' }), item('production.scan.start', { clientEventId: 'b', state: 'recorded' }), item('production.scan.start', { clientEventId: 'c', refusal: { code: 'NO' } as never })]
  expect([waitsHere(items, ['a']), waitsHere(items, ['b']), waitsHere(items, ['c']), waitsHere(items, [])]).toEqual([true, false, false, false])
})

it('several that wait: each is told for itself, once, and one that is refused says nothing of the others', () => {
  const saw = new Set<string>()
  const ids = { zip: 'a', lining: 'b', never: 'z' }
  const waiting = (id: string) => item('production.scan.start', { clientEventId: id })
  const over = (id: string, refusal: object | null) => item('production.scan.start', { clientEventId: id, state: refusal ? 'waiting' : 'recorded', refusal: refusal as never })
  expect(settledNow([waiting('a'), waiting('b')], ids, saw)).toEqual([])
  expect(settledNow([over('a', { code: 'NO' }), waiting('b')], ids, saw)).toEqual([{ name: 'zip', how: 'refused' }])
  expect(settledNow([over('a', { code: 'NO' }), over('b', null)], ids, saw)).toEqual([{ name: 'lining', how: 'gone' }])
  expect(settledNow([], ids, saw)).toEqual([])
})
