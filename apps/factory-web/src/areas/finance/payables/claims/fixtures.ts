import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { ClaimsNote, type ClaimsNoteModel } from './view/ClaimsNote'

/** Broken goods beside the paper that asks for them, or gives the money back. Every number and sum is made up. Design-only. */
const uid = (n: number) => `0190f0e2-7a7a-7000-8000-${String(n).padStart(12, '0')}`
const claim = (n: number, number: string, status: string, net: number | null) => ({ id: uid(n), number, status, net, gross: net === null ? null : Math.round(net * 1.22) })
const model = (over: Partial<ClaimsNoteModel>): ClaimsNoteModel => ({ prefix: '/w/DEMO', kind: 'INVOICE', currency: 'EUR', claims: { beside: [], mayBeFor: [], kept: [], may: true, tied: null, ask: null }, busy: false, problem: null, ...over })
/** Beside a credit note a claim is told as it was written: without VAT. */
const FITS = { id: uid(1), number: 'CLM-0009', status: 'ACCEPTED', net: 5_000, fits: true, sameThing: true, saidNo: false }
const OTHER = { id: uid(3), number: 'CLM-0012', status: 'CLOSED', net: 8_000, fits: false, sameThing: false, saidNo: false }

export const designScreen = defineDesignScreen<ClaimsNoteModel>({
  screen: 'SCR-153C',
  title: 'Finance › Supplier invoice: the claim of broken goods beside it',
  view: ({ model: item }) => createElement('div', { className: 'fw-fpy' }, createElement(ClaimsNote, { model: item })),
  cases: [
    { id: 'invoice', label: 'An invoice asks for all of them: one claim with a yes, one that waits', model: model({ claims: { beside: [claim(1, 'CLM-0009', 'ACCEPTED', 5_000), claim(2, 'CLM-0011', 'SENT', null)], mayBeFor: [], kept: [], may: true, tied: null, ask: null } }) },
    { id: 'credit-fits', label: 'A credit note: the claim whose sum fits, one press', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [FITS, OTHER], kept: [], may: true, tied: null, ask: null } }) },
    { id: 'credit-differs', label: 'A credit note of another sum: which claim is it for', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [OTHER], kept: [], may: true, tied: null, ask: null } }) },
    { id: 'credit-kept', label: 'A credit note for a claim that was kept back, of less', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [{ ...FITS, fits: false, kept: { invoice: '2231', amount: 6_100, open: 1_300 } }], kept: [], may: true, tied: null, ask: null } }) },
    { id: 'credit-reader', label: 'A person who may not say it', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [FITS], kept: [], may: false, tied: null, ask: { claims: [{ id: FITS.id, number: FITS.number }], who: ['Bruno Demo', 'Olga Demo'] } } }) },
    { id: 'credit-tied', label: 'The app tied it by itself: one press takes it back', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [], kept: [], may: false, tied: { id: uid(1), number: 'CLM-0009', byItself: true, may: true }, ask: null } }) },
    { id: 'credit-ask', label: 'Finance reads no claims: which one it may be for, and who can say so', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [], kept: [], may: false, tied: null, ask: { claims: [{ id: uid(1), number: 'CLM-0009' }], who: ['Bruno Demo', 'Olga Demo'] } } }) },
    { id: 'credit-no', label: 'Somebody said no: it can still be said', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [{ ...FITS, saidNo: true }], kept: [], may: true, tied: null, ask: null } }) },
    { id: 'failed', label: 'It did not work', model: model({ kind: 'CREDIT_NOTE', claims: { beside: [], mayBeFor: [FITS], kept: [], may: true, tied: null, ask: null }, problem: 'claims.failed' }) },
  ],
})
