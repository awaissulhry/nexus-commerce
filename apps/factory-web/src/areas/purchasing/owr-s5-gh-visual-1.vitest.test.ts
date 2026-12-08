import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { counted } from './requests/model'
import { documentsCell } from './suppliers/depth/model'

/**
 * owr-s5-gh-visual-1 (glitch hunt 2026-12-07, the visual review of BASE's crawler shots; lane S5's open purchasing rows). What the
 * shots showed, at 1440 and 390 px:
 *   V09-P17/P24 Requests to buy — "order-by day passe…", "The day to order by has …", "No supplier yet: open it a…", the header
 *               "Need date · o…"; "1 rolls".
 *   V09-P17 Suppliers — the Documents pill "2 valid · 0 expiring · 0 expired · 1 missing" on two lines and all red.
 *   V09-P18 Returns & claims — every cell of the one row cut, the lot number hidden ("SEED-LOT-…"), "Quantit…", "A…".
 *   V09-P20 Purchase orders — four rows read the same ("Seed Customer One …", "Confirmed, recorded in th…"); "New mes…"; a Draft's
 *           "What it blocks" blank; nine tiles with "Supplier replies" alone on a second row; at 390 "48 / h".
 *   V09-P21 a purchase order — "SEED-LEA-100 · Seed cow…", "grade A · 1.1–1.3 mm · one…", "confirmed 420 ft² for 13/11…".
 *   V09-P25 Purchasing settings at 390 — the lock of "Nobody approves their own request…" squeezed to a dot.
 *   V09-P27 Subcontract orders — "Balance open" blank on both rows.
 *   V09-P31 a supplier — "Next step: Nothing waiting." drawn as a link to nothing.
 *   V12-P17 a goods receipt — "SEED-LIN-W39 · Seed brand's own l…" while "Against the order" and Note were wide and empty.
 * No DOM here (environment node): classes, props and words are pinned in the source and the catalogues.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The column def's line. */
const columnLine = (text: string, colId: string): string => text.split('\n').find((line) => line.includes(`colId: '${colId}'`)) ?? ''
const words = (locale: 'it' | 'en', namespace: string) => createTranslator(locale, messagesFor(locale, [namespace])[namespace] ?? {})

describe('owr-s5-gh-visual-1 — the wrapping cell of the buying office', () => {
  it('a grown cell keeps 4 px off its rules; a first line that wraps and every second line of a grown cell wrap; a code stays whole', () => {
    const css = source('../_shared/buying/buying.css')
    expect(css).toMatch(/\.fw-by-cell\.fw-by-grow \{\n {2}padding-block: var\(--nds-space-4\);\n\}/)
    expect(css).toMatch(/\.fw-by-wrap,\n\.fw-by-grow > \.fw-by-cell-sub \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
    expect(css).toMatch(/\.fw-by-whole \{\n {2}white-space: nowrap;\n\}/)
    // The one-line kinds are as they were.
    expect(css).toMatch(/\.fw-by-ellipsis \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;\n\}/)
    expect(css).toMatch(/\.fw-by-cell-sub \{[^}]*white-space: nowrap;\n\}/)
  })
})

