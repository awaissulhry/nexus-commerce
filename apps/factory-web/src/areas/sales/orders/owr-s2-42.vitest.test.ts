import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { AMEND_PREVIEW, order as demoOrder } from './_demo/fixtures'
import type { AmendPreview } from './api'
import type { ReviewState } from './record/lines-tab-model'
import { ReviewSave, type ReviewLine } from './record/view/lines/ReviewSave'
import { flowMaterialsOf } from './record/production/materials'
import { printAgainShownOf } from './record/print/model'
import { DesignBarCount, PhoneDesignCard } from './list/view/OrdersListView'
import { orderPeopleOf, personChipsOf, type MemberFace } from './record/overview/people'
import { requestHeadOf, requestTitleOf } from './draft/request-title'
import { addPeopleOf, requestChatOf } from './draft/view/DraftOverview'
import { onChatInfoAsk, takePendingAdd, type ChatInfoAsk } from '../../../lib/chat-panel/profile/bus'
import type { FrameDoor } from '../../_shared/record-frame/model'

/**
 * owr-s2-42 — the last S2 fix PR: look round 8's S2 rows (LF2/look/S2.md "## Real-side round 8", "Next PR — S2's" 1–9) + the portal's
 * banknote. Each item's pins move to the design's truth (the prototype, read only), never loosened; every word in en AND it.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place, with its subtitle (as lines-save does).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), createElement('p', { 'data-sub': '' }, subtitle as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

// ---- item 1: r10 (prototype rec.js orderBody "ONE notice, and only on Overview") ---------------------------------------------------------
describe('owr-s2-42 item 1 — r10: on the flow face no reapproval or deposit notice over a tab (no "1 more notice" fold there)', () => {
  const view = read('./record/view/OrderRecordView.tsx')

  it('the reapproval banner ("Waiting for the customer to accept the change · Amended · rev n") never stands on the flow face (owr-s2-44 item 1: not on Overview either)', () => {
    expect(view).toContain('{order.reapprovalNeededAt && !isFinal(order) && !model.flow && (')
    // ONE reapproval banner on the page, never a second copy.
    expect(view.match(/order\.reapprovalNeededAt &&/g)?.length).toBe(1)
  })

  it('no deposit banner on any face (owr-s2-f15dep: an open deposit is money, never a stop — P rec.js:458); 39a\'s gate for WaitingBanner stays', () => {
    expect(view).not.toContain('depositOverdue')
    expect(view).not.toContain("t('record.depositOpen'")
    expect(view).not.toContain("t('record.depositMissing')")
    // 39a's gate, unchanged.
    expect(view).toContain('{model.depth && notOverview /* F-OO-111 */ && !model.flow && <WaitingBanner')
  })

  it('Overview keeps the deposit as its waiting row with its door (one place per fact; P rec.js:519, owr-s2-f15dep: no strip); the older face keeps every banner as before', () => {
    expect(read('./record/overview/model.ts')).toContain("kind: step === 'rest' ? 'REST' : 'DEPOSIT'")
    expect(read('./record/overview/where.ts')).not.toContain("kind: 'deposit'")
    // The older face (no flow): the yes banner on every tab but Overview; the closed and cancelled notices on every tab but Money
    // (F-OO-111, F-OM-fx3) — no deposit banner (owr-s2-f15dep).
    expect(view.match(/notOverview/g)?.length).toBe(2)
    expect(view.match(/notMoney/g)?.length).toBe(3)
  })
})

