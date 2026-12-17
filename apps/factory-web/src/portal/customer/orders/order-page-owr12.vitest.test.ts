import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { askProblemOf, ASK_WHAT_MAX } from './files-tab'
import { designScreen as recordScreen } from './record/fixtures'
import { ReviewAskBody, WHY_MAX, type ReviewAskModel } from './view/ReviewAskWindow'

/**
 * owr-s2-12 step 6 (S1's walk 49, shots LF2/look/S1/m49-*) and P10 (the server's owr-s2-2 contract) on the portal order page:
 * "Review and ask the factory" in ONE window (Before → After, an ask, Why, the confirmed-order note); "Ask the factory for a file…" and "Cancel this ask" in Waiting for files. Written, not run (the Owner's rule). Made-up data.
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
  adds: null,
  note: 'Nothing changes before the factory says yes.',
  held: null,
  busy: false,
  problem: null,
}

describe('walk 49 — "Review and ask the factory": ONE window', () => {
  it('Before → After with "an ask", "Why (if you want)", the confirmed-order note (en + it)', () => {
    const html = render(withWords(createElement(ReviewAskBody, { model: REVIEW, actions: { onWhy: () => undefined } })))
    const text = textOf(html)
    for (const words of ['Line · what', 'Before', 'After', 'Race suit 1 · Pieces', 'an ask', 'Why (if you want)', 'The factory confirmed this order.', 'Nothing changes before the factory says yes.']) expect(text, words).toContain(words)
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

  it('a change that joins a waiting one says so; new lines only take no "Why"', () => {
    const joins = textOf(render(createElement(ReviewAskBody, { model: { ...REVIEW, adds: 'This joins the change you asked for on 17/12.' }, actions: { onWhy: () => undefined } })))
    expect(joins).toContain('This joins the change you asked for on 17/12.')
    const only = render(createElement(ReviewAskBody, { model: { ...REVIEW, why: null }, actions: { onWhy: () => undefined } }))
    expect(textOf(only)).not.toContain('Why (if you want)')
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
