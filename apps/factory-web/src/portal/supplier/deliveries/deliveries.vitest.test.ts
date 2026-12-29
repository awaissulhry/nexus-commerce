import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NOTICE_STATES as DOMAIN_STATES, REASON_CODES, VERDICTS as DOMAIN_VERDICTS } from '@nexus/factory-domain/purchasing/ship-notices/rules'
import { PORTAL_SHIP_NOTICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { NOTICE_STATES, VERDICTS } from './api'
import { draftPage, HIDES, noticePage, noticesRead, ORDER, ROWS, sheetRead, SHIPPABLE } from './design-data'
import {
  cancelHeld,
  chipsOf,
  dockedOrderOf, // B-TH-277
  hidesOfSheet,
  issueKeysOf,
  KNOWN_REASONS,
  lineProblemsOf,
  linesBody,
  linesChanged,
  linesDraftOf,
  chipOfAddress, // N33 F3
  DELIVERIES_BAR, // N33 F3
  deliveriesAddressOf, // N33 F3
  linesHeld,
  listQuery, // N33 F3
  noticeHref,
  noticesCsv,
  NS,
  reasonWords,
  rowHref,
  sendHeld,
  sendReasonsOf,
  shipLinesOf,
  termsBody,
  termsDraftOf,
  termsProblemsOf,
  writeHeld,
  firstDaysOf,
} from './model'

/**
 * SCR-227 (B-W2b-186), the pure rules: the API's codes all have words, a check's figures in the page's language, a sheet
 * row's problems from its columns, the lines and terms of the steps and why each waits, what holds the send, the cancel, the
 * list's chips and CSV. No price anywhere.
 */

const t = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale][NS] ?? {})
const FACTS = { mayWrite: true, preview: false, offline: false, busy: false }

describe('words for every code the API sends (B-W2b-182)', () => {
  it('knows every state, verdict and reason, in both languages', () => {
    expect([...NOTICE_STATES]).toEqual([...DOMAIN_STATES])
    expect([...VERDICTS]).toEqual([...DOMAIN_VERDICTS])
    expect([...KNOWN_REASONS]).toEqual([...REASON_CODES])
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale][NS] ?? {}
      for (const state of NOTICE_STATES) expect(words[`state.${state}`], `${locale} state.${state}`).toBeTypeOf('string')
      for (const verdict of VERDICTS) expect(words[`verdict.${verdict}`], `${locale} verdict.${verdict}`).toBeTypeOf('string')
      for (const code of REASON_CODES) expect(words[`reason.${code}`], `${locale} reason.${code}`).toBeTypeOf('string')
    }
  })

  it('says a reason from its code and figures, numbers and units in the page’s language', () => {
    const over = { code: 'OVER_ORDER', params: { shipping: '13500.5', before: '0', expected: '12000', upTo: '12600', pct: '5', uom: 'FT2' } }
    expect(reasonWords(over, t('it'), 'it')).toBe('13.500,5 ft² con 0 ft² già ricevuti o in viaggio: più dei 12.000 ft² ordinati (fino a 12.600 con la tolleranza del 5 %).')
    expect(reasonWords({ code: 'GRADE', params: { grade: 'B', asked: 'A' } }, t('en'), 'en')).toBe('Grade B: the order asks A.')
    expect(reasonWords({ code: 'SOMETHING_NEW', params: {} }, t('en'), 'en')).toMatch(/cannot word/)
  })
})

describe('the packing list sheet', () => {
  it('says why a row does not read from its column, a hide listed twice with the other row', () => {
    const rows = hidesOfSheet(sheetRead(true))
    const area = rows.find((row) => row.row === 14)!
    expect(area.verdict).toBeNull()
    expect(area.problems).toEqual([{ key: 'sheetRow.area' }])
    const twice = rows.find((row) => row.row === 15)!
    expect(twice.problems).toEqual([{ key: 'sheetRow.twice', params: { hide: '2231-002', other: 3 } }])
    expect(rows.filter((row) => row.verdict === 'NOT_AS_ORDERED').map((row) => row.hideNumber)).toEqual(['2231-017', '2231-006'])
  })
})

