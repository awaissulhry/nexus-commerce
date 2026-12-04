import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render } from '../../../lib/record-thread/parts/testing'
import { designScreen as linesScreen } from '../../../lib/order-lines/fixtures'
import { OrderLinesTable, type OrderLinesModel } from '../../../lib/order-lines/view/OrderLinesTable'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { orderRecord, orderWords, PREFIX, productionReadOf, withMockups } from './design-data'
import { overviewOf } from './overview/model'
import { orderTasksOf, type FrameTask, type OrderTask } from './order-tasks'
import { waitRowsOf } from './view/OverviewTab'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { askMaterialPicked, askNoteOf, asksInOrder, askSizesTyped, askTyped, MATERIAL_NOW, NO_ASKS, orderLinePricesOf, orderLineRowsOf, undoAsk } from './order-lines'
import type { ChangeRules } from './api'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s2-31 (look round 5, LF2/look/S2.md § "Real-side round 5" › "Next PR — S2's" items 5, 6, 7) — the portal order page's windows and
 * tabs as the prototype draws them: the "I paid" window (M-53; P/rec.js moneyModal 'opaid'), the Lines tab (M-109; P/rec.js linesTab),
 * the Overview's Asks & changes, the All changes window and the Ask for a change window (M-7 / M-47 / M-40; P/rec.js changesWindow,
 * waitingOf, P/app.js askchg). Made-up data only. Written, run through heavy.sh with the touched folders.
 */

// ── M-53: "I paid: tell the factory" ───────────────────────────────────────────────────────────────────────────────────────────────
describe('M-53 — "I paid": ONE grey box of three figures, the choice cards, five How pills (P/rec.js moneyModal opaid)', () => {
  const tab = read('./view/MoneyTab.tsx')
  const notice = tab.slice(tab.indexOf('function NoticeWindow('))
  const css = read('./view/order-tabs.css')

  it('the three figures sit in ONE box of three columns (Still to pay red), not three tiles', () => {
    expect(notice).toContain('<div className="fw-pord-money" role="group"')
    expect(notice.match(/className="fw-pord-money-k"/g)).toHaveLength(3)
    expect(notice).toContain('<div className="is-owe">')
    expect(notice).not.toContain('<MetricStrip')
    expect(css).toContain('.fw-pord-money { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));')
    expect(css).toContain('.fw-pord-money .is-owe .fw-pord-money-v { color: var(--nds-danger-text); }')
    // the design's `.cc-money.three` keeps three columns on a phone: no phone rule changes them
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).not.toContain('.fw-pord-money {')
  })

  it('the two choices are the design’s choice cards: the icon tile at the left, the words, the round mark at the right; the picked one filled', () => {
    expect(notice).toContain("choice('step', Check,")
    expect(notice).toContain("choice('part', Hourglass, page('money.mode.partTitle'), page('money.mode.part'))")
    const card = notice.slice(notice.indexOf('const choice = '), notice.indexOf('return (\n    <WindowShell'))
    expect(card.indexOf('fw-pord-choice-i')).toBeLessThan(card.indexOf('fw-pord-choice-t'))
    expect(card.indexOf('fw-pord-choice-t')).toBeLessThan(card.indexOf('type="radio"'))
    expect(card).toContain("className={`fw-pord-choice${on ? ' is-on' : ''}`}")
    expect(notice).not.toContain('<RadioCard')
  })

  it('"How was it paid?" five separate pills (Bank transfer pressed first), 34 high; the amount after its mark; the date 170 wide', () => {
    expect(notice).toContain('<span className="fw-pord-pchips" role="group" aria-labelledby="fw-pord-how">')
    expect(notice).toContain('<FilterChip key={how} pressed={draft.method === words} onClick={() => set({ method: words })}>')
    expect(notice).not.toContain('<SegmentedControl')
    expect(css).toContain('.fw-pord-pchips .nds-fchip { height: 34px; padding: 0 13px; border-radius: 17px;')
    expect(notice).toContain('prefix={mark || undefined} affix="outside" fieldClassName="fw-pord-amt"')
    expect(notice).toContain('<div className="fw-pord-two is-date">')
    expect(css).toContain('.fw-pord-two.is-date { grid-template-columns: 170px minmax(0, 1fr); }')
    expect(read('./OrderPage.tsx')).toContain("method: pageT('money.how.BANK')")
    for (const locale of ['en', 'it'] as const) for (const how of ['BANK', 'CASH', 'CARD', 'PAYPAL', 'OTHER']) expect(CATALOGUE[locale]['portal-order-page']![`money.how.${how}`], `${locale} ${how}`).toBeTruthy()
  })
})

