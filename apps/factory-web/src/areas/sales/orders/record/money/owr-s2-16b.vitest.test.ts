import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../flow-words'
import { planLineOf } from './plan-line'
import { DesignMarginAnswer } from './view/MarginSection'
import { PlanLineWords } from './view/PaymentsSection'

/**
 * owr-s2-16b step 3 — look round 2 (LF2/look/S2.md S2-15 Money) on the office order, as the design (prototype rec.js:652-689 moneyTab):
 *  - Totals: the head "How it adds up" (price readers) + ⓘ; "Not settled yet. 2 payment steps left." / "Settled. Nothing is left to pay.";
 *    the four tiles; what is left, how it adds up and the facts under the head's button; the ⋯ only with Close unsettled…
 *  - Payments: "One plan: 30 % with the order, the rest before it ships." (a share is a term, never an amount); the rows keep their acts
 *  - Margin: "24 % margin · € 260 · the target is 35 % · under the target." + the bar + the lines' table open; the rest under "How it is
 *    counted"; no ⋯
 * Written; run by the lead rule (heavy.sh, the changed area).
 */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const step = (kind: string, sharePct: string | null, status = 'OPEN') => ({ id: kind, seq: 1, kind, label: kind, sharePct, dueDate: null, depositRequestId: null, status, paidAt: null, statusNote: null, version: 1 }) as never

describe('Payments: the ONE plan in one sentence (prototype rec.js:668)', () => {
  it('a deposit and a rest; all with the order; no deposit; a cancelled step does not count', () => {
    expect(planLineOf({ steps: [step('DEPOSIT', '30'), step('BEFORE_SHIPPING', '70')] })).toEqual({ kind: 'split', pct: 30, when: 'BEFORE_SHIPPING' })
    expect(planLineOf({ steps: [step('DEPOSIT', '100')] })).toEqual({ kind: 'all' })
    expect(planLineOf({ steps: [step('ON_INVOICE', '100')] })).toEqual({ kind: 'none', when: 'ON_INVOICE' })
    expect(planLineOf({ steps: [] })).toEqual({ kind: 'none', when: 'ON_INVOICE' })
    // No price yet: the steps are made with it, so nothing says "No deposit".
    expect(planLineOf({ steps: [] }, { lines: [{ priceToFollow: true }] as never })).toEqual({ kind: 'waits' })
    expect(planLineOf({ steps: [] }, { lines: [{ priceToFollow: true, takenOut: true }] as never })).toEqual({ kind: 'none', when: 'ON_INVOICE' })
    expect(planLineOf({ steps: [step('DEPOSIT', '30', 'CANCELLED'), step('ON_DELIVERY', '100')] })).toEqual({ kind: 'none', when: 'ON_DELIVERY' })
  })
  it('said in en and it; the design face uses it as the answer', () => {
    expect(html(createElement(PlanLineWords, { line: { kind: 'split', pct: 30, when: 'BEFORE_SHIPPING' } }))).toContain('One plan: 30 % with the order, the rest before it ships.')
    expect(html(createElement(PlanLineWords, { line: { kind: 'none', when: 'ON_INVOICE' } }))).toContain('One plan: all on the invoice. No deposit.')
    expect(html(createElement(PlanLineWords, { line: { kind: 'all' } }), 'it')).toContain('Un solo piano: tutto con l’ordine.')
    expect(read('./view/PaymentsSection.tsx')).toContain('answer={model.flow ? <PlanLineWords line={planLineOf(part.value, order)} /> : lineOf(plan.answer.map(say))}')
  })
})

