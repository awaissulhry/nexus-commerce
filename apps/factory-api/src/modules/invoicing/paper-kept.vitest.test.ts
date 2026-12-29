import type { FatturaPaSeller } from '@nexus/factory-domain/invoicing/fatturapa/types'
import { describe, expect, it } from 'vitest'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import type { CompanyLegal } from '@nexus/factory-domain/documents/model'
import { sellerOf } from '@nexus/factory-domain/invoicing/document'
import { dressAsIssued, keptPaperOf } from './paper-kept'

/** Whose company an issued invoice's paper names when it is made later: the day's when it was kept, else today's under its own seller. */

// Every company, number and address here is made up.
const THAT_DAY = { legalName: 'Pelletteria Fittizia S.r.l.', tradeName: null, address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }, country: 'IT', vatNumber: 'IT12345670009', fiscalCode: '12345670009', reaOffice: 'MI', reaNumber: '0000001', shareCapital: '10000.00', currency: 'EUR', soleShareholder: false, inLiquidation: false, pec: null, documentFooter: 'Foot of that day' }
const TODAY: CompanyLegal = { ...THAT_DAY, reaOffice: 'BO', reaNumber: '0000002', shareCapital: '50000.00', soleShareholder: true, documentFooter: 'Foot of today' }
const kept = keptPaperOf({ v: 1, company: THAT_DAY, colour: '#0b6e69', logoFileId: null, logoDarkFileId: null, bank: null, terms: { source: '', it: null, en: null }, deliverTo: null, sent: null, lines: [] })
const { seller } = sellerOf({ ...THAT_DAY, regimeFiscale: 'RF01' })
const { rea: _rea, ...silent } = seller! as FatturaPaSeller

describe('the company on a paper made later', () => {
  it('kept that day: nothing of today is on it, not even what the seller does not say', () => {
    expect(kept).not.toBeNull()
    expect(dressAsIssued({ lookId: null, kept, seller: seller! })).toMatchObject({ asIssued: { branding: { colour: '#0b6e69' } } })
    for (const said of [seller!, silent]) {
      const dress = dressAsIssued({ lookId: null, kept, seller: said })
      if (!dress || !('lookId' in dress)) throw new Error('no dress of an issued invoice')
      expect(dress.asIssued!.company(TODAY)).toEqual(THAT_DAY)
    }
  })
  it('from before it was kept: its own seller, and the company of today for what that one does not say', () => {
    const company = (said: typeof silent) => {
      const dress = dressAsIssued({ lookId: null, kept: null, seller: said })
      if (!dress || !('lookId' in dress)) throw new Error('no dress of an issued invoice')
      expect(dress.asIssued!.branding).toBeNull()
      return dress.asIssued!.company(TODAY)
    }
    expect(company(silent)).toEqual(TODAY)
    expect(company(seller! as FatturaPaSeller)).toEqual({ ...TODAY, reaOffice: 'MI', reaNumber: '0000001', shareCapital: '10000.00', soleShareholder: false })
  })
  it('kept without a register entry: its paper takes the entry of today, and nothing else of today', () => {
    const lacking = { ...THAT_DAY, reaOffice: null, reaNumber: null, shareCapital: null, soleShareholder: false, inLiquidation: false }
    const dress = dressAsIssued({ lookId: null, kept: keptPaperOf({ ...JSON.parse(JSON.stringify(kept)), company: lacking }), seller: silent })
    if (!dress || !('lookId' in dress)) throw new Error('no dress of an issued invoice')
    expect(legalProblems(lacking as CompanyLegal)).toHaveLength(1)
    expect(legalProblems(dress.asIssued!.company(TODAY))).toEqual([])
    expect(dress.asIssued!.company(TODAY)).toEqual({ ...lacking, reaOffice: 'BO', reaNumber: '0000002' })
  })
})
