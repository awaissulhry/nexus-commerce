import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'
import { personChipsOf } from '../../overview/people'
import { deliveryWayOf, orderPiecesOf } from '../../overview/facts'
import { cardChangedOf, sizesLineOf } from '../../lines-table'
import { EMPTY_DRAFT } from '../../lines-draft'
import { mockPagesOf, pageSizeWordsOf } from '../../overview/mockup'
import { basketsAnswerOf, nowSentenceOf, onItOf, readyOfBaskets } from '../../production/flow-now'
import { NOT_ON_ORDER_ISSUE, withSalesOf } from '../../with-sales'
import { ApiError } from '../../../../../../lib/api/errors'
import { requestBandSchema } from '../../band/api'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { DraftTab } from '../../../draft/view/DraftTab'
import { recordTabs, abilitiesOf } from '../../../model'

/**
 * owr-s2-4 (the office order page; LF2 look/S2 rows S2-11 … S2-18, re-shoot M-2, M-3, M-46, M-48, M-86) — the prototype's face of the
 * order page: the mockup viewer, People as faces, the six facts + More facts, ONE Sizes cell, the Production and Money bodies, the
 * six-second Undo, the Confirm picture, the Draft / Sent tabs and faces, "This order is with sales." Written, not run (the Owner's rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const has = (key: string) => {
  for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
}

describe('owr-s2-4 step 2 (O8): People = ONE section of face chips (prototype rec.js peopleRow)', () => {
  const people = [
    { id: 'u-sam', name: 'Sam Esempio' },
    { id: 'u-dina', name: 'Dina Esempio' },
  ]
  const read2 = { supervisor: { id: 'u-bea', name: 'Bea Esempio', active: true, from: 'ORDER' as const, me: false }, backup: { id: 'u-sam', name: 'Sam Esempio', active: true }, answersCustomer: { id: 'u-bea', name: 'Bea Esempio', active: true }, places: [] }
  it('the supervisor first with its roles together, the backup said under its name, then the others; one chip a person', () => {
    expect(personChipsOf(people, read2)).toEqual([
      { id: 'u-bea', name: 'Bea Esempio', roles: ['supervisor', 'answers'] },
      { id: 'u-sam', name: 'Sam Esempio', roles: ['backup'] },
      { id: 'u-dina', name: 'Dina Esempio', roles: [] },
    ])
  })
  it('before the production read (or withheld): the people on the order only, no role made up', () => {
    expect(personChipsOf(people, null).map((chip) => chip.roles)).toEqual([[], []])
    expect(personChipsOf([], null)).toEqual([])
  })
  it('never a place, never a worker: the chips carry names and roles only', () => {
    const withPlace = { ...read2, places: [{ site: { code: 'A1', name: 'Plant A1' }, line: null, team: null, workshop: null }] }
    expect(JSON.stringify(personChipsOf(people, withPlace))).not.toContain('Plant A1')
  })
  it('the card draws FlowPeople on the real page: faces, the roles under the name, Add people + the designer in the head', () => {
    const card = read('./PeopleCard.tsx')
    // owr-s2-41 step 3 (pin moved to the new truth, lead 04's decision (a)): the people on the order are the order chat's MEMBERS (S1's ONE
    // people read, model.flow.members), never order.people (the name book); a member's own line under the name when no role is said there;
    // "Nobody is on this order yet." only once the members' read answered with nobody.
    // owr-s2-42 item 2 (pin moved; prototype rec.js:104 `n: membersOf(o.id).length || null`): the count is the members, not the chips.
    expect(card).toContain('if (model.flow) return <FlowPeople members={members} count={onOrder.length} chips={personChipsOf(onOrder, ')
    expect(card).not.toContain('personChipsOf(order.people')
    expect(card).toContain("{person.roles.length > 0 ? <small>{person.roles.map((role) => f(`owr.people.${role}`)).join(' · ')}</small> : person.sub ? <small>{person.sub}</small> : null}")
    expect(card).toContain("const answer = chips.length > 0 ? null : members?.state === 'failed' ? f('owr.people.failed') : members === null || members.state === 'ready' ? f('lm.people.nobody') : null")
    // the old rows (Supervisor / Backup / Answers / Where made) are not drawn with the flow's reads
    const flow = card.slice(card.indexOf('function FlowPeople'))
    expect(flow).not.toContain('<RowList>')
    for (const key of ['owr.people.supervisor', 'owr.people.backup', 'owr.people.answers']) has(key)
  })
})

describe('owr-s2-4 step 2 (O9): the six facts first, today\'s rows under "More facts" (prototype rec.js "Order facts")', () => {
  it('the delivery way comes from the records only: a warehouse leg, a shared shipment, a lone one, none yet', () => {
    expect(deliveryWayOf({ chain: { shipments: [] } }, [{}])).toBe('WAREHOUSE')
    expect(deliveryWayOf({ chain: { shipments: [{ orders: [{ id: 'a' }, { id: 'b' }] }] } }, null)).toBe('TOGETHER')
    expect(deliveryWayOf({ chain: { shipments: [{ orders: [{ id: 'a' }] }] } }, [])).toBe('ALONE')
    expect(deliveryWayOf({ chain: { shipments: [{}] } }, undefined)).toBe('ALONE')
    expect(deliveryWayOf({ chain: { shipments: [] } }, null)).toBeNull()
  })
  it('the pieces are the lines\' pieces; a charge line is not a piece', () => {
    expect(orderPiecesOf({ lines: [{ quantity: 8 }, { quantity: 4 }, { quantity: 1, feeKind: 'DEVELOPMENT' }] })).toBe(12)
  })
  it('the card: Order · Customer · Pieces · Material · Delivery · On the floor (the design\'s two columns), then ONE More facts fold with today\'s rows', () => {
    const card = read('./FactsCard.tsx')
    const flow = card.slice(card.indexOf('if (model.flow) {'))
    // owr-s2-16 (pin moved): On the floor is the sixth fact of the design's kv grid (its door is the head's Restrict on the floor).
    // owr-s2-37a step 3 (pin moved, look round 6 S2-12): the kv grid two by two at every width (fw-flow-kv2).
    const order = ['<dl className="fw-flow-kv fw-flow-kv2">', "f('owr.facts.order')", "f('owr.facts.customer')", "f('lm.facts.pieces')", "f('owr.facts.material')", "f('owr.facts.delivery')", "f('floor.label')", "<Disclosure className=\"fw-flow-morefacts\" summary={f('owr.facts.more')}>"].map((part) => flow.indexOf(part))
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(flow).toContain('{today}')
    // the Incoterm and the payment terms stay readable (legal documents print them): inside today's rows
    const today = card.slice(card.indexOf('const today = ('), card.indexOf('if (model.flow) {'))
    expect(today).toContain("label={q('terms.incoterm')}")
    expect(today).toContain("label={t('facts.payment')}")
    for (const key of ['owr.facts.order', 'owr.facts.customer', 'owr.facts.material', 'owr.facts.delivery', 'owr.facts.more', 'owr.facts.way.WAREHOUSE', 'owr.facts.way.TOGETHER', 'owr.facts.way.ALONE', 'owr.facts.way.NONE']) has(key)
  })
})

describe('owr-s2-4 step 3 (O10): ONE Sizes cell per line (prototype rec.js linesTable "Sizes")', () => {
  const line = { kind: 'line' as const, key: 'l1', removed: false, typeable: true, line: { id: 'l1', kind: 'SIZE_GRID', baseSize: null, quantity: 6, sizes: [{ size: 'S', quantity: 2 }, { size: 'M', quantity: 3 }, { size: 'L', quantity: 1 }, { size: 'XL', quantity: 0 }] } } as never
  it('reads "S 2 · M 3 · L 1": each size with pieces, in the card\'s order; a size with none is left out', () => {
    expect(sizesLineOf(line, ['S', 'M', 'L', 'XL'], EMPTY_DRAFT)).toBe('S 2 · M 3 · L 1')
  })
  it('a typed size shows as typed; a line with no piece says nothing (the cell draws "–")', () => {
    const typed = { ...EMPTY_DRAFT, lines: { l1: { sizes: { M: 5 } } } } as never
    expect(sizesLineOf(line, ['S', 'M', 'L'], typed)).toBe('S 2 · M 5 · L 1')
    expect(cardChangedOf({ rows: [line], sizes: ['S', 'M', 'L'] }, typed)).toBe(true)
    expect(cardChangedOf({ rows: [line], sizes: ['S', 'M', 'L'] }, EMPTY_DRAFT)).toBe(false)
  })
  it('the table: one Sizes column on the real page, the per-size editor after a press (its first box focused) or with a change', () => {
    const table = read('../lines/StyleTable.tsx')
    expect(table).toContain('const oneSizes = !!model.flow && perSize === null && !cardChangedOf(card, ctx.draft)')
    // owr-s2-16b (pin moved): + the design's Material column on the real page (prototype rec.js:378).
    // owr-s2-30 (pin moved): + the design face's Notes column (the msg icon at the row's end).
    expect(table).toContain('const columns = columnsOf(reader, card.sizes, ctx.readyBy, oneSizes, !!model.flow /* owr-s2-16b: the design\'s Material column */, !!model.flow /* owr-s2-30: the notes icon at the row\'s end */, ctx.own?.columns ?? [] /* owr-s2-f2a */)')
    expect(table).toContain("if (column.key === 'sizes') return <SizesCell key=\"sizes\" row={row} card={card} ctx={ctx} mtm={mtm} onOpen={onPerSize} />")
    expect(table).toContain('onPerSize={() => setPerSize(row.key)}')
    for (const key of ['owr.lines.sizes', 'owr.lines.sizesOpen']) has(key)
  })
})