describe('1 · what you ship', () => {
  const choices = SHIPPABLE.orders[0]!.lines
  it('a new notice ships every open line in full, typed in the page’s language', () => {
    const lines = shipLinesOf({ choices })
    expect(lines.map((line) => line.seq)).toEqual([10, 20])
    const draft = linesDraftOf(lines, null, 'it')
    expect(Object.values(draft).map((line) => [line.include, line.quantity])).toEqual([
      [true, '1200'],
      [true, '300'],
    ])
    expect(linesBody(lines, draft, 'it').map((line) => line.quantity)).toEqual(['1200', '300'])
  })

  it('a notice starts from its own lines; an order line it does not carry stays off', () => {
    const page = draftPage({ leather: false })
    const lines = shipLinesOf({ choices, notice: page.notice, addable: [choices[0]!] })
    const draft = linesDraftOf(lines, page.notice, 'en')
    expect(draft[choices[0]!.purchaseOrderLineId]!.include).toBe(false)
    expect(draft[choices[1]!.purchaseOrderLineId]).toMatchObject({ include: true, quantity: '150' })
    expect(linesChanged(linesBody(lines, draft, 'en'), page.notice)).toBe(false)
    const more = { ...draft, [choices[0]!.purchaseOrderLineId]: { ...draft[choices[0]!.purchaseOrderLineId]!, include: true } }
    expect(linesChanged(linesBody(lines, more, 'en'), page.notice)).toBe(true)
  })

  it('holds Next with the reason: no line, a quantity that does not read, a preview first', () => {
    const lines = shipLinesOf({ choices })
    const draft = linesDraftOf(lines, null, 'it')
    const id = lines[1]!.id
    expect(lineProblemsOf({ ...draft, [id]: { ...draft[id]!, quantity: '12,4,5' } }, 'it')).toEqual({ [id]: 'lines.problem.number' })
    expect(lineProblemsOf({ ...draft, [id]: { ...draft[id]!, quantity: '0' } }, 'it')).toEqual({ [id]: 'lines.problem.zero' })
    expect(lineProblemsOf({ ...draft, [id]: { ...draft[id]!, quantity: ' ' } }, 'it')).toEqual({ [id]: 'lines.problem.empty' })
    expect(linesHeld(Object.fromEntries(Object.entries(draft).map(([key, line]) => [key, { ...line, include: false }])), 'it', FACTS)).toBe('held.noLine')
    expect(linesHeld(draft, 'it', { ...FACTS, preview: true, mayWrite: false })).toBe('held.preview')
    expect(linesHeld(draft, 'it', { ...FACTS, mayWrite: false })).toBe('held.mayWrite')
    expect(linesHeld(draft, 'it', FACTS)).toBeNull()
  })
})

describe('3 · transport and papers', () => {
  it('says what is wrong with the terms and sends blanks as null', () => {
    const draft = { ...termsDraftOf(null), shipDate: '2026-11-10', expectedDate: '2026-11-09', ddtDate: '2026-11-08', parcels: '0' }
    expect(termsProblemsOf(draft)).toEqual({ expectedDate: 'terms.problem.order', ddtDate: 'terms.problem.ddtDate', parcels: 'terms.problem.parcels' })
    expect(termsBody({ ...termsDraftOf(null), parcels: '3', carrier: '  ' })).toMatchObject({ parcels: 3, carrier: null, shipDate: null })
  })
})

describe('4 · review and send', () => {
  it('names what holds the send in its own words, counting the documents the API names', () => {
    const page = { ...draftPage(), sendHeld: ['…', '…', 'A test report is needed before sent: none is on file.'] }
    expect(sendReasonsOf(page, '')).toEqual([{ key: 'send.noShipDate' }, { key: 'send.noExpected' }, { key: 'send.documents', params: { count: 1 } }])
    expect(sendHeld(page, '', FACTS)).toBe('held.send')
    // The two days stand on the last step as fields: typed there, only the paper we ask for still holds it; a wrong pair is said at once.
    const typed = { ...termsDraftOf(page.notice), shipDate: '2026-11-10', expectedDate: '2026-11-12' }
    expect(sendReasonsOf(page, '', typed)).toEqual([{ key: 'send.documents', params: { count: 1 } }])
    expect(sendHeld({ ...page, sendHeld: ['…', '…'] }, '', FACTS, typed)).toBeNull()
    expect(sendHeld({ ...page, sendHeld: ['…', '…'] }, '', FACTS, { ...typed, expectedDate: '2026-11-09' })).toBe('held.fixTerms')
  })

  it('something not as ordered goes only with a note', () => {
    const page = { ...draftPage({ hides: HIDES, terms: true }), sendHeld: [] }
    expect(page.notice.verdict).toBe('NOT_AS_ORDERED')
    expect(sendReasonsOf(page, '')).toEqual([{ key: 'send.needNote' }])
    expect(sendHeld(page, 'Due pelli fuori scelta: decidete voi.', FACTS)).toBeNull()
    expect(sendHeld(noticePage(), 'x', FACTS)).toBe('held.sent')
  })
})

