import { describe, expect, it } from 'vitest'
import { countRoom, nowOf, type AdsRoomDial, type AdsRoomHelper } from './ads-room'

const dial = (step: AdsRoomDial['step'], over: Partial<AdsRoomDial> = {}): AdsRoomDial => ({ step, stopped: false, why: null, by: null, since: null, bySelf: false, ...over })
const rule = { switchedAt: 'rule' as const, atMost: null, canAsk: true }, engine = { switchedAt: 'engine' as const, atMost: null, canAsk: false }

describe('how far a helper goes now', () => {
  it('on Auto everywhere it does what a person set', () => {
    for (const s of ['OFF', 'WATCH', 'ASK', 'AUTO'] as const) expect(nowOf(rule, s, dial('AUTO'))).toEqual({ step: s, held: null })
  })
  it('the shop on Ask me: a rule asks, one that cannot ask only watches; a lower step stays', () => {
    expect(nowOf(rule, 'AUTO', dial('ASK'))).toEqual({ step: 'ASK', held: 'dial_ask' })
    expect(nowOf(engine, 'AUTO', dial('ASK'))).toEqual({ step: 'WATCH', held: 'dial_watch' })
    expect(nowOf(rule, 'WATCH', dial('ASK'))).toEqual({ step: 'WATCH', held: null })
  })
  it('stopped, or the shop on Off: nothing works, and a guard goes on', () => {
    expect(nowOf(rule, 'ASK', dial('AUTO', { stopped: true }))).toEqual({ step: 'OFF', held: 'stopped' })
    expect(nowOf(rule, 'AUTO', dial('OFF'))).toEqual({ step: 'OFF', held: 'dial_off' })
    expect(nowOf({ ...engine, switchedAt: 'fixed' }, 'AUTO', dial('OFF', { stopped: true }))).toEqual({ step: 'AUTO', held: null })
  })
  it('the month limit of one eBay market: a rule of only that market stands still, all others go on', () => {
    const dial = { step: 'AUTO' as const, stopped: false, why: null, by: null, since: null, bySelf: false, markets: [{ market: 'IT', since: '2031-12-28T10:00:00.000Z' }] }, rule = { switchedAt: 'ebay' as const, atMost: null, canAsk: true }
    expect(nowOf({ ...rule, market: 'IT' }, 'AUTO', dial)).toEqual({ step: 'OFF', held: 'month_limit' })
    for (const market of ['DE', null]) expect(nowOf({ ...rule, market }, 'AUTO', dial)).toEqual({ step: 'AUTO', held: null })
  })
  it('one that is off is off by itself, not because of the stop', () => {
    expect(nowOf(rule, 'OFF', dial('AUTO', { stopped: true }))).toEqual({ step: 'OFF', held: null })
  })
  it('the server holds it lower, and the switch of the shop can hold it lower still', () => {
    expect(nowOf({ ...engine, atMost: 'WATCH' }, 'AUTO', dial('AUTO'))).toEqual({ step: 'WATCH', held: 'server' })
    expect(nowOf({ ...rule, atMost: 'AUTO' }, 'AUTO', dial('ASK'))).toEqual({ step: 'ASK', held: 'dial_ask' })
  })
  it('a switch that nobody could read counts as Ask me, never as Auto', () => {
    expect(nowOf(rule, 'AUTO', null)).toEqual({ step: 'ASK', held: 'dial_ask' })
  })
})

describe('the count of the tiles', () => {
  it('counts what may happen now, and one that only tells is not alone', () => {
    const h = (over: Partial<AdsRoomHelper>) => ({ switchedAt: 'rule', atMost: null, canAsk: true, channel: 'amazon', step: 'AUTO', onlyTells: false, ...over }) as AdsRoomHelper
    const list = [h({}), h({ channel: 'ebay' }), h({ onlyTells: true }), h({ step: 'WATCH' }), h({ step: 'OFF' })]
    expect(countRoom(list, { amazon: dial('AUTO'), ebay: dial('ASK') })).toEqual({ alone: 1, ask: 1, watch: 2, off: 1 })
  })
})