describe('owr-s2-4 step 1 (O7): the mockup viewer (prototype ui.js mockViewer)', () => {
  const pages = [
    { salesOrderLineId: 'l2', label: 'Line 2 · Race suit', fileId: 'f2', contentType: 'application/pdf' },
    { salesOrderLineId: 'l1', label: 'Line 1 · Jacket', fileId: 'f1', contentType: 'image/png' },
  ]
  const lines = [
    { id: 'l1', artwork: [{ fileId: 'f1', name: 'Jacket-mockup-1.png' }] },
    { id: 'l2', artwork: [] },
  ]
  it('one page a line, in the order\'s line order; the file name from the line\'s artwork, else the line\'s label (never made up)', () => {
    expect(mockPagesOf({ pages }, lines)).toEqual([
      // owr-s3-25 (25A): a page carries the number under its code (the placements read's codeNumber; none in this read: empty)
      { salesOrderLineId: 'l1', label: 'Line 1 · Jacket', fileId: 'f1', contentType: 'image/png', name: 'Jacket-mockup-1.png', codeNumber: '' },
      { salesOrderLineId: 'l2', label: 'Line 2 · Race suit', fileId: 'f2', contentType: 'application/pdf', name: 'Line 2 · Race suit', codeNumber: '' },
    ])
    expect(mockPagesOf({ pages: [] }, lines)).toEqual([])
  })
  it('the page\'s size in words: A4 (upright or across, ±3 mm, and while it draws), else its millimetres', () => {
    const f = ((key: string, params?: Record<string, unknown>) => (key === 'owr.mock.a4' ? 'A4' : `${String(params?.w)} × ${String(params?.h)} mm`)) as never
    expect(pageSizeWordsOf(null, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 297, heightMm: 210 }, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 211.5, heightMm: 296 }, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 200, heightMm: 280 }, f)).toBe('200 × 280 mm')
  })
  it('the viewer reads S3\'s print read; a reader without it (403 / 404) or no design page keeps the order\'s ONE picture', () => {
    const viewer = read('./MockupPages.tsx')
    // owr-s2-7 (moved pin, check-view-boundaries: a view fetches nothing): the PAGE makes S3's print read and draws the pages
    // (overview/use-mockup-pages, on the Overview only); the view draws what it is given, never the session or the API.
    const reads = read('../../overview/use-mockup-pages.ts')
    expect(reads).toContain('readPlacements(api, orderId)')
    expect(reads).toContain("if (live) setAnswer('none')")
    // owr-s2-42 item 5 (pin moved): the same read on Production too ("What we make it to" draws the design pages).
    expect(read('../../OrderRecord.tsx')).toContain("useMockupPages(api, order.status === 'ready' ? order.value : null, tab === 'overview' || tab === 'production' || tab === 'files')")
    expect(read('./WhereCard.tsx')).toContain('pagesRead={model.mockupPages ?? null}')
    expect(viewer).not.toMatch(/useOfficeApi|lib\/session|lib\/api\/|readPlacements\(/)
    expect(viewer).toContain("if (!read || read.pages.length === 0 || answer === null || answer === 'none') return <MockupViewer ")
    expect(viewer).toContain("{pages.length > 1 ? <Pill tone=\"neutral\">{f('owr.mock.of', { i: index + 1, n: pages.length })}</Pill> : null}")
    expect(viewer).toContain("{code.by ? f('owr.mock.placedBy', { name: code.by }) : f('owr.mock.usual')}")
    expect(viewer).toContain('atPiece={page.salesOrderLineId}')
    expect(read('./WhereCard.tsx')).toContain('mockup={/* owr-s2-4 step 1 (O7)')
    expect(read('./FlowParts.tsx')).toContain('{mockup ?? <MockupViewer orderId={orderId} number={number} read={read} source={source} />}')
    for (const key of ['owr.mock.openBig', 'owr.mock.openBigShort', 'owr.mock.page', 'owr.mock.a4', 'owr.mock.mm', 'owr.mock.of', 'owr.mock.code', 'owr.mock.placedBy', 'owr.mock.usual', 'owr.mock.place', 'owr.mock.strip', 'owr.mock.thumb', 'owr.mock.bigSub', 'owr.mock.whole', 'owr.mock.download', 'owr.mock.drawing', 'owr.mock.failed', 'owr.mock.region.TOP_RIGHT', 'owr.mock.region.BOTTOM_LEFT']) has(key)
  })
})

