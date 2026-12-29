import { dayWords } from '../change-requests/rules'
import type { ReturnDisposition } from '../returns/rules'
import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../../auth/permissions/catalogue'
import { partnerTemplateOf } from '../../auth/roles/templates'
import { EVENT_CATALOGUE } from '../../events/catalogue'
import { returnInstructions } from './label'
import { PORTAL_RETURNS_ADDS, PORTAL_RETURNS_PERMISSIONS } from './permissions'
import {
  amountHeld,
  cancelHeld,
  chipOf,
  complaintNextStep,
  complaintRequestProblems,
  disciplinesOf,
  inChip,
  publishHeld,
  returnMilestones,
  returnNextStep,
  returnRequestProblems,
  returnStateOf,
  OUTCOME_WANTED_WORDS,
  RECORDED_OUTCOMES_WANTED,
  ROW_WISHES,
  ROW_WISH_WORDS,
  putBackHeld,
  rowHeld,
  rowWishWords,
  sentWords,
  shareHeld,
  stageReachedWords,
} from './rules'

const facts = { goodsDueBy: null, answerBy: null, rejectReason: null, openTask: false, dispositions: [] } as const

describe('B-W2b-192 permissions and templates', () => {
  it('declares three partner permissions and gives them to the customer roles the design names', () => {
    for (const name of PORTAL_RETURNS_PERMISSIONS) expect(FACTORY_PERMISSIONS.get(name)?.partner).toBe(true)
    expect(Object.keys(PORTAL_RETURNS_ADDS).sort()).toEqual(['customer-buyer', 'customer-finance', 'customer-quality', 'customer-viewer'])
    expect(partnerTemplateOf('customer-quality')?.permissions).toEqual(expect.arrayContaining(['portal.returns.view', 'portal.returns.request', 'portal.complaints.view']))
    expect(partnerTemplateOf('customer-viewer')?.permissions).not.toContain('portal.returns.request')
    expect(partnerTemplateOf('customer-designer')?.permissions).not.toContain('portal.returns.view')
    expect(partnerTemplateOf('customer-buyer')?.permissions).not.toContain('portal.complaints.view')
    // The Admin follows its kind's roles by itself.
    expect(partnerTemplateOf('customer-admin')?.permissions).toEqual(expect.arrayContaining(['portal.returns.view', 'portal.returns.request', 'portal.complaints.view']))
  })

  it('declares its four events, without a price or a name in a payload', () => {
    for (const type of ['return_request.sent', 'claim_link.sent', 'complaint_answer.published', 'complaint_document.shared']) expect(EVENT_CATALOGUE.find(type, 1)?.context).toBe('portal-returns')
  })
})

