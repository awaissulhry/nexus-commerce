import { describe, expect, it } from 'vitest'
import { bankDetailsOf, maskIban, normaliseIban } from './bank'
import { newId } from '../../core/ids'
import { customerPaperNumber, quoteDocumentNumber } from '../quotes/document'
import { CAPARRA_RULE, depositCode, depositReference, depositRequestFor, paymentInstructions } from './deposits'

/**
 * The deposit request of an accepted quote (B-W1-24; SAL-195, FIN-066; Q12), pure. Amounts made up: a gross of
 * 7612.80 at 30 % = 2283.84. The IBAN is the documented example of the ISO 13616 / SWIFT IBAN registry for Italy.
 */

const VERSION = { depositPct: '30', depositKind: 'ACCONTO' as const, depositAmount: 228384, currency: 'EUR' }
const EXAMPLE_BANK = { accountHolder: 'Conceria Finta S.r.l.', iban: 'IT60X0542811101000000123456', bic: 'EXMPITMMXXX', bankName: 'Banca Finta' }

describe('the deposit request of an accepted version', () => {
  it("an Italian business's acconto: the version's amount, due 7 days after acceptance, a TD02 when paid", () => {
    expect(depositRequestFor(VERSION, '2026-10-29', { taxMode: 'IT_B2B' })).toEqual({
      kind: 'ACCONTO',
      depositPct: '30',
      currency: 'EUR',
      amount: 228384,
      dueDate: '2026-11-05',
      fiscalDocument: 'TD02',
      fiscalRule: 'DEPOSIT_INVOICE_IT',
      reason: 'Italian business: the deposit is invoiced on the day it is paid.',
    })
  })

  it('an EU business with a VIES proof buying goods: no TD02 (DL 331/1993 art. 39, unverified); without it, a TD02', () => {
    expect(depositRequestFor(VERSION, '2026-10-29', { taxMode: 'EU_B2B', viesValid: true })).toMatchObject({ fiscalDocument: 'NONE', fiscalRule: 'DEPOSIT_EU_B2B_GOODS' })
    expect(depositRequestFor(VERSION, '2026-10-29', { taxMode: 'EU_B2B', viesValid: false })).toMatchObject({ fiscalDocument: 'TD02', fiscalRule: 'DEPOSIT_INVOICE_IT' })
  })

  it('a caparra confirmatoria is no payment on the price: no TD02', () => {
    expect(depositRequestFor({ ...VERSION, depositKind: 'CAPARRA' }, '2026-10-29', { taxMode: 'IT_B2C' })).toMatchObject({ kind: 'CAPARRA', fiscalDocument: 'NONE', fiscalRule: CAPARRA_RULE })
  })

  it('no percent or nothing to pay: no request', () => {
    expect(depositRequestFor({ ...VERSION, depositPct: null, depositAmount: null }, '2026-10-29', { taxMode: 'IT_B2B' })).toBeNull()
    expect(depositRequestFor({ ...VERSION, depositAmount: 0 }, '2026-10-29', { taxMode: 'IT_B2B' })).toBeNull()
  })
})