// ── M-109: the portal Lines — Totals 2 × 2; Sizes / Material / Your price as the design's fields on a confirmed order ─────────────────
describe('M-109 — Totals two by two (P/rec.js linesTab Totals kv, a half-width card)', () => {
  it('PIECES | LINES / CHARGES | TOTAL at every width, never three in a row', () => {
    expect(read('./view/LinesTab.tsx')).toContain('<KeyValues\n              two')
    expect(read('./view/overview/LookCards.tsx')).toContain("<dl className={two ? 'fw-pkv is-two' : 'fw-pkv'}>")
    expect(read('./view/overview/look.css')).toContain('.fw-pkv.is-two {\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n}')
  })
})

describe('M-109 — the ONE lines table’s opt-in `confirmedFields` (the office’s face unchanged)', () => {
  const base = linesScreen.cases[0]!.model
  const confirmed: OrderLinesModel = { ...base, mode: 'confirmed', columns: [], layout: 'record', prices: { currency: 'EUR', edit: true, factory: true, byLine: { 'l-1': { list: '45.00', own: '44' }, 'l-2': { list: null, own: null }, 'l-3': { list: null, own: null } } } }
  const draw = (model: OrderLinesModel) => render(createElement(OrderLinesTable, { model, actions: { onAsk: () => undefined, onPrice: () => undefined } }))

  it('with it: Sizes is a field holding the run, Material its select, Your price the "€" field; a size file reads in a field’s box', () => {
    const html = draw({ ...confirmed, confirmedFields: true })
    expect(html).toMatch(/<input[^>]*aria-label="Sizes · Line 1"[^>]*value="2 × 50 · 1 × 52"/)
    expect(html).toMatch(/<input[^>]*aria-label="Sizes · Line 2"/)
    expect(html).not.toContain('class="fw-ol-cellbtn"')
    expect(html).toContain('class="fw-ol-fieldbox is-text">In the size file<')
    expect(html).toContain('fw-ol-pricein')
    expect(html).toContain('value="44"')
  })

  it('without it (the office’s order page): Sizes stays the run’s button, Your price is frozen — nothing typed', () => {
    const html = draw(confirmed)
    expect(html).not.toMatch(/<input[^>]*aria-label="Sizes · Line 1"/)
    expect(html).toContain('<button type="button" class="fw-ol-cellbtn" aria-haspopup="dialog" aria-label="Sizes · Line 1">2 × 50 · 1 × 52</button>')
    expect(html).not.toContain('value="44"')
    expect(html).not.toContain('fw-ol-fieldbox is-text')
    expect(html).not.toContain('fw-ol-pricein')
  })

  it('an asked run and an asked material stay in their cells, in orange; the CSS marks a select too', () => {
    const html = draw({ ...confirmed, confirmedFields: true, askedSizes: { 'l-1': '3 × 50' }, askedMaterials: { 'l-1': 'cw-red' } })
    expect(html).toContain('value="3 × 50"')
    expect(html).toMatch(/class="fw-ol-cell is-asked"[^>]*data-field="sizes"/)
    expect(html).toMatch(/class="fw-ol-cell is-asked"[^>]*data-field="material"/)
    expect(read('../../../lib/order-lines/order-lines.css')).toContain('.fw-ol-cell.is-asked select {')
    const table = read('../../../lib/order-lines/view/OrderLinesTable.tsx')
    expect(table).toContain("export type AskField = 'model' | 'material' | 'sizes' | 'pieces'")
    expect(table).toContain('fields: asks && model.confirmedFields === true')
  })
})

