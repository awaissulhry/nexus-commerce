import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { checkOf, namedProblems, writeProblem } from '../../_shared/model'
import { workSchema } from './api'
import { accountMissing, fixLink, isStop, pressProblemOf, saidBefore, termsMissing } from './model'
import { checkWordsOf } from '../monthly-run/model'
import { problemKey as adminProblem } from '../../../admin/shared/model'
import { writeProblem as salesProblem } from '../../../sales/quotes/problems'
import { termsWriteProblem } from '../../settings/terms/model'

/** What is missing is said by its name, with the place where it is typed. */
const refused = (path: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path, message: 'x' }])
const to = { prefix: '/w/SEED', partyId: 'p1', companyId: 'c1', draft: null, can: { viewParties: true, manageCompanies: true } }

describe('what an invoice still needs', () => {
  it.each([
    ['party/taxIdentity/vatNumber', 'check.PARTY_NUMBER', '/w/SEED/sales/customers/p1?tab=terms'],
    ['company/taxNumber', 'check.COMPANY_NUMBER', '/w/SEED/admin/companies/c1'],
    ['company/homeTaxRatePct', 'check.HOME_TAX', '/w/SEED/admin/companies/c1'],
    ['company/bank', 'check.BANK_MISSING', '/w/SEED/finance/settings?topic=bank'],
    ['words/account', 'check.ACCOUNT_ON_PAPER', '#paper'],
    ['look/account', 'check.ACCOUNT_IN_LOOK', '#paper'],
    ['terms/account', 'check.ACCOUNT_IN_TERMS', '/w/SEED/finance/settings?topic=terms'],
    // The customer's tax details are missing: their window opens at once.
    ['party/taxIdentity', 'check.PARTY_TAX', '/w/SEED/sales/customers/p1?tab=terms&new=identity'],
  ])('%s', (path, key, href) => {
    const said = checkOf({ code: '', path })
    expect(said.key).toBe(key)
    expect(fixLink(said.fix, to)?.href).toBe(href)
    // The answer of the server names the field, so the page never says only "its state does not allow this".
    expect(namedProblems(refused(path)).map((problem) => problem.path)).toEqual([path])
    expect(writeProblem(refused(path)).key).toBe(key)
  })
  it('says before the press that no day to pay by is set, only outside Italy, and it stops nobody', () => {
    const look = { taxOffice: null, dueDate: null, docType: 'TD01' } as const
    expect([look, { ...look, dueDate: '2027-01-01' }, { ...look, docType: 'TD04' }, { ...look, taxOffice: 'none' as const }].map(termsMissing)).toEqual([true, false, false, false])
  })

  it('says before the press that the invoice names no account to pay to, once: outside Italy the problem says it', () => {
    const missing = [{ code: 'BANK_MISSING', path: 'company/bank', message: '' }]
    expect([{ noAccount: true, problems: [] }, { noAccount: true, problems: missing }, { noAccount: false, problems: [] }, { problems: [] }].map((look) => accountMissing(look))).toEqual([true, false, false, false])
  })

  it("another bank account than the company's stops the invoice, from the list too, with the place it stands in and words of its own where it was typed", () => {
    const draft = '/w/SEED/finance/invoices/i1'
    expect(['causale/account', 'lines/account'].map((path) => [checkOf({ code: 'WORDS_ACCOUNT', path }).key, checkOf({ code: 'WORDS_ACCOUNT', path }).fix])).toEqual([['check.ACCOUNT_IN_NOTE', 'text'], ['check.ACCOUNT_IN_LINES', 'lines']])
    expect(isStop({ code: 'WORDS_ACCOUNT' })).toBe(true)
    expect(fixLink('paper', { ...to, draft })?.href).toBe(`${draft}#paper`)
    expect(fixLink('text', { ...to, draft })?.href).toBe(draft)
    // The screen says which number it is, from the list, the page and the answer of the press.
    const found = { code: 'WORDS_ACCOUNT', path: 'lines/account', message: "Another bank account (DE89370400440532013000) stands in the words of its lines: an invoice asks to pay to the company's own." }
    const said = { account: 'DE89 3704 0044 0532 0130 00' }
    expect([checkOf(found).params, pressProblemOf(found).params, checkWordsOf([found, found])]).toEqual([said, said, [{ key: 'check.ACCOUNT_IN_LINES', params: said }]])
    expect(writeProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [found]))).toMatchObject({ key: 'check.ACCOUNT_IN_LINES', params: said })
    const typed = new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/name/account', message: 'x' }])
    expect([writeProblem(typed).key, termsWriteProblem(typed, false).key, salesProblem(typed).key, adminProblem(typed)]).toEqual(['problem.write.account', 'terms.problem.account', 'problem.write.account', 'problem.account'])
  })

  it('a check that names its own code stays that check, though it stands at the tax details too', () => {
    expect(checkOf({ code: 'VAT_DIFFERS', path: 'party/taxIdentity' }).key).not.toBe('check.PARTY_TAX')
  })
  it('leads nobody to a page they may not open', () => {
    expect(fixLink('party', { ...to, can: { viewParties: false, manageCompanies: false } })).toBeNull()
    expect(fixLink('companyPage', { ...to, can: { viewParties: false, manageCompanies: false } })?.href).toBe('/w/SEED/finance/settings')
  })
  it('says a missing bank account before the press, and it stops nobody who gives a reason', () => {
    const bank = { code: 'BANK_MISSING', path: 'company/bank', message: '' }
    expect(isStop(bank)).toBe(false)
    expect(saidBefore([bank, { code: 'PARTY_BLOCKED', path: 'party', message: '' }])).toEqual([bank])
  })
})

describe('goods that wait for their invoice', () => {
  it('are read without a last day: a company outside Italy has none', () => {
    const row = { key: 'ddt|1', ddtId: '1', shipmentId: null, salesOrderId: null, companyId: 'c', party: { id: 'p', name: 'Seed Racing' }, orders: [], pieces: '2', what: null, leftOn: '2026-12-22', terms: '', amount: 350000, currency: 'EUR', noPrice: false, until: null, daysLeft: null, monthly: false }
    const work = { asOf: '2026-12-22', goods: { count: 1, rows: [row] }, vat: null, refused: null, notSent: null, said: null, late: null, remindersOn: [], drafts: null }
    expect(workSchema.safeParse(work).success).toBe(true)
  })
})
