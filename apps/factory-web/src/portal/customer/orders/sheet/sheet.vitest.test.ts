import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { everyCase, leftKeys, render, textOf } from '../../../../lib/record-thread/parts/testing'
import { fetchSheet, fetchWholeSheet, orderRowSchema, ordersSchema, type OrderRow } from '../api'
import { productsOf } from '../../../../lib/orders-sheet/rows'
import { productFaceOf } from '../../../../lib/product-cell/model'
import { inquiryIdOfKey, inquiryLifeOf, isInquiryKey, isPortalSheetFilter, lineIdOfKey, PORTAL_SHEET_COLUMNS, PORTAL_SHEET_FILTERS, sheetOrderOf, sheetOrderOfInquiry, sheetOrdersOf, sheetOrdersOfInquiries, sheetRowsOf, sheetRowsOfOrder, tabHolds, withdrawnInquiries } from './adapter'
import { requestRowSchema, type RequestRow } from '../../requests/api'
import { nextOffsetOf } from '../list-view-model' // PR-16
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { designScreen } from './fixtures'
import { workNowOf } from '../../../../lib/orders-sheet/rows' // owr-s2-21
import { draftRecord } from '../../neworder/design-data'
import { bulkOf, detailsOf, draftsOf, lifeOf, pageOf, pictureDoorOf, sentElsewhere, sentLineOf, sentRowOf, waitChipsOf, withdrawnCount } from './model'
import { PictureButton, SentLine, WaitsChips, WithdrawnChip } from './view/SheetParts'

/**
 * owb-po7 — the customer's orders sheet: the adapter maps every row kind (ORDER / REQUEST / DRAFT) with NO price key and keeps the
 * office-ticked columns; Take it back on a sent row; bulk delete asks first; withdrawn rows behind their chip; the picture is a button a
 * keyboard reaches; every Waits · news chip is a door; the phone's camera always shows; the gallery cases draw in both languages.
 */

const MONEY = /price|amount|net|currency|cost|margin/i
function keysOf(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keysOf(item, out)
  else if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value)) {
      out.push(key)
      keysOf(inner, out)
    }
  return out
}

/** A row as the server's owb-po1 sends it (made-up data). */
function row(kind: 'ORDER' | 'REQUEST' | 'DRAFT', over: Record<string, unknown> = {}): OrderRow {
  return orderRowSchema.parse({
    kind,
    id: `${kind.toLowerCase()}-1`,
    customerRef: 'PO-EX-1',
    subject: kind === 'ORDER' ? null : 'Race suits 2027',
    number: null,
    yourNumber: kind === 'ORDER' ? { seq: 12, words: { it: 'Il vostro ordine 12', en: 'Your order 12' } } : null,
    orderedOn: null,
    status: kind === 'DRAFT' ? 'DRAFT' : 'CONFIRMED',
    words: { it: 'Confermato', en: 'Confirmed' },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: '2027-02-01',
    pieces: { ordered: 6, shipped: 0, open: 6 },
    netAmount: 410,
    currency: 'EUR',
    nextShipment: null,
    progressPercent: null,
    values: { 'cf:box_type': { value: 'GIFT', wordsIt: null, wordsEn: null } },
    page: kind === 'ORDER' ? { kind: 'order', id: 'order-1' } : { kind: 'request', id: `${kind.toLowerCase()}-1` },
    life: kind === 'ORDER' ? 'CONFIRMED' : kind === 'REQUEST' ? 'SENT' : 'DRAFT',
    lines: [{ id: 'l-1', seq: 1, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: 'Cowhide black', sizes: '2 × 50', pieces: 6, ownValues: { 'c-remake': { columnId: 'c-remake', value: true, version: 1 } } }],
    ownColumnIds: ['c-remake'],
    waits: [{ kind: 'NEW_MESSAGES', count: 1 }, { kind: 'SOMETHING_NEW', count: 3 }],
    may: { edit: kind === 'DRAFT', send: kind === 'DRAFT', delete: kind === 'DRAFT', takeBack: kind === 'REQUEST', picture: true },
    ...over,
  })
}

describe('owb-po7.1: the adapter', () => {
  it('every row kind maps: a P row with its page and life word, a C row per line; the office-ticked columns are kept', () => {
    for (const kind of ['ORDER', 'REQUEST', 'DRAFT'] as const) {
      const rows = sheetRowsOfOrder(row(kind), 'en')
      expect(rows.map((entry) => entry.row)).toEqual(['P', 'C'])
      const parent = rows[0]!
      if (parent.row !== 'P') throw new Error('P first')
      expect(parent.kind).toBe(kind)
      expect(parent.page?.kind).toBe(kind === 'ORDER' ? 'order' : 'request')
      expect(parent.life).toBe(kind === 'ORDER' ? 'CONFIRMED' : kind === 'REQUEST' ? 'SENT' : 'DRAFT')
      expect(parent.values['cf:box_type']?.value).toBe('GIFT')
    }
    expect((sheetRowsOfOrder(row('ORDER'), 'it')[0] as { yourNumber: string }).yourNumber).toBe('Il vostro ordine 12')
  })

  it('the sheet asks for the drafts with the opt-in flag drafts=true (owb-po1)', async () => {
    const asked: unknown[] = []
    const api = { get: async (path: string, init: { query: unknown }) => { asked.push({ path, query: init.query }); return { asOf: 'x', seesPrices: false, chip: 'OPEN', chips: [], count: 0, items: [], live: { events: [] } } } } as unknown as Parameters<typeof fetchSheet>[0]
    await fetchSheet(api, { chip: 'OPEN', drafts: true })
    await fetchSheet(api, { chip: 'OPEN' })
    expect(asked).toEqual([
      { path: '/portal/sales-orders/sheet', query: { chip: 'OPEN', q: undefined, limit: 50, offset: 0, drafts: 'true' } },
      { path: '/portal/sales-orders/sheet', query: { chip: 'OPEN', q: undefined, limit: 50, offset: 0, drafts: undefined } },
    ])
  })

  it('every order is read, also past the first page: the tabs, the board and the line after Send count in what was read', async () => {
    const all = Array.from({ length: 260 }, (_, index) => row('ORDER', { id: `o-${index}` }))
    const asked: { offset: number; limit: number; drafts?: string }[] = []
    let failFrom = Number.POSITIVE_INFINITY
    const api = {
      get: async (_path: string, init: { query: { offset: number; limit: number; drafts?: string } }) => {
        const { offset, limit, drafts } = init.query
        asked.push({ offset, limit, ...(drafts ? { drafts } : {}) })
        if (offset >= failFrom) throw new Error('no network')
        // The drafts come with the first page only and are not counted.
        return { asOf: 'x', seesPrices: false, chip: 'ALL', chips: [], count: all.length, items: [...(drafts ? [row('DRAFT', { id: 'd-1' })] : []), ...all.slice(offset, offset + limit)], live: { events: [] } }
      },
    } as unknown as Parameters<typeof fetchSheet>[0]
    const first: number[] = []
    const whole = await fetchWholeSheet(api, { chip: 'ALL', drafts: true }, { onFirst: (part) => first.push(part.items.length) })
    expect(first).toEqual([51])
    expect(asked).toEqual([{ offset: 0, limit: 50, drafts: 'true' }, { offset: 50, limit: 200 }, { offset: 250, limit: 200 }])
    expect(new Set(whole.items.map((entry) => entry.id)).size).toBe(261)
    // A list that stands there already is read again in the largest parts.
    asked.length = 0
    await fetchWholeSheet(api, { chip: 'ALL' })
    expect(asked).toEqual([{ offset: 0, limit: 200 }, { offset: 200, limit: 200 }])
    // An order that moves to the front between two parts is in neither of them: all is read once more, and it is there.
    let moved = false
    const moving = {
      get: async (_path: string, init: { query: { offset: number; limit: number } }) => {
        const { offset, limit } = init.query
        if (offset > 0 && !moved) {
          moved = true
          all.unshift(all.pop()!)
        }
        return { asOf: 'x', seesPrices: false, chip: 'ALL', chips: [], count: all.length, items: all.slice(offset, offset + limit), live: { events: [] } }
      },
    } as unknown as Parameters<typeof fetchSheet>[0]
    expect(new Set((await fetchWholeSheet(moving, { chip: 'ALL' })).items.map((entry) => entry.id)).size).toBe(260)
    // A later page that fails: what came stands there, and "Show more" goes on from it.
    failFrom = 250
    expect(nextOffsetOf((await fetchWholeSheet(api, { chip: 'ALL' }, { onFirst: () => undefined })).items)).toBe(250)
    // The first page that fails is an error, as before.
    failFrom = 0
    await expect(fetchWholeSheet(api, { chip: 'ALL' })).rejects.toThrow('no network')
  })

  it('no price key ever, even from a price holder’s read (the orders sheet has no price column for anybody)', () => {
    const read = ordersSchema.parse({ asOf: '2026-11-28T10:00:00Z', seesPrices: true, chip: 'ALL', chips: [], count: 3, items: [row('ORDER'), row('REQUEST'), row('DRAFT')], live: { events: [] } })
    expect(keysOf(read).some((key) => MONEY.test(key))).toBe(true)
    expect(keysOf(sheetRowsOf(read, 'en')).filter((key) => MONEY.test(key))).toEqual([])
  })

  it('a newer answer’s unknown wait kind is left out; a DRAFT row parses (owb-po1 sends `status: null`); the life note is read', () => {
    expect(row('DRAFT').waits).toEqual([{ kind: 'NEW_MESSAGES', count: 1 }])
    expect(row('DRAFT', { status: null, netAmount: null }).status).toBe('REQUESTED')
    expect(row('ORDER', { lifeNote: { kind: 'PARTLY_SHIPPED', shipped: 2, total: 6 } }).lifeNote).toEqual({ kind: 'PARTLY_SHIPPED', shipped: 2, total: 6 })
    expect(row('ORDER', { lifeNote: { kind: 'SOMETHING_ELSE' } }).lifeNote).toBeUndefined()
    expect(lifeOf({ kind: 'REQUEST', life: undefined })).toBe('SENT')
    expect(pageOf({ kind: 'REQUEST', id: 'r', page: undefined })).toBeNull()
  })
})

