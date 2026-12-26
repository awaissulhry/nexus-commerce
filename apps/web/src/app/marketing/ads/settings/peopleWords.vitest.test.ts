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
  it('never the stage of a product, never hidden money, never a removed line', () => { expect([backValues(version({ changes: [{ field: 'goal', direction: null, goal: { from: 'LAUNCH', to: 'GROW' } }, { field: 'maxBidCents', direction: null }] })), backValues(version({ op: 'remove' }))]).toEqual([{}, {}]) })
})
