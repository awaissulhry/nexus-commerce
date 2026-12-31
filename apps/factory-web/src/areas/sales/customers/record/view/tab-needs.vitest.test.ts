import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { NeedTabLabel } from './CustomerBandParts'

/**
 * owr-s2-29 (look round 3, C-O9 tabs; prototype rec.js:187 custTabsOf, :22 recTabs, v2.css:115 `.tab .n`, q-order.css:25 `.qdot`) — the
 * customer's tabs as the design: "Incoming & price asks" (was "Quotes & incoming"); a count that needs you is a chip of the design's tone
 * after the words (Work red "Late or a problem", Incoming blue "Your turn", People yellow), Terms & requirements a red dot while on hold;
 * no small icon before the words; a count that needs nothing stays the DS grey pill.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-29 — the customer tabs: the design\'s names and its toned counts', () => {
  it('a count that needs you: the words, then the count as a chip of the tone, the hint on the tab; no count: the small dot with its words', () => {
    const chip = renderToStaticMarkup(createElement(NeedTabLabel, { label: 'Work', count: 3, tone: 'red', tip: 'Late or a problem' }))
    expect(chip).toContain('title="Late or a problem"')
    expect(chip).toMatch(/Work<span class="fw-cub-tabn is-red" aria-label="3 · Late or a problem">3<\/span>/)
    const dot = renderToStaticMarkup(createElement(NeedTabLabel, { label: 'Terms & requirements', count: null, tone: 'red', tip: 'On hold' }))
    expect(dot).toContain('<i class="fw-cub-tabdot is-red" role="img" aria-label="On hold"></i>')
    expect(dot).not.toContain('fw-cub-tabn')
  })

  it('the view: the tones per tab, no CircleAlert icon, the DS count for a count that needs nothing', () => {
    const view = read('./CustomerRecordView.tsx')
    expect(view).not.toContain('CircleAlert')
    expect(view).toContain("id === 'work' && workCount?.attention")
    expect(view).toContain("? { tone: 'red', tip: t('customers.tabNeed.late') }")
    expect(view).toContain("? { tone: 'yellow', tip: t('customers.tabNeed.check') }")
    expect(view).toContain("id === 'terms' && onHold === true")
    expect(view).toContain("? { tone: 'red', tip: t('customers.tabNeed.onHold') }")
    expect(view.replace(/\s+/g, ' ')).toContain('...(need ? { label: <NeedTabLabel label={label} count={count ?? null} tone={need.tone} tip={need.tip} /> } : numbersCome && count == null && NUMBERED.has(id) ?')
    // Until a number is read for the first time its place is there, unseen: the tabs beside it stay where they are.
    expect(view).toContain('<span className="nds-tab-count" style={{ visibility: \'hidden\' }} aria-hidden>0</span></> }')
    const css = read('./customer-band.css')
    for (const rule of ['.fw-cub-tabn.is-red', '.fw-cub-tabn.is-blue', '.fw-cub-tabn.is-yellow', '.fw-cub-tabdot.is-red']) expect(css, rule).toContain(rule)
    expect(css).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i) // tokens only
  })

  it('the words in en and it: the tab "Incoming & price asks" and the four hints', () => {
    const en = CATALOGUE.en.parties as Record<string, string>
    const it_ = CATALOGUE.it.parties as Record<string, string>
    expect(en['customers.tab.quotes']).toBe('Incoming & price asks')
    expect(it_['customers.tab.quotes']).toBe('In arrivo e richieste di prezzo')
    expect([en['customers.tabNeed.late'], en['customers.tabNeed.yourTurn'], en['customers.tabNeed.onHold']]).toEqual(['Late or a problem', 'Your turn', 'On hold'])
    for (const locale of LOCALES) for (const key of ['late', 'yourTurn', 'check', 'onHold']) expect((CATALOGUE[locale].parties as Record<string, string>)[`customers.tabNeed.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

// ---- owr-s2-32 step 3b (look r3b / C-O9; prototype rec.js:59 the Money tab: `P.notices.length || null`, yellow, "The customer says it paid") ----
describe('owr-s2-32 step 3b — the customer\'s Money tab counts only "the customer says it paid"', () => {
  it('the count is the board\'s open "I paid" notices, yellow with the design\'s words; none or not read: no count at all', () => {
    const view = read('./CustomerRecordView.tsx')
    expect(view).toContain('const moneyCount = saysPaid !== null && saysPaid > 0 ? saysPaid : undefined')
    expect(view).toContain("? { tone: 'yellow', tip: t('customers.tabNeed.saysPaid') } // owr-s2-32 step 3b")
    expect(view).not.toMatch(/moneyBadgeOf|pagePartsOf|companyToday/)
    const record = read('../CustomerRecord.tsx')
    expect(record).toContain("saysPaid={work.reads.board.status === 'ready' ? (work.reads.board.value.saysPaid ?? null) : null")
    for (const locale of LOCALES) expect((CATALOGUE[locale].parties as Record<string, string>)['customers.tabNeed.saysPaid'], locale).toBeTruthy()
    expect((CATALOGUE.en.parties as Record<string, string>)['customers.tabNeed.saysPaid']).toBe('The customer says it paid')
    const chip = renderToStaticMarkup(createElement(NeedTabLabel, { label: 'Money', count: 2, tone: 'yellow', tip: 'The customer says it paid' }))
    expect(chip).toMatch(/Money<span class="fw-cub-tabn is-yellow" aria-label="2 · The customer says it paid">2<\/span>/)
  })
  it('the board says it (one count of the OPEN notices under the view, never an amount); an older answer has none', () => {
    const api = read('../../../orders/api.ts')
    expect(api).toContain('saysPaid: z.number().optional(),')
  })
})