describe('owb-po7.2: drafts and Send', () => {
  it('Take it back on a Sent row (the factory has not confirmed); never on a confirmed order', () => {
    const sent = row('REQUEST')
    expect(sentLineOf([sent], [sent.id])?.takeBack).toEqual([sent.id])
    expect(sentLineOf([row('ORDER', { id: sent.id })], [sent.id])?.takeBack).toEqual([])
    expect(sentLineOf([sent], [])).toBeNull()
  })

  it('an order just sent that the list does not hold keeps its name, its number, its page and the way back: it is read by itself', () => {
    const own = { seq: 7, words: { it: 'Il vostro ordine 7', en: 'Your order 7' } }
    const sent = draftRecord({ request: { id: 'r-9', status: 'SENT', subject: 'Test suits', yourNumber: own, may: { send: false, withdraw: true, discard: false, takeBack: true } } }).request
    expect(sentElsewhere([row('DRAFT')], ['r-9'])).toEqual(['r-9'])
    expect(sentElsewhere([row('REQUEST', { id: 'r-9' })], ['r-9'])).toEqual([])
    expect(sentLineOf([sentRowOf(sent)!], ['r-9'])).toMatchObject({ titles: ['Test suits'], numbers: ['Your order 7'], takeBack: ['r-9'], page: { kind: 'request', id: 'r-9' } })
    // Confirmed meanwhile: its page is the order's, and nothing goes back.
    const confirmed = sentRowOf({ ...sent, status: 'ACCEPTED', salesOrder: { id: 'o-9', number: 'x' }, may: { send: false, withdraw: false, discard: false, takeBack: false } })
    expect(sentLineOf([confirmed!], ['r-9'])).toMatchObject({ titles: ['Test suits'], takeBack: [], page: { kind: 'order', id: 'o-9' } })
    for (const status of ['DRAFT', 'WITHDRAWN', 'REFUSED'] as const) expect(sentRowOf({ ...sent, status }), status).toBeNull()
  })

  // owr-s2-6 (P16; prototype portal.js `sentBanner`; moved on purpose — was "Take it back + OK"): the green line after Send says "Open the
  // order · Take it back · OK" for ONE order (its page: the request until the factory confirms); several sent: no "Open the order".
  it('after Send: "Open the order · Take it back · OK" for one order (its own page), "The factory has it."; several: none of it', () => {
    const sent = row('REQUEST', { page: { kind: 'request', id: 'r-1' } })
    expect(sentLineOf([sent], [sent.id])?.page).toEqual({ kind: 'request', id: 'r-1' })
    expect(sentLineOf([sent, row('REQUEST', { id: 'r-2' })], [sent.id, 'r-2'])?.page).toBeNull()
    const one = textOf(render(createElement(SentLine, { model: { titles: ['Race suits 2027'], takeBack: true, busy: false, refused: null, open: '/p/X/orders/requests/r-1' } })))
    expect(one.indexOf('Open the order')).toBeGreaterThanOrEqual(0)
    expect(one.indexOf('Open the order')).toBeLessThan(one.indexOf('Take it back'))
    expect(one.indexOf('Take it back')).toBeLessThan(one.indexOf('OK'))
    expect(one).toContain('The factory has it.')
    expect(render(createElement(SentLine, { model: { titles: ['Race suits 2027'], takeBack: true, busy: false, refused: null, open: '/p/X/orders/requests/r-1' } }))).toContain('href="/p/X/orders/requests/r-1"')
    const many = textOf(render(createElement(SentLine, { model: { titles: ['A', 'B'], takeBack: true, busy: false, refused: null, open: null } })))
    expect(many).not.toContain('Open the order')
    expect(many).toContain('The factory has them.')
    expect(textOf(render(createElement(SentLine, { model: { titles: ['Race suits 2027'], takeBack: false, busy: false, refused: null, open: '/p/X/orders/requests/r-1' } }), 'it'))).toContain("Aprite l'ordine")
  })

  it('the bin of a draft and "Delete the drafts" go at once and can be taken back; only a draft is ever deleted', () => {
    const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("else if (act === 'deleteDraft') acts.removeDrafts([row.id])")
    expect(page).toContain('acts.removeDrafts(keys.filter((key) => draftOf(key)?.may?.delete ?? false))')
    const acts = readFileSync(new URL('../acts/use-order-acts.tsx', import.meta.url), 'utf8')
    expect(acts).toMatch(/holdDiscards\([^)]*\)[\s\S]*doneWithUndo\([\s\S]*bringBack\(/)
    expect(bulkOf([row('DRAFT'), row('ORDER')], ['draft-1', 'order-1']).remove.map((entry) => entry.id)).toEqual(['draft-1'])
  })

  // owr-s2-15 (moved pin; look round 2 C-P2, prototype portal.js `list = all.filter(def[3])`): was "drafts are in the drafts bar, not the
  // list" (the old List's own rows, `listedRows`, gone) — the List shows the Sheet's rows: the drafts too, the withdrawn ones behind their chip.
  it('withdrawn rows hide behind their chip; the List and the Sheet show the same rows (drafts too); one the factory refused is always there', () => {
    const rows = [row('ORDER'), row('REQUEST', { id: 'gone-1', life: 'WITHDRAWN' }), row('DRAFT')]
    const ctx = { locale: 'en' as const, t: (key: string) => key, ownColumns: [] }
    expect(sheetOrdersOf(rows, ctx, false).map((entry) => entry.key)).toEqual(['order-1', 'draft-1'])
    expect(sheetOrdersOf(rows, ctx, true).map((entry) => entry.key)).toEqual(['order-1', 'gone-1', 'draft-1'])
    expect(sheetOrdersOf([row('REQUEST', { id: 'no-1', life: 'WITHDRAWN', lifeNote: { kind: 'REFUSED' } })], ctx, false).map((entry) => entry.key)).toEqual(['no-1'])
    // Its state is the factory's word, never "Withdrawn" as if the customer had done it.
    expect(sheetOrdersOf([row('REQUEST', { id: 'no-1', life: 'WITHDRAWN', lifeNote: { kind: 'REFUSED' } }), row('REQUEST', { id: 'own-1', life: 'WITHDRAWN' })], ctx, true).map((entry) => entry.refused)).toEqual([true, false])
    expect(draftsOf(rows).map((entry) => entry.id)).toEqual(['draft-1'])
    expect(withdrawnCount(rows)).toBe(1)
    expect(textOf(render(createElement(WithdrawnChip, { count: 1, shown: false })))).toBe('Withdrawn 1')
  })
})

describe('owb-po7.3 + po7.4: picture, Waits · news, Details, phone', () => {
  it('the picture is a real button with words (keyboard reaches it); no picture door on a withdrawn row or without the right', () => {
    const html = render(createElement(PictureButton, { picture: createElement('span', null, 'pic'), label: 'The picture of the order: change it', onPress: () => undefined }))
    expect(html).toMatch(/^<button type="button" class="fw-pos-pic" aria-label="The picture of the order: change it"/)
    expect(pictureDoorOf(row('DRAFT'))).toEqual({ kind: 'request', id: 'draft-1' })
    expect(pictureDoorOf(row('ORDER', { life: 'WITHDRAWN' }))).toBeNull()
    expect(pictureDoorOf(row('ORDER', { may: { edit: false, send: false, delete: false, takeBack: false, picture: false } }))).toBeNull()
  })

  it('every Waits · news chip is a door: a message → the chat · the design → the design · the rest → the order', () => {
    const chips = waitChipsOf([{ kind: 'LATE', count: null }, { kind: 'DESIGN_APPROVAL', count: null }, { kind: 'NEW_MESSAGES', count: 2 }, { kind: 'ASKED', count: 0 }])
    expect(chips.map((chip) => [chip.kind, chip.door])).toEqual([['NEW_MESSAGES', 'chat'], ['DESIGN_APPROVAL', 'design'], ['LATE', 'page']])
    const html = render(createElement(WaitsChips, { chips }), 'it')
    expect(html.match(/<button type="button" class="fw-pos-chip"/g)).toHaveLength(3)
    expect(textOf(html)).toContain('2 nuovi')
  })

  it('Details: the own columns the row uses, every line’s values; the list draws a life chip and the picture button on the phone card too', () => {
    const details = detailsOf(row('ORDER'), [{ id: 'c-remake', name: 'Remake', kind: 'YES_NO', choices: [], closed: false, version: 1 }, { id: 'c-other', name: 'Other', kind: 'TEXT', choices: [], closed: false, version: 1 }])
    expect(details.columns.map((column) => column.id)).toEqual(['c-remake'])
    expect(details.lines).toEqual([{ 'c-remake': true }])
    const list = readFileSync(new URL('../view/OrdersListView.tsx', import.meta.url), 'utf8')
    // owb-po-f1c: Waits · news and Details are the Sheet's columns (S2's part, the default view); the List keeps its own columns and room.
    expect(list).not.toMatch(/column\('(waits|details)'/)
    expect(list).toMatch(/StateChip life=\{lifeOf\(row\.order\)!\}/)
    expect(list).toMatch(/const cardPicture = \(row: ListRow, view: ListRowView\)/)
  })

  it('on a phone (and any screen with no hover) the camera always shows', () => {
    const css = readFileSync(new URL('./sheet.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(max-width: 719px\), \(hover: none\) \{\n  \.fw-pos-cam \{ opacity: 1; \}/)
  })

  it('the gallery cases (empty, the List, sent, late, many columns) draw in both languages with no key left', () => {
    const cases = everyCase(designScreen)
    expect(new Set(cases.map(([, id]) => id))).toEqual(new Set(['empty', 'list', 'sent', 'late', 'columns']))
    for (const [locale, id, html] of cases) expect(leftKeys(html, ['ordersSheet', 'waits', 'own', 'chips']), `${locale} ${id}`).toEqual([])
  })
})

describe('owb-po7b (po7.1): the portal page mounts S2\u2019s ONE sheet part, kind portal, with no price key', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [{ id: 'c-remake', name: 'Remake', kind: 'YES_NO' as const, choices: [], closed: false, version: 1 }] }

  it('the page draws OrdersSheet with kind "portal", the portal columns and its pictures by record (requests under requestIds)', () => {
    const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')
    // owr-s2-3 (P12, pin moved): the columns are the ones the person picked in Customise (every portal column by default)
    expect(page).toMatch(/<OrdersSheet\n\s+kind="portal"\n\s+orders=\{sheetOrders\}\n\s+columns=\{sheetColumns\}/)
    expect(page).toContain('useState<readonly SheetColumnId[]>(PORTAL_SHEET_COLUMNS)')
    expect(page).toMatch(/sourceOf: \(record\) => \(record\.kind === 'REQUEST' \? 'customerRequest' : 'customerOrder'\)/)
    expect(page).toContain("{look === 'where' ? where : look === 'sheet' ? sheet : list}")
    expect(PORTAL_SHEET_COLUMNS).toEqual(['what', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act'])
    expect(PORTAL_SHEET_FILTERS).toEqual(['OPEN', 'SHIPPED', 'DELIVERED', 'DRAFT', 'ALL'])
    // owb-po-lm2: the Home's tiles (`?chip=OPEN|SHIPPED|ALL|DELIVERED`) land on their tab; another word is no tab (the page then shows In work).
    expect(['OPEN', 'SHIPPED', 'ALL', 'DELIVERED', 'REQUESTS', null].map((chip) => isPortalSheetFilter(chip))).toEqual([true, true, true, true, false, false])
    expect(page).toContain("tabNamed(search?.get('chip'))")
    // owb-po-lm2 (S2's props #2129): the looks on the tabs row, Find an order… + Export in the toolbar, tinted counts, and the
    // office-ticked portal columns after Details — never a money column.
    expect(page.match(/filtersEnd=\{<LookSwitch look=\{look\}/g)).toHaveLength(3)
    expect(page).toContain("placeholder={ts('ordersSheet.find')}")
    expect(page).toContain('.filter((column) => !column.grain)')
    expect(page).toContain("const SHEET_TAB_TONE: Readonly<Record<PortalSheetFilter, SheetTabTone>> = { DRAFT: 'slate', ALL: 'slate', OPEN: 'orange', SHIPPED: 'blue', DELIVERED: 'emerald' }")
  })

  it('every row kind becomes the part\u2019s order: ORDER an order, a Sent or Draft request a request; only a draft is typed in place', () => {
    const order = sheetOrderOf(row('ORDER'), ctx)
    const sent = sheetOrderOf(row('REQUEST'), ctx)
    const draft = sheetOrderOf(row('DRAFT'), ctx)
    expect([order.record.kind, sent.record.kind, draft.record.kind]).toEqual(['ORDER', 'REQUEST', 'REQUEST'])
    expect([order.life, sent.life, draft.life]).toEqual(['CONFIRMED', 'SENT', 'DRAFT'])
    expect([order.may.editLines, sent.may.editLines, draft.may.editLines]).toEqual([null, null, 'DRAFT'])
    expect(draft.may).toMatchObject({ send: true, deleteDraft: true, withdraw: false })
    expect(order.number).toBe('Your order 12')
    expect(order.lines[0]).toMatchObject({ key: 'order-1:l-1', text: 'Alpha race suit', material: 'Cowhide black', own: [{ columnId: 'c-remake', name: 'Remake', kind: 'YES_NO', value: true }] })
    expect(lineIdOfKey(order.lines[0]!.key)).toBe('l-1')
    expect(order.chips).toEqual([{ tone: 'info', icon: 'message-circle', words: '1 new', door: { kind: 'page', target: 'chat:order-1' } }])
  })

  it('session 2 PR 2 (N13): a line that names a product is that product (its name and kind), never "Other"; own words stay words', () => {
    const line = { seq: 1, material: null, sizes: null, pieces: 2, ownValues: {} }
    const draft = sheetOrderOf(
      row('DRAFT', {
        lines: [
          { ...line, id: 'l-1', model: { kind: 'OWN', words: 'ST-0011 Race suit No. 27', garmentType: null }, product: { code: 'ST-0011', name: 'Race suit No. 27', productType: 'SUIT' } },
          { ...line, id: 'l-2', seq: 2, model: { kind: 'TEXT', words: 'Cardboard tags', garmentType: null }, product: null },
        ],
      }),
      ctx,
    )
    expect(draft.lines.map((entry) => productFaceOf({ product: entry.product ? { name: entry.product.name, type: entry.product.productType ?? null } : null, words: entry.text }))).toMatchObject([
      { kind: 'product', name: 'Race suit No. 27', type: 'SUIT' },
      { kind: 'other', words: 'Cardboard tags' },
    ])
    expect(productsOf(draft).names).toEqual(['Race suit No. 27', 'Cardboard tags'])
  })

  it('no price key in anything the part is given, even from a price holder\u2019s read; a withdrawn row only behind its chip', () => {
    const rows = [row('ORDER'), row('REQUEST'), row('DRAFT'), row('REQUEST', { id: 'gone-1', life: 'WITHDRAWN' })]
    expect(keysOf(rows).some((key) => MONEY.test(key))).toBe(true)
    expect(keysOf(sheetOrdersOf(rows, ctx, true)).filter((key) => MONEY.test(key))).toEqual([])
    expect(sheetOrdersOf(rows, ctx, false).map((entry) => entry.key)).toEqual(['order-1', 'request-1', 'draft-1'])
    expect(sheetOrdersOf(rows, ctx, true)).toHaveLength(4)
  })
})

// ── owb-po-lm2d (look S1 row 2): one count rule, Export at the right, the band's + New order, a sent order never titled Draft ─────────
describe('owb-po-lm2d — the Orders sheet: tabs and rows count alike; Export last; "+ New order"; a sent order is "Your order"', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [] }
  const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')

  it('ONE rule for the tab counts and the rows: All holds every row (drafts + sent + orders), each tab its life words', () => {
    const lives = ['DRAFT', 'SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED'] as const
    const held = (filter: (typeof PORTAL_SHEET_FILTERS)[number]) => lives.filter((life) => tabHolds(filter, life))
    expect(held('ALL')).toEqual([...lives])
    expect(held('OPEN')).toEqual(['SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP'])
    expect(held('SHIPPED')).toEqual(['SHIPPED', 'AT_OUR_WAREHOUSE'])
    expect(held('DELIVERED')).toEqual(['DELIVERED'])
    expect(held('DRAFT')).toEqual(['DRAFT'])
    // In work + Shipped + Delivered + Drafts = All: no row counted twice, none left out.
    expect(held('OPEN').length + held('SHIPPED').length + held('DELIVERED').length + held('DRAFT').length).toBe(held('ALL').length)
    // The page reads every row once (chip ALL) in the Sheet and counts the tabs from those rows — the same rows the tab then shows.
    // owr-s2-15 (moved pin; look round 2 C-P2): the List reads the same rows as the Sheet (was "ALL in the Sheet, the group in the List")
    expect(page).toContain("const chipNow = 'ALL'")
    expect(page).toContain('const sheetOrders = allSheetOrders.filter((order) => tabHolds(sheetFilter, order.life))')
    expect(page).toContain('count: read ? allSheetOrders.filter((order) => tabHolds(id, order.life)).length : null')
    expect(page).not.toContain('read?.chips.some((chip) => chip.chip === id)')
  })

  // owr-s2-7 (moved pin, the new truth — prototype sheet.js:165 sheetbar: "Prices ›" · (Withdrawn) · "✓ Autosave on" · New row · Customise ·
  // Export): owr-s2-3 put + New row and Customise before Export, owr-s2-7 put "Prices ›" before the autosave words (the part's toolbarAside).
  it('the toolbar\u2019s right side in the prototype\u2019s order: Prices › · Autosave · New row · Customise · Export (last); none beside the search', () => {
    const toolbar = page.slice(page.indexOf('toolbar={'), page.indexOf('toolbarEnd={'))
    expect(toolbar).not.toContain("ts('ordersSheet.export')")
    expect(toolbar).not.toContain("ts('ordersSheet.prices')")
    const aside = page.slice(page.indexOf('toolbarAside={'), page.indexOf('toolbar={'))
    expect(aside).toContain("{ts('ordersSheet.prices')} <ChevronRight size={14} aria-hidden />")
    const end = page.slice(page.indexOf('toolbarEnd={'))
    expect(end).toMatch(/^toolbarEnd=\{\s*<>\s*\{mayDraft \? \(\s*<Button size="sm" heldReason=\{heldOffline\} onClick=\{\(\) => setNewRowFocus\(\(count\) => count \+ 1\)\}>/)
    const newRow = end.indexOf("tsheet('office.newRow')")
    const customise = end.indexOf("tsheet('office.customise.open')")
    const exportAt = end.indexOf("ts('ordersSheet.export')")
    expect(newRow).toBeGreaterThan(0)
    expect(customise).toBeGreaterThan(newRow)
    expect(exportAt).toBeGreaterThan(customise)
    expect(end.slice(exportAt, end.indexOf('</>'))).not.toContain('<Button') // Export is the last control
    // the part draws toolbarAside before the autosave words and toolbarEnd after them
    const part = readFileSync(new URL('../../../../lib/orders-sheet/view/OrdersSheet.tsx', import.meta.url), 'utf8')
    expect(part.indexOf('{props.toolbarAside')).toBeLessThan(part.indexOf('<SaveWords save={save} t={t} />'))
    expect(part.indexOf('{props.toolbarEnd}')).toBeGreaterThan(part.indexOf('<SaveWords save={save} t={t} />'))
  })

  it('the band\u2019s New order carries its plus icon (the prototype\u2019s "+ New order")', () => {
    const band = readFileSync(new URL('../band.ts', import.meta.url), 'utf8')
    expect(band).toContain("href: input.newOrder, icon: createElement(Plus, { size: 16, 'aria-hidden': true })")
  })

  it('a sent order without its number yet is "Your order" (never "Draft"); a draft has no number (the part says Draft); an order its own', () => {
    expect(sheetOrderOf(row('REQUEST'), ctx).number).toBe('Your order')
    expect(sheetOrderOf(row('DRAFT'), ctx).number).toBeNull()
    expect(sheetOrderOf(row('ORDER'), ctx).number).toBe('Your order 12')
    const it = createTranslator('it', CATALOGUE.it['portal-ordering'] ?? {})
    expect(sheetOrderOf(row('REQUEST'), { ...ctx, locale: 'it', t: it }).number).toBe('Il vostro ordine')
  })

  // owr-s2-22 (design core.js:352 `portalNo`; lead 14): the read's `yourNumber` of a SENT request — given at its Send, the same on the order.
  it('owr-s2-22: a sent order with its number is "Your order 7" (en + it) in the Sheet, the List and the picture window; a draft none', () => {
    const seven = { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } }
    expect(sheetOrderOf(row('REQUEST', { yourNumber: seven }), ctx).number).toBe('Your order 7')
    const it = createTranslator('it', CATALOGUE.it['portal-ordering'] ?? {})
    expect(sheetOrderOf(row('REQUEST', { yourNumber: seven }), { ...ctx, locale: 'it', t: it }).number).toBe('Il vostro ordine 7')
    expect(sheetOrderOf(row('DRAFT'), ctx).number).toBeNull()
    expect(sheetRowsOfOrder(row('REQUEST', { yourNumber: seven }), 'en')[0]).toMatchObject({ row: 'P', kind: 'REQUEST', yourNumber: 'Your order 7' })
    expect(JSON.stringify(sheetOrderOf(row('REQUEST', { yourNumber: seven }), ctx))).not.toMatch(/\b(SO|RQ|SH)-\d/)
    // owr-s2-42 item 6 (pin moved, look round 8 M-113): the subject is the record's own (else the row's), never the PO in its place.
    expect(page).toContain("setPicture({ page, number: order.yourNumber ? order.yourNumber.words[locale === 'it' ? 'it' : 'en'] : ts('ordersSheet.yourOrder'), subject: subjectOf(record.request.subject), version: record.request.version")
  })
})
// ── end owb-po-lm2d

// ── owb-po-lm2e (look S1 row 2, final round: a phone) ─────────────────────────────────────────────────────────────────────────────
describe('owb-po-lm2e — the Orders sheet on a phone: 64 px card pictures, tabs only', () => {
  it('the cards draw the order picture at 64 px; a phone’s tabs stand alone (the other look is in the band’s menu)', () => {
    const css = readFileSync(new URL('./sheet.css', import.meta.url), 'utf8')
    // owb-po-lm7 (moved on purpose): the 64 px card picture is S2's part now (#2229); the portal's own rule went.
    expect(css).not.toContain('--fw-rpic-size: 64px')
    expect(readFileSync(new URL('../../../../lib/orders-sheet/orders-sheet.css', import.meta.url), 'utf8')).toContain('.fw-osh-card .fw-rpic-phone {\n  --fw-rpic-size: 64px;\n}')
    expect(readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')).toMatch(/phone && mayBoard \? \[\{ id: 'look'/)
    expect(readFileSync(new URL('../view/PortalListView.tsx', import.meta.url), 'utf8')).toContain('<SheetFilterTabs filters={props.filters} />')
  })
})
// ── end owb-po-lm2e

// ── owb-po-lm7 (S2's lm24, #2229): the department dot strip on orders, the C row's picture ──────────────────────────────────────────
describe('owb-po-lm7 — the sheet gets each order\u2019s departments and each line\u2019s picture', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [] }
  const departments = [{ no: 1, state: 'DONE' }, { no: 3, state: 'NOW' }, { no: 5, state: 'TO_COME' }]
  const linePicture = { small: { url: 'https://store.example/l-1.webp', expiresAt: '2026-11-29T10:01:00.000Z' } }

  // owr-s2-fx2 (moved with owr-s2-3 P8, on purpose; P/ui.js deptBar, P/portal.js:24 + :39): a draft and a sent order draw their bar too \u2014
  // every department still to come, as the server sends it (a true "not started", never invented); none sent: no strip.
  it('an order passes its departments in the part\u2019s words; a draft or a sent order its departments to come; none sent: [] = no strip', () => {
    expect(sheetOrderOf(row('ORDER', { departments }), ctx).departments).toEqual([{ no: 1, state: 'done' }, { no: 3, state: 'now' }, { no: 5, state: 'later' }])
    expect(sheetOrderOf(row('ORDER'), ctx).departments).toEqual([])
    const toCome = [{ no: 1, state: 'TO_COME' }, { no: 3, state: 'TO_COME' }]
    for (const kind of ['REQUEST', 'DRAFT'] as const) {
      expect(sheetOrderOf(row(kind, { departments: toCome }), ctx).departments, kind).toEqual([{ no: 1, state: 'later' }, { no: 3, state: 'later' }])
      expect(sheetOrderOf(row(kind), ctx).departments, kind).toEqual([])
    }
    // A word the page does not know never fails the read (the strip is left out).
    expect(row('ORDER', { departments: [{ no: 1, state: 'SOMEWHERE' }] }).departments).toBeUndefined()
  })

  it('an order in the work passes the board’s word for its stage, in the reader’s language; none sent: none', () => {
    const stage = { it: 'Taglio', en: 'Cutting' }
    expect(sheetOrderOf(row('ORDER', { stage }), ctx).stageWord).toBe('Cutting')
    expect(sheetOrderOf(row('ORDER', { stage }), { ...ctx, locale: 'it' }).stageWord).toBe('Taglio')
    expect(sheetOrderOf(row('ORDER', { stage: null }), ctx).stageWord).toBeNull()
    expect(sheetOrderOf(row('ORDER'), ctx).stageWord).toBeNull()
  })

  it('a line passes its small picture (null: the kind mark); an answer without one reads null', () => {
    const base = row('ORDER')
    const withPicture = row('ORDER', { lines: base.lines!.map((line) => ({ ...line, picture: linePicture })) })
    expect(sheetOrderOf(withPicture, ctx).lines[0]!.picture).toEqual({ url: 'https://store.example/l-1.webp' })
    expect(sheetOrderOf(base, ctx).lines[0]!.picture).toBeNull()
    expect(keysOf(sheetOrdersOf([withPicture], ctx, true)).filter((key) => MONEY.test(key))).toEqual([])
  })
})
// ── end owb-po-lm7

// ── owb-po-f4b (F3 browser stops th1b / th7): a request written like an e-mail is a row of the Sheet, as of the List ──────────────────
describe('owb-po-f4b — the Sheet lists the requests written like an e-mail (the door po7b lost)', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t }
  const inquiry = (over: Record<string, unknown> = {}): RequestRow =>
    requestRowSchema.parse({
      id: 'inq-7',
      number: 'INQ-2026-0007',
      yourNumber: { seq: 7, words: { it: 'La vostra richiesta 7', en: 'Your request 7' } },
      customerRef: 'PO-EX-9',
      subject: 'Twelve rain jackets',
      state: { code: 'BEING_REVIEWED', words: { it: 'In esame', en: 'Being reviewed' }, open: true, needsYou: false },
      wantedDate: '2027-03-01',
      receivedAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-21T09:00:00.000Z',
      pieces: 12,
      ...over,
    })

  it('a P row with no lines: "Your request 7" (never INQ-), its subject, the date wanted, its pieces, Sent, never typed', () => {
    const row = sheetOrderOfInquiry(inquiry(), ctx)
    expect(row).toMatchObject({ key: 'inquiry:inq-7', record: { kind: 'REQUEST', id: 'inquiry:inq-7' }, number: 'Your request 7', subject: 'Twelve rain jackets', wantedFor: '2027-03-01', pieces: 12, life: 'SENT', lines: [], departments: [], picture: null })
    expect(row.may).toEqual({ open: true, send: false, deleteDraft: false, withdraw: false, askCancel: false, editLines: null, pick: false, picture: false })
    expect(JSON.stringify(row)).not.toMatch(/INQ-/)
    expect(sheetOrderOfInquiry(inquiry({ yourNumber: null }), ctx).number).toBe('Request')
    expect(isInquiryKey(row.key) && inquiryIdOfKey(row.key)).toBe('inq-7')
    expect(isInquiryKey('order-1')).toBe(false)
  })

  it('its state is the news chip (amber when it needs you) whose door is the request\u2019s page; closed states are closed', () => {
    expect(sheetOrderOfInquiry(inquiry(), ctx).chips).toEqual([{ tone: 'neutral', icon: 'mail', words: 'Being reviewed', door: { kind: 'page', target: 'open:inquiry:inq-7' } }])
    const needs = sheetOrderOfInquiry(inquiry({ state: { code: 'NEED_INFO', words: { it: 'Serve una risposta', en: 'We need something from you' }, open: true, needsYou: true } }), ctx)
    expect(needs.chips[0]).toMatchObject({ tone: 'warning', icon: 'hourglass', words: 'We need something from you' })
    expect(['SENT', 'NEED_INFO', 'QUOTE_SENT', 'ORDER_WAITING'].map((code) => inquiryLifeOf(code as never))).toEqual(['SENT', 'SENT', 'SENT', 'SENT'])
    expect(inquiryLifeOf('ORDER_CONFIRMED')).toBe('CONFIRMED')
    expect(['DECLINED', 'CLOSED', 'WITHDRAWN'].map((code) => inquiryLifeOf(code as never))).toEqual(['WITHDRAWN', 'WITHDRAWN', 'WITHDRAWN'])
  })

  it('the Sheet shows the requests the List shows: the group, the search, the one that needs you on top; the tabs count them', () => {
    const rows = [
      inquiry(),
      inquiry({ id: 'inq-8', yourNumber: { seq: 8, words: { it: 'La vostra richiesta 8', en: 'Your request 8' } }, subject: 'Gloves', state: { code: 'NEED_INFO', words: { it: 'Serve', en: 'Needs you' }, open: true, needsYou: true } }),
      inquiry({ id: 'inq-9', subject: 'Old one', state: { code: 'CLOSED', words: { it: 'Chiusa', en: 'Closed' }, open: false, needsYou: false } }),
    ]
    expect(sheetOrdersOfInquiries(null, '', rows, ctx, false).map((row) => row.key)).toEqual(['inquiry:inq-8', 'inquiry:inq-7'])
    expect(sheetOrdersOfInquiries(null, 'rain', rows, ctx, false).map((row) => row.key)).toEqual(['inquiry:inq-7'])
    expect(sheetOrdersOfInquiries('CLOSED_REQUESTS', '', rows, ctx, true).map((row) => row.key)).toEqual(['inquiry:inq-9'])
    expect(sheetOrdersOfInquiries('IN_PRODUCTION', '', rows, ctx, false)).toEqual([])
    const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')
    // owr-s2-15 (moved pin; C-P2): the Sheet's rows are the List's too (was: none in the List)
    expect(page).toContain("const allSheetOrders = [...sheetOrdersOfInquiries(group, q, requests.state === 'ready' ? requests.rows : [], sheetCtx, showWithdrawn), ...sheetOrdersOf(rows, sheetCtx, showWithdrawn)]")
    expect(page).toContain('count: read ? allSheetOrders.filter((order) => tabHolds(id, order.life)).length : null')
  })

  it('every door of such a row opens the request\u2019s page; typing refuses; its picture is never read', () => {
    const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')
    // FR-10 (R2 #3) moved the pin: the door says it opens an e-mail request (`?k=email`), so the request's page reads only that one.
    expect(page).toMatch(/if \(isInquiryKey\(key\)\) \{\s*router\.push\(requestHref\(frame\.prefix, inquiryIdOfKey\(key\), \{ email: true \}\)\)[^\n]*\s*return\s*\}/)
    // owr-s2-3 (pin moved): a row that is neither an order (an ask) nor a draft refuses in the page's words
    expect(page).toContain("if (!order) return refused('ordersSheet.typeDraftOnly')")
    expect(page).toContain('const asked = ids.filter((id) => !isInquiryKey(id))')
    expect(page).toContain('<SheetPicturesProvider value={{ read: sheetPictures,')
  })
})
// ── end owb-po-f4b

// ── owr-s2-3 (the ONE sheet, the portal door; prototype sheet.js newsChips, sheetCell `askable`, :91-92, :165; portal.js draftsBar) ─────
describe('owr-s2-3 — the portal door of the ONE sheet', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [], mayAsk: true, mayOrder: true }
  const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')

  it('P15: "1 new", then "Remake of …" (violet, a door to that order), then "Graphics help" (pink, the chat), then what waits', () => {
    const order = sheetOrderOf(row('ORDER', { remakeOf: { id: 'old-1', yourNumber: { seq: 13, words: { it: 'Il vostro ordine 13', en: 'Your order 13' } } }, designerHelps: true, waits: [{ kind: 'LATE', count: null }, { kind: 'NEW_MESSAGES', count: 1 }] }), ctx)
    expect(order.chips.map((chip) => [chip.words, chip.hue ?? chip.tone, chip.door?.target ?? null])).toEqual([
      ['1 new', 'info', 'chat:order-1'],
      ['Remake of Your order 13', 'violet', 'remake:order-1'],
      ['Graphics help', 'pink', 'chat:order-1'],
      ['Late', 'danger', 'open:order-1'],
    ])
    expect(sheetOrderOf(row('ORDER'), ctx).chips.map((chip) => chip.words)).toEqual(['1 new']) // an older answer: as before
    expect(page).toContain("else if (act === 'remake' && row.remakeOf) router.push(recordHref(frame.prefix, row.remakeOf.id))")
  })

  // Next round 2026-12-18 (PR-2's leftover): the P row's pieces are what stays — the pieces closed short taken off (ONE rule with the List).
  it('an order closed short in part: its P row counts the pieces that stay, in the part and in the rows; an older answer: every piece', () => {
    const short = row('ORDER', { pieces: { ordered: 6, shipped: 2, open: 0, closedShort: 4 } })
    expect(orderRowSchema.parse(short).pieces).toEqual({ ordered: 6, shipped: 2, open: 0, closedShort: 4 })
    expect(sheetOrderOf(short, ctx).pieces).toBe(2)
    expect((sheetRowsOfOrder(short, 'en')[0] as { pieces: number }).pieces).toBe(2)
    expect(sheetOrderOf(row('ORDER'), ctx).pieces).toBe(6)
  })

  it('P14: a confirmed order\'s lines carry their open asks ("⌛ to"), its cells are asked (ASK), its "x" asks the factory to cancel', () => {
    const asks = [{ askId: 'a-1', column: 'sizes', from: '2 × 50', to: '50 × 3', countered: false, by: { who: 'YOU', name: null } }, { askId: 'a-2', column: 'SOMETHING', from: 'x', to: 'y' }]
    const order = sheetOrderOf(row('ORDER', { lines: [{ id: 'l-1', seq: 1, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: null, sizes: '2 × 50', pieces: 2, ownValues: {}, asks }] }), ctx)
    expect(order.lines[0]!.asks).toEqual([{ requestId: 'a-1', column: 'sizes', from: '2 × 50', to: '50 × 3' }])
    expect(order.may).toMatchObject({ editLines: 'ASK', askCancel: true, withdraw: false })
    expect(sheetOrderOf(row('ORDER'), { ...ctx, mayAsk: false }).may).toMatchObject({ editLines: null, askCancel: false })
    expect(sheetOrderOf(row('ORDER', { life: 'SHIPPED', status: 'SHIPPED' }), ctx).may).toMatchObject({ editLines: null, askCancel: false })
    // the page: a typed Sizes / Pieces cell of an order is ONE change ask (cells of line · size · pieces); the "x" opens the Ask at Cancel
    expect(page).toContain("await askRequest(api, orderId, { kind: 'CHANGE', cells: cells.map((cell) => ({ lineId, size: cell.size, quantity: cell.quantity })) }, newIdempotencyKey())")
    expect(page).toContain("return { kind: 'ASKED' }")
    expect(page).toContain("else if (act === 'askCancel' && href) router.push(`${href}?ask=CANCEL`)")
    expect(page).toContain("mayAsk: frame.me.permissions.includes('portal.salesOrders.ask') && !frame.me.preview")
  })

  it('P5: a sent order\'s "x" withdraws it after a question (today\'s Withdraw, kept); a draft has no "x" — its bin deletes it after a question', () => {
    const sent = sheetOrderOf(row('REQUEST'), ctx)
    expect(sent.may).toMatchObject({ withdraw: true, editLines: null })
    expect(sheetOrderOf(row('REQUEST'), { ...ctx, mayOrder: false }).may.withdraw).toBe(false)
    expect(sheetOrderOf(row('REQUEST', { lifeNote: { kind: 'QUOTE' } }), ctx).may.withdraw).toBe(false) // answered with a quote: decided
    expect(sheetOrderOf(row('DRAFT'), ctx).may).toMatchObject({ withdraw: false, deleteDraft: true })
    expect(page).toContain("else if (act === 'withdraw') setAskWithdraw(row.id)")
    expect(page).toContain('await withdrawSent(api, id, record.request.version, newIdempotencyKey())')
    const api = readFileSync(new URL('../../neworder/api.ts', import.meta.url), 'utf8')
    expect(api).toContain("api.post(`${path(id)}/withdraw`, { body: { version }, schema: recordSchema, idempotencyKey })")
    expect(page).toContain("title={ts('ordersSheet.withdrawOne', {")
    expect(t('ordersSheet.withdrawOne', { title: 'X' })).toBe('Withdraw “X”? The factory does not have it any more. It is kept under “Withdrawn”.')
  })

  it('P8: a Draft or Sent order draws its department bar too (every step to come)', () => {
    const draft = sheetOrderOf(row('DRAFT', { departments: [{ no: 1, state: 'TO_COME' }, { no: 2, state: 'TO_COME' }] }), ctx)
    expect(draft.departments).toEqual([{ no: 1, state: 'later' }, { no: 2, state: 'later' }])
    expect(sheetOrderOf(row('DRAFT', { departments: null }), ctx).departments).toEqual([])
  })

  it('P13: a draft\'s catalogue line takes its sizes (one size: its pieces); a line in the customer\'s words its words, material, sizes, pieces', () => {
    expect(page).toContain('await changeLine(api, order.id, lineId, { version, sizes }, newIdempotencyKey())')
    expect(page).toContain("if (catalogue.sizes.length !== 1) return refused('ordersSheet.askSizesInstead')")
    expect(page).toContain("else if (commit.column === 'material') await changeCustomLine(api, order.id, line.id, { version, colourText: value === '' ? null : value }, newIdempotencyKey())")
    expect(page).toContain('await changeCustomLine(api, order.id, line.id, { version, sizes }, newIdempotencyKey())')
  })

  it('P12: the toolbar after "Autosave on" — + New row (the "New order" row takes the cursor) · Customise (the ONE window, this browser) · Export', () => {
    expect(page).toContain('onClick={() => setNewRowFocus((count) => count + 1)}')
    expect(page).toContain('newRowFocus={newRowFocus}')
    expect(page).toContain('<PreferencesModal')
    expect(page).toContain('pickSheetColumns(pickedOfPreferences(next, PORTAL_SHEET_COLUMNS))')
    expect(page).toContain('window.localStorage.setItem(PORTAL_COLUMNS_KEY, JSON.stringify(next))')
    expect(page.indexOf("tsheet('office.newRow')")).toBeLessThan(page.indexOf("tsheet('office.customise.open')"))
    expect(page.indexOf("tsheet('office.customise.open')")).toBeLessThan(page.lastIndexOf("{ts('ordersSheet.export')}"))
  })

  it('walk 33: the bulk acts count the drafts picked ("Send the drafts · 2…", "Delete the drafts · 2"); the review window has the note and the pictures', () => {
    expect(page).toContain("{ id: 'send', words: ts('ordersSheet.sendDrafts'), icon: 'send', primary: true, ellipsis: true, countOf:")
    expect(page).toContain("countOf: (keys: readonly string[]) => keys.filter((key) => draftOf(key)?.may?.delete ?? false).length")
    expect(page).toContain("noteDoor: true")
    expect(page).toContain("pictures: { read: sheetPictures, source: 'customerRequest' }")
    expect(page).toContain('const note = joinedNoteOf(draft.note, review.note)')
  })

  it('every new word in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = createTranslator(locale, CATALOGUE[locale]['portal-ordering'] ?? {})
      for (const key of ['remakeOf', 'remakeOfTip', 'designerHelps', 'designerHelpsTip', 'withdraw', 'withdrawOne', 'withdrawnOne', 'askInWindow', 'typeSizes', 'askSizesInstead', 'sendDrafts']) expect(words(`ordersSheet.${key}`, { number: 'N', title: 'T' }), `${locale} ${key}`).not.toBe(`ordersSheet.${key}`)
    }
  })
})