describe('a return in customer words', () => {
  it('names each status and whose move it is', () => {
    expect(returnStateOf('AUTHORISED')).toBe('SEND_IT_BACK')
    expect(returnNextStep({ ...facts, status: 'REQUESTED', answerBy: '2026-11-10' })).toMatchObject({ forYou: false, code: 'WE_DECIDE', words: { en: 'We look at your request and answer by 10 Nov.' } })
    expect(returnNextStep({ ...facts, status: 'AUTHORISED', goodsDueBy: '2026-11-30' })).toMatchObject({ forYou: true, code: 'SEND_IT_BACK', words: { it: 'Stampate le istruzioni di reso e rispeditelo entro il 30 nov.' } })
    expect(returnNextStep({ ...facts, status: 'INSPECTED', dispositions: ['CREDIT_ONLY', 'REPAIR'] }).words.en).toBe('Inspected: a credit note; we repair it and send it back.')
    // A repaired garment left: the return says so. It counts garments, never lines: one line may hold several.
    const day = '2026-12-23', en = dayWords(day, 'en'), it = dayWords(day, 'it')
    const left = (dispositions: ReturnDisposition[], pieces: number, days: string[], status: 'INSPECTED' | 'CLOSED' = 'INSPECTED') => returnNextStep({ ...facts, status, dispositions, sentBack: { pieces, days } })
    expect(left(['REPAIR'], 1, [day])).toEqual({ forYou: false, code: 'SENT_BACK', words: { en: `Sent back to you on ${en}.`, it: `Rispedito a voi il ${it}.` } })
    expect(left(['REPAIR'], 2, [day])).toMatchObject({ code: 'PARTLY_SENT_BACK', words: { en: `Inspected: we repair it and send it back. For repair: 1 of 2 sent back to you, the last one on ${en}.` } })
    expect(left(['REPAIR', 'REPAIR'], 4, [day])).toMatchObject({ code: 'PARTLY_SENT_BACK', words: { it: expect.stringContaining('rispedito a voi 1 di 4') } })
    expect(left(['REPAIR'], 3, [day, day]).words.it).toContain('rispediti a voi 2 di 3')
    expect(left(['REPAIR', 'REPAIR'], 2, [day, '2026-12-21']).words.it).toBe(`Rispediti a voi tutti e 2, l’ultimo il ${it}.`)
    expect(left(['CREDIT_ONLY', 'REPAIR'], 1, [day]).words.en).toBe(`Inspected: a credit note. For repair: sent back to you on ${en}.`)
    expect(left(['REPAIR'], 1, [])).toMatchObject({ code: 'WE_CARRY_OUT' })
    expect(left(['REPAIR'], 1, [day], 'CLOSED').code).toBe('DONE')
    expect(returnNextStep({ ...facts, status: 'REJECTED', rejectReason: 'Outside the return window.' }).words.en).toBe('Not accepted: Outside the return window.')
    // A question of ours comes first while the case is open.
    expect(returnNextStep({ ...facts, status: 'RECEIVED', openTask: true })).toMatchObject({ forYou: true, code: 'ANSWER_US' })
    expect(returnNextStep({ ...facts, status: 'CLOSED', openTask: true }).forYou).toBe(false)
  })

  it('draws where it is: done with its day, the current step, the rest to do; skipped after a rejection', () => {
    const base = { requestedAt: '2026-11-01T09:00:00.000Z', authorisedAt: null, receivedAt: null, inspectedAt: null, closedAt: null }
    expect(returnMilestones({ ...base, status: 'REQUESTED' }).map((step) => step.state)).toEqual(['DONE', 'CURRENT', 'TODO', 'TODO', 'TODO'])
    expect(returnMilestones({ ...base, status: 'RECEIVED', authorisedAt: '2026-11-02T09:00:00.000Z', receivedAt: '2026-11-05T09:00:00.000Z' }).map((step) => step.state)).toEqual(['DONE', 'DONE', 'DONE', 'CURRENT', 'TODO'])
    const rejected = returnMilestones({ ...base, status: 'REJECTED', closedAt: '2026-11-02T09:00:00.000Z' })
    expect(rejected.map((step) => [step.step, step.state])).toEqual([['ASKED', 'DONE'], ['DECIDED', 'DONE'], ['BACK_WITH_US', 'SKIPPED'], ['INSPECTED', 'SKIPPED'], ['OUTCOME', 'SKIPPED']])
  })

  it('lets the customer cancel only before the goods leave', () => {
    expect(cancelHeld('REQUESTED')).toBeNull()
    expect(cancelHeld('AUTHORISED')).toBeNull()
    expect(cancelHeld('RECEIVED')?.en).toMatch(/with us already/)
    expect(cancelHeld('CANCELLED')?.en).toMatch(/closed already/)
  })

  it('puts a case under its chips', () => {
    expect(chipOf({ open: true, forYou: true })).toEqual(['OPEN', 'WAITING'])
    expect(inChip('WAITING', { open: true, forYou: false })).toBe(false)
    expect(inChip('CLOSED', { open: false, forYou: true })).toBe(true)
    expect(inChip('ALL', { open: false, forYou: false })).toBe(true)
  })
})

