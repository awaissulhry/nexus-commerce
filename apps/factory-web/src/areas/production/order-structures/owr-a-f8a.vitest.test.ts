import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { ORDER_MANY_PRINTED, ORDER_ONE, ORDER_ONE_PRINTED, RULES, STRUCTURES } from './fixtures'
import { noTeamNoteOf, orderPartOf, rulesOf } from './model'
import { OrderStructurePartView } from './view/Parts'

/**
 * owr-a-f8a (F18 W16 part 1; prototype rules.js:173-182 structSec `noTeam`) — the order's part "Order structure" says "Its structure names
 * Team Noor. This order was confirmed before the rule, so it has no team yet." for a confirmed order with no team whose structure names
 * teams; who does not give a team reads "Only the production manager gives a team." (P's fixed name "Ask Otto." is left out: the Team
 * part's own "Ask for another team" is the ask). Made-up data (fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
// owr-a-f8b (pin moved; the lead's (d)): the teams read's `version` — 1: the order never had a team
const NONE = { rows: [], version: 1 }
const GIVEN = { rows: [{ team: 'team-noor' }], version: 2 }

describe('noTeamNoteOf: the teams the structure names, only for a confirmed order with no team, its work not started', () => {
  it('a confirmed order, no team, its lines\' structure names Team Noor: that name', () => {
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, NONE)).toEqual({ teams: ['Team Noor'], before: true })
  })
  it('the teams of every line\'s structure, each team once, in the lines\' order', () => {
    const mixed = { ...ORDER_ONE, lines: [ORDER_ONE.lines[0]!, { ...ORDER_ONE.lines[1]!, structure: { id: 's-gloves', name: 'Gloves · short way' } }, ORDER_ONE.lines[0]!] }
    expect(noTeamNoteOf(mixed, STRUCTURES, NONE)).toEqual({ teams: ['Team Noor', 'Team Kian', 'Team Lia'], before: true })
  })
  it('no note: a team already given, the work started, another status, no team named, or a read missing (never a guess)', () => {
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, GIVEN)).toBeNull()
    expect(noTeamNoteOf(ORDER_ONE_PRINTED, STRUCTURES, NONE)).toBeNull()
    expect(noTeamNoteOf(ORDER_MANY_PRINTED, STRUCTURES, NONE)).toBeNull()
    expect(noTeamNoteOf({ ...ORDER_ONE, order: { ...ORDER_ONE.order!, status: 'IN_PRODUCTION' } }, STRUCTURES, NONE)).toBeNull()
    expect(noTeamNoteOf({ ...ORDER_ONE, lines: ORDER_ONE.lines.map((line) => ({ ...line, structure: { id: 's-old', name: 'Old way' } })) }, STRUCTURES, NONE)).toBeNull()
    expect(noTeamNoteOf({ ...ORDER_ONE, lines: ORDER_ONE.lines.map((line) => ({ ...line, structure: null })) }, STRUCTURES, NONE)).toBeNull()
    expect(noTeamNoteOf(ORDER_ONE, null, NONE)).toBeNull()
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, null)).toBeNull()
    // an older server: no order head
    expect(noTeamNoteOf({ orderId: ORDER_ONE.orderId, printed: ORDER_ONE.printed, byHand: ORDER_ONE.byHand, lines: ORDER_ONE.lines, may: ORDER_ONE.may }, STRUCTURES, NONE)).toBeNull()
  })
})

describe('the note as drawn, in English and Italian', () => {
  const { open } = rulesOf(RULES)
  const text = (manager: boolean, locale: 'en' | 'it' = 'en') =>
    textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(ORDER_ONE), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures', teamNote: { teams: ['Team Noor', 'Team Kian'], before: true, manager } } }), locale))
  it('sales reads who gives a team; the production manager reads the facts (the Team part below gives it); never "Otto", no key left', () => {
    expect(text(false)).toContain('Its structure names Team Noor + Team Kian. This order was confirmed before the rule, so it has no team yet. Only the production manager gives a team.')
    expect(text(true)).toContain('Its structure names Team Noor + Team Kian. This order was confirmed before the rule, so it has no team yet.')
    expect(text(true)).not.toContain('Only the production manager gives a team.')
    expect(text(false, 'it')).toContain('La sua struttura indica Team Noor + Team Kian. Questo ordine è stato confermato prima della regola, quindi non ha ancora una squadra. Solo il responsabile di produzione assegna una squadra.')
    for (const locale of ['en', 'it'] as const) {
      expect(text(false, locale)).not.toMatch(/Otto/)
      expect(text(false, locale)).not.toMatch(/\border\.teamNote\./)
    }
  })
  it('no note without it (absent, null) — the part reads as before', () => {
    const plain = textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(ORDER_ONE), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } })))
    expect(plain).not.toContain('Its structure names')
    expect(plain).toContain('Brand Alpha · race team — by rule 2 (Brand Alpha · any category).')
  })
  it('the container reads the order\'s teams (the Team part\'s own read), and again after this part changed the structure', () => {
    const part = source('./parts/OrderStructurePart.tsx')
    expect(part).toContain('getOrderTeams(api, orderId)')
    // owr-a-f8b (pins moved; the lead's (c), (d)): + `before`; read again after a give in the Team part too (the third read)
    expect(part).toContain('teamNote: noTeam && teams ? { teams: noTeam.teams, before: noTeam.before, manager: teams.may.give } : null')
    // owr-a-f8c (pin moved; the lead's f8b follow-up 2): a save, back to the rules and a rule saved TELL the order's teams changed — the one
    // listener's read (teamsGiven) is the only direct read left: one read, not two (owr-a-f8c.vitest.test.ts pins the tells)
    expect(part.match(/void readTeams\(readId\.current\)/g)?.length).toBe(1)
    // the slot keeps its owner line, export name and props
    expect(part).toContain('SLOT — owner: S3 (owb-ss8)')
    expect(part).toContain('export interface OrderStructurePartProps {')
  })
})