describe('refusals, cancel, the list', () => {
  it('says a refusal from its issue paths', () => {
    expect(issueKeysOf([{ path: 'body/shipDate' }, { path: 'body/lines/0/quantity' }, { path: 'body/headers/area' }, { path: 'body/note' }, { path: 'x' }])).toEqual(['issue.shipDate', 'issue.lines', 'issue.headers', 'issue.note', 'issue.other'])
  })

  it('a sent notice is cancelled with a reason; a draft is discarded without one', () => {
    const sent = { id: 'a', number: 'ASN-1', status: 'SENT', version: 1, orderNumber: 'PO-1' }
    expect(cancelHeld(sent, ' ', FACTS)).toBe('cancel.held.reason')
    expect(cancelHeld(sent, 'Camion annullato', FACTS)).toBeNull()
    expect(cancelHeld({ ...sent, status: 'DRAFT' }, '', FACTS)).toBeNull()
    expect(cancelHeld({ ...sent, status: 'RECEIVED' }, 'x', FACTS)).toBe('held.closed')
    expect(writeHeld({ ...FACTS, offline: true })).toBe('held.offline')
  })

  it('chips count every state that has notices; a draft opens at its steps', () => {
    expect(chipsOf(noticesRead(), null).map((chip) => [chip.state, chip.count])).toEqual([
      [null, 6],
      ['DRAFT', 1],
      ['ANNOUNCED', 1],
      ['IN_TRANSIT', 1],
      ['RECEIVED', 1],
      ['RECEIVED_WITH_DIFFERENCES', 1],
      ['CANCELLED', 1],
    ])
    expect(rowHref('/p/X', ROWS[0]!)).toBe(noticeHref('/p/X', ROWS[0]!.id, 'lines'))
    expect(rowHref('/p/X', ROWS[1]!)).toBe(`/p/X/deliveries/${ROWS[1]!.id}`)
  })

  it('exports a view as CSV with the header in the person’s language and no price', () => {
    const csv = noticesCsv(ROWS.slice(1, 2), t('it'))
    expect(csv.split('\r\n')[0]).toBe('Avviso di spedizione,Ordine,Il vostro riferimento,Parte il,Arriva il,Vettore,Numero di tracking,Il vostro DDT,Righe,Pelli,Stato')
    expect(csv).toContain('ASN-2026-0014,PO-2026-0101')
    expect(csv).toContain('In viaggio')
    expect(csv).not.toMatch(/€|price|prezzo/i)
  })
})

// ---- B-TH-277 (threads plan TH-6, P-SUP-DEL.thread): the ORDER's conversation docks beside the notice and its steps (instead of the
// Ask modal); none before an order is chosen; never a notice that is not here.
describe('B-TH-277 — the order’s conversation docked beside the notice', () => {
  it('a read notice docks its order’s conversation; a new notice its chosen order; no order yet, or a missing notice, no dock', () => {
    const page = noticePage()
    expect(dockedOrderOf({ page, order: null, missing: false })).toEqual({ id: page.notice.purchaseOrder.id, number: page.notice.purchaseOrder.number })
    expect(dockedOrderOf({ page: null, order: ORDER, missing: false })).toEqual(ORDER)
    expect(dockedOrderOf({ page: null, order: null, missing: false })).toBeNull()
    expect(dockedOrderOf({ page, order: null, missing: true })).toBeNull()
  })

  it('the conversation’s region has words in both languages', () => {
    for (const locale of ['it', 'en'] as const) expect(CATALOGUE[locale][NS]?.['thread.label'], locale).toContain('{number}')
  })
})
// ---- end B-TH-277