// ---- item 2: S2-41 ONE count (prototype rec.js:104 `n: membersOf(o.id).length || null`) ------------------------------------------------
describe('owr-s2-42 item 2 — the People card counts the chat\'s members, the band\'s number; the role chips stay, not counted', () => {
  const face = (key: string, name: string): MemberFace => ({ key, userId: key.replace('u:', ''), name, hidden: false })
  // The look copy's SEED-SO-0001 after round 8's write: the buyer and the designer in the chat; the supervisor and the backup from production.
  const members = [face('u:u-buyer', 'Seed Portal Buyer'), face('u:u-dario', 'Dario Designer')]
  const production = { supervisor: { id: 'u-sup', name: 'Seed Production Supervisor', active: true, from: 'ORDER' as const, me: false }, backup: { id: 'u-bak', name: 'Seed Production Backup', active: true }, answersCustomer: { id: 'u-sup', name: 'Seed Production Supervisor', active: true }, places: [] }

  it('two members, four chips: the count is 2 (the band\'s "2 people"), the chips are 4 (the supervisor and the backup stay in the card)', () => {
    const onOrder = orderPeopleOf(members, () => '')
    expect(onOrder.length).toBe(2)
    expect(personChipsOf(onOrder, production).length).toBe(4)
  })

  it('the card passes the members\' number as its count; the band\'s own faces go through the SAME rule (orderPeopleOf)', () => {
    const card = read('./record/view/overview/PeopleCard.tsx')
    expect(card).toContain('<FlowPeople members={members} count={onOrder.length} chips={personChipsOf(onOrder, ')
    expect(card).toContain('count={count /* owr-s2-42 item 2: the members only (0: no count) */}')
    expect(card).not.toContain('count={chips.length}')
    const view = read('./record/view/OrderRecordView.tsx')
    expect(view).toContain("flowMembers?.state === 'ready' ? orderPeopleOf(flowMembers.people, () => '') : order.people")
    expect(view).not.toContain('flowMembers.people.flatMap(')
  })

  it('a hidden face or a member twice is never counted twice nor at all (one rule for both numbers)', () => {
    const twice = [...members, face('u:u-buyer', 'Seed Portal Buyer'), { key: 'factory:1', userId: null, name: null, hidden: true }]
    expect(orderPeopleOf(twice, () => '').length).toBe(2)
  })
})

// ---- item 3: S2-17 the Sent page (prototype chat.js:28 the chat's title; rec.js:104 People → app.js:119 `chatPeople`) --------------------
describe('owr-s2-42 item 3 — the Sent page: the chat\'s title is the band\'s; "+ Add people" opens the confirmed order\'s door', () => {
  const words = { draft: 'Draft order' }

  // PR-22 (video helper 12-21): no subject → the number alone, never "· New order" (a placeholder read as the subject).
  it('(a) ONE head for the band and the chat: the band read\'s number + subject, else the draft\'s; the number alone with no subject', () => {
    expect(requestTitleOf(requestHeadOf({ number: 'SEED-RQ-0001', subject: null }, { number: null, subject: 'old' }), words)).toBe('SEED-RQ-0001')
    expect(requestTitleOf(requestHeadOf(null, { number: 'SEED-RQ-0001', subject: 'Race suits 2027' }), words)).toBe('SEED-RQ-0001 · Race suits 2027')
    expect(requestTitleOf(requestHeadOf(null, { number: null }), words)).toBe('Draft order')
    expect(requestHeadOf(undefined, undefined)).toEqual({ number: null, subject: null })
  })

  it('(a) the page\'s chat title goes through it — never draftTitleOf (the first line\'s style "SEED-JKT-01 Seed leather jacket")', () => {
    const page = read('./draft/OfficeDraftPage.tsx')
    expect(page).toContain("const title = record ? requestTitleOf(requestHeadOf(band, record.request), { draft: flow('owr.band.draft') }) : ''")
    expect(page).not.toContain('const title = record ? draftTitleOf(')
    expect(page).toContain('title={title} recordLabel={title}')
    // the band reads the same helper
    expect(read('./draft/view/OfficeDraftView.tsx')).toContain('const { number, subject } = requestHeadOf(model.band, record?.request)')
  })

  it('(b) a Sent order in the chat panel: the panel at the record, then ITS chat info with the Add people box closed (S1\'s door, no copy; owr-s2-44 item 4a: app.js:119 addp = false)', () => {
    const asks: ChatInfoAsk[] = []
    const stop = onChatInfoAsk((ask) => void asks.push(ask))
    const steps: string[] = []
    const chat = requestChatOf({ id: 'rq-1', status: 'SENT' }, true)
    expect(chat).toEqual({ recordType: 'PortalOrderRequest', recordId: 'rq-1' })
    const add = addPeopleOf(true, { openDoor: (door: FrameDoor) => void steps.push(`door:${door}`), showThread: () => void steps.push('show') }, chat)
    add?.()
    stop()
    expect(steps).toEqual(['show'])
    expect(asks).toEqual([{ chat: { recordType: 'PortalOrderRequest', recordId: 'rq-1' }, add: false, opened: true }])
    expect(takePendingAdd({ recordType: 'PortalOrderRequest', recordId: 'rq-1' })).toBe(false)
  })

  it('(b) a Draft (S1\'s chat reads no draft) or no chat panel: today\'s Followers door; a reader who may not: no door', () => {
    expect(requestChatOf({ id: 'rq-1', status: 'DRAFT' }, true)).toBeNull()
    expect(requestChatOf({ id: 'rq-1', status: 'SENT' }, false)).toBeNull()
    const doors: FrameDoor[] = []
    addPeopleOf(true, { openDoor: (door: FrameDoor) => void doors.push(door), showThread: () => undefined }, null)?.()
    expect(doors).toEqual(['followers'])
    expect(addPeopleOf(false, { openDoor: () => undefined, showThread: () => undefined }, { recordType: 'PortalOrderRequest', recordId: 'rq-1' })).toBeNull()
  })

  it('(b) the Sent page hands its frame the record (its chat in the ONE panel, as the confirmed order\'s); the view imports S1\'s bus, never a copy', () => {
    const view = read('./draft/view/OfficeDraftView.tsx')
    expect(view).toContain("{...(record.request.status === 'SENT' ? { record: { type: 'PortalOrderRequest', id: record.request.id } } : {})}")
    const overview = read('./draft/view/DraftOverview.tsx')
    expect(overview).toContain("import { askChatInfo } from '../../../../../lib/chat-panel/profile/bus'")
    expect(overview).toContain('askChatInfo(chat, { opened: true })')
    expect(overview).not.toContain('add: true')
    expect(overview).not.toContain("'/chat/threads/")
  })
})