// ── owr-s2-21 (owr-s2-15's ask; prototype ui.js deptBar / lifeChip0, round 36 W2-23): a customer at share level "Status" ────────────────
describe('owr-s2-21 — share level "Status": the server sends departments null → no dot strip, no department now, the life word', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [] }
  it('an order in production with departments null: [] (no strip) and no department now — its chip says the life word; with them: the department now', () => {
    const status = sheetOrderOf(row('ORDER', { life: 'IN_PRODUCTION', departments: null }), ctx)
    expect(status.departments).toEqual([])
    expect(status.life).toBe('IN_PRODUCTION')
    expect(workNowOf(status)).toBeNull()
    const shared = sheetOrderOf(row('ORDER', { life: 'IN_PRODUCTION', departments: [{ no: 1, state: 'DONE' }, { no: 3, state: 'NOW' }] }), ctx)
    expect(workNowOf(shared)).toBe(3)
    // A draft or a sent order at "Status": no strip either.
    for (const kind of ['REQUEST', 'DRAFT'] as const) expect(sheetOrderOf(row(kind, { departments: null }), ctx).departments, kind).toEqual([])
  })
})

// ── PR-16 (video build 2026-12-20, CUS-04): "Withdraw … It is kept under ‹Withdrawn›" — the chip counts and shows what it keeps ────────────
describe('PR-16 — a withdrawn or refused request is kept under ‹Withdrawn› (the sheet read with withdrawn=true), never acted on again', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})
  const ctx = { locale: 'en' as const, t, ownColumns: [], mayOrder: true, keepsDrafts: true }
  // As the API answers it (sheet-rows closedRows): kind REQUEST, status CANCELLED, life WITHDRAWN, nothing to do.
  const gone = row('REQUEST', { id: 'gone-1', status: 'CANCELLED', words: { it: 'Ritirata', en: 'Withdrawn' }, life: 'WITHDRAWN', may: { edit: false, send: false, delete: false, takeBack: false, picture: false } })
  const sent = row('REQUEST', { id: 'sent-1', status: 'REQUESTED' })
  const cancelled = row('ORDER', { id: 'order-9', status: 'CANCELLED', life: 'WITHDRAWN' })

  it('hidden until the chip is on, then a row that only opens: no ✕ (withdraw), no Send, no bin; a sent one keeps its ✕', () => {
    expect(sheetOrdersOf([sent, gone], ctx, false).map((order) => order.key)).toEqual(['sent-1'])
    const shown = new Map(sheetOrdersOf([sent, gone], ctx, true).map((order) => [order.key, order]))
    expect(shown.get('gone-1')).toMatchObject({ life: 'WITHDRAWN', may: { open: true, send: false, deleteDraft: false, withdraw: false, askCancel: false, editLines: null } })
    expect(shown.get('sent-1')!.may.withdraw).toBe(true)
  })

  it('the chip counts it — and the closed requests written like an e-mail it shows again (where its group lists them, under the search)', () => {
    expect(withdrawnCount([sent, gone, cancelled])).toBe(2)
    const inquiry = (id: string, code: string, subject: string): RequestRow =>
      requestRowSchema.parse({ id, number: 'INQ-2026-0001', yourNumber: null, customerRef: null, subject, state: { code, words: { it: code, en: code }, open: code !== 'WITHDRAWN' && code !== 'DECLINED', needsYou: false }, wantedDate: null, receivedAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-21T09:00:00.000Z', pieces: 1 })
    const requests = [inquiry('inq-1', 'WITHDRAWN', 'Rain jackets'), inquiry('inq-2', 'DECLINED', 'Gloves'), inquiry('inq-3', 'BEING_REVIEWED', 'Boots')]
    // Under Closed requests (the group that lists them) the chip shows them again — and counts them; everything open lists none of them.
    expect(withdrawnInquiries('CLOSED_REQUESTS', '', requests, 'en')).toBe(2)
    expect(withdrawnInquiries('CLOSED_REQUESTS', 'rain', requests, 'en')).toBe(1)
    expect(withdrawnInquiries(null, '', requests, 'en')).toBe(0)
    for (const group of [null, 'CLOSED_REQUESTS'] as const) expect(sheetOrdersOfInquiries(group, '', requests, ctx, true).filter((order) => order.life === 'WITHDRAWN'), String(group)).toHaveLength(withdrawnInquiries(group, '', requests, 'en'))
    const page = readFileSync(new URL('../OrdersPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("count={withdrawnCount(rows) + withdrawnInquiries(group, q, requests.state === 'ready' ? requests.rows : [], locale === 'it' ? 'it' : 'en')}")
    // The page asks the read for them (Home never does: its read stays as it was).
    expect(page).toMatch(/fetchWholeSheet\(api, \{ chip: chipNow, q, f, .*withdrawn: true \}, control\)/)
  })

  it('"Show more" asks from the server\u2019s own offset: a withdrawn request is no counted row (a cancelled order is)', () => {
    expect(nextOffsetOf([row('DRAFT'), sent, gone, cancelled, row('ORDER')])).toBe(3)
  })

  it('the green line after Send forgets an order withdrawn meanwhile (the factory no longer has it): no title, no Take it back', () => {
    const line = sentLineOf([gone, sent], ['gone-1', 'sent-1'])!
    expect(line.titles).toEqual([null, 'Race suits 2027'])
    expect(line.takeBack).toEqual(['sent-1'])
    expect(sentLineOf([gone], ['gone-1'])!.page).toBeNull()
  })

  it('fetchSheet sends withdrawn=true only when asked', async () => {
    const asked: Record<string, unknown>[] = []
    const api = { get: async (_path: string, options: { query: Record<string, unknown> }) => (asked.push(options.query), { items: [] }) } as never
    await fetchSheet(api, { chip: 'ALL', withdrawn: true }).catch(() => undefined)
    await fetchSheet(api, { chip: 'ALL' }).catch(() => undefined)
    expect(asked.map((query) => query.withdrawn)).toEqual(['true', undefined])
  })
})