describe('owr-s2-4 step 4 (O11, M-3): Production now and Baskets as the design says them (prototype rec.js productionTab)', () => {
  const stitching = { no: 3, tone: 'pink' as const, icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'd3' }
  const cutting = { no: 2, tone: 'blue' as const, icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd2' }
  const basket = (id: string, dept: typeof stitching | typeof cutting | null, done: number, worker: string | null = null) => ({ card: { bundleId: id, code: id, progress: { done, total: 6 }, worker: worker ? { name: worker } : null }, dept })
  it('the sentence: before the yes "Not followed yet"; never on an order in production (M-3); no basket; every piece ready; the one furthest behind', () => {
    expect(nowSentenceOf({ status: 'PENDING_APPROVAL', baskets: null, locale: 'en' })).toEqual({ kind: 'before' })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: null, locale: 'en' })).toEqual({ kind: 'none' })
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    // owr-s2-16 (pin added to the design's rule, rec.js:440): an order in production with no basket says the same sentence.
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [basket('B-1', null, 6)], locale: 'en' })).toEqual({ kind: 'allReady' })
    // owr-a-f8b (pin moved; W6 part 2, P rec.js:440): the lead basket's next DEPARTMENT (S5's card `next`), never the brand stage; an older
    // answer without it says no next; no move yet: no "since"
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [basket('B-1', stitching, 4), basket('B-2', cutting, 1)], locale: 'en' })).toEqual({ kind: 'lead', dept: 'Cutting', next: null, since: null })
  })
  it('"Ready k of n" counts the baskets past their last department; "On it:" names each worker once, never one of a ready basket', () => {
    expect(readyOfBaskets([basket('B-1', null, 6), basket('B-2', stitching, 2)])).toEqual({ ready: 1, of: 2 })
    expect(readyOfBaskets([])).toBeNull()
    expect(onItOf([basket('B-1', stitching, 2, 'Omar Esempio'), basket('B-2', cutting, 1, 'Omar Esempio'), basket('B-3', null, 6, 'Nadia Esempio')])).toEqual(['Omar Esempio'])
  })
  it('the Baskets answer: before the yes; no basket names the lines that wait; baskets with a problem wait for a decision', () => {
    expect(basketsAnswerOf({ status: 'DRAFT', baskets: [], lines: [] })).toEqual({ kind: 'before' })
    expect(basketsAnswerOf({ status: 'CONFIRMED', baskets: [], lines: ['Seed jacket · Black'] })).toEqual({ kind: 'none', lines: ['Seed jacket · Black'] })
    // owr-a-f8b (pin moved; row 29, P rec.js:447-449): "N baskets wait for a decision." counts the floor's problems; a late basket is no
    // answer here (its warning is in "From the floor")
    expect(basketsAnswerOf({ status: 'IN_PRODUCTION', baskets: [{ card: { bundleId: 'b', flags: { problem: { typeCode: 'MACHINE', callId: 'call-1' } } }, dept: stitching }], lines: [] })).toEqual({ kind: 'wait', count: 1 })
    expect(basketsAnswerOf({ status: 'IN_PRODUCTION', baskets: [{ card: { bundleId: 'b', late: { days: 2 } }, dept: stitching }], lines: [] })).toEqual({ kind: 'quiet' })
  })
  it('the tab: Production now draws FlowNow on the real page, Ask for an update is a plain head button; Baskets is the design\'s title', () => {
    const now = read('../production/NowSection.tsx')
    expect(now).toContain('else if (model.flow) body = <FlowNow order={order} model={model} />')
    // owr-a-f8a (pin moved; row 27, prototype rec.js:423 prodAsk): the head's Ask asks in ONE press; an open ask is its flag instead.
    expect(now).toContain("const askButton = model.flow && mayAsk && !openAsk && !asksReading ? (\n    <Button key=\"ask\" size=\"sm\" variant=\"secondary\" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions?.people?.onAskNow?.(f('owr.now.askText'))}>")
    const flowNow = read('../production/FlowNow.tsx')
    // owr-s2-tiles (pin moved; P rec.js:438 deptStrip `basketPic(b, 30)`): each tile with its baskets' pictures, as Overview's
    expect(flowNow).toContain('<DeptStrip tiles={model.flow.departments.map((tile) => ({ ...tile, pictures: basketPicturesOf(baskets, tile.dept.no) }))} kind="baskets" />')
    expect(flowNow).toContain("<b>{f('owr.now.passed')}</b>")
    expect(flowNow).toContain("{f('owr.now.onIt')}")
    expect(read('../production/WorkOrdersSection.tsx')).toContain("title={flowBaskets ? f('owr.baskets.title') : t('productionTab.wo.title')}")
    // at 1440 the steps table follows its half column, never the tab: no column breaks words letter by letter (M-3)
    const css = read('../production/flow-production.css')
    expect(css).toContain('.fw-pt-col { container: ptcol / inline-size; }')
    expect(css).toContain('.fw-pt-cols .fw-pt-steps-hd { display: none; }')
    for (const key of ['owr.now.before', 'owr.now.noBasket', 'owr.now.allReady', 'owr.now.lead', 'owr.now.leadOnly', 'owr.now.passed', 'owr.now.readyWord', 'owr.now.of', 'owr.now.onIt', 'owr.now.ask', 'owr.baskets.title', 'owr.baskets.basket', 'owr.baskets.piece', 'owr.baskets.where', 'owr.baskets.howFar', 'owr.baskets.worker', 'owr.baskets.open', 'owr.baskets.stepOf', 'owr.baskets.allDone_one', 'owr.baskets.allDone_other', 'owr.baskets.before', 'owr.baskets.none_one', 'owr.baskets.none_other', 'owr.baskets.wait_one', 'owr.baskets.wait_other' /* owr-a-f8b (pin moved): late_* → wait_* */]) has(key)
  })
})