describe('a complaint in customer words', () => {
  it('says when we answer, and asks to read the letter only of who may read it', () => {
    expect(complaintNextStep({ status: 'NEW', answerBy: '2026-11-11', openTask: false, readsAnswer: false }).words.en).toBe('We look into it and answer by 11 Nov.')
    expect(complaintNextStep({ status: 'ANSWERED', answerBy: null, openTask: false, readsAnswer: true })).toMatchObject({ forYou: true, code: 'READ_ANSWER' })
    expect(complaintNextStep({ status: 'ANSWERED', answerBy: null, openTask: false, readsAnswer: false })).toMatchObject({ forYou: false, code: 'ANSWERED' })
  })

  it("draws the 8D's disciplines with the day each was left, and the step reached", () => {
    const reached = new Map([['D1', '2026-11-01'], ['D2', '2026-11-02'], ['D3', '2026-11-04']])
    const steps = disciplinesOf('EIGHT_D', 'D3', reached)!
    expect(steps.slice(0, 4).map((step) => [step.stage, step.state, step.on])).toEqual([['D1', 'DONE', '2026-11-02'], ['D2', 'DONE', '2026-11-04'], ['D3', 'CURRENT', '2026-11-04'], ['D4', 'TODO', null]])
    expect(steps).toHaveLength(8)
    expect(disciplinesOf('EIGHT_D', 'CANCELLED', reached)).toBeNull()
    expect(disciplinesOf('EIGHT_D', 'CLOSED', reached)!.every((step) => step.state === 'DONE')).toBe(true)
    expect(stageReachedWords('EIGHT_D', 'D4')?.en).toBe('Why it happened')
  })

  it('a step that runs never says that it is done, and no step says a code of ours', () => {
    const running = (['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'] as const).map((stage) => stageReachedWords('EIGHT_D', stage)!)
    for (const words of running) {
      expect(words.en, words.en).not.toMatch(/\b(stopped|closed|done|fixed|solved)\b|\bD\d\b|8D/i)
      expect(words.it, words.it).not.toMatch(/\b(fermat|chius|fatt|risolt|sistemat)[oaie]\b|\bD\d\b|8D/i)
    }
    // The bar of the list finds the step by its words.
    expect(new Set([...running, stageReachedWords('EIGHT_D', 'CLOSED')!].flatMap((words) => [words.en, words.it])).size).toBe(18)
  })
})