describe('owr-s5-gh-visual-1 — Requests to buy (V09-P17, V09-P24)', () => {
  it('the words wrap and the row grows; the Need date header wraps; the widths stay', () => {
    const view = source('./requests/view/RequestsView.tsx')
    for (const id of ['source', 'material', 'quantity', 'need', 'supplier', 'by', 'status']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    expect(columnLine(view, 'need')).toContain('wrapHeaderText: true, autoHeaderHeight: true')
    expect(columnLine(view, 'need')).toContain('minWidth: 140')
    expect(columnLine(view, 'status')).toContain('minWidth: 170')
    expect(view.match(/className="fw-by-cell fw-by-grow"/g)).toHaveLength(7)
    expect(view).not.toContain('{t(`uom.${data.uom}`)}')
  })

  it('one roll is "1 roll", two are "2 rolls"; every unit has its count words in both languages', () => {
    const en = words('en', 'purchasing-requests')
    const it_ = words('it', 'purchasing-requests')
    expect(counted(en, '1', 'ROLL', 'en')).toBe('1 roll')
    expect(counted(en, '2', 'ROLL', 'en')).toBe('2 rolls')
    expect(counted(en, '1', 'HIDE', 'en')).toBe('1 hide')
    expect(counted(en, '420', 'FT2', 'en')).toBe('420 ft²')
    expect(counted(it_, '1', 'ROLL', 'it')).toBe('1 rotolo')
    expect(counted(it_, '3', 'ROLL', 'it')).toBe('3 rotoli')
    expect(counted(it_, '1', 'PAIR', 'it')).toBe('1 paio')
    for (const locale of ['en', 'it'] as const) {
      const t = words(locale, 'purchasing-requests')
      for (const uom of UOMS) for (const count of [1, 2]) expect(counted(t, String(count), uom, locale), `${locale} ${uom} ${count}`).not.toContain('uomCount')
    }
  })
})

describe('owr-s5-gh-visual-1 — Suppliers: the Documents column (V09-P17)', () => {
  it('one pill per state the supplier has, each in its own tone; a state at 0 left out; the worst tone kept', () => {
    const cell = documentsCell({ partyId: 'p', code: 'C', valid: 2, expiring: 0, expired: 0, missing: 1 })
    expect(cell?.tone).toBe('danger')
    expect(cell?.parts.map((part) => part.tone)).toEqual(['success', 'danger'])
    const en = words('en', 'purchasing-suppliers-depth')
    const it_ = words('it', 'purchasing-suppliers-depth')
    expect(cell?.parts.map((part) => en(part.words.key, part.words.params))).toEqual(['2 valid', '1 missing'])
    expect(cell?.parts.map((part) => it_(part.words.key, part.words.params))).toEqual(['2 validi', '1 mancante'])
    const all = documentsCell({ partyId: 'p', code: 'C', valid: 1, expiring: 2, expired: 1, missing: 2 })
    expect(all?.parts.map((part) => en(part.words.key, part.words.params))).toEqual(['1 valid', '2 expiring', '1 expired', '2 missing'])
    expect(all?.parts.map((part) => it_(part.words.key, part.words.params))).toEqual(['1 valido', '2 in scadenza', '1 scaduto', '2 mancanti'])
    expect(documentsCell({ partyId: 'p', code: 'C', valid: 0, expiring: 0, expired: 0, missing: 0 })).toBeNull()
  })

  it('the pills wrap to a second line and the row grows', () => {
    expect(source('./suppliers/depth/depth.css')).toMatch(/\.fw-spd-docs-cell \{\n {2}display: inline-flex;\n {2}flex-wrap: wrap;/)
    const columns = source('./suppliers/list/columns.tsx')
    expect(columns).toContain('cell.parts.map((part) => (')
    expect(columns).toContain('autoHeight: true')
  })
})

describe('owr-s5-gh-visual-1 — Returns & claims (V09-P18)', () => {
  it('a whole lot code, the texts wrap, the Quantity and Value headers wrap, Age holds its words', () => {
    const view = source('./claims/list/view/ClaimsListView.tsx')
    expect(columnLine(view, 'lot')).toContain('minWidth: 150')
    expect(columnLine(view, 'number')).toContain('minWidth: 140')
    expect(columnLine(view, 'kind')).toContain('minWidth: 80')
    expect(columnLine(view, 'age')).toContain('minWidth: 90')
    for (const id of ['supplier', 'lot', 'material', 'reason', 'remedy']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    for (const id of ['quantity', 'value']) expect(columnLine(view, id), id).toContain('wrapHeaderText: true, autoHeaderHeight: true')
    expect(view).toContain('<Link className="fw-by-link fw-by-whole" href={`${model.prefix}/warehouse/lots/${lot.id}`}>')
  })
})

describe('owr-s5-gh-visual-1 — Purchase orders (V09-P20, V09-P21)', () => {
  it('the supplier, the answer and the dates wrap; "New messages" wraps its header; a Draft blocks "—"', () => {
    const view = source('./orders/list/view/OrdersListView.tsx')
    for (const id of ['supplier', 'confirmation', 'dates']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    expect(columnLine(view, 'supplier')).toContain('cellRenderer: SupplierCell')
    expect(columnLine(view, 'newMessages')).toContain('wrapHeaderText: true, autoHeaderHeight: true')
    expect(view).toContain("if (!CHASE_STATUSES.has(data.status)) return <span className=\"fw-by-cell-sub\">—</span>")
  })

  it('the nine tiles share one row at 1440; "48 h" never breaks at 390', () => {
    expect(source('./orders/list/view/OrdersListView.tsx')).toContain('<MetricStrip\n        minTileWidth={120}')
    for (const locale of ['en', 'it'] as const) expect(words(locale, 'buying')('po.tile.late'), locale).toMatch(/48 h$/)
  })

  it('a line: the material, the specs and the confirmed date wrap and the row grows', () => {
    const view = source('./orders/record/view/LinesTab.tsx')
    for (const id of ['material', 'specs', 'need']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    expect(columnLine(view, 'quantity')).not.toContain('autoHeight')
  })
})

describe('owr-s5-gh-visual-1 — settings, subcontracting, a supplier (V09-P25, V09-P27, V09-P31)', () => {
  it('the lock keeps its size beside a long sentence', () => {
    expect(source('./settings/settings.css')).toMatch(/\.fw-pus-locked > svg \{\n {2}flex: none;/)
  })

  it('an order with nothing of its kit out says "—" under Balance open', () => {
    expect(source('./subcontracting/list/view/SubcontractingView.tsx')).toContain('if (!entry) return <span className="fw-by-hint">—</span>')
  })

  it('"Nothing waiting." is words, every other next step a link to the documents', () => {
    expect(source('./suppliers/depth/view/NowDepth.tsx')).toContain("next.key === 'next.nothing' ? say(next) : <Link href={model.documentsHref}>{say(next)}</Link>")
  })
})

describe('owr-s5-gh-visual-1 — a goods receipt (V12-P17)', () => {
  it('the material takes the larger share of the free room and wraps on a narrow card', () => {
    const view = source('../warehouse/receipts/record/view/ReceiptRecordView.tsx')
    expect(columnLine(view, 'material')).toContain('minWidth: 220, flex: 2.4, autoHeight: true')
    expect(columnLine(view, 'difference')).toContain('minWidth: 260, flex: 1.2')
    expect(view).toContain('<span className="fw-by-cell fw-by-grow">\n          <span className="fw-by-wrap">\n            {data.item.code} · {data.item.name}')
  })
})
