import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { checkOf, namedProblems, writeProblem } from '../../_shared/model'
import { workSchema } from './api'
import { fixLink, isStop, saidBefore, termsMissing } from './model'

/** What is missing is said by its name, with the place where it is typed. */
const refused = (path: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path, message: 'x' }])
const to = { prefix: '/w/SEED', partyId: 'p1', companyId: 'c1', draft: null, can: { viewParties: true, manageCompanies: true } }

describe('what an invoice still needs', () => {
  it.each([
    ['party/taxIdentity/vatNumber', 'check.PARTY_NUMBER', '/w/SEED/sales/customers/p1?tab=terms'],
    ['company/taxNumber', 'check.COMPANY_NUMBER', '/w/SEED/admin/companies/c1'],
    ['company/homeTaxRatePct', 'check.HOME_TAX', '/w/SEED/admin/companies/c1'],
    ['company/bank', 'check.BANK_MISSING', '/w/SEED/finance/settings?topic=bank'],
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
    const row = { key: 'ddt|1', ddtId: '1', shipmentId: null, salesOrderId: null, companyId: 'c', party: { id: 'p', name: 'Seed Racing' }, orders: [], pieces: '2', what: null, leftOn: '2026-12-22', terms: 'EXW', amount: 350000, currency: 'EUR', noPrice: false, until: null, daysLeft: null, monthly: false }
    const work = { asOf: '2026-12-22', goods: { count: 1, rows: [row] }, vat: null, refused: null, notSent: null, said: null, late: null, remindersOn: [], drafts: null }
    expect(workSchema.safeParse(work).success).toBe(true)
  })
})
