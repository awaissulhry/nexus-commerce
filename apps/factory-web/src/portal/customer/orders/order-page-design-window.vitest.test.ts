import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { waitingHrefOf } from '../production/model'
import { orderRecordSchema, type ApprovalPage } from './api'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { MAX_ANSWER } from './model'
import { overviewOf } from './overview/model'
import { DesignWindowBody, designHeld, designWindowProblem, type DesignWindowModel } from './view/DesignWindow'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { designWordsOf, OverviewTab, waitRowsOf } from './view/OverviewTab'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s1-p1 (FINISH PORTAL H4; P/sheet.js:280-284 `design`, rec.js:90 the notice, rec.js:519 the row): the design window "The designer
 * waits for your yes" — the notice and the "Asks & changes" row open it (no longer a link to Waiting); each line's design page with its
 * name; "Ask for a change" first opens "What must be different?", then sends REFUSED with the words; "Yes, the design is right" sends
 * APPROVED; both signed with the typed name (KEPT: the lead 12-04, WHAT-DIFFERS § B). Made-up data only.
 */

const REQUEST_ID = '0190f0e2-1910-7000-8000-000000000901'
const waiting = (over: Partial<ReturnType<typeof orderRecord>['order']> = {}) => orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'WAITING_YOU', designApproval: { requestId: REQUEST_ID }, ...over })

function modelOf(record = waiting(), over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'hidden', read: null },
    requests: { state: 'ready', items: [] },
    withdrawHeld: null,
    pay: {},
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: waitingHrefOf(PREFIX),
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
    ...over,
  } as unknown as OrderRecordViewModel
}
const rowsOf = (model: OrderRecordViewModel) => {
  const words = orderWords('en')
  return waitRowsOf(model, overviewOf({ ...model, record: model.record!, words }).where.strips, words)
}

const page = (over: { status?: ApprovalPage['request']['status']; answer?: boolean } = {}): ApprovalPage => ({
  request: { id: REQUEST_ID, kind: 'ARTWORK', question: 'Please confirm the design.', dueAt: '2026-12-10T17:00:00Z', status: over.status ?? 'OPEN', answer: null, version: 3 },
  content: { revisedOrder: null },
  files: [], // gh-s1-words (E10): the request's own files
  may: { answer: over.answer ?? true, withChanges: true, held: null },
})

const windowModel = (over: Partial<DesignWindowModel> = {}): DesignWindowModel => {
  const record = waiting()
  return { state: 'ready', head: 'Your order 12 · Race suits 2027', lines: record.lines, sheets: null, step: 'look', words: '', name: '', held: null, problem: null, busy: false, ...over }
}

describe('whose yes a design waits for', () => {
  it('who may say yes reads that it is theirs; who may only look reads the names of who may', () => {
    const at = (designWaitsFor: string[] | null | undefined, locale: 'en' | 'it' = 'en') => designWordsOf({ designWaitsFor }, orderWords(locale))
    expect([at(null), at(undefined)]).toEqual([null, null])
    expect(at(['Bianca'])).toBe('The design waits for the yes of Bianca')
    expect(at(['Bianca', 'Bruna'], 'it')).toBe('Il disegno aspetta il sì di Bianca o Bruna')
    expect(at([])).toBe('The design waits for a yes of your company')
    const record = waiting()
    const model = modelOf({ ...record, order: { ...record.order, designWaitsFor: ['Bianca'] } })
    expect(rowsOf(model).you.find((row) => row.id === 'design')?.text).toBe('The design waits for the yes of Bianca')
  })
})

describe('H4 — the order read names the design approval; the notice and the row open the window', () => {
  it('the read keeps designApproval.requestId (the server sends it since owr-s2-2); an older answer without it still reads', () => {
    const record = waiting()
    expect(orderRecordSchema.parse(JSON.parse(JSON.stringify(record))).order.designApproval).toEqual({ requestId: REQUEST_ID })
    const { designApproval: _gone, ...older } = record.order
    expect(orderRecordSchema.parse(JSON.parse(JSON.stringify({ ...record, order: older }))).order.designApproval).toBeUndefined()
  })

  it('"The design waits for your approval" opens the window (door kind design); without the request id it keeps its link to Waiting', () => {
    expect(rowsOf(modelOf()).you[0]).toMatchObject({ id: 'design', text: 'The design waits for your approval', door: { kind: 'design' } })
    const older = rowsOf(modelOf(waiting({ designApproval: null })))
    expect(older.you[0]).toMatchObject({ door: { kind: 'link', words: 'Look at the design', href: waitingHrefOf(PREFIX) } })
  })

  it('the Overview notice: "Look at the design" is a button (onDesign), no longer a link to Waiting; the row says the same door', () => {
    const record = waiting()
    const html = render(createElement(OverviewTab, { model: modelOf(record), record, actions: { onDesign: () => undefined } }))
    const text = textOf(html)
    expect(text).toContain('The factory waits for your approval of the design.')
    expect(text).toContain('Look at the design')
    expect(html).not.toContain(`href="${waitingHrefOf(PREFIX)}"`)
    // No window wired (an older page): the link to Waiting stays.
    expect(render(createElement(OverviewTab, { model: modelOf(record), record, actions: {} }))).toContain(`href="${waitingHrefOf(PREFIX)}"`)
  })
})

