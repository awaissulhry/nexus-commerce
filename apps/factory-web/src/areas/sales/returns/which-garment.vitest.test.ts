import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { RETURNABLE, RMA_RECEIVED } from './demo/fixtures'
import { asksWhy, decisionDraftProblems, decisionLinesOf, outcomeHeldKey, outcomeOf, previewProblemsOf, returnableKey, type DecisionDraft } from './model'
import { garmentsFor } from './record/view/WhichGarment'
import { designScreen } from './record/fixtures'
import { gradeDraftOf, gradesOf, unsureOf } from './view-model'

/** Which garment a free row is, and why goods with a named fault go back into stock: the page's side of the rules (made-up garments). */

const line = RMA_RECEIVED.lines[1]!
const seam = { ...line, kind: 'SOLD' as const, suggestedOutcome: 'REPAIR' as const, restockAsksWhy: true }
const free = { ...line, kind: 'FREE' as const, suggestedOutcome: null }
const draft = (over: Partial<DecisionDraft> = {}): DecisionDraft => ({ disposition: 'REPLACE', outcome: '', credit: '', ...over })

describe('back into stock with a named fault', () => {
  it('is never the first choice; picked all the same it waits for a reason, and sends it', () => {
    expect(outcomeOf(draft(), seam)).toBe('REPAIR')
    expect(asksWhy(draft(), seam)).toBe(false)
    const back = draft({ outcome: 'RESTOCK' })
    expect(asksWhy(back, seam)).toBe(true)
    expect(asksWhy(back, { ...seam, restockAsksWhy: false })).toBe(false)
    expect(decisionDraftProblems({ [line.id]: back }, [seam], true)).toEqual([{ key: 'decide.problem.why', params: { seq: line.seq } }])
    expect(decisionDraftProblems({ [line.id]: { ...back, why: 'A loose thread' } }, [seam], true)).toEqual([])
    expect(decisionLinesOf({ [line.id]: { ...back, why: ' A loose thread ' } }, [seam], true)).toEqual([{ lineId: line.id, disposition: 'REPLACE', goodsOutcome: 'RESTOCK', outcomeReason: 'A loose thread' }])
    // Another outcome picked after it: the reason is not sent.
    expect(decisionLinesOf({ [line.id]: { ...back, outcome: 'SCRAP', why: 'A loose thread' } }, [seam], true)).toEqual([{ lineId: line.id, disposition: 'REPLACE', goodsOutcome: 'SCRAP' }])
  })
})

describe('a protective garment on its way to the market', () => {
  it('waits for what was found, for second quality and for the way back to the customer', () => {
    const worn = { ...seam, ppe: true, safety: false, cause: null, restockAsksWhy: false }
    const asked = [{ key: 'decide.problem.cause', params: { seq: line.seq } }]
    expect(decisionDraftProblems({ [line.id]: draft({ outcome: 'SECOND_QUALITY' }) }, [worn], true)).toEqual(asked)
    expect(decisionDraftProblems({ [line.id]: draft({ disposition: 'RETURN_UNCHANGED' }) }, [worn], true)).toEqual(asked)
    // The stock too: no text stands in for it.
    expect(decisionDraftProblems({ [line.id]: draft({ outcome: 'RESTOCK', why: 'Looks fine' }) }, [worn], true)).toEqual(asked)
    for (const free of [{ ...worn, cause: 'WEAR' as const }, { ...worn, ppe: false }]) expect(decisionDraftProblems({ [line.id]: draft({ outcome: 'SECOND_QUALITY' }) }, [free], true)).toEqual([])
    expect(decisionDraftProblems({ [line.id]: draft({ outcome: 'SCRAP' }) }, [worn], true)).toEqual([])
    expect(previewProblemsOf({ lines: [{ lineId: line.id, seq: 20, problems: [{ path: 'body/lines/0/cause', message: 'x' }] }] } as never, [worn]).map((words) => words.key)).toEqual(['decide.problem.cause'])
  })
})

describe('two words of one look that do not agree', () => {
  const look = gradeDraftOf({ id: line.id, grade: null, cause: null, conditionNote: null })
  const slip = { ...look, grade: 'NEW', cause: 'NO_FAULT', note: 'A seam is open' }
  it('the window asks which is right; one press takes it as it stands, and the server hears that it was asked', () => {
    expect(unsureOf([look, slip])).toBe(slip)
    expect(unsureOf([{ ...slip, sure: true }])).toBeNull()
    expect(unsureOf([{ ...slip, note: 'No open seams, no holes' }, { ...slip, cause: 'OUR_DEFECT' }])).toBeNull()
    expect(gradesOf([{ ...slip, sure: true }])).toEqual([{ lineId: line.id, grade: 'NEW', cause: 'NO_FAULT', conditionNote: 'A seam is open', noFaultStands: true }])
    expect(gradesOf([{ ...slip, note: '' }])[0]).not.toHaveProperty('noFaultStands')
    // A line opened again as it was answered before asks nothing.
    expect(unsureOf([gradeDraftOf({ id: line.id, grade: 'NEW', cause: 'NO_FAULT', conditionNote: 'A seam is open' })])).toBeNull()
  })
})