describe('M-109 — the portal host: the material’s choices, the asks of sizes and material, Your price saved at once', () => {
  const record = orderRecord()
  const line = record.lines.find((entry) => entry.style !== null) ?? record.lines[0]!
  const rules = { lines: [{ lineId: line.id, colourways: [{ id: 'cw-other', code: 'RED', name: 'Seed red', sizes: [] }] }] } as unknown as Pick<ChangeRules, 'lines'>

  it('a line with other colourways to ask: a select of the material now and those; none read: it reads as before', () => {
    const row = orderLineRowsOf(record, rules).find((entry) => entry.id === line.id)!
    expect(row.material.how).toBe('COLOURWAY')
    expect(row.material.options.map((option) => option.value)).toEqual([...(line.colourway ? [MATERIAL_NOW] : []), 'cw-other'])
    expect(orderLineRowsOf(record).find((entry) => entry.id === line.id)!.material.how).toBe('NONE')
  })

  it('a run typed and a material picked are asks (in the typing order); Undo takes the last back; the note says each in words', () => {
    const rows = orderLineRowsOf(record, rules)
    const row = rows.find((entry) => entry.id === line.id)!
    let asks = askSizesTyped(NO_ASKS, rows, row.id, '50 × 3 · 52 × 1')
    asks = askMaterialPicked(asks, rows, row.id, 'cw-other')
    expect(asksInOrder(asks).map((ask) => ask.field)).toEqual(['sizes', 'material'])
    expect(asks.order).toEqual([`sizes:${row.id}`, `material:${row.id}`])
    const note = askNoteOf(asks, rows, () => 'pieces', { sizes: ({ seq, sizes }) => `${seq} sizes ${sizes}`, material: ({ seq, material }) => `${seq} material ${material}` })
    expect(note).toBe(`${row.seq} sizes 50 × 3 · 52 × 1\n${row.seq} material Seed red`)
    expect(asksInOrder(undoAsk(asks)).map((ask) => ask.field)).toEqual(['sizes'])
    // the run now, an empty run or the material now take the ask away; a pieces ask keeps the others
    expect(askSizesTyped(asks, rows, row.id, row.sizes.run ?? '').sizes).toEqual({})
    expect(askMaterialPicked(asks, rows, row.id, MATERIAL_NOW).materials).toEqual({})
    expect(askTyped(asks, rows, row.id, String((row.pieces.count ?? 0) + 1)).sizes).toEqual(asks.sizes)
  })

  it('Your price: the customer’s own unit price, typed by who may give it; without the check "—" read only', () => {
    expect(orderLinePricesOf(record, { edit: true, byLine: { [line.id]: '480' } })?.byLine[line.id]).toEqual({ list: line.unitPrice ?? null, own: '480' })
    expect(orderLinePricesOf(record, { edit: true, byLine: {} })?.edit).toBe(true)
    expect(orderLinePricesOf(record)?.edit).toBe(false)
    expect(orderLinePricesOf({ ...record, seesPrices: false }, { edit: true, byLine: {} })).toBeNull()
  })

  it('the page wires them: the rules for the choices, the asks into ONE change request (cells + colourways), the price check’s one-line save', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('const lineRows = useMemo(() => (record ? orderLineRowsOf(record, rules.read) : []), [record, rules.read])')
    expect(page).toContain('onLineSizesAsk: (lineId, text) => setLineAsks((current) => askSizesTyped(current, lineRows, lineId, text)),')
    expect(page).toContain('onLineMaterialAsk: (lineId, value) => setLineAsks((current) => askMaterialPicked(current, lineRows, lineId, value)),')
    expect(page).toContain('onLinePrice: (lineId, text) => priceCheck.actions.onLinePrice?.(lineId, text),')
    expect(page).toContain('const wanted = run && now !== null ? askCellsOf(now, run) : null')
    expect(page).toContain('lineRules: rules.read,')
    const hook = read('./use-price-check.ts')
    expect(hook).toContain("const body = priceBodyOf(check, { prices: { [lineId]: typed }, note: '' })")
    expect(hook).toContain('onLinePrice: (lineId, text) => void saveLine(lineId, text),')
    const tab = read('./view/LinesTab.tsx')
    expect(tab).toContain('confirmedFields: true,')
    expect(tab).toContain("if (value !== '' && (typed === null || typed.length === 0)) return refuse(rowId, t('lines.sizesRefused'))")
    expect(tab).toContain("if ('problem' in ownPriceOf(text)) return refuse(rowId, t('priceCheck.problem'))")
  })

  it('the words, en + it', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['review.whatSizes', 'review.whatMaterial', 'lines.askSizes', 'lines.askMaterial']) expect(CATALOGUE[locale]['portal-order-page']![key], `${locale} ${key}`).toBeTruthy()
      expect(CATALOGUE[locale]['portal-orders']!['lines.sizesRefused'], locale).toBeTruthy()
    }
    expect(CATALOGUE.en['portal-order-page']!['lines.askSizes']).toBe('Line {seq}: sizes {sizes} (now {now})')
  })
})