describe('how to pay it (Q12: bank transfer)', () => {
  const ID = '0190f0e2-1111-7000-8000-00000000002a'
  const REFERENCE = depositReference(ID, { quote: null, order: 'SO-0012' }, 'it')
  it('amount, due date, the reference, the company account', () => {
    const instructions = paymentInstructions({ amount: 228384, currency: 'EUR', dueDate: '2026-11-05', kind: 'ACCONTO', reference: REFERENCE, bank: EXAMPLE_BANK, language: 'it' })
    expect(instructions).toMatchObject({ method: 'BANK_TRANSFER', reference: 'Acconto ordine SO-0012 D00000042', bank: EXAMPLE_BANK })
    expect(instructions.text).toBe(
      'Vi chiediamo un acconto di € 2.283,84 entro il 05/11/2026, con bonifico bancario sul conto intestato a Conceria Finta S.r.l., IBAN IT60X0542811101000000123456, BIC EXMPITMMXXX (Banca Finta), causale «Acconto ordine SO-0012 D00000042».',
    )
  })

  it('without bank details on record, the page says they follow', () => {
    const instructions = paymentInstructions({ amount: 228384, currency: 'EUR', dueDate: '2026-11-05', kind: 'CAPARRA', reference: 'Deposit quotation QT-2026-0007 v2 D00000042', bank: null, language: 'en' })
    expect(instructions.bank).toBeNull()
    expect(instructions.text).toBe('We ask for a confirmatory deposit (caparra confirmatoria) of €2,283.84 by 5 Nov 2026, by bank transfer, reference "Deposit quotation QT-2026-0007 v2 D00000042". Our bank details will follow separately.')
  })

  // B-OM-009 (order money tab M3-B7): a request made on an order names the order, never a quotation.
  it('the reference: the quote and version, or the order of a request made on an order; then the code of this one deposit', () => {
    expect(depositReference(ID, { quote: 'QT-2026-0007 v2', order: 'SO-0012' }, 'it')).toBe('Acconto offerta QT-2026-0007 v2 D00000042')
    expect(depositReference(ID, { quote: 'QT-2026-0007 v2', order: null }, 'en')).toBe('Deposit quotation QT-2026-0007 v2 D00000042')
    expect(depositReference(ID, { quote: null, order: 'SO-0012' }, 'it')).toBe('Acconto ordine SO-0012 D00000042')
    expect(depositReference(ID, { quote: null, order: 'SO-0012' }, 'en')).toBe('Deposit order SO-0012 D00000042')
    expect(depositReference(ID, { quote: null, order: null }, 'it')).toBe('Acconto D00000042')
  })

  // Q2 = A (next round PR-12, D6; the Owner's answer of 2026-12-18): every paper the customer reads names the quote by the
  // customer's own number ("#3 v2"), but the bank's reference (causale) KEEPS the office number: "#3" alone is per customer, so
  // only the office's series stays unique for the factory's bank (as the pay page since owr-s3-11).
  it('Q2 = A: the reference keeps the office number, unique, while the papers name the customer’s own number', () => {
    const office = quoteDocumentNumber('QT-2026-0007', 2)
    expect(office).toBe('QT-2026-0007 v2')
    expect(customerPaperNumber('QUOTE', 3, 2)).toBe('#3 v2')
    for (const language of ['it', 'en'] as const) {
      const instructions = paymentInstructions({ amount: 228384, currency: 'EUR', dueDate: '2026-11-05', kind: 'ACCONTO', reference: depositReference(ID, { quote: office, order: null }, language), bank: EXAMPLE_BANK, language })
      expect(instructions.reference).toBe(language === 'it' ? 'Acconto offerta QT-2026-0007 v2 D00000042' : 'Deposit quotation QT-2026-0007 v2 D00000042')
      expect(instructions.text).toContain(instructions.reference)
      expect(instructions.reference).not.toContain('#3')
    }
  })

  it('a deposit keeps its code; two deposits have two', () => {
    expect(depositCode(ID)).toBe('D00000042')
    const codes = new Set(Array.from({ length: 200 }, () => depositCode(newId())))
    expect(codes.size).toBe(200)
    for (const code of codes) expect(code).toMatch(/^D\d{8}$/)
  })
})

