import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../record-thread/parts/testing'
import { designScreen, ROWS } from './fixtures'
import { groupRowsOf, OrderLinesTable, type LinesGroup, type OrderLinesModel } from './view/OrderLinesTable'

/**
 * owr-s2-27b step 1 — the ONE lines table's opt-in GROUPED face (the office's SENT order page as the design: prototype rec.js linesTab, ONE
 * card per kind + material) and the office's money (Unit price · Line total, no Your price, no "agreed" tag it cannot know). The portal's
 * default face does not change: no `groups`, no flag — ONE table, its foot, its Your price, its "agreed".
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const base = designScreen.cases[0]!.model
const ACTS = { onTakeOut: () => undefined, onAdd: () => undefined, onModel: () => undefined, onMaterial: () => undefined, onSizes: () => undefined, onDropPending: () => undefined, onPutBack: () => undefined, onCopy: () => undefined }
const GROUPS: LinesGroup[] = [
  { key: 'suit|Cowhide black', rowIds: ['l-1'] },
  { key: 'rest|', rowIds: ['l-2', 'l-3'] },
]
const card = (group: LinesGroup, lines: ReactNode) => createElement('article', { 'data-group': group.key }, lines)
const table = (over: Partial<OrderLinesModel>, withCard = true, locale: 'en' | 'it' = 'en') =>
  render(createElement(OrderLinesTable, { model: { ...base, prices: null, columns: [], ...over }, actions: ACTS, ...(withCard ? { card } : {}) }), locale)
/** The html of one group's card (by its key), up to the next card. */
const cardHtml = (html: string, key: string) => {
  const from = html.indexOf(`data-group="${key}"`)
  const next = html.indexOf('data-group="', from + 12)
  return html.slice(from, next === -1 ? undefined : next)
}

describe('the portal’s default face is unchanged (no groups, no money flag)', () => {
  it('ONE grid, its foot with "Add a line", no grouped class; a draft keeps its Copy and its Put it back', () => {
    const html = table({ removed: [{ id: 'l-9', seq: 4, words: 'Made-up gloves', removedAt: '2026-11-28T09:00:00Z' }] }, false)
    expect(html.match(/role="grid"/g)?.length).toBe(1)
    expect(html).not.toContain('is-grouped')
    expect(html).toContain('fw-ol-foot')
    expect(textOf(html)).toContain('Add a line')
    expect(html).toContain('Copy line 1')
    expect(textOf(html)).toContain('Put it back')
  })
  it('money as before: Factory price · Line total · Your price, and the "agreed" tag', () => {
    const html = table({ prices: { ...base.prices!, factory: true }, layout: 'record', door: 'portal' }, false)
    const text = textOf(html)
    for (const head of ['Factory price', 'Line total', 'Your price']) expect(text, head).toContain(head)
    expect(text).toContain('agreed')
  })
})

describe('the grouped face (owr-s2-27b): ONE card per group, the table’s rules over every line', () => {
  it('each group in the host’s card, its own grid; no foot (the host’s answer line holds "Add a line")', () => {
    const html = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', groups: GROUPS })
    expect(html).toContain('fw-ol fw-ol-wide is-grouped')
    expect(html.match(/data-group="/g)?.length).toBe(2)
    expect(html.match(/role="grid"/g)?.length).toBe(2)
    expect(cardHtml(html, 'suit|Cowhide black')).toContain('id="line-l-1"')
    expect(cardHtml(html, 'suit|Cowhide black')).not.toContain('id="line-l-2"')
    expect(cardHtml(html, 'rest|')).toContain('id="line-l-2"')
    expect(cardHtml(html, 'rest|')).toContain('id="line-l-3"')
    expect(html).not.toContain('fw-ol-foot')
    expect(textOf(html)).not.toContain('Add a line')
  })
  it('take-out counts the ORDER’s lines: a card with one line still takes it out while the order has more; never the last line', () => {
    const html = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', groups: GROUPS })
    expect(cardHtml(html, 'suit|Cowhide black')).toContain('aria-label="Take line 1 out"')
    const one = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', rows: ROWS.slice(0, 1), groups: [GROUPS[0]!] })
    expect(one).not.toContain('Take line 1 out')
    expect(one).not.toContain('Copy line 1')
  })
  it('the new line "Add a line" drew goes in the LAST card; a reader’s sent order reads with the mode line above the cards', () => {
    const html = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', groups: GROUPS, pending: true })
    expect(cardHtml(html, 'suit|Cowhide black')).not.toContain('id="line-new"')
    expect(cardHtml(html, 'rest|')).toContain('id="line-new"')
    const reader = table({ mode: 'sent', door: 'office', layout: 'record', groups: GROUPS })
    expect(textOf(reader)).toContain('Sent by the customer: it reads until you confirm it or the customer takes it back.')
    expect(reader).not.toContain('Take line 1 out')
  })
  it('a narrow room: one small card a line, inside each group’s card', () => {
    const html = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', groups: GROUPS, room: 'narrow' })
    expect(html).toContain('fw-ol fw-ol-narrow is-grouped')
    expect(cardHtml(html, 'rest|').match(/<li class="fw-ol-card/g)?.length).toBe(2)
  })
  it('a line no group names goes in the last group (never lost); no group: the lines as one', () => {
    const rows = groupRowsOf(ROWS, [{ key: 'a', rowIds: ['l-2'] }, { key: 'b', rowIds: ['l-1'] }])
    expect(rows.map((group) => group.map((row) => row.id))).toEqual([['l-2'], ['l-1', 'l-3']])
    const none = table({ mode: 'sent', sentAdds: true, door: 'office', rows: [], groups: [] })
    expect(textOf(none)).toContain('No line yet.')
  })
  it('the CSS: the cards keep the page’s gap', () => {
    expect(read('./order-lines.css')).toContain('.fw-ol.is-grouped { gap: var(--nds-space-14); }')
  })
})

describe('the office’s money on the order page (prototype rec.js linesTab: Unit price · Line total)', () => {
  const prices = { ...base.prices!, edit: false, factory: true, ownPrice: false, agreedTag: false }
  it('Unit price and Line total, no Your price, no "agreed" (the read cannot tell an agreed price from one typed by hand)', () => {
    const html = table({ mode: 'sent', sentAdds: true, door: 'office', layout: 'record', groups: GROUPS, prices })
    const text = textOf(html)
    expect(text).toContain('Unit price')
    expect(text).toContain('Line total')
    expect(text).not.toContain('Your price')
    expect(text).not.toMatch(/\bPrice\b/)
    expect(text).not.toContain('agreed')
    expect(text).toContain('€ 45') // line 1's price; its line total 45 × 3 pieces (the page's money words)
    expect(text).toContain('€ 135')
    expect(text).toContain('no list price yet')
  })
  it('the word in English and Italian; the portal keeps "Factory price"', () => {
    for (const [locale, word] of [['en', 'Unit price'], ['it', 'Prezzo unitario']] as const) {
      const lines = JSON.parse(read(`../../../messages/${locale}/order-lines.json`)) as { office: { col: Record<string, string> }; col: Record<string, string> }
      expect(lines.office.col['factory'], locale).toBe(word)
      expect(lines.col['factory'], locale).toBeTruthy()
    }
    expect(textOf(table({ mode: 'sent', door: 'portal', layout: 'record', prices: { ...prices } }, false))).toContain('Factory price')
  })
})
