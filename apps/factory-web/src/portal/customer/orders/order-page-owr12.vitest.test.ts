import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen as linesScreen } from '../../../lib/order-lines/fixtures'
import { OrderLinesTable } from '../../../lib/order-lines/view/OrderLinesTable'
import { askProblemOf, ASK_WHAT_MAX } from './files-tab'
import { designScreen as recordScreen } from './record/fixtures'
import { AskBar, ReviewAskBody, WHY_MAX, type ReviewAskModel } from './view/ReviewAskWindow'

/**
 * owr-s2-12 step 6 (S1's walk 49, shots LF2/look/S1/m49-*) and P10 (the server's owr-s2-2 contract) on the portal order page:
 * "Review and ask the factory" in ONE window (Before → After, an ask, Why, the confirmed-order note), the dark bar, the asked cell in
 * orange; "Ask the factory for a file…" and "Cancel this ask" in Waiting for files. Written, not run (the Owner's rule). Made-up data.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const withWords = <T,>(node: T): T => node // every catalogue is in the test render (lib/record-thread/parts/testing)
const draw = (id: string, locale: 'en' | 'it' = 'en') => {
  const found = recordScreen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return render(createElement(recordScreen.view, { model: found.model }), locale)
}

const REVIEW: ReviewAskModel = {
  open: true,
  subtitle: 'Your order 14 · Race suits 2027 · 1 change',
  rows: [{ id: 'l-1', what: 'Race suit 1 · Pieces', before: '1', after: '4' }],
  why: '',
  held: null,
  busy: false,
  problem: null,
}

describe('walk 49 — "Review and ask the factory": ONE window', () => {
  it('Before → After with "an ask", "Why (if you want)", the confirmed-order note (en + it)', () => {
    const html = render(withWords(createElement(ReviewAskBody, { model: REVIEW, actions: { onWhy: () => undefined } })))
    const text = textOf(html)
    for (const words of ['Line · what', 'Before', 'After', 'Race suit 1 · Pieces', 'an ask', 'Why (if you want)', 'The factory confirmed this order.', 'Your own price, your notes and your own columns are saved now.']) expect(text, words).toContain(words)
    expect(html).toContain('placeholder="For example: the customer added a rider"')
    expect(html).toContain(`maxLength="${WHY_MAX}"`)
    expect(text).not.toMatch(/Step \d of \d|Colourway|Deliver to/)
    const it = textOf(render(withWords(createElement(ReviewAskBody, { model: REVIEW, actions: { onWhy: () => undefined } })), 'it'))
    expect(it).toContain('Perché (se volete)')
    expect(it).toContain('una richiesta')
  })

  it('a refusal says so; the window is 760 px, its foot Cancel · Discard · Ask the factory at the right', () => {
    expect(textOf(render(withWords(createElement(ReviewAskBody, { model: { ...REVIEW, problem: 'The order changed meanwhile.' }, actions: { onWhy: () => undefined } }))))).toContain('The order changed meanwhile.')
    const view = read('./view/ReviewAskWindow.tsx')
    expect(view).toContain("act={{ words: page('review.send'), icon: <Send size={14} aria-hidden />, onAct: actions.onSend, held: model.held, busy: model.busy }}")
    expect(view).toContain('icon={List}')
    // owr-s2-24 (pins moved): the 760 is owr-b-18's `width={760}` and Discard is `beside` the act (the foot's [grow] [Cancel] [Discard]
    // [Ask the factory]) — the hand-made width rule and the CSS reorder of the foot went.
    expect(view).toContain('size="lg"\n      width={760}')
    expect(view).toMatch(/beside=\{\n\s+<Button size="sm" variant="quiet" className="fw-prv-discard"/)
    expect(view).not.toContain('more={')
    const css = read('./view/review-ask.css')
    expect(css).not.toMatch(/width:\s*min\(760px|[\s{;]order:\s*-?\d/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/)
  })

  it('the SAME ask command: the asked pieces as cells, the asks then the why in the note; Send waits for what it means', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain("const changeDraftOf = (state: ChangeState): ChangeDraft => (state.review && state.why && state.why.trim() !== '' ? { ...state.draft, note: `${state.draft.note}\\n${state.why.trim()}` } : state.draft)")
    expect(page).toContain('const draft = changeDraftOf(dialog) // owr-s2-12 step 6: the why goes with the asks')
    expect(page).toContain('askRequest(api, id, body, keyFor(body))')
    expect(page).toContain("readImpact('CHANGE', body, body.cells.length > 0)")
    // Cancel keeps the asks in the table; Discard drops them.
    expect(page).toContain('setLineAsks(NO_ASKS)\n              setDialog(null)')
    expect(read('./view/OrderRecordView.tsx')).toContain("{dialog?.kind === 'review' && actions?.dialog?.review ? <ReviewAskWindow model={dialog.model} actions={actions.dialog.review} /> : null}")
  })

  it('the dark bar: "1 change not saved", Undo last edit, Discard, Review and ask…; the asked cell keeps its number, in orange', () => {
    const bar = textOf(render(withWords(createElement(AskBar, { count: 1, held: null, onUndo: () => undefined, onDiscard: () => undefined, onReview: () => undefined }))))
    for (const words of ['1 change not saved', 'Undo last edit', 'Discard', 'Review and ask…']) expect(bar, words).toContain(words)
    expect(bar).not.toContain('Save with')
    const base = linesScreen.cases[0]!.model
    const cell = render(createElement(OrderLinesTable, { model: { ...base, mode: 'confirmed', asked: { 'l-2': 4 } }, actions: { onAsk: () => undefined } }))
    expect(cell).toContain('fw-ol-cell fw-ol-num is-asked')
    expect(cell).toContain('value="4"')
    expect(read('../../../lib/order-lines/order-lines.css')).toContain('.fw-ol-cell.is-asked input {')
    expect(read('./view/LinesTab.tsx')).toContain('asked: asks.pieces,')
  })
})

describe('P10 — "Ask the factory for a file…" on the Files tab', () => {
  it('the door (the read\'s may.ask), your own row "Uploads it: the factory · … · asked by you" and Cancel this ask', () => {
    const html = draw('owr12-files-ask')
    const text = textOf(html)
    for (const words of ['Ask the factory for a file…', 'Photos of the finished suit', 'Uploads it: the factory', 'asked by you', 'Not here yet']) expect(text, words).toContain(words)
    expect(html).toContain('aria-label="Cancel this ask"')
    expect(text).not.toMatch(/SO-|RQ-|SH-/)
    expect(textOf(draw('owr12-files-ask', 'it'))).toContain('Chiedete un file alla fabbrica…')
  })

  it('the window needs the words (1–200); the ask and its cancel go through the customer\'s own routes', () => {
    expect(askProblemOf({ what: '  ' })).toBe('needWhat')
    expect(askProblemOf({ what: 'Photos' })).toBeNull()
    expect(ASK_WHAT_MAX).toBe(200)
    const api = read('./api.ts')
    expect(api).toContain('api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/file-asks`, { body: { ...body }, schema: fileAskAnswer, idempotencyKey })')
    expect(api).toContain('api.post(`/portal/file-asks/${encodeURIComponent(askId)}/withdraw`, { body: { ...body }, schema: fileAskAnswer, idempotencyKey })')
    const tab = read('./files-tab.ts')
    expect(tab).toContain('askKey.current ??= newIdempotencyKey()')
    expect(tab).toContain('if (held || !may.ask) return')
  })
})