// ── M-7 / M-47 / M-40: the Overview's Asks & changes, All changes, Ask for a change ─────────────────────────────────────────────────────
const OPEN_DEPOSIT = { id: '0190f0e2-1910-7000-8000-000000000331', kind: 'ACCONTO', status: 'OPEN', amount: 17568, currency: 'EUR', dueDate: '2026-12-03', paidAt: null, paidAmount: 0 }
function modelOf(record = orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }), over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record: withMockups(record), // owr-s1-p3: lines with their mockup — these tests are about the other rows (line-waits: its own test)
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'hidden', read: null },
    requests: { state: 'ready', items: [] },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'ready', read: productionReadOf({ gates: null }) },
    waitingHref: `${PREFIX}/waiting`,
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
    ...over,
  } as unknown as OrderRecordViewModel
}
const rowsOf = (model: OrderRecordViewModel, locale: 'en' | 'it' = 'en') => {
  const words = orderWords(locale)
  return waitRowsOf(model, overviewOf({ ...model, record: model.record!, words }).where.strips, words)
}

describe('M-7 / M-47 — the deposit row’s door is "Open Money" (P/rec.js waitingOf), also where the page can take the payment', () => {
  it('open and part paid: "Open Money" to the Money tab; never "Pay the deposit" in the row', () => {
    const record = orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }, { deposits: [OPEN_DEPOSIT] })
    const pay = { pay: { [OPEN_DEPOSIT.id]: { held: null } } as unknown as OrderRecordViewModel['pay'] }
    for (const deposit of [OPEN_DEPOSIT, { ...OPEN_DEPOSIT, paidAmount: 5000 }]) {
      const { you } = rowsOf(modelOf(orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }, { deposits: [deposit] }), pay))
      expect(you[0]!.door).toEqual({ kind: 'link', words: 'Open Money', href: `${PREFIX}/orders/${record.order.id}?tab=money` })
    }
    expect(read('./view/OverviewTab.tsx')).not.toContain('door: pay?.door ?? moneyDoor')
  })
})

