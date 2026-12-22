import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { QuoteWarning, QuoteWarnings } from './quotes/record/lines-depth/api'
import { DEPTH_NS } from './quotes/record/lines-depth/model'
import { WarningsSection, type WarningsModel } from './quotes/record/lines-depth/view/WarningsSection'

/**
 * gh-s1-walk (glitch hunt 12-07, S5's end-to-end walk on the look copy, research-S5.md § End-to-end walk, rows E1–E6, lane S1's): what
 * each fix promises.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(read(`../../../messages/${locale}/${file}.json`)) as Record<string, unknown>
const at = (tree: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), tree)

describe('E3: the bulk buttons count in the plural only past one', () => {
  it('go.makeOrders / newLink / markLost have _one and _other, and no plain key (the plain key would win)', () => {
    for (const locale of ['en', 'it'] as const) {
      const go = at(words(locale, 'before-order'), 'acts.go') as Record<string, string>
      for (const key of ['makeOrders', 'newLink', 'markLost']) {
        expect(go[key], `${locale} ${key}`).toBeUndefined()
        expect(go[`${key}_one`], `${locale} ${key}_one`).toContain('{count}')
        expect(go[`${key}_other`], `${locale} ${key}_other`).toContain('{count}')
      }
    }
    const en = at(words('en', 'before-order'), 'acts.go') as Record<string, string>
    expect(en.makeOrders_one).toBe('Make {count} order')
    expect(en.newLink_one).toBe('Send {count} new link')
    const it = at(words('it', 'before-order'), 'acts.go') as Record<string, string>
    expect(it.makeOrders_one).toBe('Crea {count} ordine')
    expect(it.markLost_one).toBe('Segna {count} come persa')
  })
})

describe('E4: the quotes list shows the order once it is made', () => {
  it('"Where it is" and ⋯ redraw on every new read of their row (their value alone — the status — does not change)', () => {
    const view = read('./quotes/list/view/QuotesListView.tsx')
    expect(view).toContain('const REDRAW_ON_NEW_ROW = Object.freeze({ equals: (): boolean => false })')
    expect(view.match(/\{ colId: 'status', headerName: t\('list\.col\.where'\), field: 'status', \.\.\.REDRAW_ON_NEW_ROW,/g)).toHaveLength(2)
    // N12: the ⋯ is the design system's actionsColumn, one const for both shapes, and still redraws on every new read.
    expect(view).toMatch(/const moreColumn: ColDef<QuoteListRow> = \{\n\s+\.\.\.actionsColumn<QuoteListRow>\(\{[\s\S]*?\n\s+\}\),\n\s+\.\.\.REDRAW_ON_NEW_ROW,\n\s+\}/)
    expect(view.match(/^\s+moreColumn,$/gm)).toHaveLength(2)
  })
})

describe('E5: a confirmed order with no promise never says "Set when the order is confirmed"', () => {
  it('the office card: "Set when…" only before the confirm; after it "Not set yet" and the door to Change the promise…', () => {
    const card = read('./orders/record/view/overview/DatesCard.tsx')
    expect(card).toContain(") : order.status === 'PENDING_APPROVAL' ? (\n                  <span className=\"fw-so-hint\">{f('lm.draft.promisedLater')}</span>")
    expect(card).toContain("<span className=\"fw-so-hint\">{f('lm.draft.notPromised')}</span>")
    expect(card).toContain("{!promiseWait /* the order's state and the reader's right (promiseHeld) */ ? (")
    expect(card).toContain("{f('owr.promise.door')}")
    expect(at(words('en', 'order-record-flow'), 'lm.draft.notPromised')).toBe('Not set yet')
    expect(at(words('it', 'order-record-flow'), 'lm.draft.notPromised')).toBe('Non ancora fissata')
  })

  it('the portal card: "Set when…" only while the order is REQUESTED; a confirmed order says the factory has not set it yet', () => {
    expect(read('../../portal/customer/orders/view/overview/LookCards.tsx')).toContain("t(model.confirmed ? 'look.dates.notSetYet' : 'look.dates.setOnConfirm')")
    expect(read('../../portal/customer/orders/view/OverviewTab.tsx')).toContain("confirmed: order.status !== 'REQUESTED'")
    expect(read('../../portal/customer/orders/view/RequestTabs.tsx')).toContain('confirmed: false,')
    expect(at(words('en', 'portal-orders'), 'look.dates.notSetYet')).toBe('The factory has not set it yet')
    expect(at(words('it', 'portal-orders'), 'look.dates.notSetYet')).toBe('La fabbrica non l’ha ancora fissata')
  })
})

describe('E6: the design-help row says what is true whoever asked', () => {
  it('the customer\'s "ask for help" and the office\'s "Give the graphics to the designer" both read the same true words', () => {
    expect(at(words('en', 'orders'), 'waits.row.designHelp')).toBe('The designer helps with the graphics')
    expect(at(words('it', 'orders'), 'waits.row.designHelp')).toBe('Il designer aiuta con la grafica')
  })
})

describe('E1: the Approval tab never tells a reader without prices "You can send it"', () => {
  it('the rule-check line takes the Send button\'s own hold (pricedSendHeld)', () => {
    expect(read('./quotes/record/view/ApprovalTab.tsx')).toContain("t(pricedSendHeld(model.grains) ? 'approval.rules.noneNoPrices' : 'approval.rules.none')")
    expect(at(words('en', 'sales'), 'approval.rules.noneNoPrices')).toBe('No rule needs an approval. It shows prices: someone who sees prices sends it.')
    expect(at(words('it', 'sales'), 'approval.rules.noneNoPrices')).not.toContain('Puoi inviarlo')
  })
})

describe('E2: a sent revision offers no "Fix"', () => {
  const warning: QuoteWarning = {
    code: 'BELOW_MINIMUM',
    severity: 'WARNING',
    source: 'LINE_RULE',
    check: 'minimums',
    message: 'Line 10 is under a minimum.',
    lineIds: ['line-1'],
    seqs: [10],
    open: null,
    details: null,
  } as QuoteWarning
  const draw = (over: Partial<WarningsModel>) => {
    const value: QuoteWarnings = { quoteId: 'q-1', versionId: 'v-1', revision: 1, counts: { blocks: 0, warnings: 1, info: 0 }, warnings: [warning] }
    const model: WarningsModel = { state: { status: 'ready', value }, prefix: '/w/DEMO', lineBase: '/w/DEMO/sales/quotes/q-1?tab=lines&line=', price: false, ...over }
    return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DEPTH_NS, 'sales']) }, createElement(WarningsSection, { model })))
  }

  it('a draft the reader manages: Fix; a revision that cannot change: Open (the line, to read)', () => {
    expect(draw({ editable: true })).toContain('>Fix<')
    const sent = draw({ editable: false })
    expect(sent).not.toContain('>Fix<')
    expect(sent).toContain('>Open<')
    expect(sent).toContain('href="/w/DEMO/sales/quotes/q-1?tab=lines&amp;line=line-1"')
    expect(read('./quotes/record/lines-depth/use-depth.tsx')).toContain('prefix, lineBase, editable /* gh-s1-walk (E2) */, price: grains.price')
  })
})
