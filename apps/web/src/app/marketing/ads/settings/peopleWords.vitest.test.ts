/** Ads settings › who changed the settings. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsLimitRow } from '@nexus/shared/ads-settings'
import type { HistoryVersion } from '../rules-automation/control-room/strategy/strategyApi'
import { backValues, settingsLog } from './peopleWords'

const version = (over: Partial<HistoryVersion> = {}): HistoryVersion => ({ strategyId: 's', level: 'MARKET', scopeId: '*', version: 2, op: 'set', direction: 'raise', via: 'screen', actor: 'Kim', stepUpAt: null, reason: null, at: '2026-02-02T10:00:00Z', changes: [{ field: 'maxBidCents', direction: 'raise', maxBidCents: { from: 120, to: 150 } }], ...over })
const row = { id: 'IT', market: 'IT', currency: 'EUR', level: 'MARKET', scopeId: 'IT', name: 'IT', version: 2 } as AdsLimitRow, now = Date.parse('2026-02-10T00:00:00Z')

describe('the list', () => {
  it('limits and switches together, the newest first, with their place', () => {
    const log = settingsLog({ IT: [version()] }, [row], [{ id: 'a:1', at: '2026-02-03T10:00:00Z', by: 'Sam', kind: 'rule-level', what: 'Rule: Too dear', from: null, to: 'Ask me' }], 30, now)
    expect(log.map((l) => [l.by, l.where, l.what, !!l.limit])).toEqual([['Sam', 'A rule', 'Rule: Too dear: Ask me', false], ['Kim', 'Limits, Italy', expect.stringContaining('→'), true]])
  })
  it('only the days asked for', () => { expect(settingsLog({ IT: [version({ at: '2025-12-01T00:00:00Z' })] }, [row], [], 30, now)).toEqual([]) })
})
describe('the way back of a limit', () => {
  it('writes the numbers of before; empty stays empty', () => { expect(backValues(version({ changes: [{ field: 'maxBidCents', direction: null, maxBidCents: { from: 120, to: 150 } }, { field: 'minBidCents', direction: null, minBidCents: { from: null, to: 5 } }] }))).toEqual({ maxBidCents: 120, minBidCents: null }) })
  it('a group goes back with the names that the server takes, not with the ones of the history: it was refused, and nothing could be taken back', () => {
    const back = (field: string, from: object | null) => backValues(version({ changes: [{ field, direction: null, [field]: { from, to: null } }] }))
    expect(back('target', { targetKind: 'ACOS', targetPct: 30, targetLoPct: null, targetHiPct: 34 })).toEqual({ target: { kind: 'ACOS', pct: 30, loPct: null, hiPct: 34 } })
    expect(back('harvest', { harvestMinOrders: 2, harvestMinClicks: 5, harvestMaxAcosPct: null, harvestWindowDays: 30 })).toEqual({ harvest: { minOrders: 2, minClicks: 5, maxAcosPct: null, windowDays: 30 } })
    expect(back('negate', { negateMinClicks: 9, negateMinSpendCents: 700, negateMaxOrders: 0, negateWindowDays: 60 })).toEqual({ negate: { minClicks: 9, minSpendCents: 700, maxOrders: 0, windowDays: 60 } })
    expect(back('stop', { stopMethod: 'LOW_BIDS', stopBidCents: 2 })).toEqual({ stop: { method: 'LOW_BIDS', bidCents: 2 } })
    expect([back('target', null), back('target', { targetKind: 'ACOS', targetPct: 30 })]).toEqual([{ target: null }, { target: { kind: 'ACOS', pct: 30 } }])
    // A part that this person may not see is not there: the group does not go back with a hole in it.
    expect(back('stop', { stopMethod: 'LOW_BIDS' })).toEqual({})
  })
  it('never the stage of a product, never hidden money, never a removed line', () => { expect([backValues(version({ changes: [{ field: 'goal', direction: null, goal: { from: 'LAUNCH', to: 'GROW' } }, { field: 'maxBidCents', direction: null }] })), backValues(version({ op: 'remove' }))]).toEqual([{}, {}]) })
})