describe('M-40 — one row per ask: the frame’s open tasks of THIS order; no generic "We are waiting for you on this order"', () => {
  const ORDER_ID = orderRecord().order.id
  const task = (over: Partial<FrameTask>): FrameTask => ({ id: 't1', kind: 'APPROVE', title: 'Approve', verb: 'Approve', record: '—', href: `${PREFIX}/open/ApprovalRequest/0190f0e2-1830-7000-8000-000000000901#task:t1`, ...over })

  // owr-s2-36 step 6 (pins moved; owr-s3-21 § 4): an approval names its order by the server's `yours`, never by its label read back.
  it('a task of this order: by its own link, or by the server’s own number of it (`yours`) — said in the reader’s words, its verb, its link', () => {
    const yours = (seq: number) => ({ kind: 'ORDER' as const, seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })
    // owr-s2-43 (pin moved; owr-s3-22 #2514): the approval's kind is the server's `approval` on the row, never read back from the label.
    const revised = task({ id: 'r', kind: 'RECONFIRM_ORDER', verb: 'Review', record: 'Revised order · #11 · revision 1', title: 'Re-confirm the changed order Revised order · #11 · revision 1', yours: yours(11), detail: { en: 'revision 1', it: 'revisione 1' }, approval: 'REVISED_ORDER' })
    const upload = task({ id: 'u', kind: 'UPLOAD_DOCUMENT', verb: 'Upload', record: '#11', title: 'Upload the document we asked for on #11', href: `${PREFIX}/open/SalesOrder/${ORDER_ID}#task:u` })
    const other = task({ id: 'o', kind: 'RECONFIRM_ORDER', record: 'Revised order · #12 · revision 1', title: 'Re-confirm the changed order Revised order · #12 · revision 1', yours: yours(12), detail: { en: 'revision 1', it: 'revisione 1' } })
    const quote = task({ id: 'q', kind: 'ACCEPT_QUOTE', record: '#11', title: 'Accept quote #11', href: `${PREFIX}/open/Quote/0190f0e2-1830-7000-8000-000000000902` })
    const done = { ...upload, id: 'd', done: { canUndo: true } }
    const tasks = orderTasksOf([{ rows: [revised, upload, other, quote, done] }], { id: ORDER_ID, seq: 11 }, 'en')
    expect(tasks.map((entry) => [entry.id, entry.text, entry.verb, entry.approval])).toEqual([
      ['r', 'Re-confirm the changed order · revision 1', 'Review', 'REVISED_ORDER'],
      ['u', 'Upload the document we asked for on #11', 'Upload', null],
    ])
    expect(orderTasksOf([{ rows: [revised] }], { id: ORDER_ID, seq: null }, 'en')).toEqual([])
    // owr-s2-43: no `approval` key (any task that answers no approval, or an older read) = no kind — even when the label starts with a kind's name
    expect(orderTasksOf([{ rows: [{ ...revised, approval: undefined }] }], { id: ORDER_ID, seq: 11 }, 'en').map((entry) => entry.approval)).toEqual([null])
    // an older read (no `yours`): the approval is no more matched by its label — only a task whose link is the order's own
    expect(orderTasksOf([{ rows: [{ ...revised, yours: undefined, detail: undefined }] }], { id: ORDER_ID, seq: 11 }, 'en')).toEqual([])
  })

  it('the rows: no generic row; each task its own row with its verb as the door; a task a row above says already is not said twice', () => {
    expect(rowsOf(modelOf()).you.map((row) => row.text)).toEqual([])
    const href = `${PREFIX}/open/ApprovalRequest/0190f0e2-1830-7000-8000-000000000903#task:n`
    const repromise: OrderTask = { id: 'n', kind: 'APPROVE', approval: 'REPROMISE', text: 'Approve · New date', verb: 'Approve', href }
    const { you } = rowsOf(modelOf(undefined, { waitingTasks: [repromise] }))
    expect(you).toEqual([{ id: 'task-n', mark: 'approval', text: 'Approve · New date', door: { kind: 'link', words: 'Approve', href } }])
    // the changed order to accept is said by its own row (Accept the new order): its task is not said twice
    const reconfirm: OrderTask = { id: 'r', kind: 'RECONFIRM_ORDER', approval: 'REVISED_ORDER', text: 'Re-confirm the changed order', verb: 'Review', href }
    const design = rowsOf(modelOf(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'WAITING_YOU' }), { production: { state: 'hidden', read: null }, waitingTasks: [{ ...repromise, id: 'a', approval: 'ARTWORK' }, reconfirm] }))
    expect(design.you.map((row) => row.id)).toEqual(['design', 'task-r'])
    const view = read('./view/OverviewTab.tsx')
    expect(view).not.toContain("you.push({ id: 'waiting', mark: 'waiting'")
  })

  it('the page reads the frame’s ONE task list (never a read of its own) and passes the order’s tasks', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain("import { usePortalTasks } from '../../shell/PortalShell'")
    expect(page).toContain('orderTasksOf(frameTasks.model.groups, { id: record.order.id, seq: record.order.yourNumber?.seq ?? null }, locale)')
    expect(page).toContain('waitingTasks: orderTasks,')
  })
})

describe('M-7 — All changes’ foot: "Ask for a change…" right beside Close (P/rec.js:603 `.mfoot`)', () => {
  it('the door is owr-b-23’s `before` (at the right, before Close), not `more` (the foot’s left edge)', () => {
    const view = read('./view/AsksChangesWindow.tsx')
    expect(view).toContain('before={ask} act={{ words: t(\'dialog.close\'), onAct: onClose }} leave={false}>')
    expect(view).not.toContain('more={ask}')
  })
  it('the kind chips: over the stories as the design draws them (All · Asks · Lines · Dates · Design · Status), none when nothing changed', () => {
    expect(read('./view/AsksChangesWindow.tsx')).toContain('<OrderChangeLog read={model.log} kinds')
    expect(read('../../../lib/change-log/view/ChangeLog.tsx')).toContain('given.kinds && given.rows.length > 0 ? (')
  })
})

describe('M-40 — Ask for a change: "Change a line" is a card like the other two, with no underline (P/app.js askchg `.choice`)', () => {
  it('a door that is a link draws no underline at rest, on hover or on focus', () => {
    expect(read('./view/order-tabs.css')).toContain('a.fw-pord-choice, a.fw-pord-choice:hover, a.fw-pord-choice:focus-visible { text-decoration: none; }')
    expect(read('./view/AskChangeWindow.tsx')).toContain('<a className="fw-pord-choice" href={href} data-choice={key}')
  })
})
