import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../lib/record-thread/parts/testing'
import { designScreen as linesScreen } from '../../../lib/order-lines/fixtures'
import { DESIGN_COLUMN_PX, gridStyleOf, OrderLinesTable, type OrderLinesModel } from '../../../lib/order-lines/view/OrderLinesTable'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import type { OrderRecord } from './api'
import { mayAskChangeOf, orderBandOf, type OrderBandFacts } from './band'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { approvalKindOf } from './order-tasks'
import { AskChangeBody } from './view/AskChangeWindow'

/**
 * owr-s2-36 — look round 6 fixes, part 1, the portal order page (Bianca). Written, not run (Owner rule: checks at the end).
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const FACTS: OrderBandFacts = { ask: { held: null } }
const bandOf = (status: OrderRecord['order']['status'], over: Partial<OrderRecord['order']> = {}) =>
  orderBandOf({ words: orderWords('en'), record: orderRecord({ status, ...over }), prefix: PREFIX, facts: FACTS })

// ---- step 4: C-P3 — a SENT order has no "Ask for a change…" (P/rec.js:79 portal primary; :603 the All changes foot) -------------------
describe('owr-s2-36 step 4 — C-P3: "Ask for a change…" only once the factory confirmed the order', () => {
  it('confirmed, in production, ready (and partly shipped: pieces still at the factory) ask; Sent, shipped, delivered, cancelled do not', () => {
    const asks = CUSTOMER_ORDER_STATUSES.filter((status) => mayAskChangeOf(status))
    expect(asks).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
    expect(mayAskChangeOf('REQUESTED')).toBe(false)
  })

  it('Your order 8 (Sent, office-typed): no primary in the band at all — no "Ask for a change…", and no "Take it back" (no take-back exists)', () => {
    const band = bandOf('REQUESTED', { subject: null })
    expect(band.actions).toEqual([])
    expect(band.title).toBe('Your order 11 · New order')
    expect(bandOf('CONFIRMED').actions?.map((action) => action.id)).toEqual(['ask'])
  })

  it('the All changes window\'s "Ask for a change…" foot follows the SAME rule (never on a Sent order)', () => {
    expect(src('./OrderPage.tsx')).toContain('ask: mayAsk && !preview && record !== null && mayAskChangeOf(record.order.status)')
    expect(src('./band.ts')).toContain('const open = mayAskChangeOf(order.status)')
  })
})

// ---- step 5: the portal's small items — "your turn", M-109's "agreed", S2-5's section heads -------------------------------------------
describe('owr-s2-36 step 5 — "your turn" is the design\'s flag (P/rec.js:531 `flag t-blue`, P/v2.css:78)', () => {
  it('both rows that wait for you mark it with the bordered blue pill; the CSS draws the rule in DS tokens', () => {
    const cards = src('./view/overview/LookCards.tsx')
    expect(cards.match(/<Pill tone="info" className="fw-pord-flag-blue">\{t\('look\.asks\.yourTurn'\)\}<\/Pill>/g)).toHaveLength(2)
    expect(cards).not.toContain("<Pill tone=\"info\">{t('look.asks.yourTurn')}</Pill>")
    const css = src('./view/overview/look.css')
    expect(css).toContain('box-shadow: inset 0 0 0 1px var(--nds-grid-tone-blue-rule);')
    expect(css).toContain('font-weight: var(--nds-font-weight-bold);')
  })
})

describe('owr-s2-36 step 5 — M-109: "€ 560 agreed", the chip inline after the price (P/rec.js:68, :373 `.ptag`)', () => {
  const base = linesScreen.cases[0]!.model
  const confirmed: OrderLinesModel = { ...base, mode: 'confirmed', columns: [], layout: 'record', prices: { currency: 'EUR', edit: false, factory: true, byLine: { 'l-1': { list: '560.00', own: null }, 'l-2': { list: null, own: null }, 'l-3': { list: null, own: null } } } }
  const draw = (model: OrderLinesModel) => render(createElement(OrderLinesTable, { model, actions: {} }))

  it('with the opt-in `designFace` (the portal order page): ONE line — the price, then the small grey chip "agreed"', () => {
    const html = draw({ ...confirmed, designFace: true })
    expect(html).toMatch(/<span class="fw-ol-price is-inline"><span>[^<]*560[^<]*<\/span><span class="fw-ol-ptag">agreed<\/span><\/span>/)
    expect(html).not.toContain('class="fw-ol-hint is-ok">agreed<')
  })

  it('without it (the other hosts): today\'s face — the words under the price; no tag where the host says it cannot tell', () => {
    const html = draw(confirmed)
    expect(html).toContain('class="fw-ol-hint is-ok">agreed<')
    expect(html).not.toContain('fw-ol-ptag')
    expect(draw({ ...confirmed, designFace: true, prices: { ...confirmed.prices!, agreedTag: false } })).not.toContain('fw-ol-ptag')
  })

  it('the portal order page opts in; the CSS keeps the two on one line in the design\'s chip', () => {
    expect(src('./view/LinesTab.tsx')).toContain('designFace: true,')
    const css = src('../../../lib/order-lines/order-lines.css')
    expect(css).toContain('.fw-ol-price.is-inline { flex-direction: row; align-items: center; gap: var(--nds-space-6); }')
    expect(css).toContain('.fw-ol-ptag { display: inline-flex;')
  })
})

describe('owr-s2-36 step 5 — S2-5: the New order window\'s section heads bold and dark (P/v2.css:1256-1257, :882)', () => {
  it('the heads 15 px bold strong, "No line yet…" in the body\'s size, the cards 12 / 14 px as `.cmp-sec`, no empty files box', () => {
    const css = src('../../../lib/order-draft/order-draft.css')
    expect(css).toContain('.fw-odw-body .fw-od-parthead .fw-od-h2 { font-size: var(--nds-font-size-md); font-weight: var(--nds-font-weight-bold); color: var(--nds-text-strong); }')
    expect(css).toContain('.fw-odw-body .fw-ol-none { font-size: var(--nds-font-size-md); color: var(--nds-text-2); }')
    expect(css).toContain('.fw-odw-body .nds-card.pad { padding: var(--nds-space-12) var(--nds-space-14); }')
    expect(css).toContain('.fw-odw-body .fw-od-files:empty { display: none; }')
  })
})

// ---- step 6: the order page's tasks on the server's own number (owr-s3-21 § 4); the approval's kind from its label's head only ---------
describe('owr-s2-36 step 6 — the order page\'s approval rows: `yours` names the order; the kind\'s name heads the label', () => {
  const href = `${PREFIX}/open/ApprovalRequest/0190f0e2-1830-7000-8000-000000000911#task:k`
  it('approvalKindOf: the domain\'s ONE name of the kind (either language) at the head of an approval\'s label; nothing else', () => {
    expect(approvalKindOf({ href, record: 'Revised order · #11 · revision 1' })).toBe('REVISED_ORDER')
    expect(approvalKindOf({ href, record: 'Ordine modificato · #11 · revisione 1' })).toBe('REVISED_ORDER')
    expect(approvalKindOf({ href, record: '#11 · revision 1' })).toBeNull()
    expect(approvalKindOf({ href: `${PREFIX}/open/SalesOrder/0190f0e2-1830-7000-8000-000000000912`, record: 'Revised order · #11' })).toBeNull()
  })

  it('the work-around is not imported any more; the order\'s number comes from Home\'s ONE task words (yours)', () => {
    const tasks = src('./order-tasks.ts')
    expect(tasks).not.toContain('approvalLabelOf')
    expect(tasks).toContain('approval: approvalKindOf(task)')
  })
})

// ---- the S2 lead's extra (b): M-40 / M-7 / M-47 — the banknote, dd/mm, What you pay under Next dates, facts two by two, the Ask window --
describe('owr-s2-36 (b) — the portal Overview, All changes and Ask for a change as the design', () => {
  it('the deposit row and What you pay carry the design\'s `bank` sprite — the banknote, never the bank building', () => {
    const cards = src('./view/overview/LookCards.tsx')
    expect(cards).toContain('deposit: <Banknote size={16} aria-hidden />,')
    expect(cards).toContain("icon={<Banknote size={16} aria-hidden /> /* owr-s2-36: P/rec.js:114 `icon:'bank'` = the banknote sprite */}")
    expect(cards).not.toContain('Landmark')
  })

  it('Order facts two by two at every width; What you pay on the LEFT under Next dates (P/rec.js:118, :120)', () => {
    expect(src('./view/overview/LookCards.tsx')).toContain('<KeyValues rows={rows} two />')
    const tab = src('./view/OverviewTab.tsx')
    const left = tab.slice(tab.indexOf('<Flow>'), tab.indexOf('</div>', tab.indexOf('<Flow>')))
    expect(left).toContain('<DatesLook')
    expect(left).toContain('<PayLook')
    expect(left.indexOf('<DatesLook')).toBeLessThan(left.indexOf('<PayLook'))
  })

  it('the factory\'s confirmation in the design\'s dd/mm (the day only: the read has no time of day)', () => {
    expect(src('./view/AsksChangesWindow.tsx')).toContain("date: ddmmOf((model.record.milestones.find((step) => step.key === 'CONFIRMED')?.date ?? order.orderDate).slice(0, 10), locale)")
  })

  it('Ask for a change: "Change a line" with the columns icon; the cards\' titles bold in the body\'s dark text (both windows\' cards)', () => {
    const html = render(createElement(AskChangeBody, { model: { open: true, subtitle: 'Your order 14 · Race suits 2027', sheetHref: `${PREFIX}/orders`, askHeld: null, cancelHeld: null }, actions: { onClose: () => undefined } }))
    const line = html.slice(html.indexOf('data-choice="line"'), html.indexOf('data-choice="question"'))
    expect(line).toContain('lucide-columns3')
    expect(line).not.toContain('lucide-kanban')
    expect(src('../../../lib/order-claim/claim-window.css')).toContain('.fw-pord-choice-t > b { font-weight: var(--nds-font-weight-bold); color: var(--nds-text); }')
  })
})