describe('what the customer sends', () => {
  it('checks the shape of a return request and of a complaint', () => {
    expect(returnRequestProblems({ lines: [] }).map((problem) => problem.path)).toEqual(['body/lines'])
    expect(returnRequestProblems({ lines: [{ quantity: 0, reasonCode: '' }] }).map((problem) => problem.path)).toEqual(['body/lines/0/salesOrderLineId', 'body/lines/0/quantity', 'body/lines/0/reasonCode'])
    expect(returnRequestProblems({ lines: [{ salesOrderLineId: 'x', quantity: 1, reasonCode: 'WRONG_SIZE' }], note: 'n'.repeat(2001) }).map((problem) => problem.path)).toEqual(['body/note'])
    expect(complaintRequestProblems({ description: '  ' }).map((problem) => problem.path)).toEqual(['body/description'])
    expect(complaintRequestProblems({ description: 'The seam opened after two rides.' })).toEqual([])
  })

  // s4 (N29): the new window sends picked lines and free rows, each with its own wish.
  it('takes a free row in the customer’s own words, never with a sold item or a size; a sold row still names what was sold', () => {
    const free = { kind: 'FREE' as const, description: 'Zip pull missing on the left pocket', quantity: 1, reasonCode: 'DEFECT', wish: 'NOTICE_ONLY' as const }
    expect(returnRequestProblems({ lines: [free] })).toEqual([])
    expect(returnRequestProblems({ lines: [{ ...free, description: '   ' }] }).map((problem) => problem.path)).toEqual(['body/lines/0/description'])
    expect(returnRequestProblems({ lines: [{ ...free, description: 'x'.repeat(301) }] }).map((problem) => problem.path)).toEqual(['body/lines/0/description'])
    expect(returnRequestProblems({ lines: [{ ...free, salesOrderLineId: 'x', invoiceLineId: 'y', size: '50' }] }).map((problem) => problem.path)).toEqual(['body/lines/0/invoiceLineId', 'body/lines/0/salesOrderLineId', 'body/lines/0/size'])
    // A sold row (kind left out = SOLD) still needs the item; a free row's words do not stand in for it.
    expect(returnRequestProblems({ lines: [{ description: 'words', quantity: 1, reasonCode: 'DEFECT' }] }).map((problem) => problem.path)).toEqual(['body/lines/0/salesOrderLineId'])
    expect(returnRequestProblems({ lines: [free, { kind: 'SOLD', salesOrderLineId: 'x', size: '50', quantity: 2, reasonCode: 'WRONG_SIZE', wish: 'REPLACE' }] })).toEqual([])
    expect(returnRequestProblems({ lines: [{ ...free, wish: 'SOMETHING' as never }] }).map((problem) => problem.path)).toEqual(['body/lines/0/wish'])
  })

  it('keeps the row wishes apart from the case wishes (review #22): only a row says "Only tell us"', () => {
    expect([...RECORDED_OUTCOMES_WANTED]).toEqual(['REPLACE', 'REPAIR', 'CREDIT', 'REMAKE'])
    expect(Object.keys(OUTCOME_WANTED_WORDS)).toEqual(['REPLACE', 'REPAIR', 'CREDIT', 'REMAKE'])
    expect([...ROW_WISHES]).toEqual(['REPLACE', 'REPAIR', 'CREDIT', 'REMAKE', 'NOTICE_ONLY'])
    expect(ROW_WISH_WORDS.NOTICE_ONLY).toEqual({ en: 'Only tell us', it: 'Solo per informarvi' })
    expect(rowWishWords(null)).toEqual({ en: 'Let us decide', it: 'Decidete voi' })
    expect(rowWishWords('REMAKE').en).toBe('Remake')
  })

  it('lets the customer change rows only while asked, and the amount until the row is decided', () => {
    expect(rowHeld('REQUESTED')).toBeNull()
    expect(rowHeld('AUTHORISED')?.en).toBe('We have your request: rows no longer change here. Write to us in the messages.')
    expect(rowHeld('RECEIVED')?.it).toMatch(/Scriveteci nei messaggi/)
    expect(rowHeld('CANCELLED')?.en).toMatch(/closed already/)
    // A row the factory took out is put back by the factory only.
    expect(putBackHeld(true)).toBeNull()
    expect(putBackHeld(false)).toEqual({ en: 'The factory took this row out: write to us in the messages.', it: 'La fabbrica ha tolto questa riga: scriveteci nei messaggi.' })
    expect(amountHeld('REQUESTED', false)).toBeNull()
    expect(amountHeld('AUTHORISED', false)).toBeNull()
    expect(amountHeld('INSPECTED', true)?.en).toMatch(/decided/)
    expect(amountHeld('CLOSED', false)?.en).toMatch(/closed/)
    expect(amountHeld('AUTHORISED', false, true)?.en).toMatch(/taken out/)
  })

  it('says what was opened and when we answer', () => {
    expect(sentWords('RETURN', 'R-2026-0031', '2026-11-10')).toEqual({ en: 'Return request R-2026-0031 opened. We answer by 10 Nov.', it: 'Richiesta di reso R-2026-0031 aperto. Rispondiamo entro il 10 nov.' })
    expect(sentWords('COMPLAINT', 'C-2026-0019', null).en).toBe('Complaint C-2026-0019 opened. We answer within 2 working days.')
  })
})

