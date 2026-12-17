import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import { HOME_LIVE_TYPES, homeReadsAgainOn, LEADER_LIVE_TYPES, leaderReadsAgainOn } from './live'

/**
 * owr-a-gh2 (glitch hunt 2026-12-07, row A2) — a worker's call (Call for help, a locked basket's "Ask the team leader") reaches the
 * team leader's home at once: the leader's home reads its lists again on the call and give events, the workers' home does not.
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('owr-a-gh2 — the team leader\'s home reads again on a call', () => {
  it('reads again on a call raised, answered or changed and on a give changed, and on every type of the workers\' home', () => {
    for (const type of ['help_call.raised', 'help_call.answered', 'help_call.changed', 'dispatch.assignment_changed', ...HOME_LIVE_TYPES]) expect(leaderReadsAgainOn(type), type).toBe(true)
    for (const type of ['production.scan_recorded', 'help_call_type.changed', 'production.basket', '']) expect(leaderReadsAgainOn(type), type).toBe(false)
  })

  it('the workers\' home keeps its own types (a call is the leader\'s); S5 N25: a basket given to them is read at once', () => {
    expect(homeReadsAgainOn('dispatch.assignment_changed')).toBe(true)
    for (const type of ['help_call.raised', 'help_call.answered']) expect(homeReadsAgainOn(type), type).toBe(false)
  })

  it('each type is a declared event the floor receives (floor.work), so the leader\'s phone is told at all', () => {
    for (const type of LEADER_LIVE_TYPES) expect(EVENT_CATALOGUE.get(type, 1).live?.floor, type).toBe('floor.work')
  })

  it('LeaderHome listens with the leader\'s list', () => {
    expect(read('../../leader/LeaderHome.tsx')).toContain('onChange: (change) => (leaderReadsAgainOn(change.type) ? void read() : undefined)')
  })
})