describe('Totals: the design\'s head and answer (prototype rec.js:656-660)', () => {
  it('the answer counts the payment steps left; settled says nothing is left; else today\'s words', () => {
    const totals = read('./view/TotalsSection.tsx')
    expect(totals).toContain(".rows.filter((row) => !row.done).length")
    expect(totals).toContain("<strong>{f('owr.money.notSettled')}</strong> {f('owr.money.stepsLeft', { count: stepsLeft })}")
    expect(totals).toContain("<strong>{f('owr.money.settled')}</strong> {f('owr.money.nothingLeft')}")
  })
  // owr-s2-37a step 4 (pin moved, look round 6 S2-15: no "⋯" on the money cards): Close unsettled… is in the Money tab's ONE More menu.
  it('"How it adds up" in the head for price readers; no ⋯ on the design face (owr-s2-37a); the rest opens under the button', () => {
    const totals = read('./view/TotalsSection.tsx')
    expect(totals).toContain('const fold = design && !!totals.tiles')
    expect(totals).toContain("{f('owr.money.addsUp')}")
    expect(totals).toContain('aria-pressed={adding} aria-expanded={adding}')
    expect(totals).toContain("more={!design ? <LineMenuButton label={t('moneyTab.totals.more')} items={items} /> : undefined}")
    expect(totals).toContain('{left && (!fold || adding) ? (')
    expect(totals).toContain('{fold && !adding ? null : (')
  })
})

describe('Margin: the design\'s sentence (prototype rec.js:685)', () => {
  const view = (now: number | null, target: number | null, floor: number | null) => ({ meter: { now, target, floor, words: [] }, answer: [] }) as never
  const detail = (estimateMargin: number | null | undefined) => ({ currency: 'EUR', estimateMargin }) as never
  it('margin now · amount (cost grain) · the target · under the target', () => {
    const out = html(createElement(DesignMarginAnswer, { view: view(24, 35, null), detail: detail(26_000) }))
    expect(out).toMatch(/<strong>24\s%\smargin<\/strong>/)
    expect(out).toContain('the target is 35')
    expect(out).toContain('<strong>under the target</strong>')
    expect(out).toMatch(/260/)
  })
  it('no amount without the cost grain; above the floor no "under"; no margin: "No price to compare."', () => {
    const out = html(createElement(DesignMarginAnswer, { view: view(40, null, 10), detail: detail(undefined) }))
    expect(out).toContain('the floor is 10')
    expect(out).not.toContain('under the')
    expect(out).not.toContain('€')
    expect(html(createElement(DesignMarginAnswer, { view: view(null, 35, null), detail: detail(null) }))).toContain('No price to compare.')
  })
  // owr-s2-37a step 4 (pin moved, look round 6 S2-15: "Margin without the extra line / expanders"): the lines stand open with no fold; the
  // tiles, where it went, the work orders and why are Finance's page (the Money tab's ONE More menu); "How it is counted" goes.
  it('the design face: the sentence, no ⋯, the lines\' table open with no fold (owr-s2-37a), the rest in Finance', () => {
    const margin = read('./view/MarginSection.tsx')
    expect(margin).toContain('useState<FoldId | null>(null)')
    expect(margin).toContain('answer={design ? <DesignMarginAnswer view={view} detail={detail} /> : lineOf(view.answer.map(say))}')
    expect(margin).toContain("more={design ? undefined : <LineMenuButton label={t('moneyTab.margin.more')} items={items} />}")
    // owr-s2-39a (pin moved; the S2 lead after owr-s4-27): the design face's lines have no fold box (no line, no 8 px above the table).
    expect(margin).toContain('{design ? (\n          <div className="fw-om-mg-lines">\n            <WithMessages namespaces={[MARGINS_NAMESPACE]}>\n              <MarginLines detail={detail} can={marginCan} />')
    expect(margin).not.toContain('owr.money.margin.counted')
  })
})

describe('words in en AND it', () => {
  it('every new key', () => {
    const keys = ['owr.money.notSettled', 'owr.money.stepsLeft_one', 'owr.money.stepsLeft_other', 'owr.money.settled', 'owr.money.nothingLeft', 'owr.money.addsUp', 'owr.money.plan.all', 'owr.money.plan.none', 'owr.money.plan.waits', 'owr.money.kv.priceMissing', 'owr.money.plan.split', 'owr.money.plan.when.BEFORE_SHIPPING', 'owr.money.plan.when.ON_DELIVERY', 'owr.money.plan.when.ON_INVOICE', 'owr.money.margin.noPrice', 'owr.money.margin.pct', 'owr.money.margin.target', 'owr.money.margin.floor', 'owr.money.margin.underTarget', 'owr.money.margin.underFloor'] // owr-s2-37a: 'owr.money.margin.counted' went with its fold
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
