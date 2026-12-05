import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { ORDER_TEAMS_CHANGED, tellOrderTeamsChanged } from '../teams/teams-changed'
import { ORDER_ONE, RULES, STRUCTURES } from './fixtures'
import { noTeamNoteOf, orderPartOf, rulesOf } from './model'
import { OrderStructurePartView } from './view/Parts'

/**
 * owr-a-f8b (the lead's answers (c) and (d) on f8a, 2026-12-05) — the order's "Order structure" note:
 *   (c) it follows a give in the Team part below: the Team part tells "the order's teams changed" (one window event) and this part reads the
 *       order's teams again (the note goes once a team is given);
 *   (d) its second sentence says "This order was confirmed before the rule, so it has no team yet." only while that fact holds — the order
 *       NEVER had a team (the teams read's version 1) — else "It has no team yet." (a named difference from P). Made-up data (fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('(d) "confirmed before the rule" only for an order that never had a team', () => {
  it('version 1 (no team row ever): before; a team taken off since (version > 1): not before; the names the same', () => {
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, { rows: [], version: 1 })).toEqual({ teams: ['Team Noor'], before: true })
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, { rows: [], version: 3 })).toEqual({ teams: ['Team Noor'], before: false })
  })
  it('drawn: "It has no team yet." in English and Italian, with or without the manager\'s words; the fact named in the model', () => {
    const { open } = rulesOf(RULES)
    const text = (before: boolean, manager: boolean, locale: 'en' | 'it' = 'en') =>
      textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(ORDER_ONE), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures', teamNote: { teams: ['Team Noor'], before, manager } } }), locale))
    expect(text(false, true)).toContain('Its structure names Team Noor. It has no team yet.')
    expect(text(false, true)).not.toContain('confirmed before the rule')
    expect(text(false, false)).toContain('Its structure names Team Noor. It has no team yet. Only the production manager gives a team.')
    expect(text(true, true)).toContain('This order was confirmed before the rule, so it has no team yet.')
    expect(text(false, true, 'it')).toContain('La sua struttura indica Team Noor. Non ha ancora una squadra.')
    expect(source('./model.ts')).toContain('DIFFERS FROM P (named;')
  })
})

describe('(c) the note follows a give in the Team part', () => {
  it('the Team part tells it after a save; the Order structure part listens for its order and reads the teams again', () => {
    expect(source('../teams/parts/OrderTeamPart.tsx')).toContain('tellOrderTeamsChanged(answer.orderId)')
    const part = source('./parts/OrderStructurePart.tsx')
    expect(part).toContain('useOrderTeamsChanged(orderId, teamsGiven)')
    expect(part).toContain('const teamsGiven = useCallback(() => {\n    void readTeams(readId.current)\n  }, [readTeams])')
  })
  it('the event names the order (one listener per order: another order\'s give is not its own)', () => {
    const heard: string[] = []
    const listen = (event: Event) => heard.push((event as CustomEvent<{ orderId: string }>).detail.orderId)
    const target = new EventTarget()
    const saved = globalThis.window
    // a server-side test: the helper's window is a plain event target here
    ;(globalThis as { window?: unknown }).window = target
    try {
      target.addEventListener(ORDER_TEAMS_CHANGED, listen)
      tellOrderTeamsChanged('order-1')
      tellOrderTeamsChanged('order-2')
    } finally {
      ;(globalThis as { window?: unknown }).window = saved
    }
    expect(heard).toEqual(['order-1', 'order-2'])
  })
})