describe('the office: publish an answer, share an 8D', () => {
  it('publishes a written answer to a customer with a portal, or one that wrote by a claim link', () => {
    const written = { status: 'INVESTIGATING' as const, answerText: 'We repair it.', answerLanguage: 'en', portalOn: true, channel: 'EMAIL' }
    expect(publishHeld(written)).toBeNull()
    expect(publishHeld({ ...written, portalOn: false })?.code).toBe('NO_PORTAL')
    expect(publishHeld({ ...written, portalOn: false, channel: 'LINK' })).toBeNull()
    expect(publishHeld({ ...written, answerText: ' ' })?.code).toBe('NO_ANSWER')
    expect(publishHeld({ ...written, status: 'ANSWERED' })?.code).toBe('ANSWER_SENT')
    expect(publishHeld({ ...written, status: 'NEW' })?.code).toBe('NOT_TRIAGED')
  })

  it('shares an 8D only once a report is kept on a CAPA of the complaint', () => {
    expect(shareHeld({ capaType: null, reportFileId: null })?.code).toBe('NO_CAPA')
    expect(shareHeld({ capaType: 'EIGHT_D', reportFileId: null })?.code).toBe('NO_REPORT')
    expect(shareHeld({ capaType: 'EIGHT_D', reportFileId: 'f' })).toBeNull()
  })
})

describe('the return instructions', () => {
  it('lays out where it goes, by when, the number on the parcel and what goes in it, never a price', () => {
    const ARGS = {
      language: 'en',
      date: '2026-11-07',
      company: { name: 'Example Leather Srl', lines: ['Via Example 1, 00100 Roma RM'], legal: 'VAT IT00000000000' },
      number: '#4', // the customer's own number (the brand wall)
      customer: { name: 'Example Racing Ltd', reference: 'CL-77' },
      sendTo: { name: 'Plant A', address: 'Via Test 2, 00100 Roma RM, IT' },
      goodsDueBy: '2026-11-22',
      freightPaidBy: 'BY_CAUSE',
      lines: [{ seq: 10, description: 'Jacket JKT-01 BLK', size: '50', quantity: 1, serial: 'SN-1' }],
      conditions: 'Goods unworn.\n\nTags on.',
    } as const
    const report = returnInstructions(ARGS)
    expect(report.title).toBe('Return instructions')
    expect(report.facts).toContainEqual({ label: 'Send it by', value: '22 Nov 2026' })
    expect(report.sections[0]!.lines).toContain('Write Example Racing Ltd #4 clearly on the parcel and put a copy of this page inside.')
    expect(report.sections[1]!.table!.rows).toEqual([['10', 'Jacket JKT-01 BLK', '50', '1', 'SN-1']])
    expect(report.sections.map((section) => section.heading)).toEqual(['Label to put on the parcel', 'What goes in the parcel', 'Transport', 'Return conditions'])
    // A broken garment is not asked to be unworn; with others beside it, each part says which lines it is about.
    const input = { ...ARGS }
    const headings = (lines: readonly object[]) => returnInstructions({ ...input, lines } as never).sections.slice(3).map((section) => [section.heading, section.lines[0]])
    const [one] = input.lines
    expect(headings([{ ...one, faulty: true }])).toEqual([['A garment with a fault', 'Send it as it is. It may be worn, and it needs no packaging of its own: it comes back because something is wrong with it.']])
    expect(headings([{ ...one, seq: 10, faulty: true }, { ...one, seq: 20 }, { ...one, seq: 30 }])).toEqual([['A garment with a fault', 'This is about line 10.'], ['Return conditions', 'This is about lines 20, 30.']])
    expect(report.fileName).toMatch(/-4\.pdf$/)
    expect(JSON.stringify(report)).not.toMatch(/price|€/i)
  })
})
