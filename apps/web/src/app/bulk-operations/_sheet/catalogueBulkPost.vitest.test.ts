import { describe, expect, it, vi } from 'vitest'
import { bulkAnswer, type BulkSaveUnitWire } from '@/design-system/grid/sheet/sheetOperation'
import { NO_SENDS, PRODUCTS_PER_REQUEST, REACH_UNREAD, addSends, createCatalogueBulkPost, familyParts, livePushCapWords, operationOf, readSends, type CatalogueSends } from './catalogueBulkPost'

/** Family f<n> has products f<n>-0 … f<n>-(size-1); its root is f<n>-0. */
function family(n: number, size: number): BulkSaveUnitWire[] {
  return Array.from({ length: size }, (_, i) => ({ key: `f${n}-${i}#1`, changes: [{ id: `f${n}-${i}`, field: 'basePrice', value: 10 }] }))
}
const familyOf = (productId: string) => productId.replace(/-\d+$/, '-0')
const sends = (queued: number, listings = queued): CatalogueSends => ({ ...NO_SENDS, queued, listings, markets: 1 })
const okAnswer = (units: BulkSaveUnitWire[], s: CatalogueSends) => bulkAnswer(200, { units: units.map(u => ({ key: u.key, status: 200, body: { updated: 1 } })), sends: s })

describe('familyParts', () => {
  it('25 products per request: the number SAFE-4 refuses above', () => {
    expect(PRODUCTS_PER_REQUEST).toBe(25)
  })

  it('never cuts a family; at most 25 products per part, families in order', () => {
    const units = [...family(1, 15), ...family(2, 8), ...family(3, 2), ...family(4, 1)]
    const parts = familyParts(units, familyOf)
    expect(parts.map(p => p.length)).toEqual([25, 1])
    expect(parts[0].map(u => u.key)).toEqual([...family(1, 15), ...family(2, 8), ...family(3, 2)].map(u => u.key))
  })

  it('a family larger than 25 products goes alone, whole', () => {
    const parts = familyParts([...family(1, 10), ...family(2, 40), ...family(3, 5)], familyOf)
    expect(parts.map(p => p.length)).toEqual([10, 40, 5])
  })

  it('25 products or fewer are one part', () => {
    expect(familyParts([...family(1, 20), ...family(2, 5)], familyOf)).toHaveLength(1)
  })

  it('counts products, not units: two units of one product are one product', () => {
    const twice = family(1, 20).flatMap(u => [u, { ...u, key: u.key.replace('#1', '#2') }])
    expect(familyParts([...twice, ...family(2, 5)], familyOf)).toHaveLength(1)
  })
})

