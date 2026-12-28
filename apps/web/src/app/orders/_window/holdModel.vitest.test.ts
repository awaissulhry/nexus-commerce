/** "Hold" of Orders: when it can end, also for a late order that has no parcel yet, and what it costs at Amazon. Pure. */
import { describe, expect, it } from 'vitest'
import { amazonWords, holdEnds, holdPlan, lateAtAmazon, NO_END, planEnds, planWords, whyWords, type BareOrder } from './holdModel'

const NOW = new Date('2026-12-28T09:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
const row = (channel: string, h: number | null) => ({ channel, shipBy: h === null ? null : { at: at(h), words: '', tone: 'neutral' as const } })

describe('when a hold can end', () => {
  const open = (shipBy: string | null, noParcel: boolean) => { const { ends, first, held } = holdEnds(shipBy, noParcel, NOW); const last = ends.find((e) => e.value === NO_END)!; return { first, held, free: !last.heldReason, times: ends.length - 1 } }
  it('🔴 a late order without a parcel: only "When I release it", and it can be pressed', () => {
    expect(open(at(-30), true)).toEqual({ first: NO_END, held: null, free: true, times: 0 })
  })
  it('an order that is not late and has no parcel: a time, as before; in the last 2 hours nothing', () => {
    expect(open(at(30), true)).toMatchObject({ first: 'latest', held: null, free: false })
    expect(open(at(1), true)).toEqual({ first: NO_END, held: 'It must ship within 2 hours: there is no time left to wait', free: false, times: 0 })
    expect(open(null, true)).toMatchObject({ held: expect.any(String), free: false })
  })
  it('a parcel is there: both, as before', () => {
    expect(open(at(30), false)).toMatchObject({ first: 'latest', held: null, free: true })
    expect(open(at(-30), false)).toEqual({ first: NO_END, held: null, free: true, times: 0 })
  })
})

describe('🔴 several orders without a parcel (the Ship queue)', () => {
  const o = (id: string, h: number | null, wait?: BareOrder['wait']): BareOrder => ({ id, number: `N-${id}`, channel: 'SHOPIFY', shipBy: h === null ? null : at(h), wait })
  const ids = (list: ReadonlyArray<{ id: string }>) => list.map((one) => one.id)
  it('a time ends the hold of those that are not late, only Release that of the late ones; the others stay, each with its reason', () => {
    const plan = holdPlan([o('far', 30), o('near', 5), o('late', -3), o('now', 1), o('none', null), o('cancel', 30, { kind: 'CANCEL', reason: 'A cancel of this order is asked.' }), o('held', 30, { kind: 'HOLD', reason: 'x' }), o('asked', 30, { kind: 'SIZE_CHECK', reason: 'We asked' })], NOW)
    expect([ids(plan.timed), ids(plan.open)]).toEqual([['far', 'near', 'asked'], ['late']])
    expect(plan.stay.map((one) => [one.id, one.why])).toEqual([['now', 'Must ship within 2 hours: no time left to wait'], ['none', 'No ship-by time, so Nexus does not know when the hold must end'], ['cancel', 'A cancel of this order is asked'], ['held', 'On hold already']])
    expect(planWords(plan)).toEqual(['1 of them is late already: it stays on hold until you release it.', 'Each one ends at the latest 2 h before its own ship-by.', expect.stringMatching(/^4 cannot be held\. N-now: Must ship .*; and other reasons\.$/)])
  })
  it('the ends are those of the order that may wait longest; "As long as it can" is each its own; Release alone ends the late ones', () => {
    const mixed = planEnds(holdPlan([o('far', 30), o('near', 5), o('late', -3)], NOW), NOW)
    expect(mixed).toMatchObject({ first: 'latest', held: null })
    expect(mixed.ends.map((e) => [e.value, e.until === null, !!e.heldReason])).toEqual([['latest', true, false], ['4h', false, false], ['tomorrow', false, false], [NO_END, true, true]])
    expect(mixed.ends[0].label).toBe('As long as it can')
    const same = planEnds(holdPlan([o('a', 30), o('b', 30)], NOW), NOW)
    expect(same.ends[0]).toMatchObject({ until: at(28), label: expect.stringContaining('2 h before ship-by') })
    const late = holdPlan([o('a', -30), o('b', -1)], NOW)
    expect(planEnds(late, NOW)).toMatchObject({ first: NO_END, held: null, ends: [{ value: NO_END }] })
    expect(planWords(late)).toEqual(['All of them are late already: they stay on hold until you release them.'])
  })
  it('none can be held: the press is grey and says why; one alone needs no list', () => {
    const one = holdPlan([o('now', 1)], NOW)
    expect(planEnds(one, NOW).held).toBe('Must ship within 2 hours: no time left to wait')
    expect(planWords(one)).toEqual(['It cannot be held. Must ship within 2 hours: no time left to wait.'])
    expect(planWords(holdPlan([o('fine', 30)], NOW))).toEqual([])
    expect(planEnds(holdPlan([o('now', 1), o('none', null)], NOW), NOW).held).toBe('None of these orders can be held now')
  })
  it('the same reason is said once, with how many', () => {
    expect(whyWords([{ number: 'A', why: 'The parcel has left.' }, { number: 'B', why: 'Must wait' }, { number: 'C', why: 'Must wait' }])).toBe('2 orders: Must wait; A: The parcel has left.')
  })
})

describe('🔴 what it costs at Amazon', () => {
  it('counts only late Amazon orders', () => {
    expect(lateAtAmazon([row('AMAZON', -1), row('AMAZON', 5), row('AMAZON', null), row('EBAY', -9)], NOW)).toBe(1)
  })
  it('says it for one and for many, and nothing when it costs nothing', () => {
    expect(amazonWords(0, 3)).toBeNull()
    expect(amazonWords(1, 1)).toMatchObject({ title: 'Amazon counts it as shipped late', words: expect.stringContaining('late shipment rate') })
    expect([amazonWords(1, 4)!.title, amazonWords(3, 4)!.title, amazonWords(4, 4)!.title]).toEqual(['1 of them is late at Amazon', '3 of them are late at Amazon', 'All of them are late at Amazon'])
  })
})