describe('owr-s2-4 step 4 (M-46): the design\'s "Change the promise" window (prototype rec.js prodModal promise)', () => {
  it('its way in is "Change the promise…" in the head of Dates & plan (not the tile\'s Change…) on the real page', () => {
    const dates = read('../production/DatesSection.tsx')
    expect(dates).toContain("buttons={model.flow && model.can.manage ? [<PromiseDoor key=\"promise\"")
    expect(dates).toContain('door: model.can.manage && !model.flow ? (')
  })
  it('520 wide, the calendar tile, "<number> · now <day>", the two fields side by side, one sentence, "Save the promise"', () => {
    const dialogs = read('../Dialogs.tsx')
    // owr-s2-24 (pin moved): the 520 is owr-b-18's `width={520}` (window-width.css), not the hand-made `.fw-promise-win` width rule
    const promiseOpen = dialogs.slice(dialogs.indexOf('if (model.flow) {'), dialogs.indexOf('footer=', dialogs.indexOf('if (model.flow) {')))
    expect(promiseOpen).toMatch(/\n\s+width=\{520\}/)
    expect(dialogs).not.toContain('fw-promise-win')
    expect(dialogs).toContain("subtitle={f('owr.promise.sub', { number: order.number, day: order.promiseDate ? promised : f('owr.promise.notSet') })}")
    expect(dialogs).toContain('<div className="fw-promise-two">')
    // owr-s4-f7 (pin moved; OFFICE-ORDERS row 33): after P's warning the same button says "Save it anyway".
    expect(dialogs).toContain("<Check size={14} aria-hidden /> {model.busy ? t('common.working') : warnOn ? f('owr.promise.anyway') /* owr-s4-f7 */ : f('owr.promise.save')}")
    expect(read('../promise-window.css')).not.toMatch(/width:\s*min\(520px/)
    // owr-s2-16 (pins moved; BASE look B-10c, prototype rec.js:483): "Why (if you want)" is the design's text field — the office's own
    // note (the customer reads the server's automatic words, never it: no reason code is sent); the head is the shared window title.
    const flow = dialogs.slice(dialogs.indexOf('if (model.flow) {'), dialogs.indexOf("    <Frame title={t('promise.title'"))
    expect(flow).not.toContain('promiseReasonChoices(')
    expect(flow).toContain("<Input value={note} maxLength={PROMISE_WHY_MAX} placeholder={f('owr.promise.whyPh')}")
    // owr-s4-f7 (pin moved; row 33): a past day goes with the kit's override (PROMISE_DAY_PAST) and its Why; no reason code still.
    expect(dialogs).toContain("actions?.onPromise?.({ date, reasonCode: null, note: note.trim(), lineIds: scope === 'lines' ? lineIds : null, ...(odd === 'past' ? { override: { reason: note.trim(), codes: [PROMISE_DAY_PAST] } } : {}) })")
    expect(flow).toContain('icon={CalendarDays}')
    expect(flow).toContain('tone="emerald"')
    expect(flow).not.toContain('fw-promise-tile')
    // the window opens calm: no red line before a date is typed or Save is pressed, the main button solid
    // owr-s4-f7c (pin moved; P rec.js promiseSet): the same day closes the window, so the date never says "It is the promise already".
    expect(flow).toContain("error={touched && problems.date && !sameDay /* owr-s4-f7c: P never says it */ ? t(problems.date) : undefined}")
    expect(flow).toContain("heldReason={model.busy ? t('held.busy') : null} onClick={flowGo}")
    for (const key of ['owr.promise.door', 'owr.promise.title', 'owr.promise.sub', 'owr.promise.notSet', 'owr.promise.date', 'owr.promise.why', 'owr.promise.whyPh', 'owr.promise.sees', 'owr.promise.save']) has(key)
  })
})

describe('owr-s2-4 step 4 (O15): "Taking out… · Undo" — the take-out is sent only after 6 s; Undo sends nothing', () => {
  it('the wait is the design\'s 6 s', () => {
    expect(read('../../use-money-acts.ts')).toContain('export const TAKE_OUT_WAIT_MS = 6000')
  })
  it('the press starts a timer, never the call; the call is the timer\'s; Undo clears it; the page left clears it (nothing sent)', () => {
    const acts = read('../../use-money-acts.ts')
    const press = acts.slice(acts.indexOf('    onUndoPayment: ({ paymentId, requestId, reason, lockReason }) => {'), acts.indexOf('    onTakeOutUndo: () => {'))
    expect(press).not.toContain('undoDepositPayment(')
    expect(press).toContain('takeOutTimer.current = setTimeout(() => {')
    expect(press).toContain('sendTakeOut({ paymentId, requestId, reason, lockReason })')
    expect(press).toContain('}, TAKE_OUT_WAIT_MS)')
    const undo = acts.slice(acts.indexOf('    onTakeOutUndo: () => {'))
    expect(undo.slice(0, 200)).toContain('clearTimeout(takeOutTimer.current)')
    expect(acts).toContain('    () => () => {\n      if (takeOutTimer.current) clearTimeout(takeOutTimer.current)')
    expect(acts.slice(acts.indexOf('const sendTakeOut'), acts.indexOf('  const actions: MoneyActsActions'))).toContain('undoDepositPayment(api, paymentId,')
  })
  it('the window closes at once; the Money tab says "Taking out…" with Undo while the 6 s run', () => {
    expect(read('../../money/view/MoneyDialogs.tsx')).toContain("actions?.onUndoPayment?.({ paymentId, requestId, reason, ...(lockAsked ? { lockReason } : {}) })\n        actions?.onDialog?.(null)")
    expect(read('../OrderRecordView.tsx')).toContain('{model.takingOut ? <TakingOut onUndo={actions?.onTakeOutUndo} /> : null}') // gh-s1-money-tab (C9): the page's notices, every tab
    for (const key of ['owr.money.takingOut', 'owr.money.takingOutHint', 'owr.money.undo']) has(key)
  })
})

describe('owr-s2-4 step 5 (O13, M-2): the Confirm window (prototype office.js officeModal confirm)', () => {
  const view = read('../../../draft/view/ConfirmOrderWindowView.tsx')
  it('the order card shows the order\'s picture through the ONE batch read (pin moved: the shirt stays only for a design case)', () => {
    expect(view).toContain('{model.picture ? <RecordPicture source="portalOrder" recordId={record.request.id} number={record.request.number ?? title} size="board" read={model.picture.read} /> : <Shirt size={26} />}')
    expect(read('../../../draft/ConfirmOrderWindow.tsx')).toContain('picture: { read: pictures }')
    expect(read('../../../draft/view/OfficeDraftView.tsx')).toContain('picture: model.picture ? { read: model.picture.read } : null')
  })
  it('560 wide; the two days side by side; the note said once; no "Decided" block; the draft parts\' look comes with the window', () => {
    expect(view).toContain('size="md"')
    expect(view).toContain('<div className="fw-od-fields fw-od-two">')
    // owr-s2-27 (look round 3 S2-16, the pin moved): its first sentence bold, the rest plain, a plain box (fw-od-promise).
    // owr-s2-30 (look round 5, the pin moved again): ONE paragraph — the bold sentence inline before the rest, no title line.
    expect(view).toContain("<Banner className=\"fw-od-promise\" tone=\"info\" icon={<CalendarDays size={18} aria-hidden />}>")
    expect(view).toContain("<b>{f('owr.confirm.promiseNoteHead')}</b> {f('owr.confirm.promiseNote')}")
    expect(view).not.toContain("t('state.DECIDED')")
    expect(view).not.toContain("t('cf.fromDraft')")
    expect(view).toContain("import '../../../../../lib/order-draft/order-draft.css'")
    has('owr.confirm.promiseNote')
  })
  it('Incoming: every Sent order offers "Confirm the order…" — an office-typed order (SO-) leads to its page\'s ONE act', () => {
    const sent = read('../../../../inquiries/sent-orders/SentOrders.tsx')
    expect(sent).toContain(") : mayConfirm && row.kind === 'ORDER' && row.may.confirm ? (")
  })
})

describe('owr-s2-4 step 5 (O14): a Draft / Sent band shows its followers\' faces (prototype rec.js orderBand)', () => {
  it('the band read takes the server\'s people (optional: an older answer draws no faces)', () => {
    const base = { id: 'r1', version: 1, number: null, subject: null, party: { id: 'p1', code: 'SEED-C1', name: 'Seed Racing' }, life: 'SENT', picture: null, open: { count: 0, confirmHeld: false, lines: [] }, may: { confirm: true, picture: true } }
    expect(requestBandSchema.parse(base).people).toBeUndefined()
    expect(requestBandSchema.parse({ ...base, people: [{ id: 'u1', name: 'Sam Esempio', customer: false }, { id: 'c1', name: 'Bianca Esempio', customer: true }] }).people).toHaveLength(2)
  })
  it('the page draws BandPeople with the faces and the People window lists each person, factory or customer, letters only', () => {
    const page = read('../../../draft/view/OfficeDraftView.tsx')
    expect(page).toContain('<BandPeople count={model.band.people.length} number={number ?? title ?? \'\'} faces={model.band.people.map((person) => person.name)}>')
    const list = read('../../../draft/view/RequestPeople.tsx')
    expect(list).toContain("{person.customer ? f('owr.band.customer') : f('owr.band.factory')}")
    expect(list).not.toMatch(/photo|src=/)
    for (const key of ['owr.band.people', 'owr.band.customer', 'owr.band.factory']) has(key)
  })
})

describe('owr-s2-4 step 5 (O16, D11): a designer not on the order reads "This order is with sales." (existence only)', () => {
  it('only a 403 with the ONE issue order/notOnIt says it; a 404 or another 403 keeps today\'s words (pin moved from the 404 face)', () => {
    expect(NOT_ON_ORDER_ISSUE).toBe('order/notOnIt')
    expect(withSalesOf(new ApiError('forbidden', 403, 'FORBIDDEN', 'This order is with sales.', 'req-1', [{ path: 'order/notOnIt', message: 'This order is with sales.' }]))).toBe(true)
    expect(withSalesOf(new ApiError('forbidden', 403, 'FORBIDDEN', 'No.', 'req-2', []))).toBe(false)
    expect(withSalesOf(new ApiError('not_found', 404, 'NOT_FOUND', 'This order does not exist.', 'req-3', []))).toBe(false)
    expect(withSalesOf(new Error('x'))).toBe(false)
  })
  it('the order page and the draft page say it; no number, no customer, no field of the order is drawn', () => {
    expect(read('../../OrderRecord.tsx')).toContain("setOrder({ status: 'forbidden', ...(withSalesOf(error) ? { withSales: true } : {}) })")
    const page = read('../OrderRecordView.tsx')
    // owr-s2-16 (pin moved; look round 2 S2-18, prototype office.js:109): the design's page — the band "‹ Design desk · With sales" with no
    // ⋯, the lock in a blue circle, the two lines, no second way back.
    expect(page).toContain("const withSales = loaded.status === 'forbidden' && loaded.withSales")
    // owr-s2-39a step 4 (pin moved): the face lives in ONE part (WithSalesPage.tsx) that the order page and the Sent page both draw.
    expect(page).toContain('? withSalesBandOf(model.prefix, withSalesWords)')
    expect(page).toContain('<WithSalesCard />')
    const face = read('../WithSalesPage.tsx')
    expect(face).toContain("{ back: <Link href={`${prefix}/home/design-desk`}>{f('back.designDesk')}</Link>, title: f('owr.withSales.head'), design: true, noMore: true }")
    expect(face).toContain("<p className=\"fw-so-withsales-t\">{f('owr.withSales.title')}</p>")
    expect(face).toContain('<Lock size={22} />')
    const withSalesBranch = page.slice(page.indexOf(') : withSales ? ('), page.indexOf('<EmptyState'))
    expect(withSalesBranch).not.toContain('backToList')
    expect(read('../../../orders.css')).toContain('.fw-so-withsales-i { display: flex; align-items: center; justify-content: center; width: 52px; height: 52px; border-radius: 50%; background: var(--nds-primary-soft); color: var(--nds-primary); }')
    const draft = read('../../../draft/view/OfficeDraftView.tsx')
    const branch = draft.slice(draft.indexOf("if (model.load === 'withSales') {"), draft.indexOf("if (model.load === 'missing'"))
    // owr-s2-39a step 4 (pin moved; look round 7 S2-18): the Sent page draws the order page's own face, not an EndState with an "Orders" button.
    expect(branch).toContain('<WithSalesPage prefix={model.prefix} recordType="PortalOrderRequest" threadLabel={t(\'thread.title\')} />')
    expect(branch).not.toContain('EndState')
    expect(branch).not.toContain("to('record.back')")
    expect(branch).not.toMatch(/record\.request|model\.customer|\bnumber\b/)
    // owr-s2-36 step 1 (S2-18): pin moved — a 404 of the draft read asks the band (the page read) before it says "missing".
    expect(read('../../../draft/OfficeDraftPage.tsx')).toContain('setLoad(await draftLoadOf(error, () => readRequestBand(api, draftId)))')
    for (const key of ['owr.withSales.title', 'owr.withSales.body', 'owr.withSales.head']) has(key)
  })
})

describe('owr-s2-4 (C-O7): a Draft / Sent order shows the design\'s tabs (prototype rec.js orderTabsOf office)', () => {
  const html = (tab: 'production' | 'changes' | 'money' | 'shipments' | 'files', open = 0, files: { id: string; name: string }[] = []) => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(DraftTab, { tab, open, files })))
  it('the tabs are the order page\'s, by the ONE rule: seven for sales and the owner; the designer has no Money and no Shipments', () => {
    expect(recordTabs(abilitiesOf(['orders.view', 'orders.manage']))).toEqual(['overview', 'lines', 'production', 'changes', 'money', 'shipments', 'files'])
    expect(recordTabs(abilitiesOf(['orders.view.own']))).not.toContain('money')
    // N14 (owner round 2026-12-17, Session 3; pin moved): the same list tells which doors a waiting row has.
    expect(read('../../../draft/OfficeDraftPage.tsx')).toContain('const tabsOfReader = useMemo(() => recordTabs(abilitiesOf(session.permissions)), [session.permissions])')
    expect(read('../../../draft/OfficeDraftPage.tsx')).toContain('tabs: tabsOfReader,')
  })
  it('each later tab says the design\'s words for an order before the yes', () => {
    expect(html('production')).toContain('Not followed yet: production starts when the order is confirmed.')
    expect(html('changes')).toContain('Nothing waits.')
    expect(html('changes')).toContain('No change yet.')
    expect(html('changes', 2)).toContain('2 things wait: 2 still to do.')
    expect(html('money')).toContain('No factory price yet.')
    expect(html('shipments')).toContain('Not shipped yet.')
    expect(html('shipments')).toContain('No piece is ready.')
    expect(html('files')).toContain('No files yet, and nothing is asked.')
    expect(html('files', 0, [{ id: 'f1', name: 'logo.pdf' }])).toContain('logo.pdf')
    for (const key of ['owr.draftTabs.production', 'owr.draftTabs.changes', 'owr.draftTabs.money', 'owr.draftTabs.shipments', 'owr.draftTabs.files', 'owr.draftTabs.waits_one', 'owr.draftTabs.waits_other', 'owr.draftTabs.filesCount_one', 'owr.draftTabs.filesCount_other']) has(key)
  })
})

describe('owr-s2-4 (M-48): Changes › Waiting as the design — ONE plain button per row, no row ⋯ on the real page', () => {
  it('the Answer door is plain in a row, filled nowhere but the page\'s head; the row ⋯ is not drawn with the flow\'s reads', () => {
    const waiting = read('../../changes/view/WaitingSection.tsx')
    expect(waiting).toContain('{item.mine && request && <AnswerDoor request={request} model={model} plain={!!model.flow} />}')
    expect(waiting).toContain('{model.flow ? null : <RowMenu order={order}')
    expect(read('../RequestsSection.tsx')).toContain("<Button size={size} variant={plain ? 'secondary' : 'primary'} asChild>")
  })
})
