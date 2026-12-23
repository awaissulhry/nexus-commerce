import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TIMING_REFUSALS } from '@nexus/factory-domain/production/terminal/rules'
import type { BasketRead } from './api'
import { dockDraws } from './dock/BasketDock'
import { basketRead } from './fixtures'
import { dockOf, qualityOf, viewOf, type DockInput } from './model'
import { STEPS_READY } from './steps'

/**
 * owr-s5-17 group F (lead 14's pick, the server unchanged; look row W-6 follow-up) — a team leader (or anyone else) on another person's
 * PAUSED basket: today the dock showed Start and the server refused it (OPEN_BY_OTHER: only the one who started it pauses, resumes,
 * hands it back or reports). No Start there — no dead button; Pause and Done do not stand on paused work; the leader's row stays.
 * owr-s5-41 (full list row 5, the Owner's yes of 2026-12-02) moved two pins here: the team leader of the basket's team now has Start
 * there when the server says so (can.takeOver: that Start takes it over; take-over-owr-s5-41.vitest.test.ts); without it (a leader of
 * another team, a basket of no team, an older server: `takeOver` absent) the dock stays none, as below. Made-up data.
 */

const input = (read: BasketRead, extra: Partial<DockInput> = {}): DockInput => {
  const view = viewOf(read)!
  return { view, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(view.quality, view.quality?.steps ?? []), ...extra }
}
const paused = (mine: boolean) => basketRead({ work: { state: 'PAUSED', mine } })

describe('owr-s5-17 F: no Start on another person\'s paused basket', () => {
  it('the server\'s refusal it answers to is the one named (OPEN_BY_OTHER)', () => {
    expect(TIMING_REFUSALS).toContain('OPEN_BY_OTHER')
  })

  it('a team leader on another worker\'s paused basket the server does not give them (can.takeOver absent): no dock at all (no Start, no Pause, no Done)', () => {
    const dock = dockOf(input(paused(false), { leader: true }))
    expect(dock).toEqual({ kind: 'none' })
    expect(dockDraws({ dock, canAsk: true, problem: null })).toBe(false)
    // scanned in front of the leader, the same
    expect(dockOf(input(paused(false), { leader: true, scanned: true }))).toEqual({ kind: 'none' })
  })

  it('a worker of the department on another person\'s paused basket: the same (the server refuses everyone else)', () => {
    expect(dockOf(input(paused(false)))).toEqual({ kind: 'none' })
  })

  it('unchanged: the own paused basket and a waiting one keep Start; a changed design asks "I saw the new design" first', () => {
    expect(dockOf(input(paused(true)))).toEqual({ kind: 'start' })
    expect(dockOf(input(paused(true), { leader: true }))).toEqual({ kind: 'start' })
    expect(dockOf(input(basketRead()))).toEqual({ kind: 'start' })
    expect(dockOf(input(basketRead(), { leader: true }))).toEqual({ kind: 'start' })
    expect(dockOf(input(paused(false), { leader: true, designPending: true }))).toEqual({ kind: 'sawDesign' })
  })

  it('the rule stands in the dock\'s one place (model dockOf), before the server\'s Start right', () => {
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    // owr-s5-41 moved this pin: another's paused work shows Start only on the server's can.takeOver (the team leader of its team).
    const rule = model.indexOf("if (view.work.state === 'PAUSED' && !view.work.mine) return view.can.takeOver === true ? { kind: 'start' } : { kind: 'none' }")
    expect(rule).toBeGreaterThan(0)
    expect(rule).toBeLessThan(model.indexOf("return view.can.start ? { kind: 'start' } : doneBeforeDockOf(view)"))
  })
})
