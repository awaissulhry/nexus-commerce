import { describe, expect, it } from 'vitest'
import { legalProblems } from '../documents/legal'
import type { CompanyLegal } from '../documents/model'
import { issueProblems, issueStops } from './checks'
import { sellerProblems, withRegisterEntry } from './document'

/** What the printer refuses stops the invoice before it has a number: one list, asked by both. */
const ADDRESS = { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }
const HOME = { legalName: 'Pelletteria Fittizia S.r.l.', vatNumber: 'IT12345670009', fiscalCode: '12345670009', regimeFiscale: 'RF01', reaOffice: 'MI', reaNumber: '0000001', shareCapital: '10000.00', soleShareholder: false, inLiquidation: false, address: ADDRESS, country: 'IT', currency: 'EUR' }
const ABROAD = { ...HOME, country: 'PK', vatNumber: null, fiscalCode: '1234567', regimeFiscale: null, reaOffice: null, reaNumber: null, address: { line1: '1 Example Road', postalCode: '', city: 'Sialkot', province: null, country: 'PK' }, currency: 'PKR' }
/** Every way the company's row can lack something the printer asks for. */
const LACKS: Record<string, object> = { legalName: { legalName: ' ' }, address: { address: null }, vatNumber: { vatNumber: null }, fiscalCode: { fiscalCode: null }, rea: { reaNumber: '' }, shareCapital: { shareCapital: 'x' }, currency: { currency: '' } }

describe('what keeps a company from issuing', () => {
  it('a whole company: nothing', () => {
    expect(sellerProblems(HOME)).toEqual([])
    expect(sellerProblems(ABROAD)).toEqual([])
  })
  it('every thing the printer refuses stops the issue, and no reason passes it', () => {
    for (const company of [HOME, ABROAD]) {
      const met = new Set<string>()
      for (const lack of Object.values(LACKS)) {
        const lacking = { ...company, ...lack } as typeof HOME
        const refused = legalProblems(lacking as CompanyLegal)
        const problems = sellerProblems(lacking)
        for (const issue of refused) {
          met.add(issue.path)
          expect(problems.some((problem) => problem.path === issue.path || (issue.path === 'company/vatNumber' && problem.path === 'company/taxNumber')), `${company.country} ${issue.path}`).toBe(true)
        }
        if (refused.length === 0) continue
        const stops = issueStops(issueProblems({ docType: 'TD01', currency: 'EUR', party: { status: 'ACTIVE', legalName: 'x' }, taxMode: null, warnings: [], vies: { state: 'NOT_APPLICABLE', message: '' }, lineNatures: [null], stored: { netTotal: 1, vatTotal: 0, grossTotal: 1, vatSummary: [], stampDutyAmount: 0, lines: [{}] } as never, computed: null, lineIssues: [], dataIssues: problems, fatturaPa: [] })).stops
        expect(stops.filter((stop) => stop.code === 'SELLER')).toHaveLength(problems.length)
      }
      // At home the printer has seven keys: each was tried.
      if (company === HOME) expect([...met].sort()).toEqual(Object.keys(LACKS).map((key) => `company/${key}`).sort())
    }
  })
  it('a number that is there and wrong stops it too', () => {
    expect(sellerProblems({ ...HOME, vatNumber: 'IT12345670008', fiscalCode: '123' }).map((issue) => issue.path)).toEqual(['company/vatNumber/WRONG', 'company/fiscalCode/WRONG'])
    expect(sellerProblems({ ...HOME, vatNumber: 'IT123' }).map((issue) => issue.path)).toEqual(['company/vatNumber'])
  })
  it('a CAP that is not five digits and a province that is not there stop it here, not in the file that is refused', () => {
    const at = (address: object) => sellerProblems({ ...HOME, address: { ...ADDRESS, ...address } }).map((issue) => issue.path)
    expect(at({ postalCode: '2012' })).toEqual(['company/postalCode/WRONG'])
    expect([at({ province: null }), at({ province: ' ' }), at({ province: 'M' }), at({ province: 'mi' })]).toEqual([['company/province'], ['company/province'], ['company/province'], []])
    // One without a CAP is asked for whole; abroad nobody asks.
    expect(at({ postalCode: '', province: null })).toEqual(['company/address'])
    expect(sellerProblems({ ...ABROAD, address: { ...ABROAD.address, postalCode: '5131' } })).toEqual([])
  })
  it('one thing is said once', () => {
    expect(sellerProblems({ ...HOME, address: null, vatNumber: null }).map((issue) => issue.path)).toEqual(['company/vatNumber', 'company/address'])
    expect(sellerProblems({ ...ABROAD, fiscalCode: null }).map((issue) => issue.path)).toEqual(['company/taxNumber'])
    expect(sellerProblems({ ...HOME, reaOffice: null, reaNumber: null }).map((issue) => issue.path)).toEqual(['company/rea'])
  })
})

describe('an invoice from before the register entry', () => {
  const today = HOME as unknown as CompanyLegal
  const empty = { ...today, legalName: 'Old name S.r.l.', reaOffice: null, reaNumber: '' }
  it('takes the entry of today, and nothing else', () => expect(withRegisterEntry(empty, today)).toEqual({ ...empty, reaOffice: 'MI', reaNumber: '0000001' }))
  it('an entry that stood stays; none today changes nothing; another company never', () => {
    expect(withRegisterEntry({ ...today, reaNumber: '999' }, today).reaNumber).toBe('999')
    expect(withRegisterEntry(empty, empty)).toEqual(empty)
    expect(withRegisterEntry({ ...empty, fiscalCode: '99999999999' }, today).reaOffice).toBeNull()
  })
})