// ---- item 4: W-14e Review and save (prototype rec.js:392-405 leReviewModal) — ONE window, two hosts ------------------------------------
describe('owr-s2-42 item 4 — Review and save as the design: ONE window (the Lines tab\'s ReviewSave), the orders sheet its second host', () => {
  const production = demoOrder('IN_PRODUCTION')
  // What the two hosts hand the window: one row per thing that changes (the grid's own typed cells: lines/office-model.vitest).
  const rows: ReviewLine[] = [
    { key: 'a', what: 'Line 10 · Demo jacket', field: 'Sizes', before: '50: 2', after: '50: 3' },
    { key: 'b', what: 'Line 20 · Demo jacket', field: 'Pieces', before: '2', after: '' },
  ]
  const preview = (over: Partial<AmendPreview> = {}): AmendPreview => ({ ...AMEND_PREVIEW, ok: true, problems: [], amountChanges: true, totalUp: true, ...over })
  const review = (over: Partial<ReviewState> = {}): ReviewState => ({ phase: 'ready', key: 'k', preview: preview(), problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false, ...over })
  const draw = (over: { subject?: string | null; seesPrices?: boolean; locale?: 'en' | 'it' } = {}) =>
    render(createElement(ReviewSave, { order: production, subject: over.subject ?? null, rows, labelOf: () => null, review: review(), seesPrices: over.seesPrices ?? true, freeze: null, saving: false }), over.locale ?? 'en')

  it('the table: ONE row per field that changes, before and after as the host words them; an empty one is a line, never a gap', () => {
    const cells = [...draw().matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((found) => textOf(found[1]!))
    expect(cells.slice(0, 5)).toEqual(['Line 10 · Demo jacket · Sizes', '50: 2', '', '50: 3', 'applies now'])
    expect(cells.slice(5, 10)).toEqual(['Line 20 · Demo jacket · Pieces', '2', '', '—', 'applies now'])
  })

  it('the head: "Review and save" · "<number> · <subject> · n changes", no subject "<number> · n changes" (the ONE title rule), en and it', () => {
    const named = textOf(draw({ subject: 'Race suits 2027' }))
    expect(named).toContain('Review and save')
    expect(named).toContain(`${production.number} · Race suits 2027 · 2 changes`)
    expect(textOf(draw())).toContain(`${production.number} · 2 changes`) // PR-22: no "· New order"
    expect(textOf(draw())).not.toContain('New order')
    const it_ = textOf(draw({ locale: 'it' }))
    expect(it_).toContain('Rivedi e salva')
    expect(it_).toContain(`${production.number} · 2 modifiche`)
    expect(it_).not.toContain('Nuovo ordine')
  })

  it('the body: Line · what / Before / After + "applies now"; Total before / Total after / Difference (a rise "+ …"); Why focused', () => {
    const html = draw()
    const text = textOf(html)
    for (const words of ['Line · what', 'Before', 'After', 'Sizes', 'applies now', 'Total before', 'Total after', 'Difference', 'Why (if you want)', 'Ask the customer to accept the new order', 'Words for the customer (if you want)']) expect(text, words).toContain(words)
    expect(text).toMatch(/Difference \+/)
    expect(html).toMatch(/<input(?=[^>]*data-autofocus)(?=[^>]*placeholder="For example: the customer added a rider")[^>]*>/)
    // the foot in the design's order: Cancel · Discard · Save changes
    expect(text.indexOf('Cancel')).toBeLessThan(text.indexOf('Discard'))
    expect(text.indexOf('Discard')).toBeLessThan(text.indexOf('Save changes'))
  })

  it('the money wall: Sales reads no money block, no amount, no currency', () => {
    const text = textOf(render(createElement(ReviewSave, { order: { ...production, netAmount: undefined, vatAmount: undefined, grossAmount: undefined }, rows, labelOf: () => null, review: review(), seesPrices: false, freeze: null, saving: false }), 'en'))
    expect(text).not.toContain('Total before')
    expect(text).not.toMatch(/€|EUR/)
  })

  it('Discard is the host\'s (Lines: the draft goes; the sheet: the typed cell goes); Cancel closes; the Lines tab hands the subject', () => {
    const view = read('./record/view/lines/ReviewSave.tsx')
    expect(view).toContain('onClick={() => actions?.onDiscard?.()}')
    expect(view).toContain('const close = () => actions?.onReviewClose?.()')
    expect(view).toContain('reasonOf(review.words)') // owr-s2-fl1 row 17: the picks' argument is gone with them
    const tab = read('./record/view/LinesTab.tsx')
    expect(tab).toContain('<ReviewSave order={order} subject={model.flow?.subject ?? null} rows={reviewRows()}')
    expect(tab).toContain('actions={{ ...acts, onDiscard: discard }}')
  })

  it('the sheet hosts the SAME window with the Lines tab\'s commands: the amendment (or the priced change), then the ask on the revision', () => {
    const host = read('./list/office-sheet/windows/ReviewChangeWindow.tsx')
    expect(host).toContain("import { ReviewSave, type ReviewLine } from '../../../record/view/lines/ReviewSave'")
    expect(host).not.toContain('<Modal')
    // owr-ov-b2 (BLOCKS B45; pin moved by owr-s2-f2b — main changed the line): + the kit's override on "Change anyway".
    expect(host).toContain('await applyAmendment(api, row.id, { version: order.version, lines, ...(reason ? { reason } : {}), ...extra, askCustomer: ask, ...(override ? { override } : {}) }, idempotency)')
    expect(host).toContain('await applyPricedChange(api, row.id,')
    expect(host).toContain('asked = await askRevisedOrder(api, order, target, customerQuestionOf(order, question), { quotes: can.viewQuotes })')
    expect(host).toContain('onDiscard: () => onDone(null)')
    expect(host).toContain('onReviewClose: onClose')
    // no Lines tab link in the foot any more (the design's foot: Cancel · Discard · Save changes)
    expect(host).not.toContain('linesTab')
  })

  it('every new word in en AND it', () => {
    const keys = ['heading', 'changes_one', 'changes_other', 'colWhat', 'colBefore', 'colAfter', 'appliesNow', 'piecesN_one', 'piecesN_other', 'totalBefore', 'totalAfter', 'difference', 'whyIf', 'whyHolder', 'askAll', 'askSmall', 'wordsFor', 'wordsHolder', 'cancel', 'discard', ...['sizes', 'description', 'note', 'added', 'removed'].map((field) => `field.${field}`)]
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale].orders?.[`review.${key}`], `${locale} review.${key}`).toBeTruthy()
  })
})

