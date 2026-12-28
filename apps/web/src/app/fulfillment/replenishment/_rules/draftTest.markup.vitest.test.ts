/**
 * "Test on today's data" in the window of a rule: what it says of a rule that is not saved, which fields it names when one is wrong, what
 * it sends, and that the button can be pressed. No DOM here: the windows are drawn flat.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/components', async (original) => ({
  ...(await original<object>()),
  Modal: ({ title, footer, children }: { title: ReactNode; footer: ReactNode; children: ReactNode }) => createElement('section', null, createElement('h2', null, title), children, createElement('footer', null, footer)),
}))
const { draftRows, draftVerdict, draftWrong, emptyRuleForm, ruleBody, whyNot } = await import('./automationModel')
const { askDraft, DraftAnswer, DraftTest } = await import('./DraftTest')
const { RuleModal } = await import('./RuleModal')
type Answer = import('./automationModel').RuleDraftAnswer
type Rule = import('./automationModel').AutoRule
type Form = import('./automationModel').RuleForm

const form = (over: Partial<Form> = {}): Form => ({ ...emptyRuleForm(), name: 'Low value', conditions: [{ field: 'recommendation.totalCents', op: 'lte', value: '500' }, { field: 'product.daysOfStockLeft', op: 'lt', value: '5' }], action: 'create_po', maxEuros: '1000', ...over })
const po = (over: object = {}) => ({ type: 'create_po', ok: true, pieces: 22, supplier: 'preferred supplier', ...over })
const answer = (over: Partial<Answer> = {}): Answer => ({
  never: false, seen: 340, more: false, fits: 3, runs: 3, usedToday: 0, conditions: [120, 4], tried: 3, not: [],
  named: [{ sku: 'GALE-M', actions: [po(), { type: 'notify', ok: true }] }, { sku: 'GALE-L', actions: [po({ pieces: 1 }), { type: 'notify', ok: true }] }], ...over,
})
const stored = { id: 'r1', name: 'Old', enabled: true, dryRun: false, autonomyLevel: 'AUTO', conditions: [], actions: [], trigger: 'cron_tick' } as unknown as Rule
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/\s+/g, ' ').trim()
afterEach(() => { vi.unstubAllGlobals() })

describe('🔴 what a rule that is not saved would do today', () => {
  const body = ruleBody(form())
  it('for how many SKUs, what, and some of them by name; a new rule does nothing until it is switched on', () => {
    expect(draftVerdict(answer(), body, null)).toEqual({ tone: 'success', title: 'Today it would take 3 of 340 SKUs with a suggestion', text: 'It would: Draft PO at the preferred supplier · notify. A new rule is saved switched off: nothing happens until you switch it on.' })
    expect(draftRows(answer(), body)).toEqual({ columns: ['2 of the 3 SKUs', 'It would'], rows: [['GALE-M', 'Draft PO at the preferred supplier, 22 pieces · notify'], ['GALE-L', 'Draft PO at the preferred supplier, 1 piece · notify']] })
  })
  it('the limit of a day: how often it would act, with the runs of today', () => {
    const v = draftVerdict(answer({ fits: 12, runs: 12, usedToday: 2 }), body, stored)
    expect([v.tone, v.text]).toEqual(['warning', expect.stringContaining('At most 5 runs a day, 2 of them used: it would act 3 times today, not 12.')])
    expect(draftVerdict(answer({ usedToday: 9 }), body, stored).text).toContain('it would act no more today, not 3.')
  })
  it('an action that would do nothing says for how many and why; the names say it too', () => {
    const a = answer({ fits: 30, runs: 30, tried: 20, not: [{ type: 'create_po', why: 'VALUE_CAP_EXCEEDED', runs: 4 }], named: [{ sku: 'A', actions: [{ type: 'create_po', ok: false, error: 'VALUE_CAP_EXCEEDED' }, { type: 'notify', ok: true }] }, { sku: 'B', actions: [{ type: 'create_po', ok: true, skipped: 'PRODUCT_HAS_DRAFT_PO' }] }] })
    const v = draftVerdict(a, { ...body, maxExecutionsPerDay: 100 }, stored)
    expect([v.tone, v.text]).toEqual(['warning', expect.stringContaining('Of the first 20 tried, not for 4: the order is over the most € of one run.')])
    expect(draftRows(a, body)!.rows).toEqual([['A', 'not "Draft PO at the preferred supplier": the order is over the most € of one run · notify'], ['B', 'not "Draft PO at the preferred supplier": a draft order covers it already']])
    expect(whyNot('No supplier: no preferredSupplierId on ReplenishmentRule')).toBe('it has no preferred supplier')
  })
  it('it names the supplier that Nexus would really take', () => {
    const cheapest = ruleBody(form({ strategy: 'cheapest' }))
    expect(draftVerdict(answer(), cheapest, null).text).toContain('Draft PO at the preferred supplier')
    expect(draftVerdict(answer({ named: [{ sku: 'A', actions: [po({ supplier: 'fastest (5d lead time)' })] }] }), cheapest, null).text).toContain('Draft PO at the fastest supplier')
  })
  it('no SKU fits: how many fit each condition alone; no SKU at all, and a trigger that nothing starts', () => {
    const none = answer({ fits: 0, runs: 0, tried: 0, named: [] })
    expect(draftVerdict(none, body, null)).toEqual({ tone: 'info', title: 'Today it would take no SKU', text: 'None of 340 SKUs with a suggestion fits all its conditions.' })
    expect(draftRows(none, body)).toEqual({ columns: ['Condition', 'SKUs that fit it'], rows: [['value ≤ €500', '120'], ['days of cover < 5 d', '4']] })
    expect(draftVerdict({ ...none, seen: 0 }, body, null).text).toBe('No SKU has a stored suggestion now. Suggestions are stored each night at 04:30.')
    expect(draftRows({ ...none, seen: 0 }, body)).toBeNull()
    expect(draftVerdict(answer({ never: true }), { ...body, trigger: 'recommendation_approved' }, null)).toMatchObject({ tone: 'warning', title: 'This rule would never run' })
  })
  it('an edited rule: off, dry run, or all rules Off say that nothing happens', () => {
    expect(draftVerdict(answer(), body, { ...stored, enabled: false }).text).toContain('The rule is off')
    expect(draftVerdict(answer(), { ...body, dryRun: true }, { ...stored, autonomyLevel: null }).text).toContain('It is in dry run')
    expect(draftVerdict(answer(), body, stored, 'OFF').text).toContain('The level of all rules is Off')
    expect(draftVerdict(answer(), { ...body, dryRun: false }, stored).text).toMatch(/notify\.$/)
  })
  it('a field that is wrong is named as the form names it', () => {
    expect(draftWrong({ fields: { maxEuros: 'Whole euros, like 10000.' } })).toEqual(['Most € a run: Whole euros, like 10000.'])
    expect(draftWrong({ error: 'x' })).toBeNull()
    expect(text(renderToStaticMarkup(createElement(DraftAnswer, { read: { kind: 'wrong', fields: ['Name: Give the rule a name.'] }, body, rule: null, ceiling: 'AUTO' })))).toBe('This rule cannot be tested yet Name: Give the rule a name.')
  })
})

describe('🔴 the press', () => {
  it('the button is live, and grey with the reason for who may only look', () => {
    const draw = (heldReason: string | null) => renderToStaticMarkup(createElement(RuleModal, { rule: null, heldReason, busy: false, error: null, onClose: () => {}, onSave: () => {}, onDelete: () => {} }))
    const button = (html: string) => html.match(/<button[^>]*>Test on today&#x27;s data<\/button>/)?.[0] ?? ''
    expect(button(draw(null))).toMatch(/^<button/)
    expect(button(draw(null))).not.toContain('aria-disabled')
    expect(button(draw('You can look, not change'))).toContain('aria-description="You can look, not change"')
  })
  it('sends the rule as it stands in the window, with the stored rule only by its id; the answer, a refusal and no answer', async () => {
    const calls: Array<[string, RequestInit]> = []
    const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { calls.push([url, init]); return new Response(JSON.stringify(body), { status }) }))
    const ask = (rule: Rule | null = null) => askDraft(form(), rule, new AbortController().signal)
    reply(200, answer())
    expect(await ask(stored)).toEqual({ kind: 'answer', answer: answer() })
    expect(calls[0][0]).toMatch(/\/api\/fulfillment\/replenishment\/automation\/rules\/try$/)
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ ...ruleBody(form(), stored), ruleId: 'r1' })
    reply(400, { error: 'x', fields: { name: 'Give the rule a name.' } })
    expect(await ask()).toEqual({ kind: 'wrong', fields: ['Name: Give the rule a name.'] })
    expect(JSON.parse(String(calls[1][1].body))).not.toHaveProperty('ruleId')
    reply(500, { error: 'The database is busy.' })
    expect(await ask()).toEqual({ kind: 'failed', why: 'The database is busy.' })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await ask()).toEqual({ kind: 'failed', why: 'Nexus did not answer.' })
    const gone = new AbortController()
    gone.abort()
    expect(await askDraft(form(), null, gone.signal), 'its window is closed: nobody reads it').toBeNull()
  })
  it('the answer stands in a window of its own over the form, with the rule it is about; the form holds none', () => {
    const own = text(renderToStaticMarkup(createElement(DraftTest, { form: form(), rule: null, ceiling: 'AUTO', onClose: () => {} })))
    expect(own).toContain("Test on today's data · Low value")
    expect(own).toContain('A suggestion is made · value ≤ €500 · days of cover < 5 d → Draft PO at the preferred supplier · notify')
    expect(text(renderToStaticMarkup(createElement(RuleModal, { rule: null, heldReason: null, busy: false, error: null, onClose: () => {}, onSave: () => {}, onDelete: () => {} })))).not.toMatch(/Today it would|would never run/)
  })
})
