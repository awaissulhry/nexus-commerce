import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { CreditNotesNote, type CreditNotesNoteModel } from './view/CreditNotesNote'

/** Which credit note of the supplier settles a claim, beside the claim. Every number and sum is made up. Design-only. */
const uid = (n: number) => `0190f0e2-7b7b-7000-8000-${String(n).padStart(12, '0')}`
const FITS = { id: uid(1), number: 'NC-DEMO-33', version: 2, issueDate: '2026-10-28', status: 'PAID', gross: 28_280, fits: true, sameThing: true, saidNo: false }
const OTHER = { id: uid(2), number: 'NC-DEMO-41', version: 1, issueDate: '2026-11-04', status: 'RECEIVED', gross: 9_150, fits: false, sameThing: false, saidNo: false }
const model = (over: Partial<CreditNotesNoteModel>): CreditNotesNoteModel => ({ prefix: '/w/DEMO', status: 'ACCEPTED', currency: 'EUR', credits: { tied: [], mayBe: [FITS, OTHER], may: true }, busy: false, problem: null, ...over })

export const designScreen = defineDesignScreen<CreditNotesNoteModel>({
  screen: 'SCR-131C',
  title: 'Purchasing › Claim: the supplier’s credit note that settles it',
  view: ({ model: item }) => createElement('div', { className: 'fw-by-stack' }, createElement(CreditNotesNote, { model: item })),
  cases: [
    { id: 'is-it', label: 'A credit note fits: yes or no', model: model({}) },
    { id: 'is-it-other', label: 'One of another sum', model: model({ credits: { tied: [], mayBe: [OTHER], may: true } }) },
    { id: 'said-no', label: 'Somebody said no: it can still be said', model: model({ credits: { tied: [], mayBe: [{ ...FITS, saidNo: true }], may: true } }) },
    { id: 'reader', label: 'A person who may not say it, and sees no sums', model: model({ credits: { tied: [], mayBe: [{ ...FITS, gross: undefined }], may: false } }) },
    { id: 'tied', label: 'The app said it by itself: one press takes it back', model: model({ status: 'CLOSED', credits: { tied: [{ id: uid(1), number: 'NC-DEMO-33', version: 3, byItself: true }], mayBe: [], may: true } }) },
    { id: 'failed', label: 'It did not work', model: model({ problem: 'credit.ask.failed' }) },
  ],
})
