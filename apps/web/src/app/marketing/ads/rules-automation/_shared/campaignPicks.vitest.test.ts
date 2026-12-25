/**
 * 4i (review 4.8, 4.10, 4.7) — the rule builder's campaign picker follows the rule's market and ad type, and a draft
 * holding picks the rule can never act on says so and drops them in one click (the save then passes 4c's check).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { campaignInScope, pickScopeTags, picksOutsideNotice, picksOutsideScope, ruleMarketOptions, type PickFacts } from './campaignPicks'

const c = (id: string, marketplace: string | null, adProduct = 'SP'): PickFacts => ({ id, marketplace, adProduct })
const ALL = [c('de-sp', 'DE'), c('it-sp', 'IT'), c('fr-sb', 'FR', 'SB'), c('de-sd', 'DE', 'SD'), c('es-sp', 'ES')]
const ids = (xs: PickFacts[]) => xs.map((x) => x.id)

describe('ruleMarketOptions — one list of markets (review 4.10; 4c: from the connections)', () => {
  // Today's account: IT, DE, ES, FR live with writes on; UK, NL, PL, SE, BE read only.
  const WRITE = ['DE', 'ES', 'FR', 'IT']
  const READ = [...WRITE, 'BE', 'NL', 'PL', 'SE', 'UK']

  it('offers All markets plus the markets where a rule can act, and no read-only market', () => {
    const values = ruleMarketOptions(null, WRITE, READ).map((o) => o.value)
    expect(values).toEqual(['all', 'DE', 'ES', 'FR', 'IT'])
    expect(ruleMarketOptions(null, WRITE).find((o) => o.value === 'DE')?.label).toBe('Germany (DE)')
  })

  it('keeps a stored market outside the list on screen, named for what it is', () => {
    expect(ruleMarketOptions('NL', WRITE, READ).at(-1)).toEqual({ value: 'NL', label: 'Netherlands (NL) — reading only' })
    expect(ruleMarketOptions('US', WRITE, READ).at(-1)).toEqual({ value: 'US', label: 'United States (US) — not connected' })
    expect(ruleMarketOptions('DE', WRITE, READ)).toHaveLength(5)
    expect(ruleMarketOptions('all', WRITE, READ)).toHaveLength(5)
  })

  it('🔴 4c — a market switched to writes tomorrow is offered with no code change', () => {
    expect(ruleMarketOptions(null, [...WRITE, 'UK'], READ).map((o) => o.value)).toContain('UK')
  })
})

describe('campaignInScope — what the picker offers', () => {
  it('a DE rule is offered DE campaigns only', () => {
    expect(ids(ALL.filter((x) => campaignInScope(x, { marketplace: 'DE' })))).toEqual(['de-sp', 'de-sd'])
  })

  it('All markets (or no market) offers every campaign', () => {
    expect(ALL.filter((x) => campaignInScope(x, { marketplace: 'all' }))).toHaveLength(5)
    expect(ALL.filter((x) => campaignInScope(x, { marketplace: null }))).toHaveLength(5)
  })

  it('a Placement rule is offered Sponsored Products only, in its market', () => {
    expect(ids(ALL.filter((x) => campaignInScope(x, { adProducts: ['SP'] })))).toEqual(['de-sp', 'it-sp', 'es-sp'])
    expect(ids(ALL.filter((x) => campaignInScope(x, { marketplace: 'DE', adProducts: ['SP'] })))).toEqual(['de-sp'])
  })

  it('the list says what it is narrowed to', () => {
    expect(pickScopeTags({ marketplace: 'DE', adProducts: ['SP'] })).toEqual(['DE only', 'Sponsored Products only'])
    expect(pickScopeTags({ marketplace: 'all' })).toEqual([])
  })
})

describe('picksOutsideScope + picksOutsideNotice — "Remove N picks outside DE"', () => {
  it('🔴 "Reclaim idle budget — DE": picks in IT/FR/ES are named, counted and removable', () => {
    const selected = [c('de-1', 'DE'), c('it-1', 'IT'), c('it-2', 'IT'), c('fr-1', 'FR'), c('es-1', 'ES')]
    const o = picksOutsideScope(selected, new Map(), { marketplace: 'DE' })
    expect(o.ids).toEqual(['it-1', 'it-2', 'fr-1', 'es-1'])
    const n = picksOutsideNotice(o, { marketplace: 'DE' })
    expect(n).toEqual({
      title: 'This rule can never change 4 of its 5 picked campaigns',
      sentence: 'It runs in DE only, and 4 picks are elsewhere (2 in IT, 1 in ES, 1 in FR). Nexus will not save the rule until they are removed.',
      button: 'Remove 4 picks outside DE',
    })
    // what the button leaves behind is a draft 4c accepts
    const kept = selected.filter((x) => !o.ids.includes(x.id))
    expect(picksOutsideNotice(picksOutsideScope(kept, new Map(), { marketplace: 'DE' }), { marketplace: 'DE' })).toBeNull()
  })

  it('a pick is judged on the LIVE campaign when the picker has it, as the server judges it', () => {
    const stored = [c('x', 'DE')] // stored copy says DE…
    const live = new Map([['x', c('x', 'IT')]]) // …the campaign row says IT
    expect(picksOutsideScope(stored, live, { marketplace: 'DE' }).ids).toEqual(['x'])
    expect(picksOutsideScope([c('y', 'IT')], new Map([['y', c('y', 'DE')]]), { marketplace: 'DE' }).ids).toEqual([])
  })

  it('a Placement rule names its non-SP picks', () => {
    const o = picksOutsideScope([c('a', 'IT'), c('b', 'IT', 'SB'), c('d', 'IT', 'SD')], new Map(), { adProducts: ['SP'] })
    expect(o.ids).toEqual(['b', 'd'])
    expect(picksOutsideNotice(o, { adProducts: ['SP'] })).toMatchObject({
      sentence: 'It can change Sponsored Products campaigns only, and 2 picks are not (1 Sponsored Brands, 1 Sponsored Display). Nexus will not save the rule until they are removed.',
      button: 'Remove 2 picks that are not Sponsored Products',
    })
  })

  it('both at once: one count, one button, both reasons', () => {
    const scope = { marketplace: 'DE', adProducts: ['SP'] }
    const o = picksOutsideScope([c('ok', 'DE'), c('it', 'IT'), c('sb', 'DE', 'SB'), c('both', 'FR', 'SB')], new Map(), scope)
    expect(o.ids).toEqual(['it', 'sb', 'both'])
    const n = picksOutsideNotice(o, scope)!
    expect(n.title).toBe('This rule can never change 3 of its 4 picked campaigns')
    expect(n.button).toBe('Remove 3 picks it can never change')
    expect(n.sentence).toContain('2 picks are elsewhere (1 in FR, 1 in IT)')
    expect(n.sentence).toContain('2 picks are not (2 Sponsored Brands)')
  })

  it('one pick reads in the singular; All markets never warns about markets', () => {
    const one = picksOutsideNotice(picksOutsideScope([c('i', 'IT')], new Map(), { marketplace: 'DE' }), { marketplace: 'DE' })!
    expect(one.button).toBe('Remove 1 pick outside DE')
    expect(one.sentence).toContain('1 pick is elsewhere (1 in IT)')
    expect(picksOutsideNotice(picksOutsideScope(ALL, new Map(), { marketplace: 'all' }), { marketplace: 'all' })).toBeNull()
  })
})

describe('picksOutsideNotice for an hourly bid plan — a save leaves them out (6a)', () => {
  const scope = { adProducts: ['SP'] }
  const o = picksOutsideScope([c('a', 'IT'), c('b', 'IT', 'SB'), c('d', 'IT', 'SD')], new Map(), scope)
  it('the default is the rule wording, unchanged', () => {
    expect(picksOutsideNotice(o, scope)).toEqual(picksOutsideNotice(o, scope, 'rule'))
    expect(picksOutsideNotice(o, scope)!.sentence).toContain('Nexus will not save the rule until they are removed.')
  })
  it('🔴 says they are not Sponsored Products, a plan holds those only, and a save leaves them out', () => {
    expect(picksOutsideNotice(o, scope, 'hourlyPlan')).toEqual({
      title: 'A save leaves out 2 of the 3 picked campaigns',
      sentence: 'An hourly bid plan holds Sponsored Products campaigns only, and 2 picks are not (1 Sponsored Brands, 1 Sponsored Display). A save leaves them out.',
      button: 'Remove 2 picks that are not Sponsored Products',
    })
  })
  it('one pick reads in the singular, and nothing claims the save is refused', () => {
    const one = picksOutsideNotice(picksOutsideScope([c('a', 'IT'), c('b', 'IT', 'SB')], new Map(), scope), scope, 'hourlyPlan')!
    expect(one.title).toBe('A save leaves out 1 of the 2 picked campaigns')
    expect(one.sentence).toBe('An hourly bid plan holds Sponsored Products campaigns only, and 1 pick is not (1 Sponsored Brands). A save leaves it out.')
    expect(one.sentence).not.toMatch(/will not save/)
  })
  it('a page that picks campaigns says what becomes of the ones it cannot change', () => {
    // The page of a budget schedule names them, with their reason, and offers to take them out.
    const schedule = readFileSync(new URL('../budget/BudgetSchedule.tsx', import.meta.url), 'utf8')
    expect(schedule).toContain('The schedule sets nothing there.')
    expect(schedule).toContain('out={out}')
    // The rule maker has a picker of its own: it says the same two things, that they can never change and that it does not save.
    const maker = readFileSync(new URL('../_maker/RuleMaker.tsx', import.meta.url), 'utf8')
    expect(maker).toContain('This rule can never change ${out.length} of its')
    expect(maker).toContain("Nexus does not save the rule with ${out.length === 1 ? 'it' : 'them'}.")
    expect(maker).toContain('holdOf(live, { out: k.groups ? 0 : out.length')
  })
})
