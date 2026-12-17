import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { orderSubjectWith, orderTitleWith } from '../../../../lib/order-cells/order-title'
import { LIST_ROWS } from '../_demo/fixtures'
import type { OrderRow } from '../api'
import { NAMESPACE } from './sheet/model'
import { DesignPromised, QCardChips, QCardHead } from './sheet/parts'

/**
 * owr-s2-39b step 3 (look round 7 C-O10a; prototype rec.js ordersGrid `.qcards` + its Promised `td`, q-order.css:88) — the customer's Work tab:
 * Promised as plain text on the design's grid, and on a phone the design's qcard (picture · number · subject · promised · chips · ›) —
 * one link, no PO line, no Thread door, no row ⋯ on it. Written, not run here (Owner rule: checks at the end).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const view = read('./view/OrdersListView.tsx')
const t = createTranslator('en', messagesFor('en', ['orders']).orders!)
const s = createTranslator('en', messagesFor('en', [NAMESPACE])[NAMESPACE]!)
const html = (node: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const row = (over: Partial<OrderRow> = {}): OrderRow => ({ ...LIST_ROWS[0]!, production: undefined, daysLate: null, restricted: false, ...over })

describe('owr-s2-39b step 3 — Promised on the design grid is plain text', () => {
  it('the day in the text’s own colour, no door; no promise: a quiet "—"', () => {
    const day = renderToStaticMarkup(createElement(DesignPromised, { day: '18/12/2026' }))
    expect(day).toBe('<span class="fw-sheet-plainday">18/12/2026</span>')
    expect(day).not.toContain('<a ')
    expect(renderToStaticMarkup(createElement(DesignPromised, { day: null }))).toBe('<span class="fw-sheet-quiet">—</span>')
    expect(view).toContain('data ? design ? <DesignPromised day={data.promiseDate ? day(data.promiseDate) : null} /> : <SharedPromiseCell')
  })
})

describe('owr-s2-39b step 3 — the phone qcard as the design', () => {
  it('ONE link: the picture, the number in bold over "<subject> · promised <day>", the arrow', () => {
    const head = html(createElement(QCardHead, { href: '/w/demo/sales/orders/o-1', number: 'SEED-SO-0107', subject: 'Race suits 2027', promised: s('design.card.promised', { date: '18/12/2026' }), picture: createElement('span', { className: 'fw-rpic', children: 'pic' }) }))
    expect(head).toMatch(/^<a class="fw-sheet-qcard" href="\/w\/demo\/sales\/orders\/o-1">/)
    expect(head).toContain('<b>SEED-SO-0107</b><small>Race suits 2027 · promised 18/12/2026</small>')
    expect(head).toContain('lucide-chevron-right')
    expect(head.match(/<a /g)).toHaveLength(1)
    const none = html(createElement(QCardHead, { href: '/x', number: 'SEED-SO-0108', subject: 'New order', promised: null, picture: null }))
    expect(none).toContain('<small>New order</small>')
  })
  it('the subject by the ONE no-subject rule: none or spaces → "New order" (the title rule says the same)', () => {
    expect(orderSubjectWith(null, 'New order')).toBe('New order')
    expect(orderSubjectWith('   ', 'New order')).toBe('New order')
    expect(orderSubjectWith(' Race suits ', 'New order')).toBe('Race suits')
    expect(orderTitleWith('SO-1', '  ', 'New order')).toBe(`SO-1 · ${orderSubjectWith('  ', 'New order')}`)
  })
  it('the chips under the head: Late and Restricted (both, as the design’s qcard-c); nothing to say: nothing drawn', () => {
    expect(html(createElement(QCardChips, { row: row(), t, s }))).toBe('')
    const both = html(createElement(QCardChips, { row: row({ daysLate: 3, restricted: true }), t, s }))
    expect(both).toContain('class="fw-sheet-qcard-c"')
    expect(text(both)).toBe('Late Restricted')
    expect(both).toContain('data-flag="late"')
    expect(both).toContain('data-flag="restricted"')
  })
  it('the Work tab’s design card only: its own link (no hrefOf), no Thread door, no row ⋯, no PO line; the other hosts keep theirs', () => {
    expect(view).toContain('const qcard = workCard && !!model.preset?.design')
    expect(view).toContain("cards={{ fields: cardFields, ...(qcard ? {} : { hrefOf: (row: OrderRow) => orderHref(model.prefix, row) })")
    expect(view).toContain("['picture', 'customer', 'subject', 'status', 'brand', 'promised', 'urgency', 'customerUrgency', 'madeToMeasure', 'newMessages', 'actions'].map((id) => [id, hidden])") // N12: the ⋯ is actionsColumn's 'actions'
    expect(view).toContain('actions?.onCardThread && !qcard ?')
    const block = view.slice(view.indexOf('if (qcard) {'), view.indexOf("const where = (row: OrderRow, half: 'chips' | 'pieces')"))
    expect(block).toContain('size="cell"')
    expect(block).not.toContain('onOpen=')
    expect(block).not.toContain('list.customerRef')
  })
  it('the parts take tokens only; the chips stand 46 px in (the 36 px picture and its 10 px gap), as q-order.css:88', () => {
    const css = read('./sheet/chips.css')
    const part = css.slice(css.indexOf('owr-s2-39b step 3'), css.indexOf('end owr-s2-39b step 3'))
    expect(part).toMatch(/\.fw-sheet-qcard-c \{[^}]*padding-left: 46px;/)
    expect(part).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
  it('every new word in English and Italian', () => {
    for (const locale of LOCALES) expect(CATALOGUE[locale][NAMESPACE]?.['design.card.promised'], locale).toContain('{date}')
  })
})