describe("the company's bank account (Q12; stored with a step-up)", () => {
  it('normalises and accepts an IBAN with the length and check digits of its country, outside the SEPA countries too', () => {
    expect(bankDetailsOf({ accountHolder: ' Conceria Finta S.r.l. ', iban: 'it60 x054 2811 1010 0000 0123 456', bic: 'exmpitmm', bankName: null })).toEqual({
      value: { accountHolder: 'Conceria Finta S.r.l.', iban: 'IT60X0542811101000000123456', bic: 'EXMPITMM', bankName: null },
    })
    // The registry's own examples for Pakistan and Turkey: a company there gives its customers its account as well.
    expect(bankDetailsOf({ accountHolder: 'Seed B', iban: 'PK36 SCBL 0000 0011 2345 6702', bic: null, bankName: null })).toMatchObject({ value: { iban: 'PK36SCBL0000001123456702' } })
    expect(bankDetailsOf({ accountHolder: 'Seed B', iban: 'TR33 0006 1005 1978 6457 8413 26', bic: null, bankName: null })).toMatchObject({ value: { iban: 'TR330006100519786457841326' } })
    expect(maskIban('IT60X0542811101000000123456')).toBe('IT60…3456')
    expect(normaliseIban(' de89 3704 0044 0532 0130 00 ')).toBe('DE89370400440532013000')
  })

  it('refuses a wrong check digit, a wrong length, a country without IBANs, a missing holder, a bad BIC', () => {
    // Its English; the Italian beside it is the guard's to ask.
    const issues = (input: Parameters<typeof bankDetailsOf>[0]) => ('issues' in bankDetailsOf(input) ? (bankDetailsOf(input) as { issues: { path: string; message: string }[] }).issues.map(({ path, message }) => ({ path, message })) : [])
    expect(issues({ accountHolder: 'X S.r.l.', iban: 'IT61X0542811101000000123456', bic: null, bankName: null })).toEqual([{ path: 'body/iban', message: 'The IBAN check digits do not match: check it again.' }])
    expect(issues({ accountHolder: 'X S.r.l.', iban: 'IT60X054281110100000012345', bic: null, bankName: null })).toEqual([{ path: 'body/iban', message: 'An IBAN of IT has 27 characters.' }])
    expect(issues({ accountHolder: 'X S.r.l.', iban: 'US60X0542811101000000123456', bic: null, bankName: null })[0]!.message).toBe('This country has no IBAN: type the account number instead.')
    expect(issues({ accountHolder: null, iban: 'IT60X0542811101000000123456', bic: 'EXMP', bankName: null }).map((issue) => issue.path)).toEqual(['body/accountHolder', 'body/bic'])
  })

  it('takes the IBAN of every country that has one, else the number of the account with its bank', () => {
    expect(bankDetailsOf({ accountHolder: 'Seed Proof Leathers', iban: 'PK36 SCBL 0000 0011 2345 6702', bic: null, bankName: 'Seed Bank' })).toMatchObject({ value: { iban: 'PK36SCBL0000001123456702' } })
    expect(bankDetailsOf({ accountHolder: 'Seed Proof Leathers', iban: null, accountNumber: ' 0011-223344 ', bic: 'scblpkkx', bankName: 'Seed Bank' })).toEqual({ value: { accountHolder: 'Seed Proof Leathers', iban: null, accountNumber: '0011-223344', bic: 'SCBLPKKX', bankName: 'Seed Bank' } })
    const paths = (input: Parameters<typeof bankDetailsOf>[0]) => ((bankDetailsOf(input) as { issues: { path: string }[] }).issues ?? []).map((issue) => issue.path)
    expect(paths({ accountHolder: 'X', iban: null, accountNumber: '1', bic: null, bankName: null })).toEqual(['body/accountNumber', 'body/bankName', 'body/accountHolder'])
    expect(paths({ accountHolder: 'Seed', iban: 'IT60X0542811101000000123456', accountNumber: '123456', bic: null, bankName: null })).toEqual(['body/accountNumber'])
  })

  it('every field empty removes the account; a holder without an IBAN is refused', () => {
    expect(bankDetailsOf({ accountHolder: ' ', iban: '', bic: null, bankName: null })).toEqual({ value: null })
    expect(bankDetailsOf({ accountHolder: 'X S.r.l.', iban: null, bic: null, bankName: null })).toMatchObject({ issues: [{ path: 'body/iban', message: 'Give the IBAN, or clear every bank field to remove the account.' }] })
  })
})