describe('N33 F3 — the ship notices filter bar', () => {
  it('the term is in the address beside the state chip and the search (Back and a copied link keep it)', () => {
    expect(listQuery(null, '', '')).toBe('')
    expect(listQuery('DRAFT', '', 'expectedOn:late')).toBe('?state=DRAFT&f=expectedOn%3Alate')
  })

  it('the page sends the term and draws the bar; under a filter the frame says "No rows with these filters"', () => {
    const page = readFileSync(new URL('./DeliveriesPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const address = deliveriesAddressOf(search)')
    expect(page).toContain('fetchNotices(api, { state: chip, q, f }, control.signal)')
    expect(page).toContain('listFilter(PORTAL_SHIP_NOTICES_FILTERS, {')
    expect(page).toContain('term: DELIVERIES_BAR.term(address),')
    expect(page).toContain('onTerm: (next) => goTo(DELIVERIES_BAR.change(address, next)),')
    expect(page).toContain("onChip: (next) => goTo(DELIVERIES_BAR.view(address, next ?? 'all')),")
    expect(page).toContain('filter: bar,')
    const view = readFileSync(new URL('./view/DeliveriesListView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('filter={model.filter ?? null}')
    expect(view).toContain('rows.length === 0 && !model.filter?.term')
  })

  it('every state and every field name of the bar has its words in both languages; no price, customer or brand field', () => {
    for (const locale of ['it', 'en'] as const) {
      const say = t(locale)
      for (const key of [...DOMAIN_STATES.map((state) => `state.${state}`), 'col.status', 'col.order']) expect(say(key), `${locale} ${key}`).not.toBe(key)
    }
    expect(PORTAL_SHIP_NOTICES_FILTERS.fields.map((field) => field.key)).toEqual(['state', 'order', 'expectedOn'])
  })
})

describe('N33 F3 — the state chips ARE the bar’s state: one filter, one value in the address', () => {
  const ORDER = '00000000-0000-4000-8000-000000000001'
  const at = (query: string) => deliveriesAddressOf(new URLSearchParams(query))

  it('an old `?state=` link opens with that state in the bar; a state in the bar wins over a `?state=` beside it', () => {
    expect(at('state=DRAFT')).toEqual({ state: 'DRAFT', f: '' })
    expect(DELIVERIES_BAR.term(at('state=DRAFT'))).toBe('state:DRAFT')
    expect(DELIVERIES_BAR.term(at(`state=ANNOUNCED&f=order:${ORDER}`))).toBe(`order:${ORDER};state:ANNOUNCED`)
    expect(at('state=DRAFT&f=state:CANCELLED')).toEqual({ state: 'all', f: 'state:CANCELLED' })
    expect(at('state=NOT_A_STATE')).toEqual({ state: 'all', f: '' })
    expect(chipOfAddress(at('state=DRAFT'))).toBe('DRAFT')
  })

  it('a chip picks the bar’s state (the bar’s states go), "All" takes it out; the other fields stay', () => {
    expect(DELIVERIES_BAR.view({ state: 'all', f: `state:DRAFT,ANNOUNCED;order:${ORDER}` }, 'ANNOUNCED')).toEqual({ state: 'ANNOUNCED', f: `order:${ORDER}` })
    expect(DELIVERIES_BAR.view({ state: 'DRAFT', f: `order:${ORDER}` }, 'all')).toEqual({ state: 'all', f: `order:${ORDER}` })
  })

  it('one state picked in the bar presses its chip; two stay in the bar with "All" pressed; none left: every notice', () => {
    expect(DELIVERIES_BAR.change({ state: 'all', f: '' }, 'state:IN_TRANSIT')).toEqual({ state: 'IN_TRANSIT', f: '' })
    expect(DELIVERIES_BAR.change({ state: 'DRAFT', f: '' }, `state:DRAFT;order:${ORDER}`)).toEqual({ state: 'DRAFT', f: `order:${ORDER}` })
    expect(DELIVERIES_BAR.change({ state: 'DRAFT', f: '' }, 'state:DRAFT,CANCELLED')).toEqual({ state: 'all', f: 'state:DRAFT,CANCELLED' })
    expect(DELIVERIES_BAR.change({ state: 'DRAFT', f: '' }, `order:${ORDER}`)).toEqual({ state: 'all', f: `order:${ORDER}` })
    expect(chipOfAddress({ state: 'all', f: 'state:DRAFT,CANCELLED' })).toBeNull()
  })
})

describe('the days a new delivery starts with', () => {
  const line = (id: string, confirmedDate: string | null) => ({ id, confirmedDate }) as unknown as Parameters<typeof firstDaysOf>[0][number]
  const shipped = (...ids: string[]) => Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { include: ids.includes(id), quantity: '1', dyeBatch: '', supplierLot: '' }]))

  it('it leaves today and arrives on the first day they confirmed for what they ship', () => {
    const lines = [line('a', '2027-01-20'), line('b', '2027-01-12'), line('c', null)]
    expect(firstDaysOf(lines, shipped('a', 'b', 'c'), '2026-12-29')).toEqual({ shipDate: '2026-12-29', expectedDate: '2027-01-12' })
    expect(firstDaysOf(lines, shipped('a'), '2026-12-29')).toEqual({ shipDate: '2026-12-29', expectedDate: '2027-01-20' })
  })

  it('a day that is over, or none, is left to them', () => {
    expect(firstDaysOf([line('a', '2026-12-20')], shipped('a'), '2026-12-29').expectedDate).toBeNull()
    expect(firstDaysOf([line('c', null)], shipped('c'), '2026-12-29').expectedDate).toBeNull()
    expect(firstDaysOf([line('a', '2026-12-29')], shipped('a'), '2026-12-29').expectedDate).toBe('2026-12-29')
  })
})