describe('createCatalogueBulkPost', () => {
  const reachOf = (queued: (units: BulkSaveUnitWire[]) => number) => vi.fn(async (_id: string, units: BulkSaveUnitWire[]) => bulkAnswer(200, { rehearsal: true, livePushCap: 2000, overCap: false, sends: sends(queued(units)) }))
  const setup = (save = vi.fn(async (_id: string, units: BulkSaveUnitWire[]) => okAnswer(units, sends(units.length))), reach = reachOf(units => units.length)) => {
    const sent: Array<[string, CatalogueSends]> = []
    const post = createCatalogueBulkPost({ familyOf, save, reach, onSent: (operation, s) => { sent.push([operation, s]) } })
    return { post, save, reach, sent }
  }

  it('one part: one request, as it came, no reach count; its sends reach the footer', async () => {
    const { post, save, reach, sent } = setup()
    const units = family(1, 12)
    const answer = await post('op1:1:0', units)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]).toEqual(['op1:1:0', units])
    expect(reach).not.toHaveBeenCalled()
    expect(answer.ok).toBe(true)
    expect(sent).toEqual([['op1', sends(12)]])
  })

  it('more than one part: each part is counted (never the whole operation), then sent, both keyed <id>:p<n>', async () => {
    const { post, save, reach, sent } = setup()
    const units = [...family(1, 20), ...family(2, 20)]
    const answer = await post('op2:1:0', units)
    expect(reach.mock.calls.map(call => [call[0], call[1].length])).toEqual([['op2:1:0:p1', 20], ['op2:1:0:p2', 20]])
    expect(save.mock.calls.map(call => call[0])).toEqual(['op2:1:0:p1', 'op2:1:0:p2'])
    const body = await answer.json() as { units: Array<{ key: string; status: number }> }
    expect(body.units.map(u => u.key).sort()).toEqual(units.map(u => u.key).sort())
    expect(sent).toEqual([['op2', addSends(sends(20), sends(20))]])
  })

  it('the parts\' counts add up over the cap: nothing is sent, and the save\'s own words say why', async () => {
    const { post, save } = setup(undefined, reachOf(() => 1200))
    const answer = await post('op3:1:0', [...family(1, 20), ...family(2, 20)])
    expect(save).not.toHaveBeenCalled()
    expect(answer.status).toBe(422)
    expect(await answer.json()).toEqual({ code: 'LIVE_PUSH_CAP', error: livePushCapWords(2000), livePushCap: 2000, nothingSaved: true })
    expect(livePushCapWords(2000)).toBe('This change sends more than 2,000 updates to live listings. One change may send at most 2,000. Nothing was saved. Split it into smaller changes.')
  })

  it('exactly at the cap is sent', async () => {
    const { post, save } = setup(undefined, reachOf(() => 1000))
    await post('op3b:1:0', [...family(1, 20), ...family(2, 20)])
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('a part\'s count cannot be read: nothing is sent', async () => {
    const reach = vi.fn(async (id: string, units: BulkSaveUnitWire[]) => id.endsWith(':p2') ? bulkAnswer(500, { error: 'down' }) : bulkAnswer(200, { livePushCap: 2000, sends: sends(units.length) }))
    const { post, save } = setup(undefined, reach)
    const answer = await post('op4:1:0', [...family(1, 20), ...family(2, 20)])
    expect(save).not.toHaveBeenCalled()
    expect(answer.status).toBe(503)
    expect(await answer.json()).toEqual({ error: REACH_UNREAD, nothingSaved: true })
  })

  it('a later part fails: the first part stays saved, each unit hears its own part, the footer counts only what saved', async () => {
    const save = vi.fn(async (id: string, units: BulkSaveUnitWire[]) => id.endsWith(':p2')
      ? bulkAnswer(500, { error: 'The database is unreachable.', nothingSaved: true })
      : okAnswer(units, sends(units.length)))
    const { post, sent } = setup(save)
    const first = family(1, 20), second = family(2, 20)
    const answer = await post('op5:1:0', [...first, ...second])
    expect(answer.ok).toBe(true)
    const body = await answer.json() as { units: Array<{ key: string; status: number; body: { nothingSaved?: boolean } }> }
    const byKey = new Map(body.units.map(u => [u.key, u]))
    for (const unit of first) expect(byKey.get(unit.key)?.status).toBe(200)
    for (const unit of second) expect(byKey.get(unit.key)).toMatchObject({ status: 500, body: { nothingSaved: true } })
    expect(sent).toEqual([['op5', sends(20)]])
  })

  it('a part with no answer names none of its units (the writer reads those rows back)', async () => {
    const save = vi.fn(async (id: string, units: BulkSaveUnitWire[]) => {
      if (id.endsWith(':p2')) throw new TypeError('Failed to fetch')
      return okAnswer(units, sends(units.length))
    })
    const { post } = setup(save)
    const second = family(2, 20)
    const body = await (await post('op6:1:0', [...family(1, 20), ...second])).json() as { units: Array<{ key: string }> }
    const keys = new Set(body.units.map(u => u.key))
    for (const unit of second) expect(keys.has(unit.key)).toBe(false)
    expect(keys.size).toBe(20)
  })
})

describe('sends and ids', () => {
  it('reads the answer\'s sends, zero when absent or not a number', () => {
    expect(readSends({ sends: { queued: 4, held: 1, refused: 0, listings: 3, markets: 2, refusedBy: {} } })).toEqual({ queued: 4, held: 1, refused: 0, listings: 3, markets: 2 })
    expect(readSends({})).toEqual(NO_SENDS)
    expect(readSends({ sends: { queued: 'x' } })).toEqual(NO_SENDS)
  })

  it('an operation is the id before the first colon', () => {
    expect(operationOf('abc:2:0:p1')).toBe('abc')
  })
})