describe('H4 — the window draws P’s parts in its words (en + it)', () => {
  it('the head, the line, each line’s name, the typed name; no change words until "Ask for a change"', () => {
    const text = textOf(render(createElement(DesignWindowBody, { model: windowModel() })))
    expect(text).toContain('Your order 12 · Race suits 2027')
    expect(text).toContain('Look at the design. Say yes, or ask for a change. The work goes on in both cases.')
    for (const line of waiting().lines) expect(text).toContain(`Line ${line.seq} ·`)
    expect(text).toContain('Your full name')
    expect(text).toContain('Your name signs your answer.')
    expect(text).not.toContain('What must be different?')
    const change = textOf(render(createElement(DesignWindowBody, { model: windowModel({ step: 'change', problem: 'designWindow.problem.what' }) })))
    expect(change).toContain('What must be different?')
    expect(change).toContain('Say what must be different.')
  })

  it('Italian: the window in the reader’s language', () => {
    const text = textOf(render(createElement(DesignWindowBody, { model: windowModel({ step: 'change' }) }), 'it'))
    expect(text).toContain('Guardate il disegno. Dite sì, o chiedete una modifica.')
    expect(text).toContain('Che cosa deve essere diverso?')
    expect(text).toContain('Il vostro nome e cognome')
  })

  it('loading and a failed read say so (Try again), never an empty window', () => {
    expect(textOf(render(createElement(DesignWindowBody, { model: windowModel({ state: 'error' }), actions: { onRetry: () => undefined } })))).toContain('The design could not be read. Try again')
  })
})

describe('H4 — who may answer, and what the page checks before it sends', () => {
  it('held: a preview, still reading, already answered, no approve right, closed, offline — else free', () => {
    const free = { preview: false, mayApprove: true, offline: false }
    expect(designHeld(page(), free)).toBeNull()
    expect(designHeld(page(), { ...free, preview: true })).toBe('held.preview')
    expect(designHeld(null, free)).toBe('held.reading')
    expect(designHeld(page({ status: 'APPROVED' }), free)).toBe('designWindow.held.answered')
    expect(designHeld(page(), { ...free, mayApprove: false })).toBe('designWindow.held.mayApprove')
    expect(designHeld(page({ answer: false }), free)).toBe('designWindow.held.closed')
    expect(designHeld(page(), { ...free, offline: true })).toBe('held.offline')
  })

  it('a change ask needs its words; every answer needs the typed name; words stay under the limit', () => {
    expect(designWindowProblem('change', 'REFUSED', '  ', 'Bianca Brand', MAX_ANSWER)).toBe('designWindow.problem.what')
    expect(designWindowProblem('change', 'REFUSED', 'The logo bigger on the back', '', MAX_ANSWER)).toBe('designWindow.problem.name')
    expect(designWindowProblem('look', 'APPROVED', '', ' ', MAX_ANSWER)).toBe('designWindow.problem.name')
    expect(designWindowProblem('look', 'APPROVED', '', 'Bianca Brand', MAX_ANSWER)).toBeNull()
    expect(designWindowProblem('change', 'REFUSED', 'x'.repeat(MAX_ANSWER + 1), 'Bianca Brand', MAX_ANSWER)).toBe('reconfirm.problem.long')
  })

  it('the page: "Ask for a change" opens the words first, then sends REFUSED; Yes sends APPROVED; signed, then the page reads again', () => {
    // owr-s1-r5-4b (pins moved): the rules live in the ONE hook (use-design-window), the request page's too; the page uses it.
    const source = read('./use-design-window.ts')
    expect(source).toMatch(/if \(decision === 'REFUSED' && dialog\.step === 'look'\) return setDialog\(\{ \.\.\.dialog, step: 'change', problem: null \}\)/)
    expect(source).toMatch(/onChange: \(\) => answer\('REFUSED'\)/)
    expect(source).toMatch(/onYes: \(\) => answer\('APPROVED'\)/)
    expect(source).toMatch(/typedName: dialog\.name\.trim\(\), version: dialog\.page\.request\.version/)
    const page = read('./OrderPage.tsx')
    expect(page).toContain('const design = useDesignWindow({')
    expect(page).toContain("setNotice({ tone: 'success', key: decision === 'APPROVED' ? 'designWindow.done.APPROVED' : 'designWindow.done.REFUSED' })")
    expect(page).toContain('design: design.actions,')
  })
})
