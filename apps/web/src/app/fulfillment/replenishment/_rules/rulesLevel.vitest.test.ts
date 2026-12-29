/** Rules: one level for all rules (a ceiling), "Start again…" after the emergency stop, and my own switch for the mail of a rule. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { modeOf, ownLevel, raiseWords, rulesCsvRows, rulesStateFrom, stopWords, testVerdict, type AutoRule, type NamedRule, type RuleTestAnswer } from './automationModel'

vi.mock('@/design-system/components', async (real) => ({ ...(await real<object>()), Modal: ({ title, footer, children }: { title: unknown; footer: unknown; children: unknown }) => createElement('section', null, title as never, children as never, footer as never) }))
const { StartAgain } = await import('./EmergencyStop')
const { noticeWords } = await import('./RuleNotices')

const rule = (over: Partial<AutoRule> = {}) => ({ id: 'r', name: 'Stockout emergency', trigger: 'cron_tick', conditions: [], actions: [{ type: 'create_po' }], enabled: true, dryRun: false, autonomyLevel: 'AUTO', maxExecutionsPerDay: 5, maxValueCentsEur: null, ...over }) as AutoRule
const named = (n: number, level: NamedRule['level'] = 'AUTO'): NamedRule[] => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, name: `Rule ${i + 1}`, level }))

describe('what a rule does: the lower one of its level and the level of all rules', () => {
  it('🔴 a rule whose dry run is off is not "Live" while its own level is not Auto: the server does not let it act', () => {
    expect(modeOf(rule())).toMatchObject({ word: 'Live', note: null })
    expect(modeOf(rule({ autonomyLevel: 'PROPOSE' }))).toMatchObject({ word: 'Dry run', note: 'not at Auto yet' })
    expect(modeOf(rule({ autonomyLevel: 'PROPOSE', dryRun: true }))).toMatchObject({ word: 'Dry run', note: null })
    // A row of an older release has no level: the switch says it.
    expect([ownLevel({ dryRun: true }), ownLevel({ dryRun: false })]).toEqual(['PROPOSE', 'AUTO'])
  })
  it('🔴 the ceiling holds a live rule back, in the list, in the CSV and in the test', () => {
    expect(modeOf(rule(), 'PROPOSE')).toMatchObject({ word: 'Dry run', note: 'all rules: Propose' })
    expect(modeOf(rule(), 'OFF')).toMatchObject({ on: true, word: 'Off', note: 'all rules: Off' })
    expect([rulesCsvRows([rule()])[1]![4], rulesCsvRows([rule()], 'PROPOSE')[1]![4]]).toEqual(['Live', 'Dry run'])
    const answer = { sku: 'A', trigger: 'FIRES', matched: true, conditions: [], actions: [{ type: 'create_po', ok: true }] } as RuleTestAnswer
    expect(testVerdict(answer, rule()).text).not.toContain('dry run')
    expect(testVerdict(answer, rule(), 'PROPOSE').text).toContain('It is in dry run')
    expect(testVerdict(answer, rule(), 'OFF').text).toContain('The level of all rules is Off')
  })
})

describe('changing the level of all rules', () => {
  it('lowering is done at once; raising asks, and to Auto it names who acts then', () => {
    const state = { actAtAuto: named(2), on: 5 }
    expect([raiseWords('AUTO', 'PROPOSE', state), raiseWords('AUTO', 'OFF', state), raiseWords('PROPOSE', 'OFF', state), raiseWords('AUTO', 'AUTO', state)]).toEqual([null, null, null, null])
    expect(raiseWords('PROPOSE', 'AUTO', state)).toMatchObject({ title: 'Let 2 rules act by themselves?', rules: [{ name: 'Rule 1' }, { name: 'Rule 2' }], button: 'Set to Auto' })
    expect(raiseWords('OFF', 'AUTO', { actAtAuto: [], on: 1 })).toMatchObject({ title: 'Set all rules to Auto?', words: 'No rule acts by itself then: of 1 rule switched on, none is live. A rule that becomes live later may act.', rules: [] })
    expect(raiseWords('OFF', 'PROPOSE', { actAtAuto: named(1), on: 1 })!.words).toBe('1 rule is switched on. It runs at the next check and writes down what it would do. Nothing else changes.')
  })
  it('an answer that is not the state is not read as one', () => {
    expect([rulesStateFrom(null), rulesStateFrom({ error: 'x' }), rulesStateFrom({ ceiling: 'MAX', actAtAuto: [] })]).toEqual([null, null, null])
    expect(rulesStateFrom({ ceiling: 'AUTO', actAtAuto: [], on: 0, stopped: null })?.ceiling).toBe('AUTO')
  })
})

describe('after the emergency stop', () => {
  const stop = { at: '2026-12-28T09:12:00.000Z', by: 'Anna', rules: [...named(1), ...named(2, 'PROPOSE').slice(1)] }
  it('the banner says who, when and which', () => {
    expect(stopWords(stop, new Date('2026-12-28T12:00:00.000Z'))).toEqual({ title: 'Emergency stop: 2 rules are switched off', text: 'Anna pressed it today 10:12: Rule 1 · Rule 2. They keep their settings.' })
    expect(stopWords({ ...stop, by: null, rules: named(1) }, new Date('2026-12-28T12:00:00.000Z')).text).toBe('Somebody pressed it today 10:12: Rule 1. It keeps its settings.')
  })
  it('🔴 "Start again" lists exactly these with their level; none is ticked, and nothing can be switched on before a tick', () => {
    const html = renderToStaticMarkup(createElement(StartAgain, { stop, ceiling: 'AUTO', narrow: false, heldReason: null, onClose: () => {}, onStarted: () => {} }))
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toMatch(/Rule 1 Live Rule 2 Dry run/)
    expect(html).not.toMatch(/<input[^>]*checked/)
    expect(html).toMatch(/aria-description="Tick a rule first"|title="Tick a rule first"|Tick a rule first/)
  })
})

describe('my mail about rules', () => {
  it('says why it is held, and that nothing is sent while mails are off on the server', () => {
    expect(noticeWords(null, null).held).toBe('Reading…')
    expect(noticeWords(null, 'HTTP 500').held).toBe('It could not be read')
    expect(noticeWords({ ruleNotice: { mail: false, forMe: false }, mailsLeave: true }, null).held).toBe('You need the right to run Replenishment')
    expect(noticeWords({ ruleNotice: { mail: true, forMe: true }, mailsLeave: false }, null)).toMatchObject({ held: null, sub: expect.stringContaining('the mails begin when an owner sets them up') })
    expect(noticeWords({ ruleNotice: { mail: true, forMe: true }, mailsLeave: true }, null).sub).toContain('Only you get it')
  })
})
