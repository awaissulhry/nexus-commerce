import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import type { OverrideRequest } from './api'
import { emptyDecideDraft } from './model'
import { OverrideCase, TakeBackCase, type OverrideCaseModel, type TakeBackCaseModel } from './OverrideCase'

/**
 * F-PR-16 (the browser walk; F-PR-09) — "Decide for <customer>…" and "Reverse…" (production plan §3 "No silent decisions"), the
 * office part mounted in Samples, Time & action, Promise dates and Approvals, MADE-UP data only: the decision as the kind allows,
 * a refusal with its words, the reversal of an answer. The button opens THE dialog; Esc or Cancel closes it.
 */

const request = (over: Partial<OverrideRequest> = {}): OverrideRequest => ({
  id: 'c0c0c0c0-0000-4000-8000-000000000901',
  companyId: 'c0c0c0c0-0000-4000-8000-000000000001',
  kind: 'SAMPLE',
  record: { type: 'SampleRound', id: 'c0c0c0c0-0000-4000-8000-000000000902', words: { en: `${BRAND_BETA.numbers.style} · round 2`, it: `${BRAND_BETA.numbers.style} · giro 2` } },
  party: { id: 'c0c0c0c0-0000-4000-8000-000000000903', name: BRAND_BETA.tradeName },
  question: 'Do you approve the stitching and the colour of the sample?',
  dueAt: '2026-11-21T16:00:00Z',
  status: 'OPEN',
  answer: null,
  decidedForParty: null,
  reversed: null,
  override: null,
  askedBy: 'Marta Verdi',
  may: { withdraw: false, decideForParty: true, reverse: false },
  version: 3,
  ...over,
})

const decide = (open: boolean, draft: Partial<ReturnType<typeof emptyDecideDraft>> = {}): OverrideCaseModel => ({
  request: request(),
  customer: BRAND_BETA.tradeName,
  dialog: { act: 'decide', draft: { ...emptyDecideDraft('Carlo Prova'), ...draft }, problem: null, fields: {} },
  open,
})

const ANSWERED = request({
  status: 'APPROVED',
  answer: { at: '2026-11-17T10:12:00Z', typedName: BRAND_BETA.portalPerson.name, words: null, via: 'PORTAL', personName: BRAND_BETA.portalPerson.name },
  may: { withdraw: false, decideForParty: false, reverse: true },
})

/** A changed order, for a person who reads no prices: who answers it stands on the button. */
export const MONEY_HELD = request({
  kind: 'REVISED_ORDER',
  record: { type: 'SalesOrderAmendment', id: 'c0c0c0c0-0000-4000-8000-000000000905', words: { en: 'SO-2026-0088 · version 2', it: 'SO-2026-0088 · versione 2' } },
  question: null,
  moneyHeld: { answers: ['Lucia Conti', 'Marta Verdi'] },
  may: { withdraw: false, decideForParty: false, reverse: false },
})

/** The yes to the design of an order, as the page of the order reads it (made up). */
export const DESIGN_YES = request({
  ...ANSWERED,
  kind: 'ARTWORK',
  record: { type: 'SalesOrder', id: 'c0c0c0c0-0000-4000-8000-000000000904', words: { en: 'Order SO-2026-0088', it: 'Ordine SO-2026-0088' } },
  question: 'Is this your design?',
  may: { withdraw: false, decideForParty: false, reverse: true, undoReverse: false },
})
export const DESIGN_YES_BACK = request({
  ...DESIGN_YES,
  reversed: { at: '2026-11-18T09:42:00Z', byName: 'Marta Verdi', reason: 'You asked us for a change.' },
  may: { withdraw: false, decideForParty: false, reverse: false, undoReverse: true },
})
const takeBack = (over: Partial<TakeBackCaseModel> = {}): TakeBackCaseModel => ({
  request: DESIGN_YES,
  customer: BRAND_BETA.tradeName,
  outlook: { status: 'ready', value: { possible: true, words: null, twoPeople: false, made: { printedAt: null, papers: [], cut: [] } } },
  reason: '',
  open: true,
  ...over,
})
const MADE = { printedAt: '2026-11-17T14:05:00Z', papers: ['WO-2026-0101', 'WO-2026-0102'], cut: [{ line: 10, name: 'Race suit Made-up One', on: '2026-11-18' }, { line: 20, name: 'Leather jacket Made-up Two', on: '2026-11-18' }] }

function Case({ model }: { readonly model: OverrideCaseModel | TakeBackCaseModel }) {
  return 'outlook' in model ? createElement(TakeBackCase, { model }) : createElement(OverrideCase, { model })
}

export const designScreen = defineDesignScreen<OverrideCaseModel | TakeBackCaseModel>({
  screen: 'SCR-030-decide-for',
  title: 'Decide for the customer · Reverse (office part)',
  view: Case,
  part: true,
  cases: [
    { id: 'decide', label: 'F-PR-09 · Decide for Brand Beta…: the decision, why (they read it), the typed name', model: decide(true), note: 'Enter in the typed name sends nothing: the send button and ⌘↵ send (F-PR-16).' },
    { id: 'decide-refused', label: 'F-PR-09 · Refused for them: the words they read are asked', model: decide(true, { decision: 'REFUSED', answer: 'The colour is darker than the lab dip.', reason: 'They asked us on the phone to decide.' }) },
    { id: 'decide-closed', label: 'F-PR-09 · The act alone: the button opens the dialog (the keyboard walk)', model: decide(false) },
    { id: 'decide-alone', label: 'Their own ask, and nobody else could: how Brand Beta answered, who and when; the reason is written by how', model: { ...decide(true, { decision: 'APPROVED', reason: 'You told us by phone.', heard: { from: 'Made-up Buyer with a very long name', on: '2026-11-19', how: 'PHONE' } }), request: request({ alone: 'MAY' }) } },
    { id: 'money-held', label: 'A question about money, for a person who reads no prices: the button says who answers it', model: { ...decide(false), request: MONEY_HELD } },
    { id: 'reverse', label: 'F-PR-09 · Reverse Brand Beta’s answer: what it does to the record, why', model: { request: ANSWERED, customer: BRAND_BETA.tradeName, dialog: { act: 'reverse', reason: '', problem: null, fields: {} }, open: true } },
    { id: 'take-back', label: 'Take back their yes to the design: nothing was made with it yet; why, in one press', model: takeBack() },
    { id: 'take-back-made', label: 'Take back their yes to the design: printed and two products cut already, said before the press', model: takeBack({ outlook: { status: 'ready', value: { possible: true, words: null, twoPeople: false, made: MADE } }, reason: 'You asked us for a change.' }) },
    { id: 'take-back-two', label: 'Take back their yes to the design: a second person says yes first, and no Undo after that', model: takeBack({ outlook: { status: 'ready', value: { possible: true, words: null, twoPeople: true, made: MADE } } }) },
    { id: 'take-back-reading', label: 'Take back their yes to the design: what was printed and cut is being read', model: takeBack({ outlook: { status: 'loading' } }) },
    { id: 'take-back-unread', label: 'Take back their yes to the design: that read failed; it may go all the same', model: takeBack({ outlook: { status: 'failed' }, problem: { key: 'refusal.unavailable' } }) },
    { id: 'take-back-row', label: 'The act alone: the button opens the window', model: takeBack({ open: false }) },
    { id: 'take-back-undo', label: 'Taken back: Undo stands beside it', model: takeBack({ request: DESIGN_YES_BACK, open: false }) },
  ],
})
