import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { order as demoOrder } from '../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../flow-words'
import { askWaitLinesOf, DEFAULT_WAIT_MAY, pOfBlocker, pWaitsOf, waitIconOf, type WaitMay } from './waits'
import type { WaitingRow } from './model'

/**
 * owr-s2-waits2 (S2's last walk, look/S2.md L-6 + L-7 + L-8 and Add a line's small ones; the lead's yes 2026-12-05):
 *   L-6  each waiting row wears P's icon (rec.js:498-526 `add(side, icon, …)`), Changes › Waiting says P's answer ("<b>5 things wait:</b>
 *        1 on us, 3 on Seed Racing, 1 still to do · <b>1 is your turn</b>."), P's "your turn", and no line for an empty group.
 *   L-7  "A line has no factory price yet" · Open Lines (P rec.js:507) from the order read's `priceToFollow`, said only to price readers.
 *   L-8  Files › Waiting for files: each line ONE box as P's `reqrow payrow`, named "Race suit 3" (P files.js:30 `lineLabel`).
 *   L-1/2 Add a line: Material | Pieces as P (Pieces 140 px, one row on the phone), the check on "Add the line", no hint line, the first
 *        focus on The model when the window opens by a link.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const word = (locale: 'en' | 'it', ns: string, key: string): unknown => CATALOGUE[locale][ns]?.[key]
const ALL: WaitMay = { ...DEFAULT_WAIT_MAY, holdWork: true, sendDesign: true, answerFloor: true, recordPayment: true, manage: true, print: true, printAgain: true, ship: true, prices: true, setPrice: true }
const line = (id: string, more: Record<string, unknown> = {}) => ({ id, kind: 'SIZE_GRID', sizes: [{ size: '50', quantity: 1 }], quantity: 1, closedShort: null, hasMockup: true, ...more })
const ASK = (to: 'DESIGNER' | 'LEADER') => ({ callId: `c-${to}`, typeCode: 'LOGO_MISSING', to, since: '2026-12-03T09:00:00Z', basketCode: 'B-0405' })

describe('L-6: P’s icon on every row', () => {
  it('P’s rows by their kind; a floor ask by who it asks; a shipment on hold the pause', () => {
    const rows = pWaitsOf({ life: 'IN_PRODUCTION', status: 'IN_PRODUCTION', floorAsks: [ASK('DESIGNER'), ASK('LEADER')], notices: [{ id: 'n-1', state: 'OPEN', at: '2026-12-01T09:00:00Z' }], lines: [line('l-1', { sizes: [{ size: null }] })] }, ALL)
    expect(rows.map((row) => [row.kind, waitIconOf(row)])).toEqual([['FLOOR_ASK', 'pencil'], ['FLOOR_ASK', 'usercheck'], ['PAID_NOTICE', 'bank'], ['LINES_WAIT', 'hourglass']])
    const ship = pWaitsOf({ status: 'READY', readyNow: 0, shipments: [{ id: 's-1', number: 'SH-1', status: 'DRAFT', holds: [{ words: 'Weights missing', placedAt: '2026-12-02T09:00:00Z' }] }] } as never, ALL)
    expect(waitIconOf(ship[0]!)).toBe('pause')
    expect(waitIconOf({ kind: 'SHIPMENT', sub: null })).toBe('package')
    for (const [kind, icon] of [['HELD', 'pause'], ['DESIGN_HELP', 'image'], ['COMPLAINT', 'alert'], ['RETURN', 'undo'], ['LABEL', 'file'], ['NOT_PRINTED', 'printer'], ['PAGE_LOST', 'printer'], ['CHOOSE_SHIP', 'truck'], ['NO_PRICE', 'tag']] as const) expect(waitIconOf({ kind, sub: null }), kind).toBe(icon)
  })
  it('today’s rows that are P’s carry P’s icon (the ask, the payment step, the design’s wait); the others P’s waiting hourglass', () => {
    const row = (kind: string, more: Partial<WaitingRow> = {}): WaitingRow => ({ key: kind, kind, sub: null, ref: null, on: 'BRAND', since: null, words: { kind: 'api', words: { en: kind, it: kind } }, door: { kind: 'their' }, place: 'REQUEST', ...more }) as WaitingRow
    expect(waitIconOf(pOfBlocker(row('DEPOSIT'), ALL, null))).toBe('bank')
    expect(waitIconOf(pOfBlocker(row('APPROVAL', { ref: { type: 'ApprovalRequest', id: 'a-1' } }), ALL, null, 'ARTWORK'))).toBe('image')
    expect(waitIconOf(pOfBlocker(row('APPROVAL', { ref: { type: 'ApprovalRequest', id: 'a-2' } }), ALL, null, 'REVISED_ORDER'))).toBe('swap')
    expect(waitIconOf(pOfBlocker(row('APPROVAL', { ref: { type: 'ApprovalRequest', id: 'a-3' } }), ALL, null, 'SAMPLE'))).toBe('hourglass')
    expect(waitIconOf(row('BRAND_REQUEST', { sub: 'PROBLEM' }))).toBe('alert')
  })
  it('the real page draws it before the words, 15 px in the row’s quiet colour; the older face none', () => {
    const section = read('../changes/view/WaitingSection.tsx')
    expect(section).toContain('{model.flow ? <RowIcon icon={waitIconOf(row)} /> : null}')
    expect(read('../changes/view/changes.css')).toContain('.fw-oc-groups.is-flow .fw-oc-row-ic { width: 15px; height: 15px; flex: none; color: var(--nds-text-2); }')
  })
  it('the answer as P’s, "your turn" P’s word, no line for an empty group on the real page', () => {
    const section = read('../changes/view/WaitingSection.tsx')
    expect(section).toContain("<b>{f('owr.waiting.head', { count: counts.onUs + counts.onCustomer + counts.still })}</b>{' '}")
    expect(section).toContain("counts.still > 0 ? f('owr.waiting.partStill', { count: counts.still }) : null].filter(Boolean).join(', ')")
    expect(section).toContain("{' · '}")
    expect(section).toContain("<span className=\"fw-oc-turn\">{t('waits.yourTurn')}</span>")
    expect(section).toContain('const none = model.flow ? [] : [')
    for (const locale of ['en', 'it'] as const) {
      expect(word(locale, ORDER_FLOW_NS, 'owr.waiting.head_one'), locale).toBeTruthy()
      expect(word(locale, ORDER_FLOW_NS, 'owr.waiting.head_other'), locale).toBeTruthy()
      expect(word(locale, ORDER_FLOW_NS, 'owr.waiting.partStill'), locale).toBeTruthy()
    }
    expect(word('en', ORDER_FLOW_NS, 'owr.waiting.head_other')).toBe('{count} things wait:')
    expect(word('en', ORDER_FLOW_NS, 'owr.waiting.partStill')).toBe('{count} still to do')
    expect(word('en', 'orders', 'waits.yourTurn')).toBe('your turn')
  })
})

describe('L-7: "A line has no factory price yet" · Open Lines (P rec.js:507)', () => {
  const facts = (lines: ReturnType<typeof line>[], life: 'CONFIRMED' | 'DELIVERED' | 'IN_PRODUCTION' = 'CONFIRMED') => ({ life, status: 'CONFIRMED', printedAt: '2026-12-01T09:00:00Z', lines })
  it('once, on us, the price setter’s turn, Open Lines — after the floor’s asks', () => {
    const rows = pWaitsOf({ ...facts([line('l-1', { priceToFollow: true }), line('l-2', { priceToFollow: true })], 'IN_PRODUCTION'), floorAsks: [ASK('DESIGNER')] }, ALL)
    const price = rows.filter((row) => row.kind === 'NO_PRICE')
    expect(price).toHaveLength(1)
    expect(price[0]).toMatchObject({ on: 'US', p: 5, mine: true, door: { kind: 'go', tab: 'lines', anchor: null }, words: { kind: 'phrase', phrase: { key: 'waits.row.noPrice' } } })
    expect(rows.map((row) => row.kind).slice(0, 2)).toEqual(['FLOOR_ASK', 'NO_PRICE'])
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: true })]), { ...ALL, setPrice: false }).find((row) => row.kind === 'NO_PRICE')?.mine).toBe(false)
  })
  it('only to who reads prices; never with every price set, a fee line, a line closed short, or once delivered', () => {
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: true })]), { ...ALL, prices: false }).some((row) => row.kind === 'NO_PRICE')).toBe(false)
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: false }), line('l-2')]), ALL).some((row) => row.kind === 'NO_PRICE')).toBe(false)
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: true, kind: 'FEE' })]), ALL).some((row) => row.kind === 'NO_PRICE')).toBe(false)
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: true, closedShort: { quantity: 1 } })]), ALL).some((row) => row.kind === 'NO_PRICE')).toBe(false)
    expect(pWaitsOf(facts([line('l-1', { priceToFollow: true })], 'DELIVERED'), ALL).some((row) => row.kind === 'NO_PRICE')).toBe(false)
  })
  it('the page gives the price rights; the door opens Lines; its words in en AND it', () => {
    const model = read('./model.ts')
    expect(model).toContain('prices: !!can.price, // owr-s2-waits2 (L-7)')
    expect(model).toContain('setPrice: !!can.price && !!can.manage,')
    expect(read('../view/RequestsSection.tsx')).toContain("const openTab = (tab: 'production' | 'money' | 'files' | 'shipments' | 'lines', anchor: string | null, words: string) => (")
    expect(word('en', 'orders', 'waits.door.lines')).toBe('Open Lines')
    expect(word('it', 'orders', 'waits.door.lines')).toBe('Apri Righe')
    expect(word('en', 'orders', 'waits.row.noPrice')).toBe('A line has no factory price yet')
  })
})

describe('L-8: Files › Waiting for files as P’s boxes, each line named as P names it', () => {
  it('the line takes THE line name ("Race suit 3"); a line whose kind is not known keeps the Overview’s name', () => {
    const base = demoOrder('IN_PRODUCTION')
    const waiting = { ...base.lines[0]!, id: 'l-mock', kind: 'SIZE_GRID', hasMockup: false, closedShort: null }
    expect(askWaitLinesOf({ ...base, lines: [waiting] }, null, new Map([['l-mock', 'Race suit 3']]))[0]!.label).toBe('Race suit 3')
    expect(askWaitLinesOf({ ...base, lines: [waiting] }, null, new Map())[0]!.label).toBe(askWaitLinesOf({ ...base, lines: [waiting] }, null)[0]!.label)
    expect(read('../view/FilesTab.tsx')).toContain('const waits = askWaitLinesOf(order, model.flow?.legs, lineLabels)')
  })
  it('ONE box a line: picture, the name over its words, "Not here yet", the button at the right', () => {
    const body = read('../../../../../lib/record-thread/files-view/asks/view/AsksBody.tsx')
    expect(body).toContain('<div className="fw-ask-wait" id={`ask-line-${line.id}`} role="listitem" tabIndex={-1}>')
    expect(body).toContain("<small>{[...why, t('waits.uploads', { who: customer ?? '' })].join(' · ')}</small>")
    const css = read('../../../../../lib/record-thread/files-view/asks/view/asks.css')
    expect(css).toContain('.fw-ask-wait { display: flex; flex-wrap: wrap; align-items: center;')
    expect(css).toContain('border: 1px solid var(--nds-border-subtle); border-radius: var(--nds-radius-lg); background: var(--nds-surface-raised);')
    expect(css).toContain('.fw-ask-wait-act { display: flex; margin-left: auto; }')
  })
})

describe('Add a line: the small ones (look L-1, L-2)', () => {
  const dialog = read('../view/lines/AddLineDialog.tsx')
  it('Material wide and Pieces 140 px, one row on the phone too (P q-portal.css:103)', () => {
    expect(dialog).toContain('<div className="fw-so-two is-addline">')
    expect(read('../../orders.css')).toContain('.fw-so-two.is-addline {\n  grid-template-columns: minmax(0, 1fr) 140px;\n}')
  })
  it('"Add the line" wears the check (P oplus.js:118); the sizes field has no hint line (its word went)', () => {
    expect(dialog).toContain("<Check size={14} aria-hidden /> {f('lm.addLine.go')}")
    expect(dialog).toContain("<Field label={f('lm.addLine.sizes')}>")
    for (const locale of ['en', 'it'] as const) expect(word(locale, ORDER_FLOW_NS, 'lm.addLine.sizesHint'), locale).toBeUndefined()
  })
  it('opened by a link, The model takes the first focus once the list is read', () => {
    expect(dialog).toContain('<Select ref={modelRef} value={state.model} disabled={reading} autoFocus onChange')
    expect(dialog).toContain('if (!(now instanceof HTMLInputElement || now instanceof HTMLSelectElement || now instanceof HTMLTextAreaElement)) modelRef.current?.focus()')
  })
})