// ---- the S2 lead's extra (c): M-109 — the design face's Line total bold and the columns at the design's widths (P/rec.js:364, :373) ----
describe('owr-s2-36 (c) — M-109: the Line total bold, Sizes twice as wide as Pieces (the design\'s COLW)', () => {
  const base = linesScreen.cases[0]!.model
  const confirmed: OrderLinesModel = { ...base, mode: 'confirmed', columns: [], layout: 'record', prices: { currency: 'EUR', edit: false, factory: true, byLine: { 'l-1': { list: '560.00', own: null }, 'l-2': { list: null, own: null }, 'l-3': { list: null, own: null } } } }
  const draw = (model: OrderLinesModel) => render(createElement(OrderLinesTable, { model, actions: {} }))

  it('the design face: each column at least its design width, sharing the room in the design\'s proportions; the total bold', () => {
    expect(DESIGN_COLUMN_PX).toEqual({ model: 180, sizes: 150, pieces: 72, material: 150, own: 128, factory: 124, lineTotal: 92, price: 112 })
    const html = draw({ ...confirmed, designFace: true })
    // Line · Sizes · Pieces · Material · Factory price · Line total · Your price
    expect(html).toContain('--fw-ol-template:2.75rem minmax(11.25rem, 180fr) minmax(9.375rem, 150fr) minmax(4.5rem, 72fr) minmax(9.375rem, 150fr) minmax(7.75rem, 124fr) minmax(5.75rem, 92fr) minmax(7rem, 112fr) 5rem')
    expect(html).toContain('class="fw-ol-linetotal"')
    expect(src('../../../lib/order-lines/order-lines.css')).toContain('.fw-ol-linetotal { font-weight: var(--nds-font-weight-bold); }')
  })

  it('without it (the other hosts): today\'s least widths and shares (the model 2, the rest 1), the total in the regular weight', () => {
    const html = draw(confirmed)
    expect(html).toContain('minmax(11rem, 2fr) minmax(7.5rem, 1fr) minmax(7.5rem, 1fr) minmax(10.5rem, 1fr)')
    expect(html).not.toContain('fw-ol-linetotal')
    expect(gridStyleOf([{ min: 11 }, { min: 7.5, share: 3 }])).toMatchObject({ '--fw-ol-template': '2.75rem minmax(11rem, 2fr) minmax(7.5rem, 3fr) 5rem' })
  })

  it('kept: a line that holds a note shows its notes row at first — the design\'s own rule (P/rec.js:369 `open = … || it.note`)', () => {
    expect(src('../../../lib/order-lines/view/OrderLinesTable.tsx')).toContain('open: (row) => notesShown[row.id] ?? Boolean(row.note),')
  })
})
