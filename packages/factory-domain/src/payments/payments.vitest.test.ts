import { describe, expect, it } from 'vitest'
import { depositLinkMail } from './deposit-link'
import { bankReferenceProblem, manualMethodRefusal, normaliseBankReference, OFFICE_PAYMENT_METHODS, openOnDeposit, openOnInvoice, PAYMENT_METHODS, PAYMENT_REFUSALS, planAllocations, PROVIDER_PAYMENT_METHODS, voidProblems } from './payments'

describe('a payment received (FIN-121, FIN-122)', () => {
  it('the bank reference is kept in one form, so the same transfer typed twice is found', () => {
    expect(normaliseBankReference(' cro 0012 3456 ')).toBe('CRO00123456')
    expect(normaliseBankReference('   ')).toBeNull()
    expect(bankReferenceProblem('')).toContain('required')
    expect(bankReferenceProblem('TRN#1')).toContain('letters, digits')
    expect(bankReferenceProblem('TRN-2026/0001')).toBeNull()
  })

  it('without an amount an allocation takes what fits: the target\'s open amount, the payment\'s rest; the rest stays unallocated', () => {
    const plan = planAllocations(250000, [{ target: 'DEPOSIT_REQUEST', targetId: 'r1', open: openOnDeposit(183000, 0), path: 'body/allocations/0', label: 'deposit request' }], 'EUR')
    expect(plan).toEqual({ allocations: [{ target: 'DEPOSIT_REQUEST', targetId: 'r1', amount: 183000 }], left: 67000, issues: [] })
  })

  it('an amount above what is open or left is refused, in words', () => {
    const plan = planAllocations(10000, [
      { target: 'INVOICE', targetId: 'i1', open: openOnInvoice(61000, 0, 60000), amount: 2000, path: 'body/allocations/0', label: 'invoice FT-1' },
      { target: 'INVOICE', targetId: 'i2', open: 50000, amount: 20000, path: 'body/allocations/1', label: 'invoice FT-2' },
    ], 'EUR')
    expect(plan.allocations).toEqual([])
    expect(plan.issues.map((issue) => issue.message)).toEqual(['The invoice FT-1 is open for 10.00 EUR only; allocate at most that.', 'The payment has 100.00 EUR left to allocate; allocate at most that.'])
  })

  it('B-W2b-F7: the office types bank transfers only; a card or SEPA debit payment comes from a payment intent, refused by hand in words', () => {
    expect([...PAYMENT_METHODS].sort()).toEqual([...OFFICE_PAYMENT_METHODS, ...PROVIDER_PAYMENT_METHODS].sort())
    expect(manualMethodRefusal('BANK_TRANSFER')).toBeNull()
    expect(manualMethodRefusal('CARD')).toBe('PROVIDER_ONLY')
    expect(manualMethodRefusal('SEPA_DEBIT')).toBe('PROVIDER_ONLY')
    expect(PAYMENT_REFUSALS.PROVIDER_ONLY).toContain('payment intent')
  })

  it('a payment is voided only once its allocations add up to 0', () => {
    expect(voidProblems({ status: 'RECEIVED', allocated: 0 })).toEqual([])
    expect(voidProblems({ status: 'RECEIVED', allocated: 100 })).toHaveLength(1)
    expect(voidProblems({ status: 'VOIDED', allocated: 0 })).toHaveLength(1)
  })
})

describe('the deposit page mail (DEPOSIT_INFO link)', () => {
  // Q2 = A (next round PR-12, D6): the customer's own facts only — its quote's own number and version, its order's PO or own number.
  const input = { locale: 'it' as const, timeZone: 'Europe/Rome', quote: { customerSeq: 3, revision: 1 }, order: { customerRef: null, customerSeq: 12 }, expiresAt: new Date('2026-11-28T09:00:00.000Z'), message: null }

  it('says what the page holds; the text the thread keeps never holds the link', () => {
    const kept = depositLinkMail(input, null)
    expect(kept.subject).toBe("Acconto per l'offerta #3 v1: importo e coordinate per il bonifico")
    expect(kept.body).toContain("l'offerta #3 v1 (ordine #12)")
    expect(kept.body).toContain('[Link personale inviato solo per e-mail: non è conservato qui.]')
    expect(kept.body).not.toContain('#token=')
    const sent = depositLinkMail({ ...input, locale: 'en', order: null, message: 'Thank you for your order.' }, 'https://factory.example.com/l#token=abc')
    expect(sent.subject).toBe('Deposit for quote #3 v1: amount and bank details')
    expect(sent.body).toContain('https://factory.example.com/l#token=abc')
    expect(sent.body.endsWith('Thank you for your order.')).toBe(true)
  })

  it('B-W2b-16: a request made on an order without a quote names the order — by its PO when it has one, else its own number', () => {
    const typed = depositLinkMail({ ...input, quote: null }, null)
    expect(typed.subject).toBe("Pagamento anticipato per l'ordine #12: importo e coordinate per il bonifico")
    expect(typed.body).toContain("richiesto per l'ordine #12: importo")
    expect(typed.body).not.toContain('offerta')
    const withPo = { ...input, locale: 'en' as const, quote: null, order: { customerRef: 'PO-77', customerSeq: 12 } }
    expect(depositLinkMail(withPo, 'https://factory.example.com/l#token=abc').subject).toBe('Advance payment for order PO-77: amount and bank details')
  })

  it('Q2 = A: never the office series — a record without a number of its own yet reads "—", never QT-… or SO-…', () => {
    const none = depositLinkMail({ ...input, quote: { customerSeq: null, revision: 2 }, order: { customerRef: '  ', customerSeq: null } }, null)
    expect(none.subject).toBe("Acconto per l'offerta — v2: importo e coordinate per il bonifico")
    expect(none.body).toContain("l'offerta — v2 (ordine —)")
    for (const locale of ['it', 'en'] as const) {
      const mail = depositLinkMail({ ...input, locale }, null)
      expect(`${mail.subject} ${mail.body}`).not.toMatch(/QT-|SO-|Q-\d/)
    }
  })
})