describe('the place of the goods', () => {
  it('is sent for the outcome it was picked for; without one the page says which place, or that the site has none', () => {
    const second = draft({ outcome: 'SECOND_QUALITY', places: { SECOND_QUALITY: 'shelf', RESTOCK: 'other' } })
    expect(decisionLinesOf({ [line.id]: second }, [seam], true)).toEqual([{ lineId: line.id, disposition: 'REPLACE', goodsOutcome: 'SECOND_QUALITY', toLocationId: 'shelf' }])
    expect(decisionLinesOf({ [line.id]: { ...second, outcome: 'SCRAP' } }, [seam], true)).toEqual([{ lineId: line.id, disposition: 'REPLACE', goodsOutcome: 'SCRAP' }])
    const said = (places: { id: string; code: string; name: string }[] | undefined) => previewProblemsOf({ lines: [{ lineId: line.id, seq: 20, problems: [{ path: 'body/lines/0/toLocationId', message: 'x' }], places }] } as never, [seam]).map((words) => words.key)
    expect(said([{ id: 'shelf', code: 'A', name: 'A' }])).toEqual(['decide.problem.place'])
    expect(said([])).toEqual(['decide.problem.noPlace'])
  })
})

describe('a free row', () => {
  it('goes into no place of the stock, and says what to do first', () => {
    expect(outcomeOf(draft(), free)).toBe('REPAIR')
    expect(outcomeOf(draft({ outcome: 'RESTOCK' }), free)).toBe('REPAIR')
    expect(outcomeHeldKey('RESTOCK', free, 'x')).toBe('decide.held.which')
    expect(outcomeHeldKey('SCRAP', free, null)).toBeNull()
    const refused = (path: string) => previewProblemsOf({ lines: [{ lineId: line.id, seq: 30, problems: [{ path, message: 'x' }] }] } as never, [free]).map((words) => words.key)
    expect(refused('body/lines/0/creditAmount')).toEqual(['decide.problem.which'])
    expect(refused('body/lines/0/goodsOutcome')).toEqual(['decide.problem.which'])
    expect(refused('body/lines/0/outcomeReason')).toEqual(['decide.problem.why'])
    expect(refused('body/lines/0/lineId')).toEqual(['decide.problem.line'])
    expect(previewProblemsOf(null, [free])).toEqual([])
  })

  it('offers what the customer got and still has enough of, the return’s own order first', () => {
    const [first, second] = [{ ...RETURNABLE[0]!, left: 1, order: { id: 'other', number: 'SO-9', lineSeq: 10 } }, { ...RETURNABLE[1]!, left: 2, order: { id: 'own', number: 'SO-1', lineSeq: 10 } }]
    const none = { ...RETURNABLE[2]!, left: 0 }
    expect(garmentsFor({ quantity: 1 }, [first, second, none], 'own').map(returnableKey)).toEqual([second, first].map(returnableKey))
    expect(garmentsFor({ quantity: 2 }, [first, second, none], null).map(returnableKey)).toEqual([returnableKey(second)])
  })
})

describe('the question on the page', () => {
  const html = (id: string, locale: 'en' | 'it') => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: designScreen.cases.find((item) => item.id === id)!.model })))
  }
  it.each([
    ['rma-which', 'en', ['Line 30: which garment is it?', 'Until somebody says it, it counts as a protective garment.', 'It is this one', 'Yes, protective']],
    ['rma-which', 'it', ['Riga 30: quale capo è?', 'vale come capo di protezione', 'È questo', 'Sì, di protezione']],
    ['rma-which-billed', 'en', ['Line 20: is it a protective garment?', 'was billed without a product', 'Yes, protective']],
    ['rma-which-lines', 'en', ['Line 30: which garment is it?']],
    ['rma-which-said', 'en', ['Line 30 is not a protective garment.', 'Change']],
    ['rma-which-unread', 'en', ['What the customer got could not be read.', 'Try again', 'Yes, protective']],
    ['rma-restock-why', 'en', ['Why does it go back into stock all the same?', 'Your words are kept with the decision.']],
    ['rma-second-place', 'en', ['Which place', 'Pick the place…', 'A1-2ND · Second quality', 'only the place tells them apart']],
    ['rma-second-none', 'en', ['This site has no place for second quality yet.', 'Make one in Warehouse › Locations']],
    ['rma-second-none', 'it', ['Questa sede non ha ancora un posto per la seconda scelta.', 'Crealo in Magazzino › Ubicazioni']],
    ['rma-restock-kept', 'it', ['Tornato comunque a magazzino: A loose thread: cut off, looked at twice.']],
  ] as const)('%s in %s', (id, locale, words) => {
    const page = html(id, locale).replaceAll('&#x27;', "'").replaceAll('<!-- -->', '')
    for (const word of words) expect(page).toContain(word)
  })
})