// ---- item 5: S2-14 Production (S2's parts; prototype rec.js:467-471 "What we make it to", "Materials") ----------------------------------
describe('owr-s2-42 item 5 — Production: "What we make it to" the design chip + the design pages; Materials one row a line', () => {
  const production = demoOrder('IN_PRODUCTION')
  const goods = production.lines.filter((line) => !line.feeKind)

  it('Materials: ONE row a line, the missing first ("Missing: material"), else its material · sizes; `undefined` is never called missing', () => {
    const [first, second] = goods
    const order = { lines: [{ ...first!, material: { valueId: 'v-1', name: 'Cowhide' } }, { ...second!, material: null }] }
    const read = flowMaterialsOf(order)
    expect(read.missing).toBe(1)
    expect(read.rows.map((row) => [row.id, row.missing, row.material])).toEqual([
      [second!.id, ['material'], null],
      [first!.id, [], 'Cowhide'],
    ])
    expect(read.rows[1]!.sizes).toMatch(/^\d+: \d+( · \d+: \d+)*$/)
    // not read (the field absent): no claim, nothing missing
    expect(flowMaterialsOf({ lines: [{ ...first!, material: undefined }] }).missing).toBe(0)
    // a fee line is no line of the card
    expect(flowMaterialsOf({ lines: [{ ...first!, feeKind: 'SHIPPING' }] }).rows).toEqual([])
  })

  it('Materials on the flow face: the design answer, yellow + the count while something is missing, its working doors in the card\'s More', () => {
    const view = read('./record/view/production/MaterialsSection.tsx')
    expect(view).toContain('if (model.flow) {')
    expect(view).toContain("return { tone: missing > 0 ? 'yellow' : 'emerald', count: missing > 0 ? missing : null }")
    expect(view).toContain("if (missing === 0) return <b>{f('owr.mat.allHere')}</b>")
    expect(view).toContain("{ id: 'receive', label: t('productionTab.receipt.open')")
    // the older face keeps "From the customer" / "What we buy" / "How this is counted"
    expect(view).toContain("t('productionTab.materials.customerTitle')")
  })

  it('"What we make it to" on the flow face: no Our pattern list, no Customer\'s tech pack — the design pages (else each line\'s picture)', () => {
    const view = read('./record/view/production/MakeToSection.tsx')
    expect(view).toContain('{model.flow ? <MakeToThumbs order={order} model={model} /> : (')
    expect(view).toContain('<MockupThumbs pagesRead={model.mockupPages ?? null} />')
    // the same page read as the Overview's, now on Production too (no new read)
    expect(read('./record/OrderRecord.tsx')).toContain("useMockupPages(api, order.status === 'ready' ? order.value : null, tab === 'overview' || tab === 'production' || tab === 'files')")
    // a press opens the Overview's own "Open big" window
    expect(read('./record/view/overview/MockupPages.tsx')).toContain('{open !== null ? <BigPage pages={pages} index={open}')
  })

  it('every new word in en AND it', () => {
    for (const locale of LOCALES) for (const key of ['owr.mat.allHere', 'owr.mat.missing_one', 'owr.mat.missing_other', 'owr.mat.canStart', 'owr.mat.missingWhat', 'owr.mat.what.material']) expect(CATALOGUE[locale]['order-record-flow']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

// ---- item 6: M-113 (prototype rec.js:80 `${portalNo(o)} · ${o.subject || 'New order'}`) --------------------------------------------------
describe('owr-s2-42 item 6 — M-113: the portal List\'s picture window says "<number> · <subject, else New order>", never the PO', () => {
  const page = read('../../../portal/customer/orders/OrdersPage.tsx')

  it('the subject is the record\'s own (else the row\'s) — no `rowTitleOf` (its PO fallback) for the window', () => {
    expect(page).toContain("const subjectOf = (read: string | null | undefined) => read?.trim() || order.subject?.trim() || null")
    expect(page).toContain('subject: subjectOf(record.request.subject), version: record.request.version')
    expect(page).toContain('subject: subjectOf(record.order.subject), version: record.order.version')
    expect(page).not.toContain('const subject = rowTitleOf(order)')
  })

  it('the window says it through the ONE title rule (the number alone with none)', () => {
    expect(read('../../../lib/record-picture/view/OrderPictureWindowView.tsx')).toContain("subtitle={orderTitleWith(model.number, model.subject)}")
  })
})

// ---- item 7: M-118 — KEPT by the S2 lead's review (honest UI): the window says the truth of the print preview ------------------------------
// The door (Production › Baskets) can only know "the order has work orders" (the order read carries no "printed" fact); the window reads
// the print preview's own `printedAt`. On an order whose work orders were made without a first print (the look copy's SEED-SO-0002) the
// door offers Print again… and the window says, honestly, that it was never printed — never a page list the server then refuses. To make
// them agree the order read needs the printed fact (an additive server field): named for the lead's list, not built here.
describe('owr-s2-42 item 7 — M-118 kept: the window keeps the print preview\'s own fact (never a dead end)', () => {
  // owr-s2-reprint (pin moved; the Owner's end list 22, M-118 closed): the door now reads the SAME first-print fact as the window — the
  // order read's chain.printedAt (the FIRST OrderPrint), never a count of work orders.
  it('the door reads the order\'s first print (chain.printedAt); the window decides by the preview\'s printedAt', () => {
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: '2026-12-02T10:51:00.000Z' }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: null }, true)).toBe(false)
    expect(read('./record/print/PrintAgainWindow.tsx')).toContain('if (preview.printedAt === null) setNotPrinted(true)')
  })
})

// ---- item 8: the small ones (M-40 corner, C-O10a phone card, Add a file's first focus) ---------------------------------------------------
describe('owr-s2-42 item 8 — the M-40 cards\' corner 12, C-O10a\'s phone cards in ONE card, "Its name" focused', () => {
  it('M-40 (P/v2.css:856 `.choice` border-radius 12): the DS\'s 12 px token, --nds-radius-2xl', () => {
    const css = read('../../../lib/order-claim/claim-window.css')
    expect(css).toMatch(/\.fw-pord-choice \{[^}]*border-radius: var\(--nds-radius-2xl\);/)
    expect(css).not.toMatch(/\.fw-pord-choice \{[^}]*border-radius: var\(--nds-radius-xl\);/)
  })

  it('C-O10a phone (P/rec.js:181 `.qcards` in the sheet\'s card): ONE card — head "<title> · N orders" + the order, foot "N rows"', () => {
    const on = textOf(render(createElement(PhoneDesignCard, { on: true, foot: '4 rows', children: createElement(DesignBarCount, { title: 'Orders', count: '4 orders', sort: 'Most urgent first' }) })))
    expect(on).toContain('Orders · 4 orders')
    expect(on).toContain('Most urgent first')
    expect(on).toContain('4 rows')
    const html = render(createElement(PhoneDesignCard, { on: true, foot: '4 rows', children: 'x' }))
    expect(html).toContain('class="fw-so-dcard"')
    expect(html).toContain('class="fw-so-dcard-f"')
    // off (a table, another host): the frame as it is — no card, no foot
    expect(render(createElement(PhoneDesignCard, { on: false, foot: '4 rows', children: 'x' }))).toBe('x')
    // the table's bar keeps the order in its `right`: no sort words inside the count there
    expect(textOf(render(createElement(DesignBarCount, { title: 'Orders', count: '4 orders' })))).not.toContain('Most urgent first')
    const view = read('./list/view/OrdersListView.tsx')
    expect(view).toContain("<PhoneDesignCard on={!!designBar && phone} foot={items ? s('design.rows', { count: items.length }) : null}>")
    expect(read('./list/sheet/chips.css')).toContain('.fw-so-dcard { display: flex;')
  })

  it('Add a file: "Its name" takes the focus on open (P/app.js:70, a file input skipped), as W-14f', () => {
    expect(read('../../../lib/record-thread/files-view/view/AddFileWindow.tsx')).toContain("placeholder={t('add.namePh')} disabled={busy} data-autofocus onChange=")
  })
})

// ---- item 9: the banknote (the design's `bank` icon = lucide Banknote; sprite i-bank: a note, a circle, two dots) ---------------------------
describe('owr-s2-42 item 9 — the portal\'s bank icon is lucide Banknote, never Landmark', () => {
  // owr-s2-44 item 2 (look round 9): the price check's Open Prices wears the design's `tag` (rec.js:680), not the banknote — four places.
  const FILES = ['../../../portal/customer/orders/OrdersPage.tsx', '../../../portal/customer/documents/view/PayDialog.tsx', '../../../portal/customer/orders/sheet/view/SheetParts.tsx', '../../../portal/shell/nav/portal-nav.ts']

  it('each of the four places draws Banknote and imports no Landmark', () => {
    for (const file of FILES) {
      const text = read(file)
      expect(text, file).toMatch(/import \{[^}]*\bBanknote\b[^}]*\} from 'lucide-react'/)
      expect(text, file).not.toContain('Landmark')
    }
  })

  it('the price check\'s Open Prices draws the design\'s tag (owr-s2-44 item 2), no banknote, no Landmark', () => {
    const text = read('../../../portal/customer/orders/view/PriceCheck.tsx')
    expect(text).toMatch(/import \{[^}]*\bTag as TagIcon\b[^}]*\} from 'lucide-react'/)
    expect(text).toContain("<TagIcon size={14} aria-hidden /> {t('priceCheck.openPrices')}")
    expect(text).not.toContain('Banknote')
    expect(text).not.toContain('Landmark')
  })

  it('the Orders › Prices row of the portal menu (S1\'s yes, owr-s2-42-NAV-OK)', () => {
    // owr-s4-f3 (pin moved; PRODUCTS row 12): the row names its red count too (`badge: 'prices'`); the icon stays lucide Banknote.
    expect(read('../../../portal/shell/nav/portal-nav.ts')).toContain("{ id: 'orders.prices', label: 'nav.prices', href: '/prices', icon: Banknote, permission: 'portal.salesOrders.view', money: true, badge: 'prices', built: true }")
  })
})
